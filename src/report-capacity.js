const AREA_PER_BED = 47.6;

// Plantas y camas de P1 según la planilla de referencia; cada valor puede editarse después.
const P1_CAPACITY = [
  ['FREEDOM', '1', 31318, 116], ['FREEDOM', '2', 34902, 126],
  ['FREEDOM', '3', 31500, 136], ['FREEDOM', '4', 37740, 148],
  ['FREEDOM', '5', 10400, 50], ['FREEDOM', '6', 34260, 130],
  ['FREEDOM', '12', 36300, 150], ['FREEDOM', '1.1', 5925, 22],
  ['VENDELA', '8', 9480, 40], ['VENDELA', '9', 8920, 40],
  ['MONDIAL', '11', 15600, 74], ['MONDIAL', '5', 9000, 30],
  ['MONDIAL', '7', 18080, 70], ['MONDIAL', '9', 12800, 40],
  ['MONDIAL', '10', 8100, 30], ['WHITE OHARA', '5', 430, 2],
  ['PINK MONDIAL', '5', 11080, 42], ['PINK OHARA', '5', 472, 2],
  ['BLESSING', '10', 1300, 4], ['PINK FLOYD', '9', 6730, 26],
  ['QUEEN BERRY', '5', 8010, 30], ['QUEEN BERRY', '7', 5400, 20],
  ['MOODY BLUES', '5', 1600, 18], ['MOODY BLUES', '7', 2800, 10],
  ['HUMMER', '10', 9760, 40], ['MOMENTUM', '7', 8410, 30],
  ['YELLOW BIKINI', '8', 8900, 40], ['CORAL REEF', '9', 5600, 24],
  ['HILUX', '10', 11700, 38], ['QUICK SAND', '5', 1600, 5],
  ['QUICK SAND', '8', 2800, 10], ['TIFFANY', '8', 9960, 40],
  ['EXPLORER', '5', 3200, 10], ['DANCING RED', '5', 220, 1],
];

function normalizeVariety(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLocaleUpperCase('es-CO');
}

function normalizeBlock(value) {
  const block = String(value ?? '').trim().toLocaleUpperCase('es-CO');
  if (block === '1-A') return '1.1';
  return /^\d+(?:\.\d+)?$/.test(block) ? String(Number(block)) : block;
}

function capacityKey(farmCode, variety, block) {
  return `${farmCode}\u0000${normalizeVariety(variety)}\u0000${normalizeBlock(block)}`;
}

function validateCapacityInput(input) {
  const farmCode = input?.farmCode;
  const variety = normalizeVariety(input?.variety);
  const block = normalizeBlock(input?.block);
  if (!['F1', 'F2'].includes(farmCode) || !variety || variety.length > 120 || !block || block.length > 60) {
    throw new Error('Finca, variedad o bloque inválido');
  }
  const quantity = (value, label, maximum) => {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    if (!Number.isInteger(number) || number < 0 || number > maximum) throw new Error(`${label} inválido`);
    return number;
  };
  return { farmCode, variety, block,
    plants: quantity(input.plants, 'Número de plantas', 10000000),
    beds: quantity(input.beds, 'Número de camas', 100000) };
}

function capacityMetrics(total, plants, beds, months) {
  const area = beds === null || beds === undefined ? null : beds * AREA_PER_BED;
  return {
    coefficient: plants > 0 && months > 0 ? total / plants / months : null,
    area,
    flowersPerM2: area > 0 ? total / area : null,
  };
}

module.exports = { AREA_PER_BED, P1_CAPACITY, normalizeVariety, normalizeBlock,
  capacityKey, validateCapacityInput, capacityMetrics };
