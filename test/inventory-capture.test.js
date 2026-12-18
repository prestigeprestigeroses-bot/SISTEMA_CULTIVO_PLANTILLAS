const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../src/db');
const { inventoryTemplate } = require('../src/inventory');
const { flowerDayCapture, captureInventory, previousFlowerDay } = require('../src/inventory-capture');

test('el inventario del 18 incluye la flor del 17 en cada sección', async () => {
  assert.equal(previousFlowerDay('2026-12-18'), 17);
  assert.equal(previousFlowerDay('2027-01-01'), 31);
  const data = { processed: { '17:0:B': 2, '16:0:B': 9 },
    bulk: { '0:17': 3, '0:16': 8, '0:FN': 1 }, guard: { '0:17': 4, '0:16': 7 } };
  const selected = captureInventory(flowerDayCapture(data, ['processed', 'bulk', 'guard'], 17));
  assert.deepEqual(selected.processed, { '17:0:B': 2 });
  assert.deepEqual(selected.bulk, { '0:17': 3, '0:FN': 1 });
  assert.deepEqual(selected.guard, { '0:17': 4 });
});

test('la fecha de ingreso es independiente del día de flor y un día sin cambios queda vacío', async () => {
  const template = inventoryTemplate('p2', 'F2');
  await db.saveInventory(2, 'p2', template, 2037, 11, { bulk: { '0:28': 3 } }, new Date('2037-11-12T16:00:00Z'));
  assert.equal((await db.getInventoryCaptures(2, 'F2', 2037, 11, '2037-11-12'))[0].data.bulk['0:28'], 3);
  assert.deepEqual(await db.getInventoryCaptures(2, 'F2', 2037, 11, '2037-11-13'), []);
  await db.saveInventory(2, 'p2', template, 2037, 11, { bulk: { '0:28': 4 } }, new Date('2037-11-14T16:00:00Z'));
  assert.equal((await db.getInventoryCaptures(2, 'F2', 2037, 11, '2037-11-14'))[0].data.bulk['0:28'], 4);
});
