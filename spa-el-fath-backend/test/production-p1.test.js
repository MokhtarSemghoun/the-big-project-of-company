const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

const source = fs.readFileSync(path.join(root, 'src', 'routes', 'production.js'), 'utf8');
const access = require('../src/services/productionAccess');

test('role scope is derived from the authenticated role and stored workshop only', () => {
  assert.equal(access.scopeForRole('admin', null).kind, 'all');
  assert.equal(access.scopeForRole('production_chief', 8).kind, 'all');
  assert.deepEqual(access.scopeForRole('workshop_head', 8), { kind: 'workshop', workshopId: 8 });
  assert.equal(access.scopeForRole('workshop_head', null), null);
  assert.deepEqual(access.scopeForRole('maintenance_worker', null), { kind: 'own' });
  assert.equal(access.scopeForRole('technician', 8), null);
  assert.equal(access.scopeForRole(null, 8), null);
});

test('cross-workshop access is refused for a workshop head', () => {
  const scope = access.scopeForRole('workshop_head', 8);
  assert.equal(access.canSeeWorkshop(scope, 8), true);
  assert.equal(access.canSeeWorkshop(scope, 9), false);
  assert.deepEqual(access.resolveWorkshop(scope, 9), { error: 'cross-workshop' });
  assert.deepEqual(access.resolveWorkshop(scope), { workshopId: 8 });
  assert.equal(access.resolveWorkshop({ kind: 'all' }, undefined).error, 'workshop-required');
});

test('piece input validation rejects illogical quantities', () => {
  assert.equal(access.validatePieceInput({ quantity: '1' }).quantity, 1);
  assert.equal(access.validatePieceInput({ quantity: '0' }).error, 'quantity');
  assert.equal(access.validatePieceInput({ quantity: '2', accepted_quantity: '1', rejected_quantity: '2' }).error, 'quality-total');
  assert.equal(access.validatePieceInput({ quantity: '1', accepted_quantity: '-1' }).error, 'optional-quantity');
  assert.equal(access.validatePieceInput({ quantity: '1', weightKg: '0' }).error, 'weight');
});

test('idempotency reuse across another session or workshop is a conflict', () => {
  const existing = { workshop_id: 8, product_id: 3, line_id: null, reference_id: 5, production_session_id: 11 };
  const context = { workshopId: 8, productId: 3, lineId: null, referenceId: 5, sessionId: 11 };
  assert.equal(access.sameIdempotencyContext(existing, context), true);
  assert.equal(access.sameIdempotencyContext(existing, { ...context, sessionId: 12 }), false);
  assert.equal(access.sameIdempotencyContext(existing, { ...context, workshopId: 9 }), false);
});

test('LAOUATE requires a line and other workshops forbid lines', () => {
  const { validateLineSelection } = access;
  assert.equal(validateLineSelection(8, null), 'line-required');
  assert.equal(validateLineSelection(8, 12), null);
  assert.equal(validateLineSelection(9, null), null);
  assert.equal(validateLineSelection(9, 12), 'line-not-allowed');
  assert.match(source, /A production line is required in workshop 8 \(LAOUATE\)/);
  assert.match(source, /Production lines are only allowed in workshop 8 \(LAOUATE\)/);
  assert.doesNotMatch(source, /machine-required/);
});

test('router uses authenticated scope and never trusts a client workshop', () => {
  assert.match(source, /router\.use\(requireAuth\)/);
  assert.match(source, /SELECT workshop_id FROM users WHERE id = \? LIMIT 1/);
  assert.doesNotMatch(source, /req\.body\.workshop_id\s*\|\|/);
  assert.match(source, /router\.use\(async \(req, res, next\)/);
});

test('line catalogue is limited to LAOUATE and links validate the stored workshop', () => {
  assert.match(source, /isLaouate\(workshopId\)/);
  assert.match(source, /INSERT IGNORE INTO production_line_products/);
  assert.match(source, /Number\(product\.workshop_id\) !== Number\(line\.workshop_id\)/);
});

test('routes remain separated and stats authorization reads the stored workshop', () => {
  assert.match(source, /router\.put\('\/workshop-products\/:id'/);
  assert.match(source, /router\.post\('\/sessions'/);
  assert.match(source, /router\.get\('\/sessions\/:id\/stats'/);
  assert.match(source, /SELECT id, workshop_id FROM production_sessions WHERE id = \? LIMIT 1/);
  assert.match(source, /router\.get\('\/entries'/);
  assert.match(source, /router\.post\('\/entries'/);
  assert.equal(/router\.put\('\/:id'/.test(source), false);
  assert.equal(/router\.post\('\/'/m.test(source), false);
});

test('machine-nullable migration is additive, registered and idempotent', () => {
  const name = '202611190001_production_piece_machine_nullable.sql';
  const sql = fs.readFileSync(path.join(root, 'sql', name), 'utf8');
  const runner = fs.readFileSync(path.join(root, 'apply-maintenance-migrations.cjs'), 'utf8');
  assert.match(runner, new RegExp(name.replace(/\./g, '\\.')));
  assert.match(sql, /MODIFY COLUMN machine_id INT UNSIGNED NULL/);
  assert.match(sql, /IS_NULLABLE = 'YES'/);
  assert.doesNotMatch(sql, /DROP|TRUNCATE|DELETE|UPDATE|INSERT|production_records/i);
});

test('piece recording is transactional, idempotent and takes snapshots from the database', () => {
  assert.match(source, /beginTransaction\(\)/);
  assert.match(source, /idempotency_key = \? LIMIT 1 FOR UPDATE/);
  assert.match(source, /idempotency-conflict/);
  assert.match(source, /duplicate: true/);
  assert.match(source, /ER_DUP_ENTRY/);
  assert.match(source, /const recordedShift = shift;/);
  assert.match(source, /const productCode = product\.product_code;/);
  assert.match(source, /const productType = product\.product_type;/);
  assert.doesNotMatch(source, /production_records/);
});
