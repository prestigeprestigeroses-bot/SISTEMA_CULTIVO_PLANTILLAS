const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');

process.env.NODE_ENV = 'test';
process.env.LOCAL_TEST_PASSWORD = '12345';
process.env.SESSION_SECRET = 'test-session-secret-with-at-least-32-characters';
delete process.env.DATABASE_URL;

const { app } = require('../server');
const db = require('../src/db');
const { inventoryTemplate, blankInventory } = require('../src/inventory');

test('consulta genera el Excel total finca de un cierre anterior', async () => {
  const own = blankInventory();
  own.processed['1:0:B'] = 2;
  own.bulk['0:1'] = 1;
  own.guard['0:1'] = 1;
  await db.saveInventory(1, 'p1', inventoryTemplate('p1', 'F1'), 2088, 12, own,
    new Date('2088-12-01T15:00:00Z'));
  await db.saveInventory(1, 'p1_p2', inventoryTemplate('p1_p2', 'F1'), 2088, 12,
    { bulk: { '0:1': 2 } }, new Date('2088-12-01T15:00:00Z'));
  own.processed['2:0:B'] = 10;
  own.bulk['0:1'] = 3;
  await db.saveInventory(1, 'p1', inventoryTemplate('p1', 'F1'), 2088, 12, own,
    new Date('2088-12-02T15:00:00Z'));

  const route = app._router.stack.find((layer) =>
    layer.route?.path === '/api/reports/inventory-summary/:farmId/:year/:month.xlsx')
    .route.stack.at(-1).handle;
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    send(buffer) { this.buffer = buffer; },
  };
  await route({ params: { farmId: '1', year: '2088', month: '12' }, query: { date: '2088-12-01' } },
    res, (error) => { throw error; });
  assert.match(res.headers['content-disposition'], /2088-12-01/);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(res.buffer);
  const sheet = workbook.getWorksheet('Por variedad');
  const total = sheet.getRow(sheet.rowCount).values.slice(2);
  assert.deepEqual(total, [12, 25, 25, 50, 112]);

  const inventoryRoute = app._router.stack.find((layer) =>
    layer.route?.path === '/api/reports/inventory/:farmId/:templateKey/:year/:month.xlsx')
    .route.stack.at(-1).handle;
  const inventoryRes = {
    headers: {},
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    send(buffer) { this.buffer = buffer; },
  };
  await inventoryRoute({ params: { farmId: '1', templateKey: 'p1', year: '2088', month: '12' },
    query: { date: '2088-12-01' } }, inventoryRes, (error) => { throw error; });
  const inventory = new ExcelJS.Workbook();
  await inventory.xlsx.load(inventoryRes.buffer);
  assert.equal(inventory.getWorksheet('Resumen').getCell('B8').value, 62);
});

test('la consulta recupera los ingresos de la fecha sin arrastrarlos al día siguiente', async () => {
  await db.saveInventory(2, 'p2', inventoryTemplate('p2', 'F2'), 2087, 11,
    { bulk: { '0:11': 3 } }, new Date('2087-11-12T15:00:00Z'));
  const route = app._router.stack.find((layer) =>
    layer.route?.path === '/api/inventory/snapshot/:farmId/:year/:month/:date')
    .route.stack.at(-1).handle;
  async function query(date) {
    const res = { json(value) { this.value = value; } };
    await route({ params: { farmId: '2', year: '2087', month: '11', date },
      query: { flowerDay: date.endsWith('12') ? '11' : '13' } }, res, (error) => { throw error; });
    return res.value;
  }
  const previous = await query('2087-11-12');
  assert.equal(previous.fullSnapshot, true);
  assert.equal(previous.totalStems, 3 * inventoryTemplate('p2', 'F2').bulk[0].stemsPerBunch);
  const later = await query('2087-11-13');
  assert.equal(later.hasEntries, false);
  assert.equal(later.totalStems, 0);
  assert.equal(later.fullSnapshot, false);
});

test('una planilla mensual sin copia fechada se ofrece solo como referencia', async () => {
  await db.saveInventory(2, 'p2', inventoryTemplate('p2', 'F2'), 2086, 11,
    { bulk: { '0:28': 3 } }, new Date('2086-12-01T15:00:00Z'), { capture: false });
  const route = app._router.stack.find((layer) =>
    layer.route?.path === '/api/inventory/snapshot/:farmId/:year/:month/:date')
    .route.stack.at(-1).handle;
  const res = { json(value) { this.value = value; } };
  await route({ params: { farmId: '2', year: '2086', month: '11', date: '2086-11-13' } },
    res, (error) => { throw error; });
  assert.equal(res.value.totalStems, 0);
  assert.equal(res.value.referenceStems, 3 * inventoryTemplate('p2', 'F2').bulk[0].stemsPerBunch);
  assert.equal(res.value.monthlyFallback, true);
  assert.equal(res.value.fullSnapshot, false);
});

test('el total de la fecha roja incluye varios días de flor y conserva la copia anterior', async () => {
  const template = inventoryTemplate('p2', 'F2');
  await db.saveInventory(2, 'p2', template, 2085, 11,
    { bulk: { '0:2': 2, '0:17': 3 }, guard: { '0:8': 1 } }, new Date('2085-11-18T15:00:00Z'));
  await db.saveInventory(2, 'p2', template, 2085, 11,
    { bulk: { '0:2': 4, '0:17': 3 }, guard: { '0:8': 1 } }, new Date('2085-11-19T15:00:00Z'));
  const { inventoryMonthSummary } = require('../src/inventory');
  const first = await db.getInventorySnapshot(2, 2085, 11, '2085-11-18');
  const second = await db.getInventorySnapshot(2, 2085, 11, '2085-11-19');
  assert.equal(first.totalStems, inventoryMonthSummary(template,
    { processed: {}, bulk: { '0:2': 2, '0:17': 3 }, guard: { '0:8': 1 } }, 2085, 11).stems);
  assert.ok(second.totalStems > first.totalStems);
});

test('el total de hoy conserva la planilla completa de granel y guarde', async () => {
  const template = inventoryTemplate('p2', 'F2');
  const date = db.inventoryEntryDate();
  const [year, month] = date.split('-').map(Number);
  await db.saveInventory(2, 'p2', template, year, month, { bulk: { '0:2': 2, '0:17': 3 } });
  await db.saveInventory(2, 'p2', template, year, month,
    { bulk: { '0:2': 4, '0:17': 3 }, guard: { '0:8': 1 } }, new Date(), { capture: false });
  const route = app._router.stack.find((layer) =>
    layer.route?.path === '/api/inventory/snapshot/:farmId/:year/:month/:date').route.stack.at(-1).handle;
  const res = { json(value) { this.value = value; } };
  await route({ params: { farmId: '2', year, month, date }, query: { flowerDay: '17' } }, res, (error) => { throw error; });
  const { inventoryMonthSummary } = require('../src/inventory');
  assert.equal(res.value.totalStems, inventoryMonthSummary(template,
    { processed: {}, bulk: { '0:2': 4, '0:17': 3 }, guard: { '0:8': 1 } }, year, month).stems);
});

test('granel, guarde y flor que amanece conservan sus 31 días al consultar sin ingresos', async () => {
  const date = new Date('2083-11-12T16:00:00Z');
  await db.saveInventory(1, 'p1_p2', inventoryTemplate('p1_p2', 'F1'), 2083, 11, { bulk: { '0:11': 2 } }, date);
  await db.saveInventory(1, 'p1', inventoryTemplate('p1', 'F1'), 2083, 11,
    { bulk: { '0:11': 3, '0:31': 2 }, guard: { '0:11': 4 } }, date);
  const route = app._router.stack.find((layer) =>
    layer.route?.path === '/api/inventory/snapshot/:farmId/:year/:month/:date').route.stack.at(-1).handle;
  const res = { json(value) { this.value = value; } };
  await route({ params: { farmId: '1', year: '2083', month: '11', date: '2083-11-13' } },
    res, (error) => { throw error; });
  const p1 = res.value.inventories.find((item) => item.key === 'p1');
  const fromP2 = res.value.inventories.find((item) => item.key === 'p1_p2');
  assert.equal(res.value.totalStems, 0);
  assert.equal(res.value.monthlyFallback, true);
  assert.equal(p1.sections.bulk.stems, 5 * inventoryTemplate('p1', 'F1').bulk[0].stemsPerBunch);
  assert.equal(p1.sections.guard.stems, 4 * inventoryTemplate('p1', 'F1').guard[0].stemsPerBunch);
  assert.equal(fromP2.sections.bulk.stems, 2 * inventoryTemplate('p1_p2', 'F1').bulk[0].stemsPerBunch);
});

test('recupera la planilla completa de una fecha histórica con capturas parciales', async () => {
  const template = inventoryTemplate('p2', 'F2');
  await db.saveInventory(2, 'p2', template, 2082, 11,
    { bulk: { '0:1': 2, '0:31': 3 }, guard: { '0:4': 1 } }, new Date('2082-11-04T16:00:00Z'));
  await db.saveInventory(2, 'p2', template, 2082, 11,
    { bulk: { '0:1': 4, '0:31': 3 }, guard: { '0:4': 1 } }, new Date('2082-11-05T16:00:00Z'));
  const route = app._router.stack.find((layer) =>
    layer.route?.path === '/api/inventory/snapshot/:farmId/:year/:month/:date').route.stack.at(-1).handle;
  const res = { json(value) { this.value = value; } };
  await route({ params: { farmId: '2', year: '2082', month: '11', date: '2082-11-05' } },
    res, (error) => { throw error; });
  assert.equal(res.value.totalStems, 7 * template.bulk[0].stemsPerBunch + template.guard[0].stemsPerBunch);
});

test('Ramos histórico usa exclusivamente la fecha consultada', async () => {
  const { inventoryTemplate, inventoryMonthSummary } = require('../src/inventory');
  const template = inventoryTemplate('p1', 'F1');
  await db.saveP1RamosDaily({ '12:0:B': 2 }, new Date('2084-11-12T16:00:00Z'), 12);
  await db.saveP1RamosDaily({ '13:0:B': 7 }, new Date('2084-11-13T16:00:00Z'), 13);
  for (const [date, data] of [['2084-11-12', { '12:0:B': 2 }], ['2084-11-13', { '13:0:B': 7 }]]) {
    const snapshot = await db.getInventorySnapshot(1, 2084, 11, date);
    const expected = inventoryMonthSummary(template, { processed: data, bulk: {}, guard: {} }, 2084, 11, { currentRamos: true });
    assert.equal(snapshot.inventories.find((item) => item.key === 'p1').sections.processed.stems, expected.sections.processed.stems);
  }
});
