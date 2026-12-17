const express = require('express');
const pool = require('../db');
const requireAuth = require('../middleware/auth');
const {
  reportsScope, parseFilters, whereClause, sourcesFor, summarise, positiveInt,
} = require('../services/productionAnalytics');

const router = express.Router();
router.use(requireAuth);

router.use(async (req, res, next) => {
  try {
    const [rows] = await pool.execute('SELECT workshop_id FROM users WHERE id = ? LIMIT 1', [Number(req.user.sub)]);
    const scope = reportsScope(req.user.role, rows[0]?.workshop_id);
    if (!scope) {
      return res.status(403).json({ success: false, message: 'Production reports are restricted to administrators, the production chief and assigned workshop heads.' });
    }
    req.reportScope = scope;
    return next();
  } catch (error) {
    console.error('Report scope resolution failed:', error.message);
    return res.status(503).json({ success: false, message: 'Could not resolve report permissions.' });
  }
});

function withFilters(req, res) {
  const parsed = parseFilters(req.query, req.reportScope);
  if (parsed.error) {
    res.status(400).json({ success: false, message: `Invalid filter: ${parsed.error}.`, code: 'invalid-filter' });
    return null;
  }
  return parsed.filters;
}

const NEW_FROM = `FROM production_pieces pp
  JOIN production_sessions ps ON ps.id = pp.production_session_id
  JOIN workshop_products wp ON wp.id = pp.product_id
  JOIN workshops w ON w.id = pp.workshop_id
  LEFT JOIN production_lines pl ON pl.id = pp.line_id
  LEFT JOIN product_references pr ON pr.id = pp.reference_id`;
const LEGACY_FROM = 'FROM production_records pr LEFT JOIN workshops w ON w.id = pr.workshop_id';

const MEASURES = {
  new: `COUNT(*) AS record_count,
         SUM(pp.quantity) AS quantity_total,
         SUM(CASE WHEN pp.weight > 0 THEN pp.weight END) AS weight_total,
         SUM(CASE WHEN pp.accepted_quantity IS NOT NULL AND pp.rejected_quantity IS NOT NULL THEN pp.accepted_quantity END) AS accepted_total,
         SUM(CASE WHEN pp.accepted_quantity IS NOT NULL AND pp.rejected_quantity IS NOT NULL THEN pp.rejected_quantity END) AS rejected_total,
         SUM(CASE WHEN pp.accepted_quantity IS NOT NULL AND pp.rejected_quantity IS NOT NULL THEN 1 ELSE 0 END) AS quality_rows`,
  legacy: `COUNT(*) AS record_count,
         SUM(pr.produced_quantity) AS quantity_total,
         NULL AS weight_total,
         SUM(pr.accepted_quantity) AS accepted_total,
         SUM(pr.rejected_quantity) AS rejected_total,
         COUNT(*) AS quality_rows`,
};

const GROUPS = {
  new: {
    workshop: { expr: 'pp.workshop_id', label: 'w.name', id: 'pp.workshop_id' },
    line: { expr: 'pp.line_id', label: 'pl.name', id: 'pp.line_id' },
    product: { expr: 'pp.product_id', label: 'wp.product_code', id: 'pp.product_id' },
    reference: { expr: 'pp.reference_id', label: 'pr.reference_code', id: 'pp.reference_id' },
    shift: { expr: 'pp.shift', label: 'pp.shift', id: 'pp.shift' },
  },
  legacy: {
    workshop: { expr: 'pr.workshop_id', label: 'w.name', id: 'pr.workshop_id' },
    product: { expr: 'pr.product', label: 'pr.product', id: 'pr.product' },
    shift: { expr: 'pr.shift', label: 'pr.shift', id: 'pr.shift' },
  },
};

function periodExpression(source, granularity) {
  const column = source === 'new' ? 'ps.production_date' : 'pr.production_date';
  if (granularity === 'week') return `DATE_FORMAT(${column}, '%x-W%v')`;
  if (granularity === 'month') return `DATE_FORMAT(${column}, '%Y-%m')`;
  return `DATE_FORMAT(${column}, '%Y-%m-%d')`;
}

async function aggregate(source, filters, groupKey, granularity) {
  const where = whereClause(filters, source);
  const from = source === 'new' ? NEW_FROM : LEGACY_FROM;
  const select = [MEASURES[source]];
  const groupCols = [];
  if (granularity) {
    const expression = periodExpression(source, granularity);
    select.unshift(`${expression} AS period`);
    groupCols.push(expression);
  }
  if (groupKey) {
    const group = GROUPS[source][groupKey];
    if (!group) return [];
    select.unshift(`${group.id} AS group_id, COALESCE(${group.label}, '—') AS group_label`);
    groupCols.push(group.expr);
  }
  const sql = `SELECT ${select.join(', ')} ${from} WHERE 1 = 1 ${where.sql} ${groupCols.length ? `GROUP BY ${groupCols.join(', ')}` : ''} ORDER BY ${granularity ? 'period ASC' : (groupKey ? 'quantity_total DESC' : 'NULL')}`;
  const [rows] = await pool.execute(sql, where.params);
  return rows;
}

function shapeRow(source, row) {
  return {
    source,
    period: row.period ?? null,
    groupId: row.group_id == null ? null : String(row.group_id),
    groupLabel: row.group_label ?? null,
    ...summarise([row]),
  };
}

// GET /api/production-reports/summary
router.get('/summary', async (req, res) => {
  const filters = withFilters(req, res);
  if (!filters) return;
  try {
    const data = {};
    for (const source of sourcesFor(filters)) {
      const rows = await aggregate(source, filters);
      data[source] = summarise(rows);
    }
    return res.json({ success: true, data });
  } catch (error) {
    console.error('Production summary failed:', error.message);
    return res.status(500).json({ success: false, message: 'Could not build the production summary.' });
  }
});

// GET /api/production-reports/timeseries?granularity=day|week|month
router.get('/timeseries', async (req, res) => {
  const filters = withFilters(req, res);
  if (!filters) return;
  const granularity = ['day', 'week', 'month'].includes(req.query.granularity) ? req.query.granularity : 'day';
  try {
    const series = [];
    for (const source of sourcesFor(filters)) {
      const rows = await aggregate(source, filters, null, granularity);
      series.push(...rows.map(row => shapeRow(source, row)));
    }
    series.sort((a, b) => String(a.period).localeCompare(String(b.period)) || a.source.localeCompare(b.source));
    return res.json({ success: true, data: { granularity, series } });
  } catch (error) {
    console.error('Production time series failed:', error.message);
    return res.status(500).json({ success: false, message: 'Could not build the production time series.' });
  }
});

// GET /api/production-reports/breakdown?group=workshop|line|product|reference|shift
router.get('/breakdown', async (req, res) => {
  const filters = withFilters(req, res);
  if (!filters) return;
  const group = ['workshop', 'line', 'product', 'reference', 'shift'].includes(req.query.group) ? req.query.group : 'workshop';
  try {
    const rows = [];
    for (const source of sourcesFor(filters)) {
      const aggregated = await aggregate(source, filters, group);
      rows.push(...aggregated.map(row => shapeRow(source, row)));
    }
    rows.sort((a, b) => b.quantity - a.quantity);
    return res.json({ success: true, data: { group, rows } });
  } catch (error) {
    console.error('Production breakdown failed:', error.message);
    return res.status(500).json({ success: false, message: 'Could not build the production breakdown.' });
  }
});

// GET /api/production-reports/rankings?group=line|product
router.get('/rankings', async (req, res) => {
  const filters = withFilters(req, res);
  if (!filters) return;
  const group = req.query.group === 'product' ? 'product' : 'line';
  try {
    const perSource = {};
    for (const source of sourcesFor(filters)) {
      const aggregated = await aggregate(source, filters, group);
      perSource[source] = aggregated
        .map(row => shapeRow(source, row))
        .sort((a, b) => b.quantity - a.quantity);
    }
    return res.json({ success: true, data: { group, perSource } });
  } catch (error) {
    console.error('Production rankings failed:', error.message);
    return res.status(500).json({ success: false, message: 'Could not build production rankings.' });
  }
});

// GET /api/production-reports/detail?source=new|legacy&page=1&pageSize=50
router.get('/detail', async (req, res) => {
  const filters = withFilters(req, res);
  if (!filters) return;
  const source = filters.source === 'legacy' ? 'legacy' : 'new';
  const page = positiveInt(req.query.page) ?? 1;
  const pageSize = Math.min(positiveInt(req.query.pageSize) ?? 50, 200);
  const offset = (page - 1) * pageSize;
  try {
    const where = whereClause(filters, source);
    let rows;
    let total;
    if (source === 'new') {
      const select = `pp.id, pp.workshop_id, w.name AS workshop_name, pp.line_id, pl.name AS line_name,
        pp.product_id, pp.product_code, wp.product_name, pp.reference_id, pr.reference_code,
        pp.quantity, pp.weight, pp.accepted_quantity, pp.rejected_quantity, pp.shift,
        ps.production_date, pp.created_at`;
      [rows] = await pool.execute(
        `SELECT ${select} ${NEW_FROM} WHERE 1 = 1 ${where.sql} ORDER BY ps.production_date DESC, pp.id DESC LIMIT ? OFFSET ?`,
        [...where.params, pageSize, offset]
      );
      [[total]] = await pool.execute(`SELECT COUNT(*) AS c ${NEW_FROM} WHERE 1 = 1 ${where.sql}`, where.params);
      rows = rows.map(row => ({
        source: 'new', id: String(row.id), date: row.production_date, shift: row.shift,
        workshopId: String(row.workshop_id), workshopName: row.workshop_name,
        lineId: row.line_id == null ? null : String(row.line_id), lineName: row.line_name,
        productId: String(row.product_id), product: `${row.product_code}${row.product_name ? ` — ${row.product_name}` : ''}`,
        referenceId: row.reference_id == null ? null : String(row.reference_id), referenceCode: row.reference_code,
        quantity: Number(row.quantity), weightKg: row.weight == null ? null : Number(row.weight),
        accepted: row.accepted_quantity == null ? null : Number(row.accepted_quantity),
        rejected: row.rejected_quantity == null ? null : Number(row.rejected_quantity),
        createdAt: row.created_at,
      }));
    } else {
      const select = `pr.id, pr.workshop_id, w.name AS workshop_name, pr.production_date, pr.shift,
        pr.product, pr.target_quantity, pr.produced_quantity, pr.accepted_quantity, pr.rejected_quantity, pr.created_at`;
      [rows] = await pool.execute(
        `SELECT ${select} ${LEGACY_FROM} WHERE 1 = 1 ${where.sql} ORDER BY pr.production_date DESC, pr.id DESC LIMIT ? OFFSET ?`,
        [...where.params, pageSize, offset]
      );
      [[total]] = await pool.execute(`SELECT COUNT(*) AS c ${LEGACY_FROM} WHERE 1 = 1 ${where.sql}`, where.params);
      rows = rows.map(row => ({
        source: 'legacy', id: String(row.id), date: row.production_date, shift: row.shift,
        workshopId: row.workshop_id == null ? null : String(row.workshop_id), workshopName: row.workshop_name ?? null,
        lineId: null, lineName: null, productId: null, product: row.product,
        referenceId: null, referenceCode: null, quantity: Number(row.produced_quantity),
        weightKg: null, target: Number(row.target_quantity),
        accepted: Number(row.accepted_quantity), rejected: Number(row.rejected_quantity),
        createdAt: row.created_at,
      }));
    }
    return res.json({ success: true, data: { rows, total: Number(total.c), page, pageSize } });
  } catch (error) {
    console.error('Production detail failed:', error.message);
    return res.status(500).json({ success: false, message: 'Could not load production details.' });
  }
});

module.exports = router;
