const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../src/db');
const { inventoryTemplate } = require('../src/inventory');

test('la fecha de ingreso es independiente del día de flor y un día sin cambios queda vacío', async () => {
  const template = inventoryTemplate('p2', 'F2');
  await db.saveInventory(2, 'p2', template, 2037, 11, { bulk: { '0:28': 3 } }, new Date('2037-11-12T16:00:00Z'));
  assert.equal((await db.getInventoryCaptures(2, 'F2', 2037, 11, '2037-11-12'))[0].data.bulk['0:28'], 3);
  assert.deepEqual(await db.getInventoryCaptures(2, 'F2', 2037, 11, '2037-11-13'), []);
  await db.saveInventory(2, 'p2', template, 2037, 11, { bulk: { '0:28': 4 } }, new Date('2037-11-14T16:00:00Z'));
  assert.equal((await db.getInventoryCaptures(2, 'F2', 2037, 11, '2037-11-14'))[0].data.bulk['0:28'], 4);
});
