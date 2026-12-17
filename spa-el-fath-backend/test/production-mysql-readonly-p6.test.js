// REAL MYSQL — READ ONLY.
// Distinct from the Mock Pool API tests: this file opens an actual connection
// to the configured database and performs only SELECT/EXPLAIN statements.
// It never inserts, updates, deletes or migrates anything.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env'), quiet: true });

const configured = !!process.env.DB_USER && !!process.env.DB_NAME && process.env.DB_NAME === 'spa_el_fath_staging';
const mysql = configured ? require('mysql2/promise') : null;

test('REAL MYSQL READ-ONLY: historical data and schema are unchanged', { skip: !configured && 'DB not configured for spa_el_fath_staging' }, async () => {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME,
  });
  try {
    const q = async (sql, params = []) => (await db.execute(sql, params))[0];
    assert.equal(process.env.DB_NAME, 'spa_el_fath_staging');

    const counts = (await q(
      'SELECT (SELECT COUNT(*) FROM production_records) rec, (SELECT COUNT(*) FROM production_pieces) pieces, (SELECT COUNT(*) FROM production_sessions) sessions'
    ))[0];
    assert.equal(Number(counts.rec), 2);
    assert.equal(Number(counts.pieces), 0);
    assert.equal(Number(counts.sessions), 0);

    const checksum = (await q(
      "SELECT COALESCE(SUM(CRC32(CONCAT_WS('|',id,workshop_id,production_date,shift,product,produced_quantity,accepted_quantity,rejected_quantity))),0) crc FROM production_records"
    ))[0];
    assert.equal(String(checksum.crc), '6029252282');

    const columns = await q(
      "SELECT column_name, is_nullable, column_type FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='production_pieces' AND column_name IN ('machine_id','line_id','quantity','reference_id')"
    );
    const byName = Object.fromEntries(columns.map(row => [row.COLUMN_NAME, row]));
    assert.equal(byName.machine_id.IS_NULLABLE, 'YES');
    assert.equal(byName.line_id.IS_NULLABLE, 'YES');
    assert.equal(byName.quantity.COLUMN_TYPE, 'decimal(14,3)');

    const plan = await q(
      'EXPLAIN SELECT pp.id FROM production_pieces pp WHERE pp.production_session_id = ? ORDER BY pp.created_at DESC LIMIT 50',
      [1]
    );
    assert.ok(plan.length > 0);
    assert.match(String(plan[0].key ?? plan[0].possible_keys ?? ''), /idx_pp_session|idx_pp_session_created/);
  } finally {
    await db.end();
  }
});
