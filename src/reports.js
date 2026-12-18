const ExcelJS = require('exceljs');
const { derivedFieldData } = require('./field-data');
const { availableSections, inventoryMonthSummary, inventorySummary, normalizeInventory } = require('./inventory');

const DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const SECTION_NAMES = { processed: 'Inventario ramos', bulk: 'Flor a granel', guard: 'Flor de guarde' };

function newWorkbook() {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Flor Semanal';
  return workbook;
}

function setupSheet(workbook, name, title, farm, period, headers) {
  const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 4, xSplit: 1 }] });
  const accent = farm.code === 'F2' ? 'FF087B89' : 'FF567327';
  sheet.mergeCells(1, 1, 1, headers.length);
  sheet.getCell(1, 1).value = title;
  sheet.getCell(1, 1).font = { bold: true, size: 16, color: { argb: 'FFFFFFFF' } };
  sheet.getCell(1, 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: accent } };
  sheet.getRow(1).height = 31;
  sheet.mergeCells(2, 1, 2, headers.length);
  sheet.getCell(2, 1).value = `${farm.name} · ${period}`;
  sheet.getCell(2, 1).font = { bold: true, color: { argb: accent } };
  sheet.getRow(4).values = headers;
  sheet.getRow(4).eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: accent } };
    cell.alignment = { wrapText: true, vertical: 'middle' };
  });
  sheet.getRow(4).height = 28;
  sheet.getColumn(1).width = 27;
  for (let column = 2; column <= headers.length; column += 1) sheet.getColumn(column).width = 17;
  return sheet;
}

function appendTotals(sheet, label, values) {
  const row = sheet.addRow([label, ...values]);
  row.font = { bold: true };
  row.eachCell((cell) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFEDA6' } }; });
  return row;
}

async function buildFieldWorkbook({ farm, year, week, data, kind }) {
  if (!['climate', 'water'].includes(kind)) throw new Error('Proceso inválido');
  const derived = derivedFieldData(farm.code, data);
  const workbook = newWorkbook();
  const climate = kind === 'climate';
  const title = climate ? 'TEMPERATURA Y PRECIPITACIÓN' : 'REGISTRO HÍDRICO';
  const sheet = setupSheet(workbook, climate ? 'Temperatura' : 'Registro hídrico', title, farm,
    `Año ${year} · Semana ${week}`, ['REGISTRO', ...DAYS, climate ? 'PROMEDIO' : 'ACUMULADO']);
  const rows = climate
    ? [
      ['Temperatura mínima (°C)', 'minTemp'],
      ['Temperatura máxima (°C)', 'maxTemp'],
      ['Humedad (%)', 'humidity'],
      ['Precipitación (ml)', 'precipitation'],
    ].map(([label, key]) => [label, ...derived.data.climate[key], derived.climateAverage[key]])
    : [
      ...(farm.code === 'F1' ? [
        ['Lectura inicial (m³)', ...derived.data.water.initial, null],
        ['Lectura final (m³)', ...derived.data.water.final, null],
      ] : [
        ['Goteo (m³)', ...derived.data.water.drip, derived.totalDrip],
        ['Cacho (m³)', ...derived.data.water.hose, derived.totalHose],
      ]),
      ['Consumo diario (m³)', ...derived.daily, derived.totalDaily],
      ['Consumo por cama (L)', ...derived.litersPerBed, derived.totalLitersPerBed],
    ];
  rows.forEach((row) => sheet.addRow(row));
  if (!climate) sheet.addRow(['Número de camas', derived.data.beds]);
  for (let row = 5; row <= 4 + rows.length; row += 1) {
    for (let col = 2; col <= 9; col += 1) sheet.getCell(row, col).numFmt = '#,##0.00';
    sheet.getCell(row, 9).font = { bold: true };
    sheet.getCell(row, 9).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFEDA6' } };
  }
  return workbook.xlsx.writeBuffer();
}

function addInventorySection(workbook, farm, period, template, data, section, year, month, processedDay) {
  const sheet = setupSheet(workbook, SECTION_NAMES[section], `${SECTION_NAMES[section].toUpperCase()} · ${template.label.toUpperCase()}`,
    farm, period, section === 'processed'
      ? ['DÍA', 'VARIEDAD', 'LÁMINA', 'GRADO', 'UNIDADES', 'TALLOS / UNIDAD', 'TALLOS']
      : ['DÍA', 'VARIEDAD', 'TABACOS', 'TALLOS / TABACO', 'TALLOS']);
  sheet.getColumn(2).width = 27;
  if (section === 'processed') {
    sheet.getColumn(3).width = 23;
    for (const [key, value] of Object.entries(data.processed || {})) {
      const [day, index, columnKey] = key.split(':');
      const column = template.processed.columns.find((item) => item.key === columnKey);
      sheet.addRow([Number(day), template.processed.varieties[Number(index)], column.process,
        column.grade, value, column.stems, column.stems === null ? null : value * column.stems]);
    }
  } else {
    for (const [key, value] of Object.entries(data[section] || {})) {
      const [index, day] = key.split(':');
      const item = template[section][Number(index)];
      if (item.retired) continue;
      sheet.addRow([day === 'FN' ? 'FN' : Number(day), item.name, day === 'FN' ? null : value,
        day === 'FN' ? null : item.stemsPerBunch, day === 'FN' ? value : item.stemsPerBunch === null ? null : value * item.stemsPerBunch]);
    }
  }
  const monthSummary = inventoryMonthSummary(template, data, year, month,
    { currentRamos: processedDay === undefined && template.farmCode === 'F1' && template.label === 'Inventario P1' }).sections[section];
  if (section === 'processed' && processedDay !== undefined) {
    const current = inventoryMonthSummary(template, data, year, month, { processedDay }).sections.processed;
    appendTotals(sheet, `TOTAL DÍA ${processedDay}`, [null, null, null, current.units, null, current.stems]);
    appendTotals(sheet, 'HISTÓRICO 31 DÍAS', [null, null, null, monthSummary.units, null, monthSummary.stems]);
  } else {
    const totals = section === 'processed'
      ? [null, null, null, monthSummary.units, null, monthSummary.stems]
      : [null, monthSummary.units, null, monthSummary.stems];
    appendTotals(sheet, 'TOTAL MES', totals);
  }
  sheet.addRow(['FN se registra en tallos directos. Las cantidades sin factor no se suman como tallos.']);
  return sheet;
}

async function buildInventoryWorkbook({ farm, template, year, month, data, processedDay }) {
  const normalized = normalizeInventory(template, year, month, data);
  const workbook = newWorkbook();
  const period = `${year}-${String(month).padStart(2, '0')}${template.processed && processedDay !== undefined ? ` · Ramos día ${processedDay}` : ''}`;
  const summary = inventoryMonthSummary(template, normalized, year, month, { processedDay, currentRamos: template.farmCode === 'F1' && template.label === 'Inventario P1' });
  const sheet = setupSheet(workbook, 'Resumen', `INVENTARIO · ${template.label.toUpperCase()}`, farm, period,
    ['SECCIÓN', 'TALLOS', 'TABACOS / UNIDADES', 'FN TALLOS', 'SIN CONVERSIÓN']);
  for (const section of availableSections(template)) {
    const item = summary.sections[section];
    sheet.addRow([SECTION_NAMES[section], item.stems, item.units, item.fnStems, item.unweighted]);
  }
  appendTotals(sheet, 'TOTAL INVENTARIO', [summary.stems]);
  for (const section of availableSections(template)) addInventorySection(workbook, farm, period, template, normalized, section, year, month, processedDay);
  return workbook.xlsx.writeBuffer();
}

async function buildFarmInventoryWorkbook({ farm, year, month, summaries, processedDay }) {
  const workbook = newWorkbook();
  const period = `${year}-${String(month).padStart(2, '0')}${farm.code === 'F1' && processedDay !== undefined ? ` · Ramos día ${processedDay}` : ''}`;
  const sheet = setupSheet(workbook, 'Total finca', 'TALLOS DE TODOS LOS INVENTARIOS', farm, period,
    ['INVENTARIO', 'SECCIÓN', 'TALLOS']);
  let total = 0;
  for (const item of summaries) {
    for (const [section, values] of Object.entries(item.summary.sections)) {
      sheet.addRow([item.label, SECTION_NAMES[section], values.stems]);
      total += values.stems;
    }
    appendTotals(sheet, `TOTAL ${item.label.toUpperCase()}`, [null, item.summary.stems]);
  }
  appendTotals(sheet, 'TOTAL FINCA', [null, total]);
  sheet.getColumn(1).width = 35;
  sheet.getColumn(2).width = 25;

  const columns = summaries.flatMap((item) => Object.keys(item.summary.sections).map((section) => ({
    label: item.key === 'p1_p2' || item.label === 'Flor que amanece de P2' ? item.label : SECTION_NAMES[section],
    varieties: item.summary.varietiesBySection?.[section] || [],
  })));
  const breakdown = new Map();
  for (let index = 0; index < columns.length; index += 1) {
    for (const variety of columns[index].varieties) {
      if (!breakdown.has(variety.name)) breakdown.set(variety.name, Array(columns.length).fill(0));
      breakdown.get(variety.name)[index] += variety.stems;
    }
  }
  const varietySheet = setupSheet(workbook, 'Por variedad', 'TOTAL DE TALLOS POR VARIEDAD', farm, period,
    ['VARIEDAD', ...columns.map((item) => item.label), 'TOTAL TALLOS']);
  varietySheet.getColumn(1).width = 29;
  columns.forEach((_, index) => { varietySheet.getColumn(index + 2).width = 28; });
  for (let column = 2; column <= varietySheet.columnCount; column += 1) {
    varietySheet.getColumn(column).numFmt = '#,##0';
  }
  const totalsBySection = Array(columns.length).fill(0);
  for (const [name, values] of [...breakdown].sort(([left], [right]) => left.localeCompare(right, 'es'))) {
    values.forEach((value, index) => { totalsBySection[index] += value; });
    varietySheet.addRow([name, ...values, values.reduce((sum, value) => sum + value, 0)]);
  }
  appendTotals(varietySheet, 'TOTAL FINCA', [...totalsBySection, total]);
  return workbook.xlsx.writeBuffer();
}

module.exports = { buildFieldWorkbook, buildInventoryWorkbook, buildFarmInventoryWorkbook };
