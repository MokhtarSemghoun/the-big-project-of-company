const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const { splitSqlScript } = require('../src/utils/sqlScript');
const runner = read('apply-maintenance-migrations.cjs');

const FILES = [
  '202611180001_user_workshop_scope.sql',
  '202611180002_production_lines.sql',
  '202611180003_product_references.sql',
  '202611180004_production_line_products.sql',
  '202611180005_production_entry_fields.sql',
];

test('M1-M5 are registered once at the end of the migration manifest', () => {
  const positions = FILES.map(file => runner.indexOf(`'${file}'`));
  assert.ok(positions.every(position => position > -1));
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
  for (const file of FILES) {
    assert.equal(runner.split(`'${file}'`).length - 1, 1, `${file} must appear once`);
  }
  assert.ok(positions[0] > runner.indexOf("'202611150001_phase1_missing_schema_forward.sql'"));
});

test('M1-M5 are additive, guard-protected and contain no destructive statements', () => {
  for (const file of FILES) {
    const sql = read('sql', file);
    const statements = splitSqlScript(sql);
    assert.ok(statements.length > 0, `${file} parsed`);
    assert.doesNotMatch(sql, /\bDROP\b|\bTRUNCATE\b|\bDELETE\s+FROM\b|\bCREATE\s+PROCEDURE\b/i, file);
    assert.doesNotMatch(sql, /production_records/i, file);
    assert.match(sql, /IF\s+NOT\s+EXISTS|information_schema/i, file);
  }
});

test('M1-M5 define the agreed columns, keys and generated columns', () => {
  const m1 = read('sql', FILES[0]);
  assert.match(m1, /workshop_id SMALLINT UNSIGNED NULL/);
  assert.match(m1, /idx_users_workshop/);
  assert.match(m1, /ON DELETE SET NULL/);
  assert.doesNotMatch(m1, /UPDATE users|INSERT INTO users/i);

  const m2 = read('sql', FILES[1]);
  for (const token of ['production_lines', 'BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY', 'uq_pl_workshop_code', 'uq_pl_workshop_position', 'fk_pl_workshop']) {
    assert.match(m2, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.doesNotMatch(m2, /INSERT INTO/i);

  const m3 = read('sql', FILES[2]);
  assert.match(m3, /product_references/);
  assert.match(m3, /reference_code VARCHAR\(50\) NOT NULL/);
  assert.match(m3, /weight DECIMAL\(10,3\) NULL/);
  assert.match(m3, /uq_pr_product_code/);
  assert.match(m3, /fk_pr_product/);

  const m4 = read('sql', FILES[3]);
  assert.match(m4, /production_line_products/);
  assert.match(m4, /PRIMARY KEY \(line_id, product_id\)/);
  assert.match(m4, /fk_plp_line/);
  assert.match(m4, /fk_plp_product/);

  const m5 = read('sql', FILES[4]);
  for (const token of [
    'machine_id INT UNSIGNED NULL', 'line_id BIGINT UNSIGNED NULL',
    'GENERATED ALWAYS AS (COALESCE(line_id, 0)) STORED',
    'GENERATED ALWAYS AS (COALESCE(machine_id, 0)) STORED',
    'uq_ps_session_key', 'quantity DECIMAL(14,3) NOT NULL DEFAULT 1',
    'reference_id BIGINT UNSIGNED NULL', 'target_quantity DECIMAL(14,3) NULL',
    'accepted_quantity DECIMAL(14,3) NULL', 'rejected_quantity DECIMAL(14,3) NULL',
    'HAVING c > 1',
  ]) {
    assert.ok(m5.includes(token), `missing: ${token}`);
  }
  assert.doesNotMatch(m5, /fk_ps_line[^']*ON UPDATE CASCADE/);
});
