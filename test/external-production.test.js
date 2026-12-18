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
  const red = buildQuery(validateExternalFilters({ from: '2026-12-01', to: '2026-12-12', varietyGroup: 'red' }), 'F1', 'America/Bogota');
  const color = buildQuery(validateExternalFilters({ from: '2026-12-01', to: '2026-12-12', varietyGroup: 'color' }), 'F1', 'America/Bogota');
  const selected = buildQuery(validateExternalFilters({ from: '2026-12-01', to: '2026-12-12', varieties: ['Freedom', 'Vendela'] }), 'F1', 'America/Bogota');
  assert.match(red.where, /UPPER\(TRIM\(variedad\)\) = 'FREEDOM'/);
  assert.match(color.where, /UPPER\(TRIM\(variedad\)\) <> 'FREEDOM'/);
  assert.match(selected.where, /UPPER\(TRIM\(variedad\)\) = ANY\(\$4::text\[\]\)/);
  assert.deepEqual(selected.values[3], ['FREEDOM', 'VENDELA']);
  assert.throws(() => validateExternalFilters({ from: '2026-12-01', to: '2026-12-12', varietyGroup: 'red', varieties: ['Vendela'] }));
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
      if (sql.includes('SELECT DISTINCT UPPER(TRIM(variedad))')) return { rows: [{ variety: 'FREEDOM' }, { variety: 'VENDELA' }] };
      if (sql.includes('COUNT(DISTINCT NULLIF(TRIM(barcode)')) return { rows: [
        { variety: 'FREEDOM', block: '3', size: '60', form: 'Nacional', bunches: '2', stems: '25' },
      ] };
      if (sql.includes('GROUP BY 1, 2, 3')) return { rows: [{ month: '2026-12', variety: 'FREEDOM', block: '3', stems: '25' }] };
      if (sql.includes('ORDER BY created_at')) return { rows: [{ barcode: 'abc', tallos: 25 }] };
      return { rows: [{ records: 1, stems: '25' }] };
    }
  }
  const source = createExternalProduction({ urls: { F1: 'p1-url', F2: 'p2-url' }, PoolClass: FakePool });
  const report = await source.report(validateExternalFilters({ from: '2026-12-01', to: '2026-12-12' }));
  assert.equal(report.totals.stems, 50);
  assert.deepEqual(report.results.map((item) => item.farmCode), ['F1', 'F2']);
  assert.equal(calls.length, 14);
  assert.deepEqual(report.results[0].bunches, [{ variety: 'FREEDOM', block: '3', size: '60', form: 'Nacional', bunches: 2, stems: 25 }]);
  assert.deepEqual(report.results[0].monthly, [{ month: '2026-12', variety: 'FREEDOM', block: '3', stems: 25 }]);
  assert.deepEqual(report.results[0].forms.map((item) => item.form), ['Fin de corte', 'Nacional']);
  assert.deepEqual(report.results[0].varieties, ['FREEDOM', 'VENDELA']);
  assert.ok(calls.every((call) => call.sql.includes('COALESCE(es_reregistro, false) = false')));
  assert.ok(calls.filter((call) => call.url === 'p1-url').every((call) => call.sql.includes('public.registros')));
  assert.ok(calls.filter((call) => call.url === 'p2-url').every((call) => !call.sql.includes('solicitud_escaneo')));
});

test('una base no configurada no impide consultar la otra', async () => {
  class FakePool { async query(sql) {
    if (sql.includes('GROUP BY etapa')) return { rows: [] };
    if (sql.includes('COUNT(*)::int AS records FROM public.registros')) return { rows: [] };
    if (sql.includes('SELECT DISTINCT UPPER(TRIM(variedad))')) return { rows: [] };
    if (sql.includes('GROUP BY 1, 2, 3')) return { rows: [] };
    if (sql.includes('ORDER BY created_at')) return { rows: [] };
    return { rows: [{ records: 0, stems: '0' }] };
  } }
  const source = createExternalProduction({ urls: { F1: 'p1-url' }, PoolClass: FakePool });
  const report = await source.report(validateExternalFilters({ from: '2026-12-01', to: '2026-12-12' }));
  assert.equal(report.results[0].configured, true);
  assert.equal(report.results[1].configured, false);
});

test('el grupo rojo filtra resultados y mantiene disponibles las demás variedades', async () => {
  const calls = [];
  class FakePool { async query(sql) {
    calls.push(sql);
    if (sql.includes('SELECT DISTINCT UPPER(TRIM(variedad))')) return { rows: [{ variety: 'FREEDOM' }, { variety: 'VENDELA' }] };
    if (sql.includes('GROUP BY etapa') || sql.includes('GROUP BY 1 ORDER BY 1') || sql.includes('GROUP BY 1, 2, 3') || sql.includes('ORDER BY created_at')) return { rows: [] };
    return { rows: [{ records: 0, stems: '0' }] };
  } }
  const source = createExternalProduction({ urls: { F1: 'p1-url' }, PoolClass: FakePool });
  const report = await source.report(validateExternalFilters({ from: '2026-12-01', to: '2026-12-12', farm: 'F1', varietyGroup: 'red' }));
  assert.deepEqual(report.results[0].varieties, ['FREEDOM', 'VENDELA']);
  assert.ok(calls.some((sql) => sql.includes("UPPER(TRIM(variedad)) = 'FREEDOM'")));
  assert.ok(calls.some((sql) => sql.includes('SELECT DISTINCT UPPER(TRIM(variedad))') && !sql.includes("= 'FREEDOM'")));
});
