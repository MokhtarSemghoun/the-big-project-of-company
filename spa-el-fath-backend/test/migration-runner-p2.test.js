const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const runner = fs.readFileSync(path.join(root, 'apply-maintenance-migrations.cjs'), 'utf8');
const { checksum, checksumMatches, normalizeNewlines, sha256 } = require('../src/utils/migrationChecksum');

test('checksum normalises CRLF/LF and accepts historical raw-byte variants', () => {
  const lf = 'SELECT 1;\nSELECT 2;\n';
  const crlf = lf.replace(/\n/g, '\r\n');
  assert.equal(normalizeNewlines(crlf), lf);
  assert.equal(checksum(lf), checksum(crlf));
  assert.equal(checksumMatches(lf, sha256(lf)), true);
  assert.equal(checksumMatches(lf, sha256(crlf)), true);
  assert.equal(checksumMatches(crlf, sha256(lf)), true);
  assert.equal(checksumMatches(lf, '0'.repeat(64)), false);
  assert.equal(checksumMatches(lf, null), false);
});

test('the reviewed control-center file is real content drift, not line endings', () => {
  const sql = fs.readFileSync(path.join(root, 'sql', '202611090001_phase1_control_center.sql'), 'utf8');
  const recorded = 'c6847641b43c7638df2298b9b98c600719d15a498721d9bca6fa1ddde74429df';
  assert.equal(checksumMatches(sql, recorded), false);
  assert.match(sql, /blocked_reason/);
  assert.match(sql, /escalated_at/);
});

test('reconcile is restricted to one reviewed file and verifies schema read-only first', () => {
  assert.match(runner, /const RECONCILABLE = new Set\(\['202611090001_phase1_control_center\.sql'\]\)/);
  assert.match(runner, /--reconcile/);
  assert.match(runner, /const schemaFailures = await verifyControlCenterSchema\(db\)/);
  assert.match(runner, /Reconciliation refused; read-only schema check failed/);
  assert.match(runner, /WHERE filename = \? AND status = 'FAILED'/);
  assert.match(runner, /no DDL executed/);
});

test('retry replays the full reviewed migration and keeps applied-file protection', () => {
  assert.match(runner, /--retry-failed/);
  assert.match(runner, /for \(index = 0; index < statements\.length; index \+= 1\)/);
  assert.match(runner, /Checksum mismatch for already-applied/);
  assert.match(runner, /checksumMatches\(sql, record\.checksum\)/);
});
