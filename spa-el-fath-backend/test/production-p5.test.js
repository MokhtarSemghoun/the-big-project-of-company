const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const analytics = require('../src/services/productionAnalytics');

test('report access is manager/workshop-head only and scoped to a stored workshop', () => {
  assert.equal(analytics.reportsScope('admin', null).kind, 'all');
  assert.equal(analytics.reportsScope('production_chief', null).kind, 'all');
  assert.deepEqual(analytics.reportsScope('workshop_head', 8), { kind: 'workshop', workshopId: 8 });
  assert.equal(analytics.reportsScope('workshop_head', null), null);
  assert.equal(analytics.reportsScope('maintenance_worker', null), null);
});

test('filters validate boundaries and never allow cross-workshop report access', () => {
  const scoped = { kind: 'workshop', workshopId: 8 };
  assert.equal(analytics.parseFilters({ date_from: '2026-02-30' }, scoped).error, 'date_from');
  assert.equal(analytics.parseFilters({ date_from: '2026-11-10', date_to: '2026-11-01' }, scoped).error, 'date-range');
  assert.equal(analytics.parseFilters({ source: 'combined' }, scoped).error, 'source');
  assert.equal(analytics.parseFilters({ workshop_id: '9' }, scoped).error, 'workshop_id');
  assert.equal(analytics.parseFilters({ workshop_id: '8' }, scoped).filters.workshopId, 8);
  assert.equal(analytics.parseFilters({}, { kind: 'all' }).filters.source, 'new');
  assert.deepEqual(analytics.sourcesFor({ source: 'all' }), ['legacy', 'new']);
  assert.deepEqual(analytics.sourcesFor({ source: 'new' }), ['new']);
});

test('where clauses are parameterized and source-specific', () => {
  const scoped = { kind: 'all' };
  const filters = analytics.parseFilters({
    date_from: '2026-01-01', date_to: '2026-01-31',
    workshop_id: '8', line_id: '3', product_id: '4', reference_id: '5',
  }, scoped).filters;
  const fresh = analytics.whereClause(filters, 'new');
  const legacy = analytics.whereClause(filters, 'legacy');
  assert.match(fresh.sql, /pp\.line_id = \?/);
  assert.match(fresh.sql, /ps\.production_date >= \?/);
  assert.doesNotMatch(legacy.sql, /line_id|reference_id|product_id/);
  assert.deepEqual(legacy.params, [8, '2026-01-01', '2026-01-31']);
  assert.equal(fresh.params.length, 6);
  assert.doesNotMatch(fresh.sql + legacy.sql, /8|2026-01-01/);
  const legacyFiltered = analytics.whereClause({ ...filters, lineId: 3 }, 'legacy');
  assert.match(legacyFiltered.sql, /1 = 0/);
  assert.deepEqual(legacyFiltered.params, [8, '2026-01-01', '2026-01-31']);
});

test('summaries keep legacy and new metrics separate and handle missing data', () => {
  const legacy = analytics.summarise([{
    record_count: 2, quantity_total: 12, weight_total: null,
    accepted_total: 10, rejected_total: 2, quality_rows: 2,
  }]);
  assert.equal(legacy.records, 2);
  assert.equal(legacy.quantity, 12);
  assert.equal(legacy.weightKg, null);
  assert.equal(legacy.qualityPercent, 83.333);

  const fresh = analytics.summarise([{
    record_count: 1, quantity_total: 3, weight_total: 1.5,
    accepted_total: null, rejected_total: null, quality_rows: 0,
  }]);
  assert.equal(fresh.weightKg, 1.5);
  assert.equal(fresh.accepted, null);
  assert.equal(fresh.rejected, null);
  assert.equal(fresh.qualityPercent, null);

  const zero = analytics.summarise([{
    record_count: 1, quantity_total: 1, weight_total: 0,
    accepted_total: 0, rejected_total: 0, quality_rows: 1,
  }]);
  assert.equal(zero.qualityPercent, null);
  assert.equal(zero.weightKg, null);
});

test('reports router is isolated from production writes and legacy data', () => {
  const source = fs.readFileSync(path.join(root, 'src', 'routes', 'productionReports.js'), 'utf8');
  assert.match(source, /router\.use\(requireAuth\)/);
  assert.match(source, /SELECT workshop_id FROM users WHERE id = \?/);
  assert.match(source, /\/summary/);
  assert.match(source, /\/timeseries/);
  assert.match(source, /\/breakdown/);
  assert.match(source, /\/rankings/);
  assert.match(source, /\/detail/);
  assert.doesNotMatch(source, /\bINSERT\b|\bUPDATE\b|\bDELETE\b|\bDROP\b/);
  const server = fs.readFileSync(path.join(root, 'src', 'server.js'), 'utf8');
  assert.match(server, /app\.use\('\/api\/production-reports', productionReportsRouter\)/);
});
