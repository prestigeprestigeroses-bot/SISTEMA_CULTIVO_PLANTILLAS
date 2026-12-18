const { Pool } = require('pg');
const { validateGeneralReportFilters } = require('./general-reports');

const COMMON_FIELDS = ['barcode', 'tipo', 'serial', 'variedad', 'bloque', 'tamano', 'tallos',
  'created_at', 'etapa', 'form_id', 'form', 'barcode_origen', 'es_reregistro', 'viaje'];
const P1_FIELDS = [...COMMON_FIELDS, 'solicitud_escaneo'];
const PAGE_SIZE = 100;

function validateExternalFilters(query) {
  const base = validateGeneralReportFilters({ from: query.from, to: query.to, page: query.page, farm: query.farm });
  const value = (item) => typeof item === 'string' ? item.trim() : '';
  const block = value(query.block);
  const variety = value(query.variety);
  const varietiesInput = query.varieties === undefined ? [] :
    Array.isArray(query.varieties) ? query.varieties : [query.varieties];
  if (varietiesInput.length > 100 || varietiesInput.some((item) => typeof item !== 'string')) {
    throw new Error('Selección de variedades inválida');
  }
  const varieties = [...new Set(varietiesInput.map(value).filter(Boolean))];
  const varietyGroup = value(query.varietyGroup);
  if (!['', 'red', 'color'].includes(varietyGroup) || (varieties.length && (variety || varietyGroup))) {
    throw new Error('Selección de variedades inválida');
  }
  const stage = value(query.stage);
  const form = value(query.form);
  const field = value(query.field);
  const search = value(query.search);
  if ([block, variety, stage, form, search, ...varieties].some((item) => item.length > 120)) throw new Error('Filtro demasiado largo');
  if (field && !P1_FIELDS.includes(field)) throw new Error('Campo de búsqueda inválido');
  if (field === 'solicitud_escaneo' && base.farm === 'F2') throw new Error('Campo de búsqueda inválido para P2');
  return { ...base, block, variety, varieties, varietyGroup, stage, form, field, search };
}

function buildQuery(filters, farmCode, timeZone) {
  const available = farmCode === 'F1' ? P1_FIELDS : COMMON_FIELDS;
  const values = [filters.from, filters.to, timeZone];
  const clauses = [
    'created_at >= ($1::date::timestamp AT TIME ZONE $3)',
    "created_at < (($2::date + 1)::timestamp AT TIME ZONE $3)",
    'COALESCE(es_reregistro, false) = false',
  ];
  const add = (expression, value) => { values.push(value); clauses.push(expression.replace('?', `$${values.length}`)); };
  if (filters.block) add('bloque::text = ?', filters.block);
  if (filters.variety) add('LOWER(variedad) = LOWER(?)', filters.variety);
  if (filters.varietyGroup === 'red') clauses.push("UPPER(TRIM(variedad)) = 'FREEDOM'");
  if (filters.varietyGroup === 'color') clauses.push("NULLIF(TRIM(variedad), '') IS NOT NULL AND UPPER(TRIM(variedad)) <> 'FREEDOM'");
  if (filters.varieties?.length) add('UPPER(TRIM(variedad)) = ANY(?::text[])',
    filters.varieties.map((item) => item.toLocaleUpperCase('es-CO')));
  if (filters.stage) add('LOWER(etapa) = LOWER(?)', filters.stage);
  if (filters.form) add("COALESCE(NULLIF(UPPER(TRIM(form)), ''), 'SIN FORM') = UPPER(?)", filters.form);
  if (filters.search) {
    const fields = filters.field ? (available.includes(filters.field) ? [filters.field] : []) : available;
    if (!fields.length) throw new Error('Campo de búsqueda inválido para esta finca');
    values.push(`%${filters.search}%`);
    clauses.push(`(${fields.map((field) => `${field}::text ILIKE $${values.length}`).join(' OR ')})`);
  }
  return { where: clauses.join(' AND '), values };
}

function createExternalProduction({ urls = {}, timeZone = 'America/Bogota', PoolClass = Pool } = {}) {
  const pools = {};
  const configured = { F1: Boolean(urls.F1), F2: Boolean(urls.F2) };
  function poolFor(farmCode) {
    if (!pools[farmCode]) pools[farmCode] = new PoolClass({
      connectionString: urls[farmCode],
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
      max: 2,
      connectionTimeoutMillis: 5000,
      statement_timeout: 15000,
      options: '-c default_transaction_read_only=on',
    });
    return pools[farmCode];
  }

  async function farmReport(farmCode, filters) {
    if (!configured[farmCode]) return { farmCode, configured: false };
    if (filters.field === 'solicitud_escaneo' && farmCode === 'F2') {
      return { farmCode, configured: true, skipped: true, message: 'P2 no tiene la columna solicitud_escaneo.' };
    }
    const pool = poolFor(farmCode);
    const { where, values } = buildQuery(filters, farmCode, timeZone);
    const formOptions = buildQuery({ ...filters, form: '' }, farmCode, timeZone);
    const varietyOptions = buildQuery({ ...filters, variety: '', varieties: [], varietyGroup: '' }, farmCode, timeZone);
    const totalsSql = `SELECT COUNT(*)::int AS records, COALESCE(SUM(COALESCE(tallos, 0)), 0)::bigint AS stems
      FROM public.registros WHERE ${where}`;
    const stageSql = `SELECT COALESCE(etapa, 'Sin etapa') AS stage, COUNT(*)::int AS records,
      COALESCE(SUM(COALESCE(tallos, 0)), 0)::bigint AS stems
      FROM public.registros WHERE ${where} GROUP BY etapa ORDER BY stage`;
    const formsSql = `SELECT COALESCE(NULLIF(TRIM(form), ''), 'SIN FORM') AS form,
      COUNT(*)::int AS records FROM public.registros WHERE ${formOptions.where}
      GROUP BY 1 ORDER BY 1`;
    const varietiesSql = `SELECT DISTINCT UPPER(TRIM(variedad)) AS variety
      FROM public.registros WHERE ${varietyOptions.where} AND NULLIF(TRIM(variedad), '') IS NOT NULL
      ORDER BY variety`;
    const monthlySql = `SELECT TO_CHAR(created_at AT TIME ZONE $3, 'YYYY-MM') AS month,
      COALESCE(NULLIF(UPPER(TRIM(variedad)), ''), 'SIN VARIEDAD') AS variety,
      COALESCE(bloque::text, 'SIN BLOQUE') AS block,
      COALESCE(SUM(COALESCE(tallos, 0)), 0)::bigint AS stems
      FROM public.registros WHERE ${where}
      GROUP BY 1, 2, 3 ORDER BY variety, block, month`;
    const bunchesSql = `SELECT COALESCE(NULLIF(UPPER(TRIM(variedad)), ''), 'SIN VARIEDAD') AS variety,
      COALESCE(bloque::text, 'SIN BLOQUE') AS block,
      COALESCE(NULLIF(UPPER(TRIM(tamano)), ''), 'SIN TAMAÑO') AS size,
      COALESCE(NULLIF(TRIM(form), ''), 'SIN FORM') AS form,
      COUNT(DISTINCT NULLIF(TRIM(barcode), ''))::bigint AS bunches,
      COALESCE(SUM(COALESCE(tallos, 0)), 0)::bigint AS stems
      FROM public.registros WHERE ${where} GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3, 4`;
    const pageValues = [...values, PAGE_SIZE, (filters.page - 1) * PAGE_SIZE];
    const rowsSql = `SELECT barcode, tipo, serial, variedad, bloque::text AS bloque, tamano, tallos,
      created_at, etapa, form_id, form, barcode_origen, es_reregistro, viaje${farmCode === 'F1' ? ', solicitud_escaneo' : ''}
      FROM public.registros WHERE ${where} ORDER BY created_at DESC, barcode DESC
      LIMIT $${values.length + 1} OFFSET $${values.length + 2}`;
    const [totalsResult, stagesResult, formsResult, varietiesResult, monthlyResult, rowsResult, bunchesResult] = await Promise.all([
      pool.query(totalsSql, values), pool.query(stageSql, values),
      pool.query(formsSql, formOptions.values), pool.query(varietiesSql, varietyOptions.values),
      pool.query(monthlySql, values), pool.query(rowsSql, pageValues), pool.query(bunchesSql, values),
    ]);
    const records = Number(totalsResult.rows[0].records);
    return { farmCode, configured: true, records, stems: Number(totalsResult.rows[0].stems),
      stages: stagesResult.rows.map((row) => ({ stage: row.stage, records: Number(row.records), stems: Number(row.stems) })),
      forms: formsResult.rows.map((row) => ({ form: row.form, records: Number(row.records) })),
      varieties: varietiesResult.rows.map((row) => row.variety),
      monthly: monthlyResult.rows.map((row) => ({ month: row.month, variety: row.variety,
        block: row.block, stems: Number(row.stems) })),
      bunches: bunchesResult.rows.map((row) => ({ variety: row.variety, block: row.block,
        size: row.size, form: row.form, bunches: Number(row.bunches), stems: Number(row.stems) })),
      rows: rowsResult.rows, pages: Math.max(1, Math.ceil(records / PAGE_SIZE)) };
  }

  async function report(filters) {
    const farms = filters.farm ? [filters.farm] : ['F1', 'F2'];
    const results = await Promise.all(farms.map(async (farmCode) => {
      try { return await farmReport(farmCode, filters); }
      catch (error) { console.error(`Consulta externa ${farmCode}:`, error); return { farmCode, configured: true, error: 'No se pudo consultar la base externa de esta finca.' }; }
    }));
    return { filters, configured, results,
      totals: { records: results.filter((item) => !item.error && !item.skipped).reduce((sum, item) => sum + (item.records || 0), 0),
        stems: results.filter((item) => !item.error && !item.skipped).reduce((sum, item) => sum + (item.stems || 0), 0) } };
  }
  return { configured, report };
}

module.exports = { COMMON_FIELDS, P1_FIELDS, validateExternalFilters, buildQuery, createExternalProduction };
