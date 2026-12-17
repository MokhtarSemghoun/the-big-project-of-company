const express = require('express');
const pool = require('../db');
const requireAuth = require('../middleware/auth');
const rateLimit = require('express-rate-limit');
const {
  positiveInt, scopeForRole, canWriteProduction, MANAGER_ROLES,
  hasFullAccess, canSeeWorkshop, resolveWorkshop, isLaouate, validatePieceInput,
  sameIdempotencyContext, validateLineSelection,
} = require('../services/productionAccess');

const router = express.Router();
router.use(requireAuth);

// Rate limiter for production entry creation: 60 requests per 15 minutes per IP.
const entryLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many production entries. Please slow down.',
  },
});
router.use('/pieces', entryLimiter);
router.use('/entries', entryLimiter);

const SHIFTS = ['day', 'evening', 'night'];
const PRODUCTION_MANAGER_ROLES = new Set(['admin', 'production_chief']);

// Role and workshop scope always come from the authenticated session and the
// users.workshop_id database column. Request body/query values are never used
// to decide authorization.
router.use(async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      'SELECT workshop_id FROM users WHERE id = ? LIMIT 1',
      [Number(req.user.sub)]
    );
    req.productionScope = scopeForRole(req.user.role, rows[0]?.workshop_id);
    if (!req.productionScope) return deny(res);
    // workshop_head keeps read-only access; only the write roles may mutate.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !canWriteProduction(req.user.role)) {
      return deny(res, 'This role has read-only production access.');
    }
    return next();
  } catch (error) {
    console.error('Production scope resolution failed:', error.message);
    return res.status(503).json({ success: false, message: 'Could not resolve production permissions.' });
  }
});

function deny(res, message = 'Production access is restricted to administrators, the production chief, production operators and assigned workshop heads.') {
  return res.status(403).json({ success: false, message });
}

function fail(res, status, message, code) {
  return res.status(status).json({ success: false, message, ...(code ? { code } : {}) });
}

function boundedText(value, maxLength) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) return undefined;
  return trimmed;
}

function optionalText(value, maxLength) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > maxLength ? undefined : (trimmed || null);
}

function isIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function activeFlag(value, fallback) {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  return parsed === 0 || parsed === 1 ? parsed : undefined;
}

function workshopFor(req, res, requested) {
  if (!hasFullAccess(req.productionScope)) { deny(res); return null; }
  const resolved = resolveWorkshop(req.productionScope, requested);
  if (resolved?.error === 'cross-workshop') {
    fail(res, 403, 'Access to another workshop is not allowed.', 'cross-workshop');
    return null;
  }
  if (resolved?.error) {
    fail(res, 400, 'A valid workshop_id is required.');
    return null;
  }
  return resolved.workshopId;
}

async function workshopExists(workshopId) {
  const [rows] = await pool.execute('SELECT id FROM workshops WHERE id = ? LIMIT 1', [workshopId]);
  return rows.length > 0;
}

async function workshopHasActiveLines(workshopId) {
  const [rows] = await pool.execute(
    'SELECT id FROM production_lines WHERE workshop_id = ? AND is_active = 1 LIMIT 1',
    [workshopId]
  );
  return rows.length > 0;
}

async function ownedRow(req, res, table, id, columns = '*') {
  if (!hasFullAccess(req.productionScope)) { deny(res); return null; }
  const [rows] = await pool.execute(`SELECT ${columns} FROM ${table} WHERE id = ? LIMIT 1`, [id]);
  if (!rows.length) { fail(res, 404, 'Record not found.', 'not-found'); return null; }
  if (!canSeeWorkshop(req.productionScope, rows[0].workshop_id)) {
    fail(res, 404, 'Record not found.', 'not-found');
    return null;
  }
  return rows[0];
}

// ---------------------------------------------------------------------------
// CATALOG
// ---------------------------------------------------------------------------

// GET /api/production/catalog
router.get('/catalog', async (req, res) => {
  try {
    if (!hasFullAccess(req.productionScope)) return deny(res);
    const workshopId = workshopFor(req, res, req.query.workshop_id);
    if (!workshopId) return;
    const params = [workshopId];
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const [lines] = await pool.execute(
      'SELECT id, workshop_id, code, name, position, is_active FROM production_lines WHERE workshop_id = ? ORDER BY position, code',
      params
    );
    const productFilters = ['workshop_id = ?'];
    const productParams = [workshopId];
    if (search) {
      productFilters.push('(LOWER(product_code) LIKE ? OR LOWER(COALESCE(product_name, \'\')) LIKE ? OR LOWER(COALESCE(product_type, \'\')) LIKE ?)');
      const term = `%${search.toLowerCase()}%`;
      productParams.push(term, term, term);
    }
    const [products] = await pool.execute(
      `SELECT id, workshop_id, product_code, product_name, product_type, is_active FROM workshop_products WHERE ${productFilters.join(' AND ')} ORDER BY product_code`,
      productParams
    );
    const [references] = await pool.execute(
      'SELECT pr.id, pr.product_id, pr.reference_code, pr.reference_name, pr.weight, pr.is_active FROM product_references pr JOIN workshop_products wp ON wp.id = pr.product_id WHERE wp.workshop_id = ? ORDER BY pr.reference_code',
      params
    );
    return res.json({ success: true, data: { lines, products, references } });
  } catch (error) {
    console.error('Failed to fetch production catalog:', error.message);
    return fail(res, 500, 'Could not retrieve the production catalog.');
  }
});

// GET /api/production/lines
router.get('/lines', async (req, res) => {
  try {
    const workshopId = workshopFor(req, res, req.query.workshop_id);
    if (!workshopId) return;
    const [rows] = await pool.execute(
      'SELECT id, workshop_id, code, name, position, is_active FROM production_lines WHERE workshop_id = ? ORDER BY position, code',
      [workshopId]
    );
    return res.json({ success: true, data: rows });
  } catch (error) {
    return fail(res, 500, 'Could not retrieve production lines.');
  }
});

// POST /api/production/lines
router.post('/lines', async (req, res) => {
  try {
    if (!MANAGER_ROLES.has(req.user.role)) {
      return deny(res, 'Only administrators and the production chief may define production lines.');
    }
    const workshopId = workshopFor(req, res, req.body?.workshop_id);
    if (!workshopId) return;
    const code = boundedText(req.body?.code, 20);
    const name = boundedText(req.body?.name, 100);
    if (!code || !name) return fail(res, 400, 'code and name are required.');
    const [duplicates] = await pool.execute(
      'SELECT id FROM production_lines WHERE workshop_id = ? AND code = ?',
      [workshopId, code]
    );
    if (duplicates.length) return fail(res, 409, 'A line with this code already exists.', 'duplicate-code');
    const [[position]] = await pool.execute(
      'SELECT COALESCE(MAX(position), 0) + 1 AS next_position FROM production_lines WHERE workshop_id = ?',
      [workshopId]
    );
    const [result] = await pool.execute(
      'INSERT INTO production_lines (workshop_id, code, name, position, is_active) VALUES (?, ?, ?, ?, 1)',
      [workshopId, code, name, Number(position.next_position)]
    );
    const [[line]] = await pool.execute(
      'SELECT id, workshop_id, code, name, position, is_active FROM production_lines WHERE id = ?',
      [result.insertId]
    );
    return res.status(201).json({ success: true, data: line });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') return fail(res, 409, 'A line with this code or position already exists.', 'duplicate-code');
    console.error('Failed to create production line:', error.message);
    return fail(res, 500, 'Could not create production line.');
  }
});

// PUT /api/production/lines/:id
router.put('/lines/:id', async (req, res) => {
  try {
    const id = positiveInt(req.params.id);
    if (!id) return fail(res, 400, 'Invalid line ID.');
    const line = await ownedRow(req, res, 'production_lines', id, 'id, workshop_id, code, name, is_active');
    if (!line) return;
    const code = req.body?.code === undefined ? undefined : boundedText(req.body.code, 20);
    const name = req.body?.name === undefined ? undefined : boundedText(req.body.name, 100);
    const active = activeFlag(req.body?.is_active, undefined);
    if ((req.body?.code !== undefined && !code) || (req.body?.name !== undefined && !name) || active === undefined) {
      return fail(res, 400, 'Invalid line fields.');
    }
    const fields = [];
    const values = [];
    if (code !== undefined) { fields.push('code = ?'); values.push(code); }
    if (name !== undefined) { fields.push('name = ?'); values.push(name); }
    if (active !== undefined) { fields.push('is_active = ?'); values.push(active); }
    if (!fields.length) return fail(res, 400, 'No fields to update.');
    values.push(id);
    await pool.execute(`UPDATE production_lines SET ${fields.join(', ')} WHERE id = ? AND workshop_id = ?`, [...values, line.workshop_id]);
    const [[updated]] = await pool.execute('SELECT id, workshop_id, code, name, position, is_active FROM production_lines WHERE id = ?', [id]);
    return res.json({ success: true, data: updated });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') return fail(res, 409, 'A line with this code already exists.', 'duplicate-code');
    console.error('Failed to update production line:', error.message);
    return fail(res, 500, 'Could not update production line.');
  }
});

// GET /api/production/lines/:id/products
router.get('/lines/:id/products', async (req, res) => {
  try {
    const id = positiveInt(req.params.id);
    if (!id) return fail(res, 400, 'Invalid line ID.');
    const line = await ownedRow(req, res, 'production_lines', id, 'id, workshop_id');
    if (!line) return;
    const [rows] = await pool.execute(
      'SELECT wp.id, wp.workshop_id, wp.product_code, wp.product_name, wp.product_type, wp.is_active FROM production_line_products plp JOIN workshop_products wp ON wp.id = plp.product_id WHERE plp.line_id = ? ORDER BY wp.product_code',
      [id]
    );
    return res.json({ success: true, data: rows });
  } catch (error) {
    return fail(res, 500, 'Could not retrieve line products.');
  }
});

// POST /api/production/lines/:id/products
router.post('/lines/:id/products', async (req, res) => {
  try {
    const id = positiveInt(req.params.id);
    const productId = positiveInt(req.body?.product_id);
    if (!id || !productId) return fail(res, 400, 'Invalid line or product ID.');
    const line = await ownedRow(req, res, 'production_lines', id, 'id, workshop_id');
    if (!line) return;
    const product = await ownedRow(req, res, 'workshop_products', productId, 'id, workshop_id, is_active');
    if (!product) return;
    if (Number(product.workshop_id) !== Number(line.workshop_id) || Number(product.is_active) !== 1) {
      return fail(res, 400, 'Product is not available on this line.', 'product-mismatch');
    }
    await pool.execute('INSERT IGNORE INTO production_line_products (line_id, product_id) VALUES (?, ?)', [id, productId]);
    return res.status(201).json({ success: true, data: { line_id: id, product_id: productId } });
  } catch (error) {
    console.error('Failed to link product to line:', error.message);
    return fail(res, 500, 'Could not link product to line.');
  }
});

// GET /api/production/workshop-products/:workshop_id
router.get('/workshop-products/:workshop_id', async (req, res) => {
  try {
    const workshopId = workshopFor(req, res, req.params.workshop_id);
    if (!workshopId) return;
    if (!(await workshopExists(workshopId))) return fail(res, 404, 'Workshop not found.');
    const [rows] = await pool.execute(
      'SELECT id, workshop_id, product_code, product_name, product_type, is_active FROM workshop_products WHERE workshop_id = ? ORDER BY product_code',
      [workshopId]
    );
    return res.json({ success: true, data: rows });
  } catch (error) {
    return fail(res, 500, 'Could not retrieve workshop products.');
  }
});

// POST /api/production/workshop-products
router.post('/workshop-products', async (req, res) => {
  let connection;
  try {
    const workshopId = workshopFor(req, res, req.body?.workshop_id);
    if (!workshopId) return;
    const code = boundedText(req.body?.product_code ?? req.body?.code, 50);
    const name = optionalText(req.body?.product_name ?? req.body?.name, 200);
    const type = optionalText(req.body?.product_type ?? req.body?.type, 100);
    if (!code) return fail(res, 400, 'product_code must be 1-50 characters.');
    if (name === undefined || type === undefined) return fail(res, 400, 'Invalid product fields.');
    if (!(await workshopExists(workshopId))) return fail(res, 404, 'Workshop not found.');

    let lineId = null;
    if (req.body?.line_id !== undefined) {
      lineId = positiveInt(req.body.line_id);
      if (!lineId) return fail(res, 400, 'line_id must be a positive integer.');
      const [lineRows] = await pool.execute(
        'SELECT id, workshop_id, is_active FROM production_lines WHERE id = ? LIMIT 1',
        [lineId]
      );
      if (!lineRows.length) return fail(res, 404, 'Production line not found.');
      if (Number(lineRows[0].workshop_id) !== workshopId) return fail(res, 400, 'Line does not belong to this workshop.');
      if (Number(lineRows[0].is_active) !== 1) return fail(res, 400, 'Production line is inactive.');
    } else {
      // line_id is required - must supply a valid authorized line
      return fail(res, 400, 'A production line is required for product creation.', 'line-required');
    }

    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [result] = await connection.execute(
      'INSERT INTO workshop_products (workshop_id, product_code, product_name, product_type, is_active, created_by_user_id) VALUES (?, ?, ?, ?, 1, ?)',
      [workshopId, code, name, type, Number(req.user.sub)]
    );

    await connection.execute(
      'INSERT IGNORE INTO production_line_products (line_id, product_id) VALUES (?, ?)',
      [lineId, result.insertId]
    );
    await connection.commit();

    return res.status(201).json({
      success: true,
      data: { id: result.insertId, workshop_id: workshopId, product_code: code, product_name: name, product_type: type, is_active: true, line_id: lineId },
    });
  } catch (error) {
    if (connection) { try { await connection.rollback(); } catch {} }
    if (error.code === 'ER_DUP_ENTRY') return fail(res, 409, 'A product with that code already exists.', 'duplicate-code');
    console.error('Failed to create workshop product:', error.message);
    return fail(res, 500, 'Could not create workshop product.');
  } finally {
    if (connection) connection.release();
  }
});

// PUT /api/production/workshop-products/:id
// Authorization uses the stored row, never req.body.workshop_id.
router.put('/workshop-products/:id', async (req, res) => {
  try {
    const productId = positiveInt(req.params.id);
    if (!productId) return fail(res, 400, 'Invalid product ID.');
    const [productRows] = await pool.execute(
      'SELECT id, workshop_id FROM workshop_products WHERE id = ? LIMIT 1',
      [productId]
    );
    if (!productRows.length) return fail(res, 404, 'Product not found.', 'not-found');
    const workshopId = productRows[0].workshop_id;
    if (!canSeeWorkshop(req.productionScope, workshopId)) return fail(res, 404, 'Product not found.', 'not-found');

    const body = req.body || {};
    const code = body.product_code === undefined ? undefined : boundedText(body.product_code, 50);
    const name = body.product_name === undefined ? undefined : optionalText(body.product_name, 200);
    const type = body.product_type === undefined ? undefined : optionalText(body.product_type, 100);
    const active = activeFlag(body.is_active, undefined);
    if ((body.product_code !== undefined && !code) || (body.product_name !== undefined && name === undefined)
      || (body.product_type !== undefined && type === undefined) || active === undefined) {
      return fail(res, 400, 'Invalid product fields.');
    }
    if (code !== undefined) {
      const [duplicates] = await pool.execute(
        'SELECT id FROM workshop_products WHERE workshop_id = ? AND product_code = ? AND id <> ?',
        [workshopId, code, productId]
      );
      if (duplicates.length) return fail(res, 409, 'Another product has that code.', 'duplicate-code');
    }
    const fields = [];
    const values = [];
    if (code !== undefined) { fields.push('product_code = ?'); values.push(code); }
    if (name !== undefined) { fields.push('product_name = ?'); values.push(name); }
    if (type !== undefined) { fields.push('product_type = ?'); values.push(type); }
    if (active !== undefined) { fields.push('is_active = ?'); values.push(active); }
    if (!fields.length) return fail(res, 400, 'No fields to update.');
    values.push(productId, workshopId);
    await pool.execute(`UPDATE workshop_products SET ${fields.join(', ')} WHERE id = ? AND workshop_id = ?`, values);
    const [[updated]] = await pool.execute(
      'SELECT id, workshop_id, product_code, product_name, product_type, is_active FROM workshop_products WHERE id = ?',
      [productId]
    );
    return res.json({ success: true, data: updated });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') return fail(res, 409, 'Another product has that code.', 'duplicate-code');
    console.error('Failed to update workshop product:', error.message);
    return fail(res, 500, 'Could not update workshop product.');
  }
});

// GET /api/production/references/:product_id
router.get('/references/:product_id', async (req, res) => {
  try {
    const productId = positiveInt(req.params.product_id);
    if (!productId) return fail(res, 400, 'Invalid product ID.');
    const product = await ownedRow(req, res, 'workshop_products', productId, 'id, workshop_id');
    if (!product) return;
    const [rows] = await pool.execute(
      'SELECT id, product_id, reference_code, reference_name, weight, is_active FROM product_references WHERE product_id = ? ORDER BY reference_code',
      [productId]
    );
    return res.json({ success: true, data: rows });
  } catch (error) {
    return fail(res, 500, 'Could not retrieve product references.');
  }
});

// POST /api/production/references
router.post('/references', async (req, res) => {
  try {
    const productId = positiveInt(req.body?.product_id);
    if (!productId) return fail(res, 400, 'product_id is required.');
    const product = await ownedRow(req, res, 'workshop_products', productId, 'id, workshop_id, is_active');
    if (!product) return;
    if (Number(product.is_active) !== 1) return fail(res, 400, 'Product is inactive.', 'inactive-product');
    const code = boundedText(req.body?.reference_code ?? req.body?.code, 50);
    const name = optionalText(req.body?.reference_name ?? req.body?.name, 150);
    if (!code || name === undefined) return fail(res, 400, 'reference_code and reference_name are required.');
    const weight = req.body?.weight === undefined || req.body?.weight === null || req.body?.weight === ''
      ? null : Number(req.body.weight);
    if (weight !== null && (!Number.isFinite(weight) || weight <= 0 || weight > 1_000_000)) {
      return fail(res, 400, 'weight must be positive.');
    }
    const [duplicates] = await pool.execute(
      'SELECT id FROM product_references WHERE product_id = ? AND reference_code = ?',
      [productId, code]
    );
    if (duplicates.length) return fail(res, 409, 'A reference with that code already exists.', 'duplicate-code');
    const [result] = await pool.execute(
      'INSERT INTO product_references (product_id, reference_code, reference_name, weight, is_active) VALUES (?, ?, ?, ?, 1)',
      [productId, code, name, weight]
    );
    const [[row]] = await pool.execute(
      'SELECT id, product_id, reference_code, reference_name, weight, is_active FROM product_references WHERE id = ?',
      [result.insertId]
    );
    return res.status(201).json({ success: true, data: row });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') return fail(res, 409, 'A reference with that code already exists.', 'duplicate-code');
    console.error('Failed to create product reference:', error.message);
    return fail(res, 500, 'Could not create product reference.');
  }
});

// PUT /api/production/references/:id
router.put('/references/:id', async (req, res) => {
  try {
    const id = positiveInt(req.params.id);
    if (!id) return fail(res, 400, 'Invalid reference ID.');
    const [rows] = await pool.execute(
      'SELECT pr.id, pr.product_id, pr.reference_code, pr.reference_name, pr.weight, pr.is_active, wp.workshop_id FROM product_references pr JOIN workshop_products wp ON wp.id = pr.product_id WHERE pr.id = ? LIMIT 1',
      [id]
    );
    if (!rows.length) return fail(res, 404, 'Reference not found.', 'not-found');
    const reference = rows[0];
    if (!canSeeWorkshop(req.productionScope, reference.workshop_id)) return fail(res, 404, 'Reference not found.', 'not-found');
    const body = req.body || {};
    const code = body.reference_code === undefined ? undefined : boundedText(body.reference_code, 50);
    const name = body.reference_name === undefined ? undefined : optionalText(body.reference_name, 150);
    const active = activeFlag(body.is_active, undefined);
    let weight;
    if (body.weight !== undefined) {
      weight = body.weight === null || body.weight === '' ? null : Number(body.weight);
      if (weight !== null && (!Number.isFinite(weight) || weight <= 0 || weight > 1_000_000)) {
        return fail(res, 400, 'weight must be positive.');
      }
    }
    if ((body.reference_code !== undefined && !code) || (body.reference_name !== undefined && name === undefined) || active === undefined) {
      return fail(res, 400, 'Invalid reference fields.');
    }
    if (code !== undefined) {
      const [duplicates] = await pool.execute(
        'SELECT id FROM product_references WHERE product_id = ? AND reference_code = ? AND id <> ?',
        [reference.product_id, code, id]
      );
      if (duplicates.length) return fail(res, 409, 'A reference with that code already exists.', 'duplicate-code');
    }
    const fields = [];
    const values = [];
    if (code !== undefined) { fields.push('reference_code = ?'); values.push(code); }
    if (name !== undefined) { fields.push('reference_name = ?'); values.push(name); }
    if (body.weight !== undefined) { fields.push('weight = ?'); values.push(weight); }
    if (active !== undefined) { fields.push('is_active = ?'); values.push(active); }
    if (!fields.length) return fail(res, 400, 'No fields to update.');
    values.push(id);
    await pool.execute(`UPDATE product_references SET ${fields.join(', ')} WHERE id = ?`, values);
    const [[updated]] = await pool.execute(
      'SELECT id, product_id, reference_code, reference_name, weight, is_active FROM product_references WHERE id = ?',
      [id]
    );
    return res.json({ success: true, data: updated });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') return fail(res, 409, 'A reference with that code already exists.', 'duplicate-code');
    console.error('Failed to update product reference:', error.message);
    return fail(res, 500, 'Could not update product reference.');
  }
});

// GET /api/production/machines?workshop_id=
router.get('/machines', async (req, res) => {
  try {
    const workshopId = workshopFor(req, res, req.query.workshop_id);
    if (!workshopId) return;
    const [rows] = await pool.execute(
      'SELECT id, code, name, workshop_id FROM machines WHERE workshop_id = ? ORDER BY code LIMIT 500',
      [workshopId]
    );
    return res.json({ success: true, data: rows });
  } catch (error) {
    return fail(res, 500, 'Could not retrieve machines.');
  }
});

// ---------------------------------------------------------------------------
// SESSIONS
// ---------------------------------------------------------------------------

// POST /api/production/sessions
router.post('/sessions', async (req, res) => {
  try {
    const workshopId = workshopFor(req, res, req.body?.workshop_id);
    if (!workshopId) return;
    const machineId = req.body?.machine_id === undefined || req.body?.machine_id === null || req.body?.machine_id === ''
      ? null : positiveInt(req.body.machine_id);
    const lineId = req.body?.line_id === undefined || req.body?.line_id === null || req.body?.line_id === ''
      ? null : positiveInt(req.body.line_id);
    const productionDate = req.body?.production_date;
    const initialShift = req.body?.initial_shift;
    if (machineId === null && req.body?.machine_id !== undefined && req.body?.machine_id !== null && req.body?.machine_id !== '') {
      return fail(res, 400, 'machine_id must be a positive integer.');
    }
    if (lineId === null && req.body?.line_id !== undefined && req.body?.line_id !== null && req.body?.line_id !== '') {
      return fail(res, 400, 'line_id must be a positive integer.');
    }
    if (!isIsoDate(productionDate)) return fail(res, 400, 'production_date must be a valid YYYY-MM-DD date.');
    if (!SHIFTS.includes(initialShift)) return fail(res, 400, 'initial_shift must be day, evening or night.');
    const hasLines = await workshopHasActiveLines(workshopId);
    const sessionLineError = validateLineSelection(workshopId, lineId, hasLines);
    if (sessionLineError) {
      return fail(res, 400,
        sessionLineError === 'line-required'
          ? 'A production line is required for this workshop.'
          : 'This workshop has no production lines.',
        sessionLineError);
    }
    if (!(await workshopExists(workshopId))) return fail(res, 404, 'Workshop not found.');

    if (machineId !== null) {
      const [machineRows] = await pool.execute('SELECT id, workshop_id FROM machines WHERE id = ? LIMIT 1', [machineId]);
      if (!machineRows.length) return fail(res, 404, 'Machine not found.');
      if (Number(machineRows[0].workshop_id) !== workshopId) return fail(res, 400, 'Machine does not belong to the workshop.', 'workshop-mismatch');
    }
    if (lineId !== null) {
      const [lineRows] = await pool.execute('SELECT id, workshop_id, is_active FROM production_lines WHERE id = ? LIMIT 1', [lineId]);
      if (!lineRows.length) return fail(res, 404, 'Line not found.');
      if (Number(lineRows[0].workshop_id) !== workshopId || Number(lineRows[0].is_active) !== 1) {
        return fail(res, 400, 'Line is not available in this workshop.', 'workshop-mismatch');
      }
    }

    const [result] = await pool.execute(
      'INSERT INTO production_sessions (workshop_id, machine_id, line_id, production_date, initial_shift, current_shift, created_by_user_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [workshopId, machineId, lineId, productionDate, initialShift, initialShift, Number(req.user.sub)]
    );
    const [[session]] = await pool.execute(
      'SELECT id, workshop_id, machine_id, line_id, production_date, initial_shift, current_shift, created_at FROM production_sessions WHERE id = ?',
      [result.insertId]
    );
    return res.status(201).json({ success: true, data: session });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') return fail(res, 409, 'A session already exists for this workshop, date, shift, line and machine.', 'duplicate-session');
    console.error('Failed to create production session:', error.message);
    return fail(res, 500, 'Could not create production session.');
  }
});

// GET /api/production/sessions/active
router.get('/sessions/active', async (req, res) => {
  try {
    const scope = req.productionScope;
    const params = [];
    let query = 'SELECT id, workshop_id, machine_id, line_id, production_date, initial_shift, current_shift, created_at FROM production_sessions WHERE 1 = 1';
    if (scope.kind === 'workshop') {
      query += ' AND workshop_id = ?';
      params.push(scope.workshopId);
    } else if (scope.kind === 'own') {
      query += ' AND created_by_user_id = ?';
      params.push(Number(req.user.sub));
    }
    query += ' ORDER BY created_at DESC LIMIT 1';
    const [rows] = await pool.execute(query, params);
    return res.json({ success: true, data: rows[0] ?? null });
  } catch (error) {
    return fail(res, 500, 'Could not retrieve the active session.');
  }
});

// GET /api/production/sessions/:id
router.get('/sessions/:id', async (req, res) => {
  try {
    const id = positiveInt(req.params.id);
    if (!id) return fail(res, 400, 'Invalid session ID.');
    const session = await ownedRow(req, res, 'production_sessions', id);
    if (!session) return;
    return res.json({ success: true, data: session });
  } catch (error) {
    return fail(res, 500, 'Could not retrieve the session.');
  }
});

// GET /api/production/sessions/:id/stats
router.get('/sessions/:id/stats', async (req, res) => {
  try {
    const id = positiveInt(req.params.id);
    if (!id) return fail(res, 400, 'Invalid session ID.');
    const [sessionRows] = await pool.execute(
      'SELECT id, workshop_id FROM production_sessions WHERE id = ? LIMIT 1',
      [id]
    );
    if (!sessionRows.length) return fail(res, 404, 'Session not found.', 'not-found');
    if (!canSeeWorkshop(req.productionScope, sessionRows[0].workshop_id)) return fail(res, 404, 'Session not found.', 'not-found');
    const [statsRows] = await pool.execute(
      `SELECT COUNT(*) AS total_pieces, SUM(quantity) AS total_quantity, SUM(weight) AS total_weight,
              SUM(accepted_quantity) AS accepted_quantity, SUM(rejected_quantity) AS rejected_quantity,
              product_code, product_type, shift
         FROM production_pieces WHERE production_session_id = ?
        GROUP BY product_code, product_type, shift ORDER BY product_code`,
      [id]
    );
    const productBreakdown = {};
    const shiftBreakdown = { day: { pieces: 0, weight: 0 }, evening: { pieces: 0, weight: 0 }, night: { pieces: 0, weight: 0 } };
    let totalPieces = 0;
    let totalWeight = 0;
    let totalQuantity = 0;
    statsRows.forEach((row) => {
      const pieces = Number(row.total_pieces || 0);
      const weight = Number(row.total_weight || 0);
      totalPieces += pieces;
      totalWeight += weight;
      totalQuantity += Number(row.total_quantity || 0);
      if (!productBreakdown[row.product_code]) productBreakdown[row.product_code] = { product_type: row.product_type, pieces: 0, weight: 0 };
      productBreakdown[row.product_code].pieces += pieces;
      productBreakdown[row.product_code].weight += weight;
      if (shiftBreakdown[row.shift]) {
        shiftBreakdown[row.shift].pieces += pieces;
        shiftBreakdown[row.shift].weight += weight;
      }
    });
    return res.json({
      success: true,
      data: {
        workshop_id: sessionRows[0].workshop_id,
        total_pieces: totalPieces,
        total_quantity: Number(totalQuantity.toFixed(3)),
        total_weight: Number(totalWeight.toFixed(3)),
        product_breakdown: productBreakdown,
        shift_breakdown: shiftBreakdown,
      },
    });
  } catch (error) {
    console.error('Failed to fetch production stats:', error.message);
    return fail(res, 500, 'Could not retrieve production statistics.');
  }
});

// PUT /api/production/sessions/:id/shift
router.put('/sessions/:id/shift', async (req, res) => {
  try {
    const id = positiveInt(req.params.id);
    if (!id) return fail(res, 400, 'Invalid session ID.');
    const newShift = req.body?.new_shift;
    if (!SHIFTS.includes(newShift)) return fail(res, 400, 'new_shift must be day, evening or night.');
    const session = await ownedRow(req, res, 'production_sessions', id, 'id, workshop_id');
    if (!session) return;
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute('SELECT id FROM production_sessions WHERE id = ? AND workshop_id = ? FOR UPDATE', [id, session.workshop_id]);
      await connection.execute('UPDATE production_sessions SET current_shift = ? WHERE id = ? AND workshop_id = ?', [newShift, id, session.workshop_id]);
      await connection.commit();
    } catch (error) {
      await connection.rollback().catch(() => {});
      throw error;
    } finally {
      connection.release();
    }
    return res.json({ success: true, data: { id, current_shift: newShift } });
  } catch (error) {
    console.error('Failed to change session shift:', error.message);
    return fail(res, 500, 'Could not change session shift.');
  }
});

// ---------------------------------------------------------------------------
// PRODUCTION REGISTRATION / HISTORY
// ---------------------------------------------------------------------------

async function loadPieceContext(connection, piece) {
  const [rows] = await connection.execute(
    'SELECT id, workshop_id, production_date, initial_shift FROM production_sessions WHERE id = ? LIMIT 1',
    [piece.production_session_id]
  );
  return rows[0] ?? null;
}

async function resolveSession(connection, context, userId) {
  const [rows] = await connection.execute(
    `SELECT id, machine_id, current_shift FROM production_sessions
      WHERE workshop_id = ? AND production_date = ? AND initial_shift = ?
        AND line_id <=> ? AND machine_id <=> ? LIMIT 1 FOR UPDATE`,
    [context.workshopId, context.productionDate, context.shift, context.lineId, context.machineId]
  );
  if (rows.length) {
    if (rows[0].current_shift !== context.shift) {
      return { error: 'shift', status: 409, message: 'The session shift differs from the requested shift.' };
    }
    return { session: rows[0] };
  }
  const [result] = await connection.execute(
    `INSERT INTO production_sessions
      (workshop_id, machine_id, line_id, production_date, initial_shift, current_shift, created_by_user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [context.workshopId, context.machineId, context.lineId, context.productionDate, context.shift, context.shift, userId]
  );
  return { session: { id: result.insertId, machine_id: context.machineId, current_shift: context.shift } };
}

async function recordPiece(req, res) {
  try {
    if (!hasFullAccess(req.productionScope)) return deny(res);
    const body = req.body || {};
    const workshopId = workshopFor(req, res, body.workshop_id);
    if (!workshopId) return;
    const productId = positiveInt(body.product_id);
    // Generate production date and shift server-side; never trust client-supplied dates.
    const productionDate = new Date().toISOString().slice(0, 10);
    const shift = body.shift;
    const idempotencyKey = typeof body.idempotency_key === 'string' ? body.idempotency_key.trim() : '';
    const lineId = positiveInt(body.line_id);
    const machineId = positiveInt(body.machine_id);
    const referenceId = null;

    if (!productId) return fail(res, 400, 'product_id is required.');
    if (body.line_id && !positiveInt(body.line_id)) return fail(res, 400, 'line_id must be a positive integer.');
    if (body.machine_id && !positiveInt(body.machine_id)) return fail(res, 400, 'machine_id must be a positive integer.');
    if (!SHIFTS.includes(shift)) return fail(res, 400, 'shift must be day, evening or night.');
    if (!idempotencyKey || idempotencyKey.length > 100) return fail(res, 400, 'idempotency_key is required (max 100 characters).')

    const [productRows] = await pool.execute(
      'SELECT id, workshop_id, is_active, product_code, product_type FROM workshop_products WHERE id = ? LIMIT 1',
      [productId]
    );
    if (!productRows.length) return fail(res, 404, 'Product not found.', 'not-found');
    const product = productRows[0];
    if (Number(product.workshop_id) !== workshopId) return fail(res, 404, 'Product not found.', 'not-found');
    if (Number(product.is_active) !== 1) return fail(res, 400, 'Product is inactive.', 'inactive-product');

    const lineError = validateLineSelection(workshopId, lineId);
    if (lineError) {
      return fail(res, 400,
        lineError === 'line-required'
          ? 'A production line is required in workshop 8 (LAOUATE).'
          : 'Production lines are only allowed in workshop 8 (LAOUATE).',
        lineError);
    }
    if (lineId) {
      const [lineRows] = await pool.execute(
        'SELECT id, workshop_id, is_active FROM production_lines WHERE id = ? LIMIT 1',
        [lineId]
      );
      if (!lineRows.length) return fail(res, 404, 'Line not found.', 'not-found');
      if (Number(lineRows[0].workshop_id) !== workshopId || Number(lineRows[0].is_active) !== 1) {
        return fail(res, 400, 'Line is not available in this workshop.', 'workshop-mismatch');
      }
    }
    if (machineId) {
      const [machineRows] = await pool.execute('SELECT id, workshop_id FROM machines WHERE id = ? LIMIT 1', [machineId]);
      if (!machineRows.length) return fail(res, 404, 'Machine not found.', 'not-found');
      if (Number(machineRows[0].workshop_id) !== workshopId) return fail(res, 400, 'Machine does not belong to the workshop.', 'workshop-mismatch');
    }

    const checked = validatePieceInput({
      quantity: body.quantity,
      weightKg: body.weightKg ?? body.weight,
      target_quantity: body.targetQuantity ?? body.target_quantity,
      accepted_quantity: body.acceptedQuantity ?? body.accepted_quantity,
      rejected_quantity: body.rejectedQuantity ?? body.rejected_quantity,
    });
    if (checked.error) return fail(res, 400, `Invalid production input: ${checked.error}.`, checked.error);

    const recordedShift = shift;
    const productCode = product.product_code;
    const productType = product.product_type;
    const clientRecordedAt = typeof body.recorded_at === 'string' && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/.test(body.recorded_at)
      ? body.recorded_at.replace('T', ' ')
      : null;
    const context = { workshopId, productId, lineId, referenceId, machineId, productionDate, shift };

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      const [duplicates] = await connection.execute(
        'SELECT * FROM production_pieces WHERE idempotency_key = ? LIMIT 1 FOR UPDATE',
        [idempotencyKey]
      );
      if (duplicates.length) {
        const previous = duplicates[0];
        const previousSession = await loadPieceContext(connection, previous);
        const sameContext = previousSession
          && Number(previousSession.workshop_id) === workshopId
          && previousSession.production_date === productionDate
          && previousSession.initial_shift === shift
          && sameIdempotencyContext(previous, { ...context, sessionId: Number(previous.production_session_id) });
        await connection.commit();
        if (!sameContext) return fail(res, 409, 'This idempotency key was already used for another production record.', 'idempotency-conflict');
        return res.json({ success: true, data: { ...(await selectPiece(previous.id)), duplicate: true } });
      }

      const resolved = await resolveSession(connection, context, Number(req.user.sub));
      if (resolved.error) {
        await connection.rollback();
        return fail(res, resolved.status, resolved.message, resolved.error);
      }
      const session = resolved.session;
      const [result] = await connection.execute(
        `INSERT INTO production_pieces
          (production_session_id, workshop_id, machine_id, product_id, product_code, product_type,
           shift, weight, quantity, reference_id, line_id, target_quantity, accepted_quantity,
           rejected_quantity, notes, recorded_at, created_at, idempotency_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [session.id, workshopId, session.machine_id, productId, productCode, productType, recordedShift,
          checked.weight, checked.quantity, referenceId, lineId, checked.target, checked.accepted,
          checked.rejected, typeof body.note === 'string' ? body.note.trim() : null,
          clientRecordedAt, clientRecordedAt ?? new Date().toISOString().replace('T', ' ').slice(0, 19),
          idempotencyKey]
      );

      // Audit trail entry for the production piece.
      await connection.execute(
        'INSERT INTO audit_trail (table_name, record_id, action, actor_id, old_data, new_data) VALUES (?, ?, ?, ?, NULL, ?)',
        ['production_pieces', String(result.insertId), 'INSERT', Number(req.user.sub),
          JSON.stringify({
            event: 'CREATE', role: req.user?.role || null,
            workshop_id: workshopId, product_id: productId, quantity: checked.quantity,
            shift: recordedShift, recorded_at: clientRecordedAt
          })]
      );

      await connection.commit();
      return res.status(201).json({
        success: true,
        data: { ...(await selectPiece(result.insertId)), duplicate: false },
      });
    } catch (error) {
      await connection.rollback().catch(() => {});
      if (error.code === 'ER_DUP_ENTRY') {
        const [rows] = await pool.execute('SELECT * FROM production_pieces WHERE idempotency_key = ? LIMIT 1', [idempotencyKey]);
        if (!rows.length) return fail(res, 409, 'This record conflicts with an existing production entry.', 'idempotency-conflict');
        const previous = rows[0];
        const previousSession = await loadPieceContext(pool, previous);
        const sameContext = previousSession
          && Number(previousSession.workshop_id) === workshopId
          && previousSession.production_date === productionDate
          && previousSession.initial_shift === shift
          && sameIdempotencyContext(previous, { ...context, sessionId: Number(previous.production_session_id) });
        if (!sameContext) return fail(res, 409, 'This idempotency key was already used for another production record.', 'idempotency-conflict');
        return res.json({ success: true, data: { ...(await selectPiece(previous.id)), duplicate: true } });
      }
      if (error.code === 'ER_NO_REFERENCED_ROW_2') return fail(res, 400, 'A referenced catalogue record is unavailable.', 'reference-mismatch');
      console.error('Failed to record production piece:', error.message);
      return fail(res, 500, 'Could not record production.');
    } finally {
      connection.release();
    }
  } catch (error) {
    console.error('Production registration failed:', error.message);
    return fail(res, 500, 'Could not record production.');
  }
}

// POST /api/production/pieces and POST /api/production/entries
router.post('/pieces', recordPiece);
router.post('/entries', recordPiece);

async function selectPiece(pieceId) {
  const [rows] = await pool.execute(`${ENTRY_SELECT} WHERE pp.id = ? LIMIT 1`, [pieceId]);
  return rows[0] ? mapEntry(rows[0]) : null;
}

function mapEntry(row) {
  const recordedAt = row.recorded_at ?? row.created_at;
  return {
    id: String(row.id),
    workshopId: String(row.workshop_id),
    workshopName: row.workshop_name ?? '',
    lineId: row.line_id == null ? null : String(row.line_id),
    lineName: row.line_name ?? null,
    productId: String(row.product_id),
    productName: `${row.product_code}${row.product_name ? ` — ${row.product_name}` : ''}`,
    referenceId: row.reference_id == null ? null : String(row.reference_id),
    referenceCode: row.reference_code ?? null,
    quantity: Number(row.quantity),
    weightKg: row.weight == null ? null : Number(row.weight),
    targetQuantity: row.target_quantity == null ? null : Number(row.target_quantity),
    acceptedQuantity: row.accepted_quantity == null ? null : Number(row.accepted_quantity),
    rejectedQuantity: row.rejected_quantity == null ? null : Number(row.rejected_quantity),
    shift: row.shift,
    productionDate: row.production_date,
    note: row.notes ?? '',
    recordedAt: recordedAt ? new Date(recordedAt).toISOString() : new Date().toISOString(),
  };
}

const ENTRY_SELECT = `SELECT pp.id, pp.production_session_id, pp.workshop_id, pp.machine_id, pp.product_id,
  pp.product_code, pp.product_type, pp.reference_id, pp.line_id, pp.shift, pp.weight, pp.quantity,
  pp.target_quantity, pp.accepted_quantity, pp.rejected_quantity, pp.notes, pp.recorded_at, pp.created_at,
  ps.production_date, pl.name AS line_name, pr.reference_code,
  wp.product_name, w.name AS workshop_name
  FROM production_pieces pp
  JOIN production_sessions ps ON ps.id = pp.production_session_id
  JOIN workshop_products wp ON wp.id = pp.product_id
  JOIN workshops w ON w.id = pp.workshop_id
  LEFT JOIN production_lines pl ON pl.id = pp.line_id
  LEFT JOIN product_references pr ON pr.id = pp.reference_id`;

// GET /api/production/entries (history, search and filters)
router.get('/entries', async (req, res) => {
  try {
    if (!hasFullAccess(req.productionScope)) return deny(res);
    const filters = ['1 = 1'];
    const params = [];
    if (req.productionScope.kind === 'workshop') {
      filters.push('pp.workshop_id = ?');
      params.push(req.productionScope.workshopId);
    } else if (req.query.workshop_id !== undefined) {
      const workshopId = positiveInt(req.query.workshop_id);
      if (!workshopId) return fail(res, 400, 'Invalid workshop_id.');
      filters.push('pp.workshop_id = ?');
      params.push(workshopId);
    }
    for (const [key, column] of [['line_id', 'pp.line_id'], ['product_id', 'pp.product_id'], ['reference_id', 'pp.reference_id']]) {
      if (req.query[key] !== undefined) {
        const value = positiveInt(req.query[key]);
        if (!value) return fail(res, 400, `Invalid ${key}.`);
        filters.push(`${column} = ?`);
        params.push(value);
      }
    }
    if (req.query.shift !== undefined) {
      if (!SHIFTS.includes(req.query.shift)) return fail(res, 400, 'Invalid shift.');
      filters.push('pp.shift = ?');
      params.push(req.query.shift);
    }
    if (req.query.date_from !== undefined) {
      if (!isIsoDate(req.query.date_from)) return fail(res, 400, 'Invalid date_from.');
      filters.push('ps.production_date >= ?');
      params.push(req.query.date_from);
    }
    if (req.query.date_to !== undefined) {
      if (!isIsoDate(req.query.date_to)) return fail(res, 400, 'Invalid date_to.');
      filters.push('ps.production_date <= ?');
      params.push(req.query.date_to);
    }
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      filters.push('(LOWER(CONCAT_WS(" ", pp.product_code, pr.reference_code, pl.name, w.name)) LIKE ?)');
      params.push(`%${req.query.search.trim().toLowerCase()}%`);
    }
    const limit = req.query.limit === undefined ? 200 : positiveInt(req.query.limit);
    if (!limit || limit > 500) return fail(res, 400, 'limit must be between 1 and 500.');
    const [rows] = await pool.execute(
      `${ENTRY_SELECT} WHERE ${filters.join(' AND ')} ORDER BY pp.created_at DESC, pp.id DESC LIMIT ?`,
      [...params, limit]
    );
    return res.json({ success: true, data: rows.map(mapEntry) });
  } catch (error) {
    console.error('Failed to fetch production history:', error.message);
    return fail(res, 500, 'Could not retrieve production history.');
  }
});

// GET /api/production/entries/:id
router.get('/entries/:id', async (req, res) => {
  try {
    if (!hasFullAccess(req.productionScope)) return deny(res);
    const id = positiveInt(req.params.id);
    if (!id) return fail(res, 400, 'Invalid entry ID.');
    const [rows] = await pool.execute(`${ENTRY_SELECT} WHERE pp.id = ? LIMIT 1`, [id]);
    if (!rows.length) return fail(res, 404, 'Production entry not found.', 'not-found');
    if (!canSeeWorkshop(req.productionScope, rows[0].workshop_id)) return fail(res, 404, 'Production entry not found.', 'not-found');
    return res.json({ success: true, data: mapEntry(rows[0]) });
  } catch (error) {
    return fail(res, 500, 'Could not retrieve the production entry.');
  }
});

module.exports = router;
