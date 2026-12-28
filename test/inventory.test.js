const test = require('node:test');

test('Ramos P1 se cuenta una sola vez por inventario diario', () => {
  const { inventoryTemplate, inventoryMonthSummary } = require('../src/inventory');
  const template = inventoryTemplate('p1', 'F1');
  const data = { processed: { '16:0:B': 100, '17:0:B': 2 }, bulk: {}, guard: {} };
  const result = inventoryMonthSummary(template, data, 2026, 12, { currentRamos: true });
  const latest = inventoryMonthSummary(template, { ...data, processed: { '17:0:B': 2 } }, 2026, 12);
  assert.equal(result.sections.processed.stems, latest.sections.processed.stems);
  const first = inventoryMonthSummary(template, data, 2026, 12, { currentRamos: true, processedDay: 16 });
  assert.equal(first.sections.processed.stems, 100 * template.processed.columns.find((column) => column.key === 'B').stems);
});
const assert = require('node:assert/strict');
const { templates, inventoryTemplate, blankInventory, inventoryDays, carryInventoryToNewMonth, normalizeInventory, inventorySummary, inventoryMonthSummary } = require('../src/inventory');
const db = require('../src/db');

test('el resumen de finca separa ramos del total rojo y color', () => {
  const { inventoryFarmTotals } = require('../src/inventory');
  const result = inventoryFarmTotals([
    { key: 'p1', data: { processed: { '1:0:B': 10, '1:1:B': 3 }, bulk: { '0:1': 2 }, guard: {} } },
    { key: 'p1_p2', data: { bulk: { '0:2': 1 } } },
  ], 'F1', 2026, 12);
  assert.equal(result.ramos, 78);
  assert.equal(result.ramosRed, 60);
  assert.equal(result.ramosColor, 18);
  assert.equal(result.red, 50 + inventoryTemplate('p1_p2', 'F1').bulk[0].stemsPerBunch);
  assert.equal(result.stems, result.red + result.color);
  assert.equal(result.color, 0);
  const p2 = inventoryFarmTotals([{ key: 'p2', data: { bulk: { '0:1': 2 }, guard: {} } }], 'F2', 2026, 12);
  assert.equal(p2.ramos, 0);
  assert.equal(p2.stems, p2.red + p2.color);
});

test('P1 y P2 admiten 31 posiciones en todos los meses', () => {
  const p1 = inventoryTemplate('p1', 'F1');
  const transfer = inventoryTemplate('p1_p2', 'F1');
  const p2 = inventoryTemplate('p2', 'F2');
  assert.equal(inventoryDays(p1, 2026, 11), 31);
  assert.equal(inventoryDays(p1, 2026, 12), 31);
  assert.equal(inventoryDays(p1, 2027, 2), 31);
  assert.equal(inventoryDays(transfer, 2027, 2), 31);
  assert.equal(inventoryDays(p2, 2026, 11), 31);
  assert.equal(inventoryDays(p2, 2027, 2), 31);
  assert.equal(normalizeInventory(p1, 2026, 11, { bulk: { '0:31': 1 } }).bulk['0:31'], 1);
  assert.equal(normalizeInventory(p1, 2027, 2, { processed: { '31:0:B': 2 } }).processed['31:0:B'], 2);
  assert.equal(normalizeInventory(p1, 2026, 12, { processed: { '31:0:B': 2 } }).processed['31:0:B'], 2);
  assert.equal(normalizeInventory(p2, 2027, 2, { guard: { '0:31': 3 } }).guard['0:31'], 3);
  const february = inventoryMonthSummary(p2, { bulk: { '0:31': 2 }, guard: {} }, 2027, 2);
  assert.equal(february.dailyStems.length, 31);
  assert.equal(february.dailyStems[30], 2 * p2.bulk[0].stemsPerBunch);
});

test('el mes nuevo conserva todas las casillas en su mismo día y sección', async () => {
  const p2 = inventoryTemplate('p2', 'F2');
  const data = { bulk: { '0:1': 2, '0:31': 3, '0:FN': 11 }, guard: { '0:31': 4 } };
  await db.saveInventory(2, 'p2', p2, 2047, 1, data);
  const inherited = await db.getInventory(2, 'p2', 2047, 2);
  assert.equal(inherited.saved, false);
  assert.equal(inherited.carriedFrom, '2047-01');
  assert.deepEqual(inherited.data.bulk, data.bulk);
  assert.deepEqual(inherited.data.guard, data.guard);
  assert.deepEqual((await db.getFarmInventories(2, 'F2', 2047, 2)).map(({ key, saved, carriedFrom }) =>
    ({ key, saved, carriedFrom })), [{ key: 'p2', saved: false, carriedFrom: '2047-01' }]);
  assert.deepEqual(await db.initializeInventoryMonth(2, 'F2', 2047, 2), [{ key: 'p2', from: '2047-01' }]);
  assert.deepEqual((await db.getInventory(2, 'p2', 2047, 2)).data.bulk, data.bulk);
  assert.deepEqual((await db.getInventory(2, 'p2', 2047, 2)).data.guard, data.guard);
  assert.deepEqual(await db.initializeInventoryMonth(2, 'F2', 2047, 2), []);
  assert.equal((await db.getInventory(2, 'p2', 2047, 4)).saved, false);

  const november = { bulk: { '0:30': 5, '0:31': 9 }, guard: { '0:30': 2, '0:31': 8 } };
  await db.saveInventory(2, 'p2', p2, 2046, 11, november);
  assert.deepEqual((await db.getInventory(2, 'p2', 2046, 12)).data.bulk, november.bulk);
  assert.deepEqual((await db.getInventory(2, 'p2', 2046, 12)).data.guard, november.guard);

  const p1 = inventoryTemplate('p1', 'F1');
  const transfer = inventoryTemplate('p1_p2', 'F1');
  const own = { processed: { '30:0:B': 2 }, bulk: { '0:30': 1, '0:FN': 5 }, guard: { '0:30': 2 } };
  const p2Flower = { bulk: { '0:30': 4 } };
  await db.saveInventory(1, 'p1', p1, 2026, 11, own);
  await db.saveInventory(1, 'p1_p2', transfer, 2026, 11, p2Flower);
  assert.deepEqual((await db.getInventory(1, 'p1', 2026, 10)).data, blankInventory());
  assert.deepEqual((await db.getFarmInventories(1, 'F1', 2026, 12)).map((item) =>
    ({ key: item.key, data: item.data, saved: item.saved, carriedFrom: item.carriedFrom })), [
    { key: 'p1', data: own, saved: false, carriedFrom: '2026-11' },
    { key: 'p1_p2', data: { bulk: p2Flower.bulk }, saved: false, carriedFrom: '2026-11' },
  ]);
  assert.deepEqual(await db.initializeInventoryMonth(1, 'F1', 2026, 12),
    [{ key: 'p1', from: '2026-11' }, { key: 'p1_p2', from: '2026-11' }]);
  assert.deepEqual((await db.getInventory(1, 'p1', 2026, 12)).data, own);
  assert.deepEqual((await db.getInventory(1, 'p1_p2', 2026, 12)).data.bulk, p2Flower.bulk);
});

test('el traspaso de febrero conserva 28, 29, 31 y FN tal como estaban', () => {
  const p2 = inventoryTemplate('p2', 'F2');
  const previous = { bulk: { '0:28': 2, '0:29': 3, '0:31': 9, '0:FN': 17 }, guard: { '0:28': 4, '0:29': 5 } };
  const carried = carryInventoryToNewMonth(p2, previous);
  assert.deepEqual(carried.bulk, previous.bulk);
  assert.deepEqual(carried.guard, previous.guard);
  carried.bulk['0:28'] = 10;
  assert.equal(previous.bulk['0:28'], 2);
});

test('estado diario conserva el total con que quedó el inventario de cada finca', async () => {
  const p1 = inventoryTemplate('p1', 'F1');
  const transfer = inventoryTemplate('p1_p2', 'F1');
  const p2 = inventoryTemplate('p2', 'F2');
  const entered = new Date('2045-07-28T15:00:00Z');
  const later = new Date('2045-07-29T15:00:00Z');
  const own = blankInventory();
  own.processed['28:0:B'] = 2; // El inventario ramos del día 28 es un dato único.
  own.bulk['0:FN'] = 7; // FN son tallos directos.
  own.guard['0:3'] = 1;
  await db.saveInventory(1, 'p1', p1, 2045, 7, own, entered);
  const transferData = { bulk: { '0:15': 2 } };
  await db.saveInventory(1, 'p1_p2', transfer, 2045, 7, transferData, entered);
  const p2Data = { bulk: { '0:2': 1 }, guard: {} };
  await db.saveInventory(2, 'p2', p2, 2045, 7, p2Data, entered);
  const ownStems = inventoryMonthSummary(p1, own, 2045, 7, { processedDay: 28 }).stems;
  const transferStems = inventoryMonthSummary(transfer, transferData, 2045, 7).stems;
  const p2Stems = inventoryMonthSummary(p2, p2Data, 2045, 7).stems;
  assert.equal((await db.getInventorySnapshot(1, 2045, 7, '2045-07-27')).saved, false);
  assert.equal((await db.getInventorySnapshot(1, 2045, 7, '2045-07-28')).totalStems, ownStems + transferStems);
  assert.equal((await db.getInventorySnapshot(1, 2045, 7, '2045-07-28')).inventories.find((item) => item.key === 'p1').data.processed['28:0:B'], 2);
  assert.equal((await db.getInventorySnapshot(2, 2045, 7, '2045-07-28')).totalStems, p2Stems);
  p2Data.guard['0:3'] = 2;
  await db.saveInventory(2, 'p2', p2, 2045, 7, p2Data, later);
  assert.equal((await db.getInventorySnapshot(2, 2045, 7, '2045-07-28')).totalStems, p2Stems);
  assert.equal((await db.getInventorySnapshot(2, 2045, 7, '2045-07-29')).totalStems,
    p2Stems + 2 * p2.guard[0].stemsPerBunch);
  await db.saveInventory(1, 'p1', p1, 2045, 7, own, entered);
  assert.equal((await db.getInventorySnapshot(1, 2045, 7, '2045-07-28')).totalStems, ownStems + transferStems);
  own.processed['29:0:B'] = 3;
  await db.saveInventory(1, 'p1', p1, 2045, 7, own, later);
  assert.equal((await db.getInventorySnapshot(1, 2045, 7, '2045-07-29')).totalStems,
    inventoryMonthSummary(p1, own, 2045, 7, { currentRamos: true, processedDay: 29 }).stems + transferStems);
  assert.equal((await db.getInventorySnapshot(1, 2045, 7, '2045-07-28')).totalStems, ownStems + transferStems);
  assert.equal((await db.getInventorySnapshot(1, 2045, 7, '2045-07-28')).inventories.find((item) => item.key === 'p1').data.processed['28:0:B'], 2);
  assert.equal((await db.getInventorySnapshot(1, 2045, 7, '2045-07-29')).inventories.find((item) => item.key === 'p1').data.processed['29:0:B'], 3);
  assert.equal((await db.getInventorySnapshot(1, 2045, 7, '2045-07-30')).recordedDate, null);
  assert.equal((await db.getInventorySnapshot(1, 2045, 7, '2045-07-30')).saved, false);
});

test('P1 ofrece dos inventarios, pero flor que amanece de P2 solo tiene granel', () => {
  assert.deepEqual(Object.keys(templates).filter((key) => templates[key].farmCode === 'F1'), ['p1', 'p1_p2']);
  assert.deepEqual(Object.keys(templates).filter((key) => templates[key].farmCode === 'F2'), ['p2']);
  for (const template of [templates.p1, templates.p2]) {
    assert.ok(template.processed.varieties.length > 0);
    assert.equal(template.processed.columns.length, template === templates.p1 ? 61 : 48);
    assert.ok(template.bulk.length > 0);
    assert.ok(template.guard.length > 0);
  }
  const p1P2 = inventoryTemplate('p1_p2', 'F1');
  assert.equal(p1P2.label, 'Flor que amanece de P2');
  assert.deepEqual(p1P2.sections, ['bulk']);
  assert.ok(p1P2.bulk.length > 0);
  assert.equal(p1P2.processed, undefined);
  assert.equal(p1P2.guard, undefined);
  const p2 = inventoryTemplate('p2', 'F2');
  assert.deepEqual(p2.sections, ['bulk', 'guard']);
  assert.equal(p2.processed, undefined);
  assert.throws(() => inventoryTemplate('p2', 'F1'));
});

test('P2 conserva ramos históricos al guardar granel y guarde, pero no los cuenta', async () => {
  const legacy = { ...templates.p2 };
  delete legacy.sections;
  const historical = blankInventory();
  historical.processed['1:0:B'] = 2;
  await db.saveInventory(2, 'p2', legacy, 2042, 10, historical);
  const template = inventoryTemplate('p2', 'F2');
  const visible = normalizeInventory(template, 2042, 10, (await db.getInventory(2, 'p2', 2042, 10)).data);
  assert.deepEqual(Object.keys(visible), ['bulk', 'guard']);
  visible.bulk['0:1'] = 3;
  visible.guard['0:1'] = 4;
  await db.saveInventory(2, 'p2', template, 2042, 10, visible);
  const stored = (await db.getInventory(2, 'p2', 2042, 10)).data;
  assert.equal(stored.processed['1:0:B'], 2);
  assert.equal(stored.bulk['0:1'], 3);
  assert.equal(stored.guard['0:1'], 4);
  assert.deepEqual(Object.keys(inventoryMonthSummary(template, stored, 2042, 10).sections), ['bulk', 'guard']);
});

test('flor de guarde P2 muestra las mismas variedades y factores de granel sin mezclar registros', () => {
  const template = inventoryTemplate('p2', 'F2');
  const visibleGuard = template.guard.filter((row) => !row.retired);
  assert.deepEqual(visibleGuard, template.bulk);
  assert.deepEqual(template.guard.slice(21, 24).map((row) => [row.name, row.retired]),
    [['FREEDOM RP', true], ['MONDIAL RP', true], ['EUCALIPTOS', true]]);
  const data = blankInventory();
  data.bulk['21:1'] = 2;
  data.guard['21:1'] = 3; // Registro histórico que no debe cambiar a HIGH MAGIC.
  data.guard['24:1'] = 4;
  data.guard['25:1'] = 5;
  data.guard['26:1'] = 6;
  const normalized = normalizeInventory(template, 2026, 10, data);
  assert.equal(normalized.guard['21:1'], 3);
  assert.equal(inventorySummary(template, normalized, 'guard', 1).totals.stems, 4 * 25 + 5 * 20 + 6 * 20);
  assert.equal(inventorySummary(template, normalized, 'bulk', 1).totals.stems, 2 * 25);
});

test('inventario ramos P1 conserva columnas previas y aplica nuevas láminas y factores', () => {
  const columns = templates.p1.processed.columns;
  assert.equal(new Set(columns.map((column) => column.key)).size, columns.length);
  for (const [key, process, grade, stems] of [
    ['B', 'LÁMINA PVC', 40, 6],
    ['C', 'LÁMINA PVC', 40, 12],
    ['D', 'LÁMINA PVC', 50, 12],
    ['AX', 'LÁMINA AZUL', 50, 10],
    ['AY', 'LÁMINA AZUL', 60, 10],
    ['AZ', 'LÁMINA MORADA', 50, 25],
    ['BA', 'LÁMINA MORADA', 60, 25],
    ['BB', 'LÁMINA MORADA', 70, 25],
    ['BC', 'LÁMINA MORADA', 40, 25],
    ['BD', 'LÁMINA ROJA', 50, 25],
    ['BE', 'LÁMINA ROJA', 40, 25],
    ['BF', 'LÁMINA ROJA', 60, 25],
  ]) assert.deepEqual(columns.find((column) => column.key === key), { key, process, grade, stems });
  assert.deepEqual(columns.filter((column) => column.process === 'LÁMINA AMARILLA').map((column) => column.stems), [25, 25, 25, 25, 10, 10]);
  const data = blankInventory();
  for (const key of ['B', 'C', 'D', 'AX', 'AY', 'AZ', 'BA', 'BB', 'BC', 'BD', 'BE', 'BF', 'AO', 'AP', 'AQ', 'AR']) data.processed[`21:0:${key}`] = 1;
  assert.deepEqual(normalizeInventory(templates.p1, 2026, 10, data).processed, data.processed);
  assert.equal(inventorySummary(templates.p1, data, 'processed', 21).totals.stems, 6 + 12 + 12 + 10 + 10 + 7 * 25 + 4 * 25);
  assert.equal(templates.p2.processed.columns.length, 48);
});

test('inventario ramos P1 presenta todos los factores de mayor a menor sin alterar los registros', () => {
  const original = templates.p1.processed.columns;
  const ordered = inventoryTemplate('p1', 'F1').processed.columns;
  assert.deepEqual(ordered.map((column) => column.stems),
    [...ordered.map((column) => column.stems)].sort((a, b) => (b ?? -1) - (a ?? -1)));
  assert.deepEqual(new Set(ordered.map((column) => column.key)), new Set(original.map((column) => column.key)));
  assert.equal(ordered.length, original.length);
  assert.equal(original[0].key, 'B');
  assert.notEqual(ordered[0].key, 'B');
  const data = blankInventory();
  data.processed['1:0:B'] = 2;
  data.processed['1:0:AZ'] = 3;
  assert.deepEqual(normalizeInventory(inventoryTemplate('p1', 'F1'), 2026, 10, data).processed, data.processed);
  assert.equal(inventorySummary(inventoryTemplate('p1', 'F1'), data, 'processed', 1).totals.stems, 2 * 6 + 3 * 25);
});

test('ramos P1 agrega CANDLELIGHT, WHITE OHARA y grados 40 y 50 por 10 tallos en amarilla y morada', () => {
  const template = inventoryTemplate('p1', 'F1');
  assert.deepEqual(template.processed.varieties.slice(-4), ['SUMMERSAND', 'SWAN', 'CANDLELIGHT', 'WHITE OHARA']);
  for (const [key, process, grade] of [
    ['BG', 'LÁMINA AMARILLA', 40], ['BH', 'LÁMINA AMARILLA', 50],
    ['BI', 'LÁMINA MORADA', 40], ['BJ', 'LÁMINA MORADA', 50],
  ]) assert.deepEqual(template.processed.columns.find((column) => column.key === key), { key, process, grade, stems: 10 });
  const data = blankInventory();
  data.processed['1:20:BG'] = 2;
  data.processed['1:21:BJ'] = 3;
  assert.deepEqual(normalizeInventory(template, 2026, 10, data).processed, data.processed);
  assert.equal(inventorySummary(template, data, 'processed', 1).totals.stems, 50);
  assert.equal(templates.p1.processed.varieties[19], 'SWAN');
  assert.equal(templates.p2.processed.columns.length, 48);
});

test('nombres corregidos de variedades conservan sus posiciones y registros', () => {
  const varieties = templates.p1.processed.varieties;
  for (const [index, name] of [[7, 'MOODY BLUE'], [15, 'PINK OHARA'], [17, 'DEEP PURPLE'], [18, 'SUMMERSAND'], [19, 'SWAN']]) {
    assert.equal(varieties[index], name);
  }
  const data = blankInventory();
  data.processed['21:19:B'] = 2;
  assert.equal(inventorySummary(templates.p1, data, 'processed', 21).details[19].name, 'SWAN');
  assert.equal(inventorySummary(templates.p1, data, 'processed', 21).details[19].stems, 12);
});

test('flor que amanece de P2 guarda solo granel sin borrar datos históricos ocultos', async () => {
  const template = inventoryTemplate('p1_p2', 'F1');
  const period = [2040, 10];
  const historical = blankInventory();
  historical.processed['21:0:B'] = 2;
  historical.guard['0:1'] = 3;
  const legacyTemplate = { ...templates.p1_p2 };
  delete legacyTemplate.sections;
  await db.saveInventory(1, 'p1_p2', legacyTemplate, ...period, historical);
  const visible = normalizeInventory(template, ...period, (await db.getInventory(1, 'p1_p2', ...period)).data);
  assert.deepEqual(visible, { bulk: {} });
  visible.bulk['0:1'] = 4;
  const saved = await db.saveInventory(1, 'p1_p2', template, ...period, visible);
  assert.deepEqual(saved.data, { bulk: { '0:1': 4 } });
  const stored = (await db.getInventory(1, 'p1_p2', ...period)).data;
  assert.equal(stored.processed['21:0:B'], 2);
  assert.equal(stored.guard['0:1'], 3);
});

test('flor que amanece de P2 oculta las seis filas finales sin desplazar ni borrar sus registros', async () => {
  const template = inventoryTemplate('p1_p2', 'F1');
  assert.deepEqual(template.bulk.slice(23).map(({ name, retired }) => [name, retired]), [
    ['MONDIAL', true], ['QUEEN BERRY', true], ['PINK FLOYD', true],
    ['RUSCUS', true], ['GYSPO', true], ['EUCALIPTO', true],
  ]);
  assert.equal(template.bulk[10].name, 'MONDIAL');
  assert.equal(template.bulk[12].name, 'PINK FLOYD');
  const data = { bulk: { '10:1': 2, '12:1': 3, '22:1': 4, '23:1': 5, '24:1': 6,
    '25:1': 7, '26:1': 8, '27:1': 9, '28:1': 10, '23:FN': 11 } };
  const normalized = normalizeInventory(template, 2041, 10, data);
  assert.deepEqual(normalized.bulk, data.bulk);
  const total = (2 + 3 + 4) * 20;
  assert.equal(inventorySummary(template, normalized, 'bulk', 1).totals.stems, total);
  assert.equal(inventorySummary(template, normalized, 'bulk', 1).totals.fnStems, 0);
  assert.equal(inventoryMonthSummary(template, normalized, 2041, 10).stems, total);
  await db.saveInventory(1, 'p1_p2', template, 2041, 10, normalized);
  assert.deepEqual((await db.getInventory(1, 'p1_p2', 2041, 10)).data.bulk, data.bulk);
});

test('flor procesada multiplica por los tallos de cada presentación y aparta nacional', () => {
  const template = templates.p1;
  const data = blankInventory();
  data.processed['21:0:B'] = 2; // PVC de seis tallos, Freedom
  data.processed['21:1:E'] = 3; // Verde de veinticinco tallos, Blessing
  data.processed['21:0:AW'] = 4; // Nacional, sin factor en la plantilla
  const result = inventorySummary(template, data, 'processed', 21);
  assert.equal(result.totals.red, 12);
  assert.equal(result.totals.color, 75);
  assert.equal(result.totals.stems, 87);
  assert.equal(result.totals.unweighted, 4);
  assert.equal(inventorySummary(template, data, 'processed', 22).totals.stems, 0);
});

test('granel y guarde suman los días del mes y usan su propio factor por variedad', () => {
  const template = templates.p1;
  const data = blankInventory();
  data.bulk['0:1'] = 2;
  data.bulk['0:31'] = 1;
  data.guard['2:10'] = 3;
  assert.equal(inventorySummary(template, data, 'bulk', 1).totals.red, 75);
  assert.equal(inventorySummary(template, data, 'guard', 1).totals.red, 75);
});

test('FN suma tallos directos en granel sin aumentar tabacos ni afectar guarde', () => {
  for (const template of Object.values(templates)) {
    const data = blankInventory();
    data.bulk['0:1'] = 2;
    data.bulk['0:FN'] = 37;
    data.bulk['1:FN'] = 13;
    const result = inventorySummary(template, data, 'bulk', 1);
    assert.equal(result.details[0].units, 2);
    assert.equal(result.details[0].fnStems, 37);
    assert.equal(result.details[0].stems, 2 * template.bulk[0].stemsPerBunch + 37);
    assert.equal(result.totals.fnStems, 50);
    assert.equal(result.totals.stems, 2 * template.bulk[0].stemsPerBunch + 50);
    assert.deepEqual(normalizeInventory(template, 2026, 10, data).bulk, data.bulk);
    assert.equal(inventorySummary(template, data, 'guard', 1).totals.stems, 0);
  }
});

test('total mensual de tallos suma secciones y respeta inventario solo granel', () => {
  const data = blankInventory();
  data.processed['1:0:B'] = 2;
  data.processed['2:0:B'] = 1;
  data.bulk['0:1'] = 2;
  data.bulk['0:FN'] = 7;
  data.guard['0:1'] = 3;
  const full = inventoryMonthSummary(templates.p1, data, 2026, 10);
  assert.equal(full.sections.processed.stems, 18);
  const current = inventoryMonthSummary(templates.p1, data, 2026, 10, { processedDay: 2 });
  assert.equal(current.sections.processed.stems, 6);
  assert.equal(current.sections.bulk.stems, full.sections.bulk.stems);
  assert.equal(current.sections.guard.stems, full.sections.guard.stems);
  assert.equal(current.stems, full.stems - 12);
  for (const [section, values] of Object.entries(current.sections)) {
    assert.equal(current.varietiesBySection[section].reduce((sum, item) => sum + item.stems, 0), values.stems);
  }
  assert.throws(() => inventoryMonthSummary(templates.p1, data, 2026, 10, { processedDay: 32 }));
  assert.equal(full.sections.bulk.stems, 2 * templates.p1.bulk[0].stemsPerBunch + 7);
  assert.equal(full.sections.guard.stems, 3 * templates.p1.guard[0].stemsPerBunch);
  assert.equal(full.stems, Object.values(full.sections).reduce((sum, item) => sum + item.stems, 0));
  assert.equal(full.dailyStems[0], 12 + 2 * templates.p1.bulk[0].stemsPerBunch + 3 * templates.p1.guard[0].stemsPerBunch);
  assert.equal(full.dailyStems[1], 6);
  assert.equal(full.dailyStems.reduce((sum, stems) => sum + stems, 0) + 7, full.stems);
  const bulkOnly = inventoryMonthSummary(inventoryTemplate('p1_p2', 'F1'), data, 2026, 10);
  assert.deepEqual(Object.keys(bulkOnly.sections), ['bulk']);
  assert.equal(bulkOnly.dailyStems[0], 2 * templates.p1_p2.bulk[0].stemsPerBunch);
  assert.equal(bulkOnly.dailyStems[1], 0);
  assert.equal(bulkOnly.dailyStems.reduce((sum, stems) => sum + stems, 0) + 7, bulkOnly.stems);
});

test('total diario P2 suma granel y guarde y no cuenta FN ni filas retiradas', () => {
  const template = inventoryTemplate('p2', 'F2');
  const data = blankInventory();
  data.bulk['0:3'] = 2;
  data.guard['0:3'] = 3;
  data.bulk['0:FN'] = 11;
  data.guard['21:3'] = 9;
  const result = inventoryMonthSummary(template, data, 2026, 10);
  assert.equal(result.dailyStems[2], 5 * template.bulk[0].stemsPerBunch);
  assert.equal(result.dailyStems[3], 0);
  assert.equal(result.dailyStems.reduce((sum, stems) => sum + stems, 0) + 11, result.stems);
});

test('día 28 suma 100 tallos de todos los inventarios P1 sin incluir otro día ni P2', () => {
  const p1 = blankInventory();
  p1.processed['28:0:E'] = 1; // 25 tallos en ramos.
  p1.bulk['0:28'] = 1; // 25 tallos en granel.
  p1.guard['0:28'] = 1; // 25 tallos en guarde.
  p1.guard['0:27'] = 2; // Otro día: no debe sumarse al 28.
  const p1FromP2 = blankInventory();
  p1FromP2.bulk['0:28'] = 1; // 25 tallos en flor que amanece de P2.
  const p2 = blankInventory();
  p2.bulk['0:28'] = 2; // Otra finca: no debe sumarse a P1.
  const own = inventoryMonthSummary(inventoryTemplate('p1', 'F1'), p1, 2026, 10);
  const fromP2 = inventoryMonthSummary(inventoryTemplate('p1_p2', 'F1'), p1FromP2, 2026, 10);
  const otherFarm = inventoryMonthSummary(inventoryTemplate('p2', 'F2'), p2, 2026, 10);
  assert.equal(own.dailyStems[27], 75);
  assert.equal(fromP2.dailyStems[27], 25);
  assert.equal(own.dailyStems[27] + fromP2.dailyStems[27], 100);
  assert.equal(own.dailyStems[26], 50);
  assert.equal(otherFarm.dailyStems[27], 50);
});

test('valida finca, mes, día, variedad y columna antes de guardar', async () => {
  const template = inventoryTemplate('p2', 'F2');
  const legacyTemplate = { ...templates.p2 };
  delete legacyTemplate.sections;
  assert.throws(() => normalizeInventory(legacyTemplate, 2026, 2, { processed: { '32:0:B': 1 } }));
  assert.throws(() => normalizeInventory(legacyTemplate, 2026, 10, { processed: { '1:0:ZZ': 1 } }));
  assert.throws(() => normalizeInventory(template, 2026, 10, { bulk: { '999:1': 1 } }));
  assert.throws(() => normalizeInventory(template, 2026, 10, { guard: { '0:FN': 1 } }));
  assert.throws(() => normalizeInventory(template, 2026, 10, { bulk: { '0:FN': -1 } }));
  const data = blankInventory();
  data.bulk['0:21'] = 2;
  await db.saveInventory(2, 'p2', template, 2035, 10, data);
  const saved = await db.getInventory(2, 'p2', 2035, 10);
  assert.equal(saved.saved, true);
  assert.equal(saved.data.bulk['0:21'], 2);
  assert.equal((await db.getInventory(1, 'p1', 2035, 10)).saved, false);
});
