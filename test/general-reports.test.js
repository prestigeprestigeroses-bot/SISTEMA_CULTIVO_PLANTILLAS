const test = require('node:test');
const assert = require('node:assert/strict');
const { createReportsAuth } = require('../src/reports-auth');
const { validateGeneralReportFilters, buildGeneralReport } = require('../src/general-reports');
const { defaultRecordsForFarm } = require('../src/defaults');
const { isoWeekStart } = require('../src/week');
const db = require('../src/db');

function response() {
  return { headers: {}, statusCode: 200,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; } };
}

test('Informes generales exige segunda clave y la ata a la sesión de Consulta', () => {
  const gate = createReportsAuth({ password: 'INF04', sessionSecret: 'x'.repeat(40), secure: false });
  const req = { ip: '127.0.0.1', headers: { cookie: 'fs_session=session-uno' }, body: { password: 'error' } };
  assert.equal(gate.unlocked(req), false);
  const denied = response();
  gate.unlock(req, denied);
  assert.equal(denied.statusCode, 401);
  req.body.password = 'INF04';
  const granted = response();
  gate.unlock(req, granted);
  assert.equal(granted.body.unlocked, true);
  const reportsCookie = granted.headers['Set-Cookie'].split(';')[0];
  req.headers.cookie += `; ${reportsCookie}`;
  assert.equal(gate.unlocked(req), true);
  req.headers.cookie = `fs_session=session-dos; ${reportsCookie}`;
  assert.equal(gate.unlocked(req), false);
  const unconfigured = createReportsAuth({ sessionSecret: 'x'.repeat(40), secure: false });
  assert.equal(unconfigured.unlock(req, response()).statusCode, 503);
  const duplicate = createReportsAuth({ password: 'INF04', viewerPassword: 'INF04',
    sessionSecret: 'x'.repeat(40), secure: true });
  assert.equal(duplicate.configured, false);
  assert.match(duplicate.configurationError, /distinta/);
  assert.equal(duplicate.unlock(req, response()).statusCode, 503);
  const tooShort = createReportsAuth({ password: '1234', viewerPassword: 'LEER3',
    sessionSecret: 'x'.repeat(40), secure: true });
  assert.equal(tooShort.configured, false);
  assert.match(tooShort.configurationError, /5 caracteres/);
});

test('informe filtra fechas, finca, bloque, variedad y cualquier campo sin alterar los totales', () => {
  const sample = [
    { date: '2026-12-01', farmCode: 'F1', farmName: 'Finca P1', block: '3', variety: 'FREEDOM', actual: 8, projected: 10, notes: 'corte temprano' },
    { date: '2026-12-01', farmCode: 'F2', farmName: 'Finca P2', block: '9', variety: 'FREEDOM', actual: 7, projected: 9, notes: '' },
    { date: '2026-12-02', farmCode: 'F1', farmName: 'Finca P1', block: '4', variety: 'VENDELA', actual: 4, projected: 5, notes: '' },
  ];
  const filters = validateGeneralReportFilters({ from: '2026-12-01', to: '2026-12-02' });
  const all = buildGeneralReport(sample, filters);
  assert.equal(all.totals.actual, 19);
  assert.equal(all.totals.projected, 24);
  assert.equal(all.totals.byFarm.F1.actual, 12);
  assert.equal(all.totals.byFarm.F2.actual, 7);
  assert.equal(buildGeneralReport(sample, { ...filters, farm: 'F1', block: '3' }).totals.actual, 8);
  assert.equal(buildGeneralReport(sample, { ...filters, field: 'notes', search: 'TEMPRANO' }).totals.actual, 8);
  assert.equal(buildGeneralReport(sample, { ...filters, variety: 'VENDELA' }).totals.actual, 4);
  assert.throws(() => validateGeneralReportFilters({ from: '2026-02-30', to: '2026-03-01' }));
  assert.throws(() => validateGeneralReportFilters({ from: '2026-12-02', to: '2026-12-01' }));
});

test('consulta reúne la producción diaria guardada de ambas fincas', async () => {
  const year = 2090;
  const week = 2;
  const weekStart = isoWeekStart(year, week);
  for (const [farmId, code, actual] of [[1, 'F1', 8], [2, 'F2', 7]]) {
    const records = defaultRecordsForFarm(code);
    records[0].days[0] = { projected: actual + 2, actual };
    await db.replaceWeek({ farmId, year, week, weekStart, records });
  }
  const rows = await db.getProductionRows(weekStart, weekStart);
  const report = buildGeneralReport(rows, validateGeneralReportFilters({ from: weekStart, to: weekStart }));
  assert.equal(report.totals.actual, 15);
  assert.equal(report.totals.byFarm.F1.actual, 8);
  assert.equal(report.totals.byFarm.F2.actual, 7);
  assert.ok(report.rows.every((row) => row.date === weekStart));
});
