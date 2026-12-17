// P6 API tests against an in-memory fake pool.
// IMPORTANT: no MySQL connection and no production data is used here. The
// express router, authorization and transaction flow are exercised for real;
// only the database driver is replaced. MySQL verification lives in
// production-mysql-readonly.test.js and is read-only.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const dbPath = require.resolve(path.join(root, 'src', 'db.js'));
const authPath = require.resolve(path.join(root, 'src', 'middleware', 'auth.js'));

function freshState() {
  return {
    users: {
      1: { id: 1, workshop_id: null, role: 'admin' },
      5: { id: 5, workshop_id: null, role: 'production_chief' },
      8: { id: 8, workshop_id: null, role: 'workshop_head' },
      9: { id: 9, workshop_id: null, role: 'maintenance_worker' },
    },
    products: [{ id: 101, workshop_id: 8, product_code: 'A', product_name: 'Product A', product_type: 'std', is_active: 1 }],
    refs: [{ id: 201, product_id: 101, reference_code: 'A-R1', reference_name: 'Ref A1', weight: 1.5, is_active: 1 }],
    lines: [{ id: 301, workshop_id: 8, code: 'L1', name: 'Line 1', position: 1, is_active: 1 }],
    machines: [{ id: 401, workshop_id: 8, code: 'M1', name: 'Machine 1' }],
    sessions: [],
    pieces: [],
    legacy: [{ id: 901, production_date: '2026-11-15', shift: 'day', product: 'OLD-1', workshop_id: null, target_quantity: 2, produced_quantity: 2, accepted_quantity: 2, rejected_quantity: 0 }],
    sequence: 1000,
  };
}

const nextId = state => ++state.sequence;

function minuteAgo() { return new Date(Date.now() - 60_000).toISOString(); }

function makePool(state) {
  const asRows = rows => [rows, []];

  async function execute(sql, params = []) {
    const q = String(sql).replace(/\s+/g, ' ').trim();

    if (/^SELECT workshop_id FROM users WHERE id = \?/i.test(q)) {
      const user = state.users[params[0]];
      return asRows(user ? [{ workshop_id: user.workshop_id }] : []);
    }
    if (/^SELECT id FROM workshops WHERE id = \?/i.test(q)) {
      return asRows([8, 9].includes(Number(params[0])) ? [{ id: Number(params[0]) }] : []);
    }
    if (/FROM workshop_products WHERE id = \?/i.test(q)) {
      const row = state.products.find(p => p.id === Number(params[0]));
      return asRows(row ? [row] : []);
    }
    if (/FROM product_references WHERE id = \?/i.test(q)) {
      const row = state.refs.find(r => r.id === Number(params[0]));
      return asRows(row ? [row] : []);
    }
    if (/FROM production_lines WHERE id = \?/i.test(q)) {
      const row = state.lines.find(l => l.id === Number(params[0]));
      return asRows(row ? [row] : []);
    }
    if (/FROM machines WHERE id = \?/i.test(q)) {
      const row = state.machines.find(m => m.id === Number(params[0]));
      return asRows(row ? [row] : []);
    }
    if (/FROM production_pieces WHERE idempotency_key = \?/i.test(q)) {
      return asRows(state.pieces.filter(p => p.idempotency_key === params[0]));
    }
    if (/FROM production_sessions WHERE id = \? LIMIT 1/i.test(q)) {
      const row = state.sessions.find(s => s.id === Number(params[0]));
      return asRows(row ? [row] : []);
    }
    if (/FROM production_sessions[\s\S]*LIMIT 1 FOR UPDATE/i.test(q)) {
      const [workshopId, productionDate, initialShift, lineId, machineId] = params;
      const row = state.sessions.find(s => Number(s.workshop_id) === Number(workshopId)
        && s.production_date === productionDate && s.initial_shift === initialShift
        && (s.line_id ?? 0) === (lineId ?? 0) && (s.machine_id ?? 0) === (machineId ?? 0));
      return asRows(row ? [{ id: row.id, machine_id: row.machine_id, current_shift: row.current_shift }] : []);
    }
    if (/^INSERT INTO production_sessions/i.test(q)) {
      const [workshopId, machineId, lineId, productionDate, initialShift, currentShift, createdBy] = params;
      const row = {
        id: nextId(state), workshop_id: workshopId, machine_id: machineId, line_id: lineId,
        production_date: productionDate, initial_shift: initialShift, current_shift: currentShift,
        created_by_user_id: createdBy, created_at: minuteAgo(),
      };
      state.sessions.push(row);
      return [{ insertId: row.id }, []];
    }
    if (/^INSERT INTO production_pieces/i.test(q)) {
      const [sessionId, workshopId, machineId, productId, productCode, productType, shift,
        weight, quantity, referenceId, lineId, target, accepted, rejected, idempotencyKey] = params;
      if (state.pieces.some(p => p.idempotency_key === idempotencyKey)) {
        const error = new Error('Duplicate entry');
        error.code = 'ER_DUP_ENTRY';
        throw error;
      }
      const row = {
        id: nextId(state), production_session_id: sessionId, workshop_id: workshopId,
        machine_id: machineId, product_id: productId, product_code: productCode,
        product_type: productType, shift, weight, quantity, reference_id: referenceId,
        line_id: lineId, target_quantity: target, accepted_quantity: accepted,
        rejected_quantity: rejected, idempotency_key: idempotencyKey, created_at: minuteAgo(),
      };
      state.pieces.push(row);
      return [{ insertId: row.id }, []];
    }
    if (/FROM production_pieces WHERE id = \? LIMIT 1/i.test(q)) {
      const row = state.pieces.find(p => p.id === Number(params[0]));
      return asRows(row ? [row] : []);
    }
    if (/^SELECT COUNT\(\*\) AS c /i.test(q)) {
      const total = /FROM production_records/i.test(q) ? state.legacy.length : state.pieces.length;
      return asRows([{ c: total }]);
    }
    if (/FROM production_pieces pp/i.test(q) && !/COUNT\(\*\) AS record_count/i.test(q)) {
      const idIndex = q.indexOf('pp.id = ?') > -1 ? q.indexOf('pp.id = ?') : -1;
      let rows = state.pieces;
      if (idIndex > -1) {
        const id = Number(params[params.length - 1]);
        rows = rows.filter(p => p.id === id);
      }
      return asRows(rows.map(p => {
        const session = state.sessions.find(s => s.id === p.production_session_id);
        const line = state.lines.find(l => l.id === p.line_id);
        const ref = state.refs.find(r => r.id === p.reference_id);
        const product = state.products.find(x => x.id === p.product_id);
        return {
          id: p.id, production_session_id: p.production_session_id, workshop_id: p.workshop_id,
          machine_id: p.machine_id, product_id: p.product_id, product_code: p.product_code,
          product_name: product?.product_name ?? null, reference_id: p.reference_id,
          reference_code: ref?.reference_code ?? null, line_id: p.line_id, line_name: line?.name ?? null,
          shift: p.shift, weight: p.weight, quantity: p.quantity,
          target_quantity: p.target_quantity, accepted_quantity: p.accepted_quantity,
          rejected_quantity: p.rejected_quantity, created_at: p.created_at,
          production_date: session?.production_date ?? null, workshop_name: 'Atelier',
        };
      }));
    }
    if (/COUNT\(\*\) AS record_count/i.test(q)) {
      const legacy = /FROM production_records/i.test(q);
      const groupId = /AS group_id/i.test(q);
      const period = /AS period/i.test(q);
      const sourceRows = legacy
        ? state.legacy.map(r => ({ ...r, source: 'legacy', quantity: Number(r.produced_quantity), weight: null }))
        : state.pieces.map(p => ({ ...p, source: 'new', quantity: Number(p.quantity) }));
      const dateFrom = params.find(v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && v >= '2020-01-01');
      let filtered = sourceRows;
      if (legacy && /\b1 = 0\b/.test(q)) filtered = [];
      if (dateFrom) filtered = filtered.filter(r => r.production_date >= dateFrom);
      const keyFn = row => groupId
        ? (legacy ? row.product : String(row.line_id ?? row.product_id ?? row.reference_id ?? 'none'))
        : (period ? String(row.production_date).slice(0, 7) : 'all');
      const grouped = new Map();
      for (const row of filtered) {
        const key = keyFn(row);
        const acc = grouped.get(key) ?? {
          record_count: 0, quantity_total: 0, weight_total: null,
          accepted_total: 0, rejected_total: 0, quality_rows: 0, source: row.source, key,
        };
        acc.record_count += 1;
        acc.quantity_total += row.quantity;
        if (row.weight != null) acc.weight_total = (acc.weight_total ?? 0) + Number(row.weight);
        if (row.accepted_quantity != null && row.rejected_quantity != null) {
          acc.accepted_total += Number(row.accepted_quantity);
          acc.rejected_total += Number(row.rejected_quantity);
          acc.quality_rows += 1;
        }
        grouped.set(key, acc);
      }
      return asRows([...grouped.values()].map(acc => ({
        record_count: acc.record_count, quantity_total: acc.quantity_total,
        weight_total: acc.weight_total, accepted_total: acc.accepted_total,
        rejected_total: acc.rejected_total, quality_rows: acc.quality_rows,
        group_id: groupId ? acc.key : null, group_label: groupId ? acc.key : null,
        period: period ? acc.key : null,
      })));
    }
    if (/^SELECT pp\.id, pp\.workshop_id/i.test(q) || /^SELECT pr\.id, pr\.workshop_id/i.test(q)) {
      const legacy = /^SELECT pr\./i.test(q);
      return asRows((legacy ? state.legacy : state.pieces).map(r => ({
        id: r.id, workshop_id: r.workshop_id, production_date: r.production_date,
        shift: r.shift, product: r.product ?? r.product_code, workshop_name: 'Atelier',
        line_name: null, reference_code: null, product_name: null,
        quantity: r.quantity ?? Number(r.produced_quantity), weight: r.weight ?? null,
        accepted_quantity: r.accepted_quantity, rejected_quantity: r.rejected_quantity,
        target_quantity: r.target_quantity, created_at: r.created_at,
      })));
    }
    if (/^SELECT id, workshop_id FROM production_sessions WHERE id = \? LIMIT 1/i.test(q)) {
      const row = state.sessions.find(s => s.id === Number(params[0]));
      return asRows(row ? [{ id: row.id, workshop_id: row.workshop_id }] : []);
    }
    if (/FROM production_pieces\s+WHERE production_session_id = \?/i.test(q)) {
      return asRows(state.pieces.filter(p => p.production_session_id === Number(params[0])));
    }
    if (/ORDER BY created_at DESC LIMIT 1/i.test(q)) {
      return asRows(state.sessions.slice(-1));
    }
    return asRows([]);
  }

  return {
    execute,
    async getConnection() {
      return {
        execute,
        async beginTransaction() {},
        async commit() {},
        async rollback() {},
        async release() {},
      };
    },
  };
}

function installStubs(state) {
  const fakePool = makePool(state);
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fakePool };
  require.cache[authPath] = {
    id: authPath,
    filename: authPath,
    loaded: true,
    exports: (req, res, next) => {
      const role = req.headers['x-test-role'];
      const sub = req.headers['x-test-user'];
      if (!role || !sub) return res.status(401).json({ success: false, message: 'Authentication required.' });
      req.user = { sub: String(sub), role, roleId: 0 };
      return next();
    },
  };
  delete require.cache[require.resolve(path.join(root, 'src', 'routes', 'production.js'))];
  delete require.cache[require.resolve(path.join(root, 'src', 'routes', 'productionReports.js'))];
  const productionRouter = require(path.join(root, 'src', 'routes', 'production.js'));
  const reportsRouter = require(path.join(root, 'src', 'routes', 'productionReports.js'));
  const app = express();
  app.use(express.json());
  app.use('/api/production', productionRouter);
  app.use('/api/production-reports', reportsRouter);
  return app;
}

async function withApp(state, fn) {
  const app = installStubs(state);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    return await fn(async (method, url, user, role, body) => {
      const response = await fetch(`${base}${url}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'x-test-user': String(user),
          'x-test-role': role,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, body: await response.json().catch(() => ({})) };
    });
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

const admin = (call, method, url, body) => call(method, url, 1, 'admin', body);
const chief = (call, method, url, body) => call(method, url, 5, 'production_chief', body);
const head = (call, method, url, body) => call(method, url, 8, 'workshop_head', body);
const worker = (call, method, url, body) => call(method, url, 9, 'maintenance_worker', body);

const entryBody = (overrides = {}) => ({
  workshop_id: 8, product_id: 101, line_id: 301, reference_id: 201,
  quantity: 2, weight: 1.5, target_quantity: 3, accepted_quantity: 2, rejected_quantity: 0,
  shift: 'day', production_date: '2026-11-18', idempotency_key: 'p6-key-1', ...overrides,
});

test('MOCK POOL: full path registration -> MySQL write -> history -> reports', async () => {
  const state = freshState();
  await withApp(state, async call => {
    const saved = await admin(call, 'POST', '/api/production/entries', entryBody());
    assert.equal(saved.status, 201);
    assert.equal(saved.body.data.duplicate, false);
    assert.equal(state.pieces.length, 1);
    assert.equal(Number(state.pieces[0].quantity), 2);
    assert.equal(state.pieces[0].line_id, 301);
    assert.equal(state.pieces[0].machine_id, null);

    const history = await admin(call, 'GET', '/api/production/entries');
    assert.equal(history.status, 200);
    assert.equal(history.body.data.length, 1);
    assert.equal(history.body.data[0].quantity, 2);

    const detail = await admin(call, 'GET', `/api/production/entries/${saved.body.data.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.data.productId, '101');

    const report = await admin(call, 'GET', '/api/production-reports/summary?source=all');
    assert.equal(report.status, 200);
    assert.equal(report.body.data.new.quantity, 2);
    assert.equal(report.body.data.legacy.quantity, 2);
    assert.equal(report.body.data.legacy.weightKg, null);
  });
});

test('MOCK POOL: idempotency replay returns original row without a second insert', async () => {
  const state = freshState();
  await withApp(state, async call => {
    const first = await admin(call, 'POST', '/api/production/entries', entryBody());
    const second = await admin(call, 'POST', '/api/production/entries', entryBody());
    assert.equal(first.status, 201);
    assert.equal(second.status, 200);
    assert.equal(second.body.data.duplicate, true);
    assert.equal(second.body.data.id, first.body.data.id);
    assert.equal(state.pieces.length, 1);

    const conflict = await admin(call, 'POST', '/api/production/entries',
      entryBody({ idempotency_key: 'p6-key-1', production_date: '2026-11-19' }));
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.code, 'idempotency-conflict');
    assert.equal(state.pieces.length, 1);
  });
});

test('MOCK POOL: concurrent requests with one key create exactly one piece', async () => {
  const state = freshState();
  await withApp(state, async call => {
    const body = entryBody({ idempotency_key: 'p6-concurrent' });
    const [a, b] = await Promise.all([
      admin(call, 'POST', '/api/production/entries', body),
      admin(call, 'POST', '/api/production/entries', body),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 201]);
    assert.equal(state.pieces.length, 1);
  });
});

test('MOCK POOL: per-route role contract and IDOR workshop isolation', async () => {
  const state = freshState();
  await withApp(state, async call => {
    const endpoints = [
      ['/api/production/catalog?workshop_id=8', 200],
      ['/api/production/entries', 200],
      ['/api/production-reports/summary?source=all', 200],
    ];
    for (const [url, expected] of endpoints) {
      assert.equal((await admin(call, 'GET', url)).status, expected, `admin ${url}`);
      assert.equal((await chief(call, 'GET', url)).status, expected, `chief ${url}`);
      assert.equal((await head(call, 'GET', url.split('?')[0])).status, url.includes('catalog') ? 403 : 403, `head ${url}`);
      assert.equal((await worker(call, 'GET', url)).status, 403, `worker ${url}`);
    }
    assert.equal((await worker(call, 'GET', '/api/production/sessions/active')).status, 200);
    assert.equal((await admin(call, 'POST', '/api/production/entries', entryBody({ workshop_id: 9 }))).status, 404);
  });

  const assigned = freshState();
  assigned.users[8].workshop_id = 9;
  await withApp(assigned, async call => {
    const own = await head(call, 'GET', '/api/production/catalog');
    assert.equal(own.status, 200);
    const cross = await head(call, 'GET', '/api/production/catalog?workshop_id=8');
    assert.equal(cross.status, 403);
  });
});

test('MOCK POOL: line/machine rules and legacy filters stay isolated', async () => {
  const state = freshState();
  await withApp(state, async call => {
    const noLine = await admin(call, 'POST', '/api/production/entries', entryBody({ line_id: null }));
    assert.equal(noLine.status, 400);
    assert.equal(noLine.body.code, 'line-required');
    const noMachine = await admin(call, 'POST', '/api/production/entries', entryBody({ machine_id: undefined, idempotency_key: 'p6-no-machine' }));
    assert.equal(noMachine.status, 201);

    const legacyFiltered = await admin(call, 'GET', '/api/production-reports/summary?source=legacy&line_id=301');
    assert.equal(legacyFiltered.status, 200);
    assert.equal(legacyFiltered.body.data.legacy.quantity, 0);
    assert.equal(legacyFiltered.body.data.legacy.records, 0);
  });
});

test('MOCK POOL: empty state, invalid filters and regression routes', async () => {
  const state = freshState();
  await withApp(state, async call => {
    const detailEmpty = await admin(call, 'GET', '/api/production-reports/detail?source=new');
    assert.equal(detailEmpty.status, 200, JSON.stringify(detailEmpty.body));
    assert.equal(detailEmpty.body.data.rows.length, 0);
    const bad = await admin(call, 'GET', '/api/production-reports/summary?date_from=2026-13-40');
    assert.equal(bad.status, 400);
    assert.equal((await admin(call, 'GET', '/api/production/sessions/active')).status, 200);
    assert.equal((await admin(call, 'GET', '/api/production/workshop-products/8')).status, 200);
  });
});
