require('dotenv').config();

const path = require('path');
const express = require('express');
const db = require('./src/db');
const { buildProjectionWorkbook } = require('./src/excel');
const { assertWeek, isoWeekStart } = require('./src/week');
const { derivedFieldData } = require('./src/field-data');
const { templates, inventoryTemplate, normalizeInventory, inventorySummary, inventoryMonthSummary } = require('./src/inventory');
const { selectFlowerDay } = require('./src/inventory-capture');
const { buildFieldWorkbook, buildInventoryWorkbook, buildFarmInventoryWorkbook } = require('./src/reports');
const { createAuth } = require('./src/auth');
const { createReportsAuth } = require('./src/reports-auth');
const { createExternalProduction, validateExternalFilters } = require('./src/external-production');
const { buildExternalFarmWorkbook } = require('./src/external-report-excel');

const app = express();
const port = Number(process.env.PORT) || 3000;
const secureDeployment = process.env.NODE_ENV === 'production' || Boolean(process.env.RAILWAY_ENVIRONMENT);
const localTestMode = !secureDeployment && process.env.LOCAL_TEST_PASSWORD === '12345';
const auth = createAuth({
  productionPassword: localTestMode ? process.env.LOCAL_TEST_PASSWORD : process.env.AUTH_PRODUCTION_PASSWORD,
  postharvestPassword: localTestMode ? process.env.LOCAL_TEST_PASSWORD : process.env.AUTH_POSCOSECHA_PASSWORD,
  viewerPassword: localTestMode ? process.env.LOCAL_TEST_PASSWORD : process.env.AUTH_VIEWER_PASSWORD,
  sessionSecret: process.env.SESSION_SECRET,
  secure: secureDeployment,
  allowInsecureLocal: localTestMode,
});
const reportsAuth = createReportsAuth({
  password: process.env.AUTH_INFORMES_PASSWORD || (localTestMode ? process.env.LOCAL_TEST_PASSWORD : undefined),
  viewerPassword: process.env.AUTH_VIEWER_PASSWORD,
  sessionSecret: process.env.SESSION_SECRET,
  secure: secureDeployment,
});
const externalProduction = createExternalProduction({
  urls: { F1: process.env.EXTERNAL_P1_DATABASE_URL, F2: process.env.EXTERNAL_P2_DATABASE_URL },
  timeZone: process.env.INVENTORY_TIME_ZONE || 'America/Bogota',
});

app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/api', (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
app.use('/api', auth.requireSameOrigin);

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function validateFarmId(value) {
  const farmId = Number(value);
  if (!Number.isInteger(farmId) || farmId < 1) throw new Error('Finca inválida');
  return farmId;
}

function validateInventoryPeriod(yearValue, monthValue) {
  const year = Number(yearValue);
  const month = Number(monthValue);
  if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error('Mes de inventario inválido');
  }
  return { year, month };
}

function validateInventoryDate(value, year, month) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Fecha de inventario inválida');
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value ||
    !value.startsWith(`${year}-${String(month).padStart(2, '0')}-`)) {
    throw new Error('Fecha de inventario inválida');
  }
  return value;
}

async function farmById(farmId) {
  const farm = (await db.getFarms()).find((item) => Number(item.id) === farmId);
  if (!farm) throw new Error('Finca inválida');
  return farm;
}

function sendWorkbook(res, buffer, filename) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buffer);
}

async function farmInventorySummary(farm, year, month, processedDay = Number(db.inventoryEntryDate().slice(-2))) {
  const inventories = await db.getFarmInventories(farm.id, farm.code, year, month);
  if (farm.code === 'F1') {
    const businessDate = db.ramosBusinessDate();
    const item = inventories.find((entry) => entry.key === 'p1');
    if (item && businessDate.startsWith(`${year}-${String(month).padStart(2, '0')}`)) {
      item.data = { ...item.data, processed: await db.getP1RamosDaily() };
      processedDay = Number(businessDate.slice(-2));
    }
  }
  const list = inventories.map(({ key, data, saved }) => {
    const template = inventoryTemplate(key, farm.code);
    return { key, label: template.label, saved,
      summary: inventoryMonthSummary(template, data, year, month, { processedDay, currentRamos: key === 'p1' }) };
  });
  return { farmId: farm.id, year, month, processedDay, inventories: list,
    totalStems: list.reduce((sum, item) => sum + item.summary.stems, 0) };
}

app.get('/api/health', asyncRoute(async (_req, res) => {
  const status = await db.health();
  res.json({ ok: true, ...status });
}));

app.get('/api/auth/session', (req, res) => res.json({ role: auth.session(req) }));
app.post('/api/auth/login', auth.login);
app.post('/api/auth/logout', auth.logout);
app.use('/api', auth.requireLogin);

app.get('/api/general-reports/session', auth.requireRole('viewer'), (req, res) =>
  res.json({ configured: reportsAuth.configured, configurationError: reportsAuth.configurationError,
    unlocked: reportsAuth.unlocked(req) }));
app.post('/api/general-reports/unlock', auth.requireRole('viewer'), reportsAuth.unlock);
app.post('/api/general-reports/lock', auth.requireRole('viewer'), reportsAuth.lock);
app.get('/api/general-reports/external-production', auth.requireRole('viewer'), reportsAuth.requireUnlocked, asyncRoute(async (req, res) => {
  const filters = validateExternalFilters(req.query);
  res.json(await externalProduction.report(filters));
}));
app.get('/api/general-reports/external-excel', auth.requireRole('viewer'), reportsAuth.requireUnlocked, asyncRoute(async (req, res) => {
  const filters = validateExternalFilters(req.query);
  if (!filters.farm) return res.status(400).json({ error: 'Selecciona una finca' });
  const report = await externalProduction.report(filters);
  const item = report.results[0];
  if (!item.configured || item.error || item.skipped) return res.status(503).json({ error: item.error || 'Base no disponible' });
  const buffer = await buildExternalFarmWorkbook(item, filters);
  sendWorkbook(res, buffer, `Informe_${filters.farm}_${filters.from}_${filters.to}.xlsx`);
}));
app.get('/api/general-reports/capacity', auth.requireRole('viewer'), reportsAuth.requireUnlocked, asyncRoute(async (_req, res) => {
  const [p1, p2] = await Promise.all([db.getReportCapacity('F1'), db.getReportCapacity('F2')]);
  res.json({ rows: [...p1, ...p2] });
}));
app.post('/api/general-reports/capacity', auth.requireRole('viewer'), reportsAuth.requireUnlocked, asyncRoute(async (req, res) => {
  res.json(await db.saveReportCapacity(req.body));
}));

app.get('/api/farms', asyncRoute(async (_req, res) => {
  res.json(await db.getFarms());
}));

app.get('/api/projections/:farmId/:year/:week', auth.requireRole('production', 'viewer'), asyncRoute(async (req, res) => {
  const farmId = validateFarmId(req.params.farmId);
  const { year, week } = assertWeek(req.params.year, req.params.week);
  const { records, fromTemplate } = await db.getWeekWithDefaults(farmId, year, week);
  res.json({ farmId, year, week, weekStart: isoWeekStart(year, week), records, fromTemplate });
}));

app.get('/api/field-data/:farmId/:year/:week', auth.requireRole('production', 'viewer'), asyncRoute(async (req, res) => {
  const farmId = validateFarmId(req.params.farmId);
  const { year, week } = assertWeek(req.params.year, req.params.week);
  const farm = (await db.getFarms()).find((item) => Number(item.id) === farmId);
  if (!farm) throw new Error('Finca inválida');
  const result = await db.getFieldData(farmId, year, week);
  res.json({ ...result, calculated: derivedFieldData(farm.code, result.data) });
}));

app.put('/api/field-data/:farmId/:year/:week', auth.requireRole('production'), asyncRoute(async (req, res) => {
  const farmId = validateFarmId(req.params.farmId);
  const { year, week } = assertWeek(req.params.year, req.params.week);
  const farm = (await db.getFarms()).find((item) => Number(item.id) === farmId);
  if (!farm) throw new Error('Finca inválida');
  derivedFieldData(farm.code, req.body);
  const result = await db.saveFieldData(farmId, year, week, req.body);
  res.json({ ...result, calculated: derivedFieldData(farm.code, result.data) });
}));

app.get('/api/inventory/templates/:farmId', auth.requireRole('postharvest', 'viewer'), asyncRoute(async (req, res) => {
  const farmId = validateFarmId(req.params.farmId);
  const farm = (await db.getFarms()).find((item) => Number(item.id) === farmId);
  if (!farm) throw new Error('Finca inválida');
  res.json(Object.entries(templates).filter(([, template]) => template.farmCode === farm.code)
    .map(([key, template]) => ({ key, label: template.label })));
}));

app.get('/api/inventory/summary/:farmId/:year/:month', auth.requireRole('postharvest', 'viewer'), asyncRoute(async (req, res) => {
  const farm = await farmById(validateFarmId(req.params.farmId));
  const { year, month } = validateInventoryPeriod(req.params.year, req.params.month);
  res.json(await farmInventorySummary(farm, year, month));
}));

async function inventoryHistoryView(farm, year, month, date) {
  const captures = await db.getInventoryCaptures(farm.id, farm.code, year, month, date);
  // Older versions saved dated full worksheets before cell captures existed.
  // An exact dated snapshot is evidence for this date; a monthly sheet or a
  // snapshot from another date is not.
  const dated = await db.getInventorySnapshot(farm.id, year, month, date);
  if (dated.saved && date !== db.inventoryEntryDate()) {
    return { ...dated, hasEntries: true, fullSnapshot: true, entryDateOnly: false };
  }
  if (!captures.length && !dated.saved && date !== db.inventoryEntryDate()) {
    // Legacy installations may only have a monthly worksheet. Expose it as
    // reference without attributing its contents to the requested date.
    const monthly = (await db.getFarmInventories(farm.id, farm.code, year, month))
      .filter((item) => item.saved);
    const dailyRamos = farm.code === 'F1' ? await db.getP1RamosHistory(date) : null;
    if (monthly.length || dailyRamos !== null) {
      const keys = new Set(monthly.map((item) => item.key));
      if (dailyRamos !== null) keys.add('p1');
      const inventories = [...keys].map((key) => {
        const data = { ...(monthly.find((item) => item.key === key)?.data || { bulk: {}, guard: {} }) };
        if (key === 'p1') data.processed = dailyRamos || {};
        const summary = inventoryMonthSummary(inventoryTemplate(key, farm.code), data, year, month,
          { currentRamos: key === 'p1' });
        return { key, data, sections: summary.sections, stems: summary.stems };
      });
      return { farmId: Number(farm.id), year, month, snapshotDate: date, recordedDate: null,
        saved: true, hasEntries: false, fullSnapshot: false, monthlyFallback: true,
        inventories, totalStems: 0, referenceStems: inventories.reduce((sum, item) => sum + item.stems, 0) };
    }
  }
  const byKey = new Map(captures.map(({ key, data }) => [key, data]));
  // Granel and guarde retain all 31 flower-day columns as of the selected
  // inventory date. Ramos remains a daily capture.
  const prior = await db.getInventorySnapshot(farm.id, year, month, date, { prior: true });
  const liveEntries = date === db.inventoryEntryDate()
    ? await db.getFarmInventories(farm.id, farm.code, year, month) : [];
  const inventories = Object.entries(templates).filter(([, template]) => template.farmCode === farm.code).map(([key]) => {
    const captured = byKey.get(key) || { processed: {}, bulk: {}, guard: {} };
    const previous = prior.inventories?.find((item) => item.key === key)?.data;
    const retained = captures.length
      ? liveEntries.find((item) => item.key === key)?.data || previous
      : null;
    const data = { ...captured,
      guard: retained?.guard || captured.guard,
      bulk: retained?.bulk || captured.bulk };
    const summary = inventoryMonthSummary(inventoryTemplate(key, farm.code), data, year, month);
    return { key, data, sections: summary.sections, stems: summary.stems };
  });
  return { farmId: Number(farm.id), year, month, snapshotDate: date, recordedDate: date,
    saved: true, hasEntries: captures.length > 0, fullSnapshot: false, entryDateOnly: true,
    inventories, totalStems: captures.length ? inventories.reduce((sum, item) => sum + item.stems, 0) : 0 };
}
app.get('/api/inventory/farm-totals/:date', auth.requireRole('postharvest', 'viewer'), asyncRoute(async (req, res) => {
  const date = req.params.date;
  const [year, month] = date.split('-').map(Number);
  validateInventoryPeriod(year, month);
  validateInventoryDate(date, year, month);
  const farms = await db.getFarms();
  const totals = await Promise.all(farms.filter((farm) => ['F1', 'F2'].includes(farm.code)).map(async (farm) => {
    const view = await inventoryHistoryView(farm, year, month, date);
    let red = 0, color = 0;
    if (!view.monthlyFallback && view.totalStems > 0) {
      for (const entry of view.inventories) {
        const summary = inventoryMonthSummary(inventoryTemplate(entry.key, farm.code), entry.data, year, month,
          { currentRamos: entry.key === 'p1' });
        for (const row of summary.varieties) {
          if (String(row.name).trim().toUpperCase().split(' ')[0] === 'FREEDOM') red += row.stems;
          else color += row.stems;
        }
      }
    }
    return { farmCode: farm.code, red, color, stems: red + color, referenceOnly: Boolean(view.monthlyFallback) };
  }));
  res.json({ date, farms: totals });
}));
app.get('/api/inventory/snapshot/:farmId/:year/:month/:date', auth.requireRole('postharvest', 'viewer'), asyncRoute(async (req, res) => {
  const farm = await farmById(validateFarmId(req.params.farmId));
  const { year, month } = validateInventoryPeriod(req.params.year, req.params.month);
  const date = validateInventoryDate(req.params.date, year, month);
  const flowerDay = req.query?.flowerDay === undefined ? Number(date.slice(-2)) : Number(req.query.flowerDay);
  if (!Number.isInteger(flowerDay) || flowerDay < 1 || flowerDay > 31) return res.status(400).json({ error: 'Día de flor inválido' });
  res.json(await inventoryHistoryView(farm, year, month, date, flowerDay));
}));

app.post('/api/inventory/initialize/:farmId/:year/:month', auth.requireRole('postharvest'), asyncRoute(async (req, res) => {
  const farm = await farmById(validateFarmId(req.params.farmId));
  const { year, month } = validateInventoryPeriod(req.params.year, req.params.month);
  res.json({ copied: await db.initializeInventoryMonth(farm.id, farm.code, year, month) });
}));

app.get('/api/inventory/:farmId/:templateKey/:year/:month', auth.requireRole('postharvest', 'viewer'), asyncRoute(async (req, res) => {
  const farmId = validateFarmId(req.params.farmId);
  const { year, month } = validateInventoryPeriod(req.params.year, req.params.month);
  const farm = (await db.getFarms()).find((item) => Number(item.id) === farmId);
  if (!farm) throw new Error('Finca inválida');
  const template = inventoryTemplate(req.params.templateKey, farm.code);
  const result = await db.getInventory(farmId, req.params.templateKey, year, month);
  if (req.params.templateKey === 'p1' && farm.code === 'F1' && !req.query.history) {
    result.data = { ...result.data, processed: await db.getP1RamosDaily() };
    result.businessDate = db.ramosBusinessDate();
  }
  res.json({ ...result, template, data: normalizeInventory(template, year, month, result.data) });
}));

app.put('/api/inventory/p1-ramos-daily', auth.requireRole('postharvest'), asyncRoute(async (req, res) => {
  if (req.body.businessDate !== db.ramosBusinessDate()) {
    return res.status(409).json({ error: 'Cambió el día de captura de ramos. Recarga la planilla antes de continuar.' });
  }
  const flowerDay = req.body.flowerDay ?? Number(db.inventoryEntryDate().slice(-2));
  if (!Number.isInteger(flowerDay) || flowerDay < 1 || flowerDay > 31) return res.status(400).json({ error: 'Día de flor inválido' });
  res.json(await db.saveP1RamosDaily(req.body.processed, new Date(), flowerDay));
}));

app.put('/api/inventory/:farmId/:templateKey/:year/:month', auth.requireRole('postharvest'), asyncRoute(async (req, res) => {
  const farmId = validateFarmId(req.params.farmId);
  const { year, month } = validateInventoryPeriod(req.params.year, req.params.month);
  const farm = (await db.getFarms()).find((item) => Number(item.id) === farmId);
  if (!farm) throw new Error('Finca inválida');
  const template = inventoryTemplate(req.params.templateKey, farm.code);
  const flowerDay = req.query.flowerDay === undefined ? undefined : Number(req.query.flowerDay);
  if (flowerDay !== undefined && (!Number.isInteger(flowerDay) || flowerDay < 1 || flowerDay > 31)) {
    return res.status(400).json({ error: 'Día de flor inválido' });
  }
  const sections = req.query.sections ? String(req.query.sections).split(',')
    .filter((section) => ['processed', 'bulk', 'guard'].includes(section)) : undefined;
  const result = await db.saveInventory(farmId, req.params.templateKey, template, year, month, req.body,
    new Date(), { flowerDay, sections });
  res.json(result);
}));

app.put('/api/projections/:farmId/:year/:week', auth.requireRole('production'), asyncRoute(async (req, res) => {
  const farmId = validateFarmId(req.params.farmId);
  const { year, week } = assertWeek(req.params.year, req.params.week);
  if (!Array.isArray(req.body.records)) throw new Error('La lista de registros es obligatoria');
  if (req.body.records.length > 500) throw new Error('Máximo 500 filas por semana');
  const records = await db.replaceWeek({
    farmId,
    year,
    week,
    weekStart: isoWeekStart(year, week),
    records: req.body.records,
  });
  res.json({ ok: true, records });
}));

app.get('/api/history/:farmId', auth.requireRole('production', 'viewer'), asyncRoute(async (req, res) => {
  const farmId = validateFarmId(req.params.farmId);
  res.json(await db.getHistory(farmId));
}));

app.get('/api/export/:farmId/:year/:week.xlsx', auth.requireRole('production', 'viewer'), asyncRoute(async (req, res) => {
  const farmId = validateFarmId(req.params.farmId);
  const { year, week } = assertWeek(req.params.year, req.params.week);
  const farms = await db.getFarms();
  const farm = farms.find((item) => Number(item.id) === farmId);
  if (!farm) return res.status(404).json({ error: 'Finca no encontrada' });
  const { records } = await db.getWeekWithDefaults(farmId, year, week);
  const buffer = await buildProjectionWorkbook({ farm, year, week, records });
  const safeFarm = farm.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '_');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="Proyeccion_${safeFarm}_${year}_S${week}.xlsx"`);
  res.send(buffer);
}));

app.get('/api/reports/field/:farmId/:year/:week/:kind.xlsx', auth.requireRole('production', 'viewer'), asyncRoute(async (req, res) => {
  const farm = await farmById(validateFarmId(req.params.farmId));
  const { year, week } = assertWeek(req.params.year, req.params.week);
  const kind = req.params.kind;
  if (!['climate', 'water'].includes(kind)) throw new Error('Proceso inválido');
  const { data } = await db.getFieldData(farm.id, year, week);
  const buffer = await buildFieldWorkbook({ farm, year, week, data, kind });
  sendWorkbook(res, buffer, `${kind === 'climate' ? 'Temperatura' : 'Registro_hidrico'}_${farm.code}_${year}_S${week}.xlsx`);
}));

app.get('/api/reports/inventory/:farmId/:templateKey/:year/:month.xlsx', auth.requireRole('postharvest', 'viewer'), asyncRoute(async (req, res) => {
  const farm = await farmById(validateFarmId(req.params.farmId));
  const { year, month } = validateInventoryPeriod(req.params.year, req.params.month);
  const template = inventoryTemplate(req.params.templateKey, farm.code);
  const date = req.query.date === undefined ? null : validateInventoryDate(req.query.date, year, month);
  const flowerDay = req.query.flowerDay === undefined ? undefined : Number(req.query.flowerDay);
  if (flowerDay !== undefined && (!Number.isInteger(flowerDay) || flowerDay < 1 || flowerDay > 31)) return res.status(400).json({ error: 'Día de flor inválido' });
  const snapshot = date ? await inventoryHistoryView(farm, year, month, date, flowerDay) : null;
  if (date && !snapshot.saved) return res.status(404).json({ error: 'No hay inventario guardado para esa fecha' });
  const data = snapshot
    ? (snapshot.inventories.find((item) => item.key === req.params.templateKey) ||
       snapshot.monthlyInventories?.find((item) => item.key === req.params.templateKey))?.data
    : (await db.getInventory(farm.id, req.params.templateKey, year, month)).data;
  if (!data) return res.status(404).json({ error: 'No hay inventario guardado para esa fecha' });
  const recordedDate = snapshot?.recordedDate || date || db.inventoryEntryDate();
  const buffer = await buildInventoryWorkbook({ farm, template, year, month, data });
  sendWorkbook(res, buffer, `Inventario_${farm.code}_${req.params.templateKey}_${snapshot?.monthlyFallback || snapshot?.legacySnapshot ? 'historico_' : ''}${recordedDate}.xlsx`);
}));

app.get('/api/reports/inventory-summary/:farmId/:year/:month.xlsx', auth.requireRole('postharvest', 'viewer'), asyncRoute(async (req, res) => {
  const farm = await farmById(validateFarmId(req.params.farmId));
  const { year, month } = validateInventoryPeriod(req.params.year, req.params.month);
  const date = req.query.date === undefined ? null : validateInventoryDate(req.query.date, year, month);
  const flowerDay = req.query.flowerDay === undefined ? undefined : Number(req.query.flowerDay);
  if (flowerDay !== undefined && (!Number.isInteger(flowerDay) || flowerDay < 1 || flowerDay > 31)) return res.status(400).json({ error: 'Día de flor inválido' });
  const snapshot = date ? await inventoryHistoryView(farm, year, month, date, flowerDay) : null;
  if (date && !snapshot.saved) return res.status(404).json({ error: 'No hay inventario guardado para esa fecha' });
  const result = snapshot ? {
    inventories: snapshot.inventories.map((item) => {
      const template = inventoryTemplate(item.key, farm.code);
      return { key: item.key, label: template.label,
        summary: inventoryMonthSummary(template, item.data, year, month) };
    }),
  } : await farmInventorySummary(farm, year, month, undefined);
  const buffer = await buildFarmInventoryWorkbook({ farm, year, month,
    summaries: result.inventories, processedDay: result.processedDay });
  sendWorkbook(res, buffer, `Total_inventarios_${farm.code}_${snapshot?.monthlyFallback || snapshot?.legacySnapshot ? 'historico_' : ''}${snapshot?.recordedDate || date || `${year}-${String(month).padStart(2, '0')}`}.xlsx`);
}));

app.get('*', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.use((error, _req, res, _next) => {
  console.error(error);
  const isInputError = /inválid|obligatori|máximo/i.test(error.message);
  res.status(isInputError ? 400 : 500).json({ error: error.message || 'Error interno' });
});

async function start() {
  await db.migrate();
  app.listen(port, localTestMode ? '127.0.0.1' : '0.0.0.0', () => {
    console.log(`Flor Semanal listo en http://localhost:${port}`);
  });
}

if (require.main === module) {
  start().catch((error) => {
    console.error('No se pudo iniciar la aplicación', error);
    process.exit(1);
  });
}

module.exports = { app, start };
