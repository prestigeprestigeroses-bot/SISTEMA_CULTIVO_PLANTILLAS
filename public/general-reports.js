(() => {
  const root = document.querySelector('#generalReportsView');
  const unlockForm = document.querySelector('#reportsUnlockForm');
  const content = document.querySelector('#reportsContent');
  const filters = document.querySelector('#reportsFilters');
  const status = document.querySelector('#reportsStatus');
  const rows = document.querySelector('#reportsRows');
  const pageLabel = document.querySelector('#reportsPage');
  const lockButton = document.querySelector('#reportsLock');
  const field = (id) => document.querySelector(`#${id}`);
  const format = (value) => new Intl.NumberFormat('es-CO').format(value || 0);
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const localDate = () => {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };
  let unlocked = false;
  let page = 1;
  let loading = false;
  let externalPage = 1;
  let externalLoading = false;

  field('reportsTo').value = localDate();
  field('reportsFrom').value = `${localDate().slice(0, 7)}-01`;
  field('reportsTo').max = localDate();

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
    lockButton.hidden = !value;
  }

  function selectOptions(select, values, allLabel) {
    const current = select.value;
    select.innerHTML = `<option value="">${allLabel}</option>${values.map((value) =>
      `<option value="${escape(value)}">${escape(value)}</option>`).join('')}`;
    select.value = values.includes(current) ? current : '';
  }

  function render(report) {
    field('reportsActual').textContent = format(report.totals.actual);
    field('reportsP1').textContent = format(report.totals.byFarm.F1.actual);
    field('reportsP2').textContent = format(report.totals.byFarm.F2.actual);
    field('reportsProjected').textContent = format(report.totals.projected);
    selectOptions(field('reportsBlock'), report.options.blocks, 'Todos');
    selectOptions(field('reportsVariety'), report.options.varieties, 'Todas');
    rows.innerHTML = report.rows.length ? report.rows.map((row) => `<tr>
      <td>${escape(row.date)}</td><td>${escape(row.farmCode === 'F1' ? 'P1' : 'P2')}</td>
      <td>${escape(row.production)}</td><td>${escape(row.block)}</td><td>${escape(row.variety)}</td>
      <td>${format(row.projected)}</td><td>${format(row.actual)}</td><td>${format(row.arrangements)}</td>
      <td>${format(row.weeklyTarget)}</td><td>${escape(`${row.weekYear}-S${row.weekNumber}`)}</td>
      <td>${escape(row.notes)}</td><td>${escape(row.recordId)}</td></tr>`).join('')
      : '<tr><td colspan="12">No hay registros con estos filtros.</td></tr>';
    page = report.filters.page;
    pageLabel.textContent = `Página ${page} de ${report.pages} · ${format(report.totalRows)} registros`;
    field('reportsPrevious').disabled = page <= 1;
    field('reportsNext').disabled = page >= report.pages;
    status.textContent = `Resultados del ${report.filters.from} al ${report.filters.to}. Totales calculados sobre todos los registros filtrados.`;
  }

  async function load() {
    if (!unlocked || loading) return;
    loading = true;
    status.textContent = 'Cargando producción…';
    try {
      const params = new URLSearchParams({ from: field('reportsFrom').value, to: field('reportsTo').value,
        farm: field('reportsFarm').value, block: field('reportsBlock').value,
        variety: field('reportsVariety').value, field: field('reportsField').value,
        search: field('reportsSearch').value, page: String(page) });
      render(await request(`/api/general-reports/production?${params}`));
    } catch (error) {
      status.textContent = error.message;
      if (/Desbloquea Informes/.test(error.message)) setUnlocked(false);
    } finally { loading = false; }
  }

  function renderExternal(report) {
    const columns = ['created_at', 'barcode', 'tipo', 'serial', 'variedad', 'bloque', 'tamano',
      'tallos', 'etapa', 'form_id', 'form', 'barcode_origen', 'viaje'];
    const labels = ['Fecha y hora', 'Código', 'Tipo', 'Serial', 'Variedad', 'Bloque', 'Tamaño',
      'Tallos', 'Etapa', 'ID formulario', 'Formulario', 'Código origen', 'Viaje'];
    field('externalResults').innerHTML = report.results.map((item) => {
      const title = item.farmCode === 'F1' ? 'P1' : 'P2';
      if (!item.configured) return `<article class="external-farm"><h3>${title}</h3><p>Configura EXTERNAL_${title}_DATABASE_URL en Railway para consultar esta base.</p></article>`;
      if (item.error || item.skipped) return `<article class="external-farm"><h3>${title}</h3><p>${escape(item.error || item.message)}</p></article>`;
      const stages = item.stages.length ? item.stages.map((stage) =>
        `<span>${escape(stage.stage)}: ${format(stage.stems)} tallos (${format(stage.records)} registros)</span>`).join('') : 'Sin registros';
      return `<article class="external-farm"><h3>${title} · ${format(item.stems)} tallos · ${format(item.records)} registros</h3>
        <div class="external-stages">${stages}</div>
        <div class="reports-table-wrap"><table class="reports-table"><thead><tr>${labels.map((label) => `<th>${label}</th>`).join('')}</tr></thead>
        <tbody>${item.rows.length ? item.rows.map((row) => `<tr>${columns.map((column) =>
          `<td>${escape(column === 'tallos' ? format(row[column]) : row[column])}</td>`).join('')}</tr>`).join('')
          : `<tr><td colspan="${columns.length}">No hay registros con estos filtros.</td></tr>`}</tbody></table></div></article>`;
    }).join('');
    const pages = Math.max(1, ...report.results.map((item) => item.pages || 1));
    field('externalPrevious').disabled = externalPage <= 1;
    field('externalNext').disabled = externalPage >= pages;
    field('externalPage').textContent = `Página ${externalPage} de ${pages}`;
    const partial = report.results.some((item) => item.error || item.skipped || !item.configured);
    field('externalStatus').textContent = `${partial ? 'Total parcial' : 'Total externo'}: ${format(report.totals.stems)} tallos escaneados en ${format(report.totals.records)} registros. Desglose por etapa debajo.`;
  }

  async function loadExternal() {
    if (!unlocked || externalLoading) return;
    externalLoading = true;
    field('externalStatus').textContent = 'Consultando las bases externas…';
    try {
      const params = new URLSearchParams({ from: field('reportsFrom').value, to: field('reportsTo').value,
        farm: field('reportsFarm').value, block: field('externalBlock').value,
        variety: field('externalVariety').value, stage: field('externalStage').value,
        field: field('externalField').value, search: field('externalSearch').value,
        page: String(externalPage) });
      renderExternal(await request(`/api/general-reports/external-production?${params}`));
    } catch (error) { field('externalStatus').textContent = error.message; }
    finally { externalLoading = false; }
  }

  async function show() {
    if (window.authApp?.role !== 'viewer') return;
    try {
      const session = await request('/api/general-reports/session');
      setUnlocked(session.unlocked);
      field('reportsUnlockError').textContent = session.configured ? '' :
        (session.configurationError || 'Configura AUTH_INFORMES_PASSWORD en Railway para activar esta sección.');
      if (unlocked) await Promise.all([load(), loadExternal()]);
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
      await Promise.all([load(), loadExternal()]);
    } catch (error) { field('reportsUnlockError').textContent = error.message; }
    finally { button.disabled = false; }
  });
  lockButton.addEventListener('click', async () => {
    try { await request('/api/general-reports/lock', { method: 'POST' });
      setUnlocked(false); rows.innerHTML = ''; field('externalResults').innerHTML = ''; field('reportsPassword').focus();
    } catch (error) { status.textContent = error.message; }
  });
  filters.addEventListener('submit', (event) => { event.preventDefault(); page = 1; externalPage = 1; void load(); void loadExternal(); });
  field('reportsFarm').addEventListener('change', () => {
    field('reportsBlock').value = '';
    field('reportsVariety').value = '';
    page = 1;
    externalPage = 1;
    void load();
    void loadExternal();
  });
  field('externalFilters').addEventListener('submit', (event) => { event.preventDefault(); externalPage = 1; void loadExternal(); });
  field('externalPrevious').addEventListener('click', () => { if (externalPage > 1) { externalPage -= 1; void loadExternal(); } });
  field('externalNext').addEventListener('click', () => { externalPage += 1; void loadExternal(); });
  field('reportsPrevious').addEventListener('click', () => { if (page > 1) { page -= 1; void load(); } });
  field('reportsNext').addEventListener('click', () => { page += 1; void load(); });
  window.generalReportsApp = { show, refresh: () => {
    if (root.classList.contains('active') && unlocked && !filters.contains(document.activeElement)) return load();
    return Promise.resolve();
  } };
})();
