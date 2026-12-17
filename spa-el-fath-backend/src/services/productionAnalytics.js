// Pure helpers for production reports. Keeping aggregation/filter decisions
// here makes them testable without writing any data to the production database.

const { scopeForRole } = require('./productionAccess');

function reportsScope(role, storedWorkshopId) {
  // Maintenance workers keep their pre-existing read of their own session only;
  // no report permission is granted to them.
  if (role === 'maintenance_worker') return null;
  return scopeForRole(role, storedWorkshopId);
}

function isIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function positiveInt(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseFilters(query = {}, scope) {
  const filters = { dateFrom: null, dateTo: null, workshopId: null, lineId: null, productId: null, referenceId: null, source: 'new' };
  if (query.date_from !== undefined) {
    if (!isIsoDate(query.date_from)) return { error: 'date_from' };
    filters.dateFrom = query.date_from;
  }
  if (query.date_to !== undefined) {
    if (!isIsoDate(query.date_to)) return { error: 'date_to' };
    filters.dateTo = query.date_to;
  }
  if (filters.dateFrom && filters.dateTo && filters.dateFrom > filters.dateTo) return { error: 'date-range' };
  if (scope.kind === 'workshop') {
    filters.workshopId = scope.workshopId;
    if (query.workshop_id !== undefined && query.workshop_id !== 'all' && query.workshop_id !== ''
      && positiveInt(query.workshop_id) !== scope.workshopId) {
      return { error: 'workshop_id' };
    }
  } else if (query.workshop_id !== undefined && query.workshop_id !== 'all' && query.workshop_id !== '') {
    const value = positiveInt(query.workshop_id);
    if (!value) return { error: 'workshop_id' };
    filters.workshopId = value;
  }
  for (const [key, target] of [['line_id', 'lineId'], ['product_id', 'productId'], ['reference_id', 'referenceId']]) {
    if (query[key] !== undefined && query[key] !== 'all' && query[key] !== '') {
      const value = positiveInt(query[key]);
      if (!value) return { error: key };
      filters[target] = value;
    }
  }
  if (query.source !== undefined) {
    if (!['new', 'legacy', 'all'].includes(query.source)) return { error: 'source' };
    filters.source = query.source;
  }
  return { filters };
}

// Builds a parameterized WHERE clause. Only whitelisted columns are used.
function whereClause(filters, source) {
  const clauses = [];
  const params = [];
  if (filters.workshopId !== null) {
    clauses.push(source === 'new' ? 'pp.workshop_id = ?' : 'pr.workshop_id = ?');
    params.push(filters.workshopId);
  }
  if (source === 'new') {
    if (filters.lineId !== null) { clauses.push('pp.line_id = ?'); params.push(filters.lineId); }
    if (filters.productId !== null) { clauses.push('pp.product_id = ?'); params.push(filters.productId); }
    if (filters.referenceId !== null) { clauses.push('pp.reference_id = ?'); params.push(filters.referenceId); }
    if (filters.dateFrom) { clauses.push('ps.production_date >= ?'); params.push(filters.dateFrom); }
    if (filters.dateTo) { clauses.push('ps.production_date <= ?'); params.push(filters.dateTo); }
  } else {
    if (filters.dateFrom) { clauses.push('pr.production_date >= ?'); params.push(filters.dateFrom); }
    if (filters.dateTo) { clauses.push('pr.production_date <= ?'); params.push(filters.dateTo); }
    // Legacy rows have no line/reference catalog and no product id. If a caller
    // filters on those dimensions the only correct answer is an empty result,
    // never the unfiltered legacy total.
    if (filters.lineId !== null || filters.productId !== null || filters.referenceId !== null) {
      clauses.push('1 = 0');
    }
  }
  return { sql: clauses.length ? ` AND ${clauses.join(' AND ')}` : '', params };
}

function sourcesFor(filters) {
  return filters.source === 'all' ? ['legacy', 'new'] : [filters.source];
}

function round(value) {
  return value == null ? null : Number(Number(value).toFixed(3));
}

// Summarises already-aggregated rows. NULL is never treated as zero when the
// underlying field was not collected at all (legacy has no weight column).
function summarise(rows = []) {
  const sum = (key) => rows.reduce((total, row) => total + Number(row[key] ?? 0), 0);
  const hasWeight = rows.some(row => row.weight_total != null && Number(row.weight_total) > 0);
  const accepted = sum('accepted_total');
  const rejected = sum('rejected_total');
  const hasQuality = rows.some(row => row.quality_rows != null && Number(row.quality_rows) > 0);
  const qualityDenominator = accepted + rejected;
  return {
    records: sum('record_count'),
    quantity: round(sum('quantity_total')),
    weightKg: hasWeight ? round(sum('weight_total')) : null,
    accepted: hasQuality ? round(accepted) : null,
    rejected: hasQuality ? round(rejected) : null,
    qualityPercent: hasQuality && qualityDenominator > 0 ? round((accepted / qualityDenominator) * 100) : null,
  };
}

module.exports = {
  reportsScope,
  parseFilters,
  whereClause,
  sourcesFor,
  summarise,
  isIsoDate,
  positiveInt,
};
