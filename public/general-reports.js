(() => {
  const root = document.querySelector('#generalReportsView');
  const unlockForm = document.querySelector('#reportsUnlockForm');
  const content = document.querySelector('#reportsContent');
  const filters = document.querySelector('#reportsFilters');
  const field = (id) => document.querySelector(`#${id}`);
  const format = (value) => new Intl.NumberFormat('es-CO').format(value || 0);
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const localDate = () => {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };
  const columns = [
    ['created_at', 'Fecha y hora'], ['barcode', 'Código'], ['tipo', 'Tipo'],
    ['serial', 'Serial'], ['variedad', 'Variedad'], ['bloque', 'Bloque'],
    ['tamano', 'Tamaño'], ['tallos', 'Tallos'], ['etapa', 'Etapa'],
    ['form_id', 'ID formulario'], ['form', 'Formulario'],
    ['barcode_origen', 'Código origen'], ['es_reregistro', 'Re-registro'], ['viaje', 'Viaje'],
  ];
  let unlocked = false;
  let page = 1;
  let loading = false;
  let reloadRequested = false;
  let varietyMode = 'all';
  let varietyOptionsKey = '';
  const selectedVarieties = new Set();
  const individualOpen = new Set();

  field('reportsTo').value = localDate();
  field('reportsFrom').value = `${localDate().slice(0, 7)}-01`;

  function updateRangeLabels() {
    const from = field('reportsFrom').value;
    const to = field('reportsTo').value;
    const monthLabel = (value) => value ? new Intl.DateTimeFormat('es-CO', {
      month: 'long', year: 'numeric', timeZone: 'UTC',
    }).format(new Date(`${value}T12:00:00Z`)) : 'Selecciona una fecha';
    field('reportsFromMonth').textContent = monthLabel(from);
    field('reportsToMonth').textContent = monthLabel(to);
    const label = field('reportsRangeLabel');
    label.classList.toggle('invalid', Boolean(from && to && from > to));
    if (!from || !to) label.textContent = 'Selecciona las dos fechas para consultar el período.';
    else if (from > to) label.textContent = 'La fecha «Desde» debe ser anterior o igual a «Hasta».';
    else if (from.slice(0, 7) === to.slice(0, 7)) {
      label.textContent = `Mes elegido: ${monthLabel(from)} · días ${Number(from.slice(-2))} al ${Number(to.slice(-2))}.`;
    } else label.textContent = `Meses elegidos: ${monthLabel(from)} → ${monthLabel(to)}.`;
  }
  updateRangeLabels();

  async function request(url, options) {
    const response = await fetch(url, { cache: 'no-store', ...options });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'No se pudieron cargar los informes');
    return result;
  }

  function setUnlocked(value) {
    unlocked = value;
    unlockForm.hidden = value;
    content.hidden = !value;
    field('reportsLock').hidden = !value;
  }

  function updateVarietyControls() {
    document.querySelectorAll('[data-variety-mode]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.varietyMode === varietyMode));
    });
    field('reportsVarietyOptions').querySelectorAll('input[data-variety]').forEach((input) => {
      input.checked = selectedVarieties.has(input.dataset.variety);
    });
    field('reportsVarietyPicker').querySelector('summary').textContent =
      `Elegir varias variedades${selectedVarieties.size ? ` (${selectedVarieties.size})` : ''}`;
    field('reportsVarietySelection').textContent = varietyMode === 'red' ? 'Solo FREEDOM' :
      varietyMode === 'color' ? 'Todas las variedades excepto FREEDOM' :
        varietyMode === 'custom' ? `${selectedVarieties.size} variedades seleccionadas · pulsa Consultar producción` : 'Todas las variedades';
  }

  function renderVarietyOptions(report) {
    const values = [...new Set([
      ...report.results.flatMap((item) => item.varieties || []), ...selectedVarieties,
    ])].sort((a, b) => a.localeCompare(b, 'es'));
    const key = JSON.stringify(values);
    if (key !== varietyOptionsKey) {
      field('reportsVarietyOptions').innerHTML = values.length ? values.map((variety) =>
        `<label><input type="checkbox" data-variety="${escape(variety)}" />${escape(variety)}</label>`).join('')
        : '<span>No hay variedades en este rango.</span>';
      varietyOptionsKey = key;
    }
    const term = field('reportsVarietySearch').value.trim().toLocaleLowerCase('es-CO');
    field('reportsVarietyOptions').querySelectorAll('label').forEach((label) => {
      label.hidden = !label.textContent.toLocaleLowerCase('es-CO').includes(term);
    });
    updateVarietyControls();
  }

  function monthsInRange(from, to) {
    const months = [];
    let [year, month] = from.slice(0, 7).split('-').map(Number);
    const end = to.slice(0, 7);
    while (`${year}-${String(month).padStart(2, '0')}` <= end) {
      months.push(`${year}-${String(month).padStart(2, '0')}`);
      month += 1;
      if (month > 12) { month = 1; year += 1; }
    }
    return months;
  }

  function renderPivot(item, months) {
    const groups = new Map();
    const monthTotals = Object.fromEntries(months.map((month) => [month, 0]));
    for (const entry of item.monthly) {
      const key = JSON.stringify([entry.variety, entry.block]);
      if (!groups.has(key)) groups.set(key, { variety: entry.variety, block: entry.block, values: {} });
      const values = groups.get(key).values;
      values[entry.month] = (values[entry.month] || 0) + entry.stems;
      if (entry.month in monthTotals) monthTotals[entry.month] += entry.stems;
    }
    const cells = (counts) => months.map((month) => `<td>${format(counts[month] || 0)}</td>`).join('');
    const monthHeaders = months.map((month) => {
      const label = new Intl.DateTimeFormat('es-CO', { month: 'short', year: 'numeric', timeZone: 'UTC' })
        .format(new Date(`${month}-01T00:00:00Z`));
      return `<th>${escape(label)}</th>`;
    }).join('');
    const compareBlocks = (a, b) => {
      const numeric = /^\d+(?:\.\d+)?$/;
      const aNumber = numeric.test(a) ? Number(a) : null;
      const bNumber = numeric.test(b) ? Number(b) : null;
      if (aNumber !== null && bNumber !== null) return aNumber - bNumber;
      if (aNumber !== null) return -1;
      if (bNumber !== null) return 1;
      return a.localeCompare(b, 'es', { numeric: true });
    };
    const isFreedom = (variety) => /^FREEDOM(?:\s|$)/i.test(variety);
    const body = [...groups.values()].sort((a, b) => {
      if (isFreedom(a.variety) !== isFreedom(b.variety)) return isFreedom(a.variety) ? -1 : 1;
      return compareBlocks(a.block, b.block) || a.variety.localeCompare(b.variety, 'es');
    }).map(({ variety, block, values }) =>
      `<tr class="reports-pivot-block"><th>${escape(variety)}</th><td>${escape(block)}</td>${cells(values)}<td>${format(Object.values(values).reduce((sum, value) => sum + value, 0))}</td></tr>`).join('');
    return `<h4>Producción mensual por variedad y bloque</h4><div class="reports-table-wrap reports-pivot-wrap">
      <table class="reports-table reports-pivot"><thead><tr><th>Variedad</th><th>Bloque</th>${monthHeaders}<th>Total</th></tr></thead>
      <tbody>${body || `<tr><td colspan="${months.length + 3}">No hay registros con estos filtros.</td></tr>`}</tbody>
      <tfoot><tr><th>Total</th><td></td>${cells(monthTotals)}<td>${format(item.stems)}</td></tr></tfoot></table></div>`;
  }

  function renderFarm(item, months) {
    const title = item.farmCode === 'F1' ? 'P1' : 'P2';
    if (!item.configured) return `<article class="external-farm"><h3>${title}</h3><p>Falta EXTERNAL_${title}_DATABASE_URL en el servicio web de Railway.</p></article>`;
    if (item.error || item.skipped) return `<article class="external-farm"><h3>${title}</h3><p>${escape(item.error || item.message)}</p></article>`;
    const stages = item.stages.length ? item.stages.map((stage) =>
      `<span>${escape(stage.stage)}: ${format(stage.stems)} tallos (${format(stage.records)} registros)</span>`).join('') : 'Sin registros';
    const farmColumns = item.farmCode === 'F1' ? [...columns, ['solicitud_escaneo', 'Solicitud de escaneo']] : columns;
    const rows = item.rows.length ? item.rows.map((row) => `<tr>${farmColumns.map(([key]) =>
      `<td>${escape(key === 'tallos' ? format(row[key]) : key === 'es_reregistro' ? (row[key] ? 'Sí' : 'No') : row[key])}</td>`).join('')}</tr>`).join('')
      : `<tr><td colspan="${farmColumns.length}">No hay registros con estos filtros.</td></tr>`;
    return `<article class="external-farm"><h3>${title} · ${format(item.stems)} tallos · ${format(item.records)} registros</h3>
      <div class="external-stages">${stages}</div>
      ${renderPivot(item, months)}
      <details class="reports-individual" data-farm="${item.farmCode}" ${individualOpen.has(item.farmCode) ? 'open' : ''}>
        <summary>Ver registros individuales (${format(item.records)})</summary>
        <div class="reports-table-wrap"><table class="reports-table"><thead><tr>${farmColumns.map(([, label]) =>
          `<th>${label}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>
      </details></article>`;
  }

  function render(report) {
    const result = Object.fromEntries(report.results.map((item) => [item.farmCode, item]));
    const displayTotal = (item) => item && item.configured && !item.error && !item.skipped ? format(item.stems) : '—';
    const partial = report.results.some((item) => !item.configured || item.error || item.skipped);
    field('reportsTotal').textContent = partial ? `${format(report.totals.stems)}*` : format(report.totals.stems);
    field('reportsP1').textContent = displayTotal(result.F1);
    field('reportsP2').textContent = displayTotal(result.F2);
    const months = monthsInRange(report.filters.from, report.filters.to);
    field('reportsResults').innerHTML = report.results.map((item) => renderFarm(item, months)).join('');
    field('reportsResults').querySelectorAll('.reports-individual').forEach((details) => {
      details.addEventListener('toggle', () => {
        if (details.open) individualOpen.add(details.dataset.farm);
        else individualOpen.delete(details.dataset.farm);
        field('reportsPagination').hidden = !field('reportsResults').querySelector('.reports-individual[open]');
      });
    });
    field('reportsPagination').hidden = !field('reportsResults').querySelector('.reports-individual[open]');
    const options = (values) => [...new Set(values)].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }))
      .map((value) => `<option value="${escape(value)}"></option>`).join('');
    field('reportsBlockOptions').innerHTML = options(report.results.flatMap((item) => item.monthly?.map((row) => row.block) || []));
    renderVarietyOptions(report);
    field('reportsStageOptions').innerHTML = options(report.results.flatMap((item) => item.stages?.map((row) => row.stage) || []));
    const formSelect = field('reportsForm');
    const selectedForm = formSelect.value;
    const forms = [...new Set(report.results.flatMap((item) => item.forms?.map((row) => row.form) || []))]
      .sort((a, b) => a.localeCompare(b, 'es'));
    if (selectedForm && !forms.includes(selectedForm)) forms.unshift(selectedForm);
    formSelect.innerHTML = `<option value="">Todos</option>${forms.map((form) =>
      `<option value="${escape(form)}">${escape(form)}</option>`).join('')}`;
    formSelect.value = selectedForm;
    const pages = Math.max(1, ...report.results.map((item) => item.pages || 1));
    field('reportsPrevious').disabled = page <= 1;
    field('reportsNext').disabled = page >= pages;
    field('reportsPage').textContent = `Página ${page} de ${pages}`;
    field('reportsStatus').textContent = `${partial ? 'Total parcial (*):' : 'Total:'} ${format(report.totals.stems)} tallos registrados en ${format(report.totals.records)} registros del rango seleccionado.`;
  }

  async function load() {
    if (!unlocked) return;
    if (loading) { reloadRequested = true; return; }
    loading = true;
    field('reportsStatus').textContent = 'Consultando las bases de producción…';
    try {
      const params = new URLSearchParams({ from: field('reportsFrom').value, to: field('reportsTo').value,
        farm: field('reportsFarm').value, block: field('reportsBlock').value,
        varietyGroup: ['red', 'color'].includes(varietyMode) ? varietyMode : '',
        stage: field('reportsStage').value,
        form: field('reportsForm').value,
        field: field('reportsField').value, search: field('reportsSearch').value,
        page: String(page) });
      if (varietyMode === 'custom') selectedVarieties.forEach((variety) => params.append('varieties', variety));
      render(await request(`/api/general-reports/external-production?${params}`));
    } catch (error) {
      field('reportsStatus').textContent = error.message;
      if (/Desbloquea Informes/.test(error.message)) setUnlocked(false);
    } finally {
      loading = false;
      if (reloadRequested) { reloadRequested = false; void load(); }
    }
  }

  async function show() {
    if (window.authApp?.role !== 'viewer') return;
    try {
      const session = await request('/api/general-reports/session');
      setUnlocked(session.unlocked);
      field('reportsUnlockError').textContent = session.configured ? '' :
        (session.configurationError || 'Configura AUTH_INFORMES_PASSWORD en Railway para activar esta sección.');
      if (unlocked) await load();
    } catch (error) { field('reportsUnlockError').textContent = error.message; }
  }

  unlockForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    field('reportsUnlockError').textContent = '';
    const button = unlockForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await request('/api/general-reports/unlock', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: field('reportsPassword').value }) });
      field('reportsPassword').value = '';
      setUnlocked(true);
      await load();
    } catch (error) { field('reportsUnlockError').textContent = error.message; }
    finally { button.disabled = false; }
  });
  field('reportsLock').addEventListener('click', async () => {
    try {
      await request('/api/general-reports/lock', { method: 'POST' });
      setUnlocked(false);
      field('reportsResults').innerHTML = '';
      field('reportsPassword').focus();
    } catch (error) { field('reportsStatus').textContent = error.message; }
  });
  filters.addEventListener('submit', (event) => {
    event.preventDefault();
    if (varietyMode === 'custom' && selectedVarieties.size === 0) varietyMode = 'all';
    updateVarietyControls();
    page = 1;
    void load();
  });
  document.querySelectorAll('[data-variety-mode]').forEach((button) => button.addEventListener('click', () => {
    varietyMode = button.dataset.varietyMode;
    selectedVarieties.clear();
    updateVarietyControls();
    page = 1;
    void load();
  }));
  field('reportsVarietyOptions').addEventListener('change', (event) => {
    const input = event.target.closest('input[data-variety]');
    if (!input) return;
    if (input.checked && selectedVarieties.size >= 100) {
      input.checked = false;
      field('reportsStatus').textContent = 'Selecciona máximo 100 variedades.';
      return;
    }
    if (input.checked) selectedVarieties.add(input.dataset.variety);
    else selectedVarieties.delete(input.dataset.variety);
    varietyMode = selectedVarieties.size ? 'custom' : 'all';
    updateVarietyControls();
  });
  field('reportsVarietySearch').addEventListener('input', (event) => {
    const term = event.target.value.trim().toLocaleLowerCase('es-CO');
    field('reportsVarietyOptions').querySelectorAll('label').forEach((label) => {
      label.hidden = !label.textContent.toLocaleLowerCase('es-CO').includes(term);
    });
  });
  for (const id of ['reportsFrom', 'reportsTo']) {
    field(id).addEventListener('input', updateRangeLabels);
    field(id).addEventListener('change', updateRangeLabels);
  }
  field('reportsFarm').addEventListener('change', () => { page = 1; void load(); });
  field('reportsPrevious').addEventListener('click', () => { if (page > 1) { page -= 1; void load(); } });
  field('reportsNext').addEventListener('click', () => { page += 1; void load(); });
  window.generalReportsApp = { show, refresh: () => {
    if (root.classList.contains('active') && unlocked && !filters.contains(document.activeElement)) return load();
    return Promise.resolve();
  } };
})();
