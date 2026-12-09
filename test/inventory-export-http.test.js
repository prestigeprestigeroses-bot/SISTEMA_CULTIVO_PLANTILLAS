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
