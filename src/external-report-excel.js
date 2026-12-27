const ExcelJS = require('exceljs');

async function buildExternalFarmWorkbook(item, filters) {
  const workbook = new ExcelJS.Workbook();
  const farm = item.farmCode === 'F1' ? 'P1' : 'P2';
  const addSheet = (name, headers, rows) => {
    const sheet = workbook.addWorksheet(name);
    sheet.addRow([`Finca ${farm} · ${filters.from} a ${filters.to}`]);
    sheet.addRow(headers);
    rows.forEach((row) => sheet.addRow(row));
    sheet.addRow(['TOTAL', item.stems]);
    sheet.getRow(2).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: farm === 'P1' ? 'FF287349' : 'FF23659B' } };
    sheet.columns.forEach((col) => { col.width = 24; });
    sheet.views = [{ state: 'frozen', ySplit: 2 }];
  };
  const grouped = (field) => {
    const map = new Map();
    for (const row of item.monthly || []) map.set(row[field], (map.get(row[field]) || 0) + row.stems);
    return [...map].sort(([a], [b]) => a.localeCompare(b, 'es', { numeric: true }));
  };
  addSheet('Resumen', ['Finca', 'Tallos'], [[farm, item.stems]]);
  addSheet('Por bloque', ['Bloque', 'Tallos'], grouped('block'));
  addSheet('Por variedad', ['Variedad', 'Tallos'], grouped('variety'));
  return workbook.xlsx.writeBuffer();
}

module.exports = { buildExternalFarmWorkbook };
