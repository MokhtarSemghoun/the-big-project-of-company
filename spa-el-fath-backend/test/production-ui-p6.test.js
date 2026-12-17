const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..', '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

test('UI contract: production services use the real API with cookie auth', () => {
  const service = read('spa-el-fath-frontend', 'src', 'services', 'production.ts');
  const reports = read('spa-el-fath-frontend', 'src', 'services', 'productionReports.ts');
  assert.match(service, /credentials: 'include'/);
  assert.match(reports, /credentials: 'include'/);
  assert.match(service, /crypto\.randomUUID\(\)/);
  assert.doesNotMatch(service, /mock-line|mock-product|MOCK-ONLY/);
  assert.match(reports, /\/api\/production-reports/);
});

test('UI contract: reports expose source separation, states and RTL-aware labels', () => {
  const page = read('spa-el-fath-frontend', 'src', 'pages', 'ProductionReportsPage.tsx');
  assert.match(page, /source === 'all'/);
  assert.match(page, /'NEW' : 'LEGACY'/);
  assert.match(page, /No cross-system totals/);
  assert.match(page, /loading/);
  assert.match(page, /Retry/);
  const layout = read('spa-el-fath-frontend', 'src', 'components', 'layout', 'AppLayout.tsx');
  assert.match(layout, /document\.documentElement\.dir = isRtl \? 'rtl' : 'ltr'/);
  assert.match(layout, /production-reports/);
  const permissions = read('spa-el-fath-frontend', 'src', 'utils', 'permissions.ts');
  assert.match(permissions, /'\/production-reports'/);
});

test('UI contract: line mandatory only in LAOUATE, machine optional everywhere', () => {
  const page = read('spa-el-fath-frontend', 'src', 'pages', 'ProductionWorkspacePage.tsx');
  assert.match(page, /showLines && !form\.lineId/);
  assert.match(page, /Select a production line for LAOUATE/);
  assert.match(page, /t\('machine'\)\} \(/);
  assert.doesNotMatch(page, /machines\.length && !form\.machineId/);
});
