const test = require('node:test');
const assert = require('node:assert/strict');
const { AREA_PER_BED, P1_CAPACITY, capacityMetrics, capacityKey, validateCapacityInput } = require('../src/report-capacity');
const db = require('../src/db');

test('precarga plantas y camas de P1 sin duplicar combinaciones de variedad y bloque', async () => {
  const keys = P1_CAPACITY.map(([variety, block]) => capacityKey('F1', variety, block));
  assert.equal(new Set(keys).size, keys.length);
  assert.deepEqual(P1_CAPACITY.find(([variety, block]) => variety === 'FREEDOM' && block === '1'),
    ['FREEDOM', '1', 31318, 116]);
  assert.equal(capacityKey('F1', 'Freedom', '1-A'), capacityKey('F1', 'FREEDOM', '1.1'));
  const rows = await db.getReportCapacity('F1');
  assert.ok(rows.some((row) => row.variety === 'FREEDOM' && row.block === '1.1' && row.plants === 5925));
});

test('coeficiente, área y flor por metro cuadrado siguen la planilla', () => {
  const result = capacityMetrics(476993, 31318, 116, 12);
  assert.equal(AREA_PER_BED, 47.6);
  assert.equal(result.area, 5521.6);
  assert.ok(Math.abs(result.coefficient - 1.26924) < 0.001);
  assert.ok(Math.abs(result.flowersPerM2 - 86.386) < 0.01);
  assert.deepEqual(capacityMetrics(100, null, null, 1),
    { coefficient: null, area: null, flowersPerM2: null });
});

test('plantas y camas se validan y se guardan por finca, bloque y variedad', async () => {
  assert.throws(() => validateCapacityInput({ farmCode: 'F1', variety: 'Freedom', block: '1', plants: -2, beds: 1 }));
  assert.throws(() => validateCapacityInput({ farmCode: 'F1', variety: 'Freedom', block: '1', plants: 3.5, beds: 1 }));
  const saved = await db.saveReportCapacity({ farmCode: 'F2', variety: 'Vendela', block: '8', plants: 9000, beds: 40 });
  assert.deepEqual(saved, { farmCode: 'F2', variety: 'VENDELA', block: '8', plants: 9000, beds: 40 });
  assert.ok((await db.getReportCapacity('F2')).some((row) => row.variety === 'VENDELA' && row.beds === 40));
});
