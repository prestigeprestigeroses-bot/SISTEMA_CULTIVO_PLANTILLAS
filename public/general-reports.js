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

  field('reportsTo').value = localDate();
  field('reportsFrom').value = `${localDate().slice(0, 7)}-01`;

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

  function renderFarm(item) {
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
      <div class="reports-table-wrap"><table class="reports-table"><thead><tr>${farmColumns.map(([, label]) =>
        `<th>${label}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div></article>`;
  }

  function render(report) {
    const result = Object.fromEntries(report.results.map((item) => [item.farmCode, item]));
    const displayTotal = (item) => item && item.configured && !item.error && !item.skipped ? format(item.stems) : '—';
    const partial = report.results.some((item) => !item.configured || item.error || item.skipped);
    field('reportsTotal').textContent = partial ? `${format(report.totals.stems)}*` : format(report.totals.stems);
    field('reportsP1').textContent = displayTotal(result.F1);
    field('reportsP2').textContent = displayTotal(result.F2);
    field('reportsResults').innerHTML = report.results.map(renderFarm).join('');
    const pages = Math.max(1, ...report.results.map((item) => item.pages || 1));
    field('reportsPrevious').disabled = page <= 1;
    field('reportsNext').disabled = page >= pages;
    field('reportsPage').textContent = `Página ${page} de ${pages}`;
    field('reportsStatus').textContent = `${partial ? 'Total parcial (*):' : 'Total:'} ${format(report.totals.stems)} tallos registrados en ${format(report.totals.records)} registros del rango seleccionado.`;
  }

  async function load() {
    if (!unlocked || loading) return;
    loading = true;
    field('reportsStatus').textContent = 'Consultando las bases de producción…';
    try {
      const params = new URLSearchParams({ from: field('reportsFrom').value, to: field('reportsTo').value,
        farm: field('reportsFarm').value, block: field('reportsBlock').value,
        variety: field('reportsVariety').value, stage: field('reportsStage').value,
        field: field('reportsField').value, search: field('reportsSearch').value,
        page: String(page) });
      render(await request(`/api/general-reports/external-production?${params}`));
    } catch (error) {
      field('reportsStatus').textContent = error.message;
      if (/Desbloquea Informes/.test(error.message)) setUnlocked(false);
    } finally { loading = false; }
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
  filters.addEventListener('submit', (event) => { event.preventDefault(); page = 1; void load(); });
  field('reportsFarm').addEventListener('change', () => { page = 1; void load(); });
  field('reportsPrevious').addEventListener('click', () => { if (page > 1) { page -= 1; void load(); } });
  field('reportsNext').addEventListener('click', () => { page += 1; void load(); });
  window.generalReportsApp = { show, refresh: () => {
    if (root.classList.contains('active') && unlocked && !filters.contains(document.activeElement)) return load();
    return Promise.resolve();
  } };
})();
