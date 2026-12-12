const FIELDS = ['date', 'farmCode', 'farmName', 'weekYear', 'weekNumber', 'production',
  'block', 'variety', 'projected', 'actual', 'arrangements', 'weeklyTarget', 'notes', 'recordId', 'dayOfWeek'];

function dateValue(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Fecha de informe inválida');
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error('Fecha de informe inválida');
  }
  return date;
}

function validateGeneralReportFilters(query) {
  const fromDate = dateValue(query.from);
  const toDate = dateValue(query.to);
  if (fromDate > toDate || toDate - fromDate > 366 * 3 * 86400000) {
    throw new Error('Selecciona un rango válido de máximo 3 años');
  }
  const farm = query.farm || '';
  if (!['', 'F1', 'F2'].includes(farm)) throw new Error('Finca inválida');
  const field = query.field || '';
  if (field && !FIELDS.includes(field)) throw new Error('Campo de búsqueda inválido');
  const text = (value) => typeof value === 'string' ? value.trim() : '';
  const block = text(query.block);
  const variety = text(query.variety);
  const search = text(query.search);
  if ([block, variety, search].some((value) => value.length > 120)) throw new Error('Filtro demasiado largo');
  const page = Number(query.page || 1);
  if (!Number.isInteger(page) || page < 1 || page > 100000) throw new Error('Página inválida');
  return { from: query.from, to: query.to, farm, block, variety, field, search, page };
}

function normalized(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function buildGeneralReport(rows, filters) {
  const farmRows = filters.farm ? rows.filter((row) => row.farmCode === filters.farm) : rows;
  const options = {
    blocks: [...new Set(farmRows.map((row) => row.block))].sort((a, b) => a.localeCompare(b, 'es')),
    varieties: [...new Set(farmRows.map((row) => row.variety))].sort((a, b) => a.localeCompare(b, 'es')),
  };
  const selected = farmRows.filter((row) => {
    if (filters.block && row.block !== filters.block) return false;
    if (filters.variety && row.variety !== filters.variety) return false;
    if (!filters.search) return true;
    const values = filters.field ? [row[filters.field]] : FIELDS.map((field) => row[field]);
    return values.some((value) => normalized(value).includes(normalized(filters.search)));
  });
  const byFarm = { F1: { projected: 0, actual: 0 }, F2: { projected: 0, actual: 0 } };
  for (const row of selected) {
    byFarm[row.farmCode].projected += row.projected;
    byFarm[row.farmCode].actual += row.actual;
  }
  const pageSize = 100;
  const pages = Math.max(1, Math.ceil(selected.length / pageSize));
  const page = Math.min(filters.page, pages);
  return { filters: { ...filters, page }, options, totalRows: selected.length, pages,
    totals: { projected: byFarm.F1.projected + byFarm.F2.projected,
      actual: byFarm.F1.actual + byFarm.F2.actual, byFarm },
    rows: selected.slice((page - 1) * pageSize, page * pageSize) };
}

module.exports = { FIELDS, validateGeneralReportFilters, buildGeneralReport };
