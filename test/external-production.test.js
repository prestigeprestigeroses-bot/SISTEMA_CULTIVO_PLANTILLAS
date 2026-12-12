const test = require('node:test');
const assert = require('node:assert/strict');
const { validateExternalFilters, buildQuery, createExternalProduction } = require('../src/external-production');

test('filtros externos validan fechas y columnas disponibles por finca', () => {
  const filters = validateExternalFilters({ from: '2026-12-01', to: '2026-12-12',
    farm: 'F1', block: '3', variety: 'Freedom', field: 'barcode', search: 'abc' });
  const query = buildQuery(filters, 'F1', 'America/Bogota');
  assert.match(query.where, /COALESCE\(es_reregistro, false\) = false/);
  assert.match(query.where, /barcode::text ILIKE \$6/);
  assert.deepEqual(query.values.slice(3), ['3', 'Freedom', '%abc%']);
  const byForm = buildQuery(validateExternalFilters({ from: '2026-12-01', to: '2026-12-12', form: 'Fin de corte' }), 'F1', 'America/Bogota');
  assert.match(byForm.where, /UPPER\(TRIM\(form\)\)/);
  assert.equal(byForm.values[3], 'Fin de corte');
  assert.throws(() => validateExternalFilters({ from: '2026-12-01', to: '2026-12-12', field: 'DROP TABLE registros' }));
  assert.throws(() => validateExternalFilters({ from: '2026-12-01', to: '2026-12-12', farm: 'F2', field: 'solicitud_escaneo' }));
});

test('P1 y P2 consultan public.registros por separado y suman solo filas no repetidas', async () => {
  const calls = [];
  class FakePool {
    constructor(config) {
      this.config = config;
      assert.equal(config.options, '-c default_transaction_read_only=on');
    }
    async query(sql, values) {
      calls.push({ url: this.config.connectionString, sql, values });
      if (sql.includes('GROUP BY etapa')) return { rows: [{ stage: 'corte', records: 1, stems: '25' }] };
      if (sql.includes('COUNT(*)::int AS records FROM public.registros')) return { rows: [{ form: 'Fin de corte', records: 1 }, { form: 'Nacional', records: 1 }] };
      if (sql.includes('GROUP BY 1, 2, 3')) return { rows: [{ month: '2026-12', variety: 'FREEDOM', block: '3', stems: '25' }] };
      if (sql.includes('ORDER BY created_at')) return { rows: [{ barcode: 'abc', tallos: 25 }] };
      return { rows: [{ records: 1, stems: '25' }] };
    }
  }
  const source = createExternalProduction({ urls: { F1: 'p1-url', F2: 'p2-url' }, PoolClass: FakePool });
  const report = await source.report(validateExternalFilters({ from: '2026-12-01', to: '2026-12-12' }));
  assert.equal(report.totals.stems, 50);
  assert.deepEqual(report.results.map((item) => item.farmCode), ['F1', 'F2']);
  assert.equal(calls.length, 10);
  assert.deepEqual(report.results[0].monthly, [{ month: '2026-12', variety: 'FREEDOM', block: '3', stems: 25 }]);
  assert.deepEqual(report.results[0].forms.map((item) => item.form), ['Fin de corte', 'Nacional']);
  assert.ok(calls.every((call) => call.sql.includes('COALESCE(es_reregistro, false) = false')));
  assert.ok(calls.filter((call) => call.url === 'p1-url').every((call) => call.sql.includes('public.registros')));
  assert.ok(calls.filter((call) => call.url === 'p2-url').every((call) => !call.sql.includes('solicitud_escaneo')));
});

test('una base no configurada no impide consultar la otra', async () => {
  class FakePool { async query(sql) {
    if (sql.includes('GROUP BY etapa')) return { rows: [] };
    if (sql.includes('COUNT(*)::int AS records FROM public.registros')) return { rows: [] };
    if (sql.includes('GROUP BY 1, 2, 3')) return { rows: [] };
    if (sql.includes('ORDER BY created_at')) return { rows: [] };
    return { rows: [{ records: 0, stems: '0' }] };
  } }
  const source = createExternalProduction({ urls: { F1: 'p1-url' }, PoolClass: FakePool });
  const report = await source.report(validateExternalFilters({ from: '2026-12-01', to: '2026-12-12' }));
  assert.equal(report.results[0].configured, true);
  assert.equal(report.results[1].configured, false);
});
