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
  const bunchesOpen = new Set();
  const indicatorsOpen = new Set();
  const bunchesForm = new Map();
  const capacityByKey = new Map();
  const capacitySaveQueues = new Map();
  let capacitySaving = 0;
  const capacityKey = (farmCode, variety, block) => {
    const text = String(block).trim();
    const normalizedBlock = text.toLocaleUpperCase('es-CO') === '1-A' ? '1.1' :
      /^\d+(?:\.\d+)?$/.test(text) ? String(Number(text)) : text;
    return `${farmCode}\u0000${String(variety).trim().replace(/\s+/g, ' ').toLocaleUpperCase('es-CO')}\u0000${normalizedBlock}`;
  };
  const decimal = (value, digits = 2) => value === null || !Number.isFinite(value) ? '—' :
    new Intl.NumberFormat('es-CO', { maximumFractionDigits: digits }).format(value);

  field('reportsTo').value = localDate();
  field('reportsFrom').value = `${localDate().slice(0, 7)}-01`;
  let selectedWeek = null;
  const isoDate = (date) => date.toISOString().slice(0, 10);
  const weekMonday = (year, week) => {
    const monday = new Date(Date.UTC(year, 0, 4));
    monday.setUTCDate(4 - (monday.getUTCDay() + 6) % 7 + (week - 1) * 7);
    return monday;
  };
  const weeksInYear = (year) => Math.round(
    (weekMonday(year + 1, 1) - weekMonday(year, 1)) / (7 * 86400000));
  const currentIsoWeek = (dateText) => {
    const monday = new Date(`${dateText}T00:00:00Z`);
    monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
    const thursday = new Date(monday);
    thursday.setUTCDate(thursday.getUTCDate() + 3);
    const year = thursday.getUTCFullYear();
    return { year, week: Math.round((monday - weekMonday(year, 1)) / (7 * 86400000)) + 1 };
  };
  const weekDates = (year, week) => {
    const monday = weekMonday(year, week);
    const sunday = new Date(monday);
    sunday.setUTCDate(sunday.getUTCDate() + 6);
    return { from: isoDate(monday), to: isoDate(sunday) };
  };
  const shortDate = (value) => new Intl.DateTimeFormat('es-CO', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${value}T00:00:00Z`));
  function updateWeekPreview() {
    const year = Number(field('reportsWeekYear').value);
    const week = Number(field('reportsWeekNumber').value);
    const valid = Number.isInteger(year) && year >= 2000 && year <= 2100 &&
      Number.isInteger(week) && week >= 1 && week <= weeksInYear(year);
    field('reportsUseWeek').disabled = !valid;
    field('reportsWeekPreview').textContent = valid ?
      `Del ${shortDate(weekDates(year, week).from)} al ${shortDate(weekDates(year, week).to)}` :
      'Selecciona un año y una semana válidos.';
  }
  function updateWeekOptions(preferredWeek) {
    const year = Number(field('reportsWeekYear').value);
    const select = field('reportsWeekNumber');
    const previous = preferredWeek || Number(select.value) || 1;
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      select.innerHTML = '';
    } else {
      select.innerHTML = Array.from({ length: weeksInYear(year) }, (_, index) =>
        `<option value="${index + 1}">Semana ${index + 1}</option>`).join('');
      select.value = String(Math.min(previous, weeksInYear(year)));
    }
    updateWeekPreview();
  }
  const todayWeek = currentIsoWeek(localDate());
  field('reportsWeekYear').value = String(todayWeek.year);
  updateWeekOptions(todayWeek.week);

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
    else if (selectedWeek && from === weekDates(selectedWeek.year, selectedWeek.week).from &&
      to === weekDates(selectedWeek.year, selectedWeek.week).to) {
      label.textContent = `Semana ${selectedWeek.week} de ${selectedWeek.year}: ${shortDate(from)} al ${shortDate(to)}.`;
    } else if (from.slice(0, 7) === to.slice(0, 7)) {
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

  const calculationHelp = {
    plants: ['# Plantas', 'Cantidad de plantas ingresada para cada variedad y bloque.'],
    production: ['Producción', 'Suma de tallos registrados en el rango y filtros seleccionados.'],
    coefficient: ['Coef. mes', 'Producción total ÷ plantas ÷ meses del rango. Ejemplo: 12.000 ÷ 1.000 ÷ 3 = 4.'],
    beds: ['# Camas', 'Cantidad de camas ingresada manualmente por variedad y bloque.'],
    area: ['Área m²', 'Camas × 47,6 m². Ejemplo: 10 × 47,6 = 476 m².'],
    flowers: ['Flor/m²', 'Producción total ÷ área m². Ejemplo: 4.760 ÷ 476 = 10 tallos/m².'],
    hectares: ['Hectáreas', 'Área total de la tabla ÷ 10.000. Ejemplo: 476 ÷ 10.000 = 0,0476 ha.'],
    density: ['Plantas por hectárea', 'Total de plantas ÷ hectáreas. Ejemplo: 1.000 ÷ 0,0476 ≈ 21.008 plantas/ha.'],
    productivity: ['Productividad', 'Producción en tallos ÷ número de plantas. Ejemplo: 4.760 ÷ 1.000 = 4,76 tallos por planta.'],
  };
  const helpButton = (key) => `<button type="button" class="reports-help" data-calculation-help="${key}" aria-label="Cómo se calcula ${escape(calculationHelp[key][0])}" title="Ver explicación">?</button>`;
  const helpDialog = document.createElement('dialog');
  helpDialog.className = 'reports-help-dialog';
  helpDialog.innerHTML = '<h3></h3><p></p><button type="button" class="button secondary">Cerrar</button>';
  document.body.append(helpDialog);
  helpDialog.querySelector('button').addEventListener('click', () => helpDialog.close());
  field('reportsResults').addEventListener('click', (event) => {
    const button = event.target.closest('[data-calculation-help]');
    const help = button && calculationHelp[button.dataset.calculationHelp];
    if (!help) return;
    helpDialog.querySelector('h3').textContent = help[0];
    helpDialog.querySelector('p').textContent = help[1];
    helpDialog.showModal();
  });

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
    const palette = item.farmCode === 'F2' ? ['#bdd8f2', '#d0cef1'] : ['#c7e2b4', '#e4edaa'];
    const colorBlock = (block) => block.toLocaleUpperCase('es-CO') === '1-A' ? '1.1' : block;
    const blockColors = new Map([...new Set([...groups.values()].map((row) => colorBlock(row.block)))]
      .sort(compareBlocks).map((block, index) => [block, palette[index % 2]]));
    const isFreedom = (variety) => /^FREEDOM(?:\s|$)/i.test(variety);
    const body = [...groups.values()].sort((a, b) => {
      if (isFreedom(a.variety) !== isFreedom(b.variety)) return isFreedom(a.variety) ? -1 : 1;
      return compareBlocks(a.block, b.block) || a.variety.localeCompare(b.variety, 'es');
    }).map(({ variety, block, values }) => {
      const total = Object.values(values).reduce((sum, value) => sum + value, 0);
      const capacity = capacityByKey.get(capacityKey(item.farmCode, variety, block));
      const plants = capacity?.plants ?? null;
      const beds = capacity?.beds ?? null;
      const area = beds === null ? null : beds * 47.6;
      const coefficient = plants > 0 ? total / plants / months.length : null;
      const flowers = area > 0 ? total / area : null;
      return `<tr class="reports-pivot-block" style="--block-row:${blockColors.get(colorBlock(block))}" data-capacity-farm="${item.farmCode}" data-capacity-variety="${escape(variety)}" data-capacity-block="${escape(block)}" data-total="${total}" data-months="${months.length}">
        <th>${escape(variety)}</th><td>${escape(block)}</td>
        <td><input class="reports-capacity-input" data-capacity-field="plants" type="number" min="0" max="10000000" step="1" value="${plants ?? ''}" aria-label="Plantas de ${escape(variety)} bloque ${escape(block)}" /></td>
        ${cells(values)}<td>${format(total)}</td><td data-output="coefficient">${decimal(coefficient)}</td>
        <td><input class="reports-capacity-input" data-capacity-field="beds" type="number" min="0" max="100000" step="1" value="${beds ?? ''}" aria-label="Camas de ${escape(variety)} bloque ${escape(block)}" /><small class="reports-capacity-status" data-capacity-status aria-live="polite"></small></td>
        <td data-output="area">${decimal(area, 1)}</td><td data-output="flowers">${decimal(flowers)}</td></tr>`;
    }).join('');
    return `<h4>Producción mensual por variedad y bloque</h4>
      <p class="reports-capacity-hint">${months.length} ${months.length === 1 ? 'mes' : 'meses'} para el coeficiente · 47,6 m² por cama · Plantas y camas se guardan al salir de la casilla.</p>
      <div class="reports-table-wrap reports-pivot-wrap"><table class="reports-table reports-pivot" data-capacity-farm="${item.farmCode}" data-total-production="${item.stems}" data-months="${months.length}"><thead><tr>
      <th>Variedad</th><th>Bloque</th><th># Plantas ${helpButton('plants')}</th>${monthHeaders}<th>Total ${helpButton('production')}</th><th>Coef. mes ${helpButton('coefficient')}</th><th># Camas ${helpButton('beds')}</th><th>Área m² ${helpButton('area')}</th><th>Flor/m² ${helpButton('flowers')}</th></tr></thead>
      <tbody>${body || `<tr><td colspan="${months.length + 8}">No hay registros con estos filtros.</td></tr>`}</tbody>
      <tfoot><tr><th>Total</th><td></td><td data-capacity-total="plants">—</td>${cells(monthTotals)}
      <td>${format(item.stems)}</td><td data-capacity-total="coefficient">—</td>
      <td data-capacity-total="beds">—</td><td data-capacity-total="area">—</td>
      <td data-capacity-total="flowers">—</td></tr>
      <tr class="reports-general-total"><th>Total general</th><td></td><td data-general-total="plants">—</td>
      ${months.map(() => '<td></td>').join('')}<td></td><td></td>
      <td data-general-total="beds">—</td><td data-general-total="area">—</td><td></td></tr></tfoot></table></div>
      <p class="reports-general-note">El total general usa todas las plantas y camas registradas de esta finca, sin aplicar los filtros de producción.</p>
      <div class="reports-land-summary" aria-live="polite">
        <div><span>Hectáreas de la tabla ${helpButton('hectares')}</span><strong data-land-total="hectares">—</strong></div>
        <div><span>Plantas por hectárea de la tabla ${helpButton('density')}</span><strong data-land-total="plantsPerHectare">—</strong></div>
        <div class="reports-land-general"><span>Hectáreas totales de finca · sin filtros</span><strong data-land-total="generalHectares">—</strong></div>
        <div class="reports-land-general"><span>Plantas por hectárea de finca · sin filtros</span><strong data-land-total="generalDensity">—</strong></div>
      </div>`;
  }

  function renderIndicators(farmCode) {
    return `<details class="reports-individual reports-indicators" data-indicator-farm="${farmCode}" ${indicatorsOpen.has(farmCode) ? 'open' : ''}>
      <summary>Indicadores de productividad · ${farmCode === 'F1' ? 'P1' : 'P2'}</summary>
      <p>Por variedad y bloque, según el rango y los filtros seleccionados. Productividad = producción en tallos ÷ número de plantas.</p>
      <div class="reports-table-wrap"><table class="reports-table"><thead><tr><th>Variedad</th><th>Bloque</th>
      <th>Plantas ${helpButton('plants')}</th><th>Producción (tallos) ${helpButton('production')}</th><th>Productividad ${helpButton('productivity')}</th></tr></thead><tbody></tbody>
      <tfoot><tr><th colspan="2">Total</th><td data-indicator-total="plants">—</td><td data-indicator-total="production">—</td><td data-indicator-total="ratio">—</td></tr></tfoot></table></div></details>`;
  }

  function updateIndicators(pivot) {
    const panel = pivot.closest('.external-farm')?.querySelector('.reports-indicators');
    if (!panel) return;
    let plants = 0;
    let production = 0;
    let knownPlants = 0;
    const rows = [...pivot.querySelectorAll('tbody .reports-pivot-block')].map((row) => {
      const input = row.querySelector('[data-capacity-field="plants"]');
      const count = input.value !== '' && input.validity.valid ? Number(input.value) : null;
      const stems = Number(row.dataset.total);
      if (count !== null) { plants += count; knownPlants += 1; }
      production += stems;
      return `<tr><th>${escape(row.dataset.capacityVariety)}</th><td>${escape(row.dataset.capacityBlock)}</td>
        <td>${count === null ? '—' : format(count)}</td><td>${format(stems)}</td>
        <td>${count > 0 ? decimal(stems / count, 4) : '—'}</td></tr>`;
    });
    panel.querySelector('tbody').innerHTML = rows.join('') || '<tr><td colspan="5">Sin datos con estos filtros.</td></tr>';
    panel.querySelector('[data-indicator-total="plants"]').textContent = knownPlants ? format(plants) : '—';
    panel.querySelector('[data-indicator-total="production"]').textContent = format(production);
    panel.querySelector('[data-indicator-total="ratio"]').textContent =
      knownPlants === rows.length && plants > 0 ? decimal(production / plants, 4) : '—';
  }

  function renderBunches(item) {
    const compare = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'es', { numeric: true });
    const rows = [...(item.bunches || [])].sort((a, b) =>
      compare(a.block, b.block) || compare(a.variety, b.variety) ||
      compare(a.size, b.size) || compare(a.form, b.form));
    const blockColors = new Map();
    rows.forEach((row) => {
      const block = String(row.block ?? '');
      if (!blockColors.has(block)) blockColors.set(block, blockColors.size % 2);
    });
    const colors = item.farmCode === 'F2' ? ['#c4def2', '#e1eff9'] : ['#c7dfb5', '#e5efda'];
    const forms = [...new Set(rows.map((row) => row.form))].sort(compare);
    const selected = bunchesForm.get(item.farmCode) || '';
    const visibleRows = selected ? rows.filter((row) => row.form === selected) : rows;
    const total = visibleRows.reduce((sum, row) => sum + row.bunches, 0);
    const totalStems = visibleRows.reduce((sum, row) => sum + row.stems, 0);
    return `<details class="reports-individual reports-bunches" data-bunches-farm="${item.farmCode}" ${bunchesOpen.has(item.farmCode) ? 'open' : ''}><summary>Ver total de tabacos por variedad, bloque y largo · ${format(total)}</summary>
      <p>Agrupado por bloque, variedad y tamaño registrado. Se cuenta un tabaco por código de barras distinto.</p>
      <div class="reports-table-wrap"><table class="reports-table"><thead><tr><th>Bloque</th><th>Variedad</th><th>Largo / tamaño</th><th>Fin de corte / Nacional<br><select class="reports-bunches-form" aria-label="Filtrar fin de corte o nacional"><option value="">Todos</option>${[...new Set([...forms, ...(selected ? [selected] : [])])].map((form) => `<option value="${escape(form)}" ${form === selected ? 'selected' : ''}>${escape(form)}</option>`).join('')}</select></th><th>Tabacos</th><th>Tallos</th></tr></thead>
      <tbody>${visibleRows.map((row) => `<tr style="background:${colors[blockColors.get(String(row.block ?? ''))]}"><td>${escape(row.block)}</td><td>${escape(row.variety)}</td><td>${escape(row.size)}</td><td>${escape(row.form)}</td><td>${format(row.bunches)}</td><td>${format(row.stems)}</td></tr>`).join('') || '<tr><td colspan="6">Sin datos.</td></tr>'}</tbody>
      <tfoot><tr><th colspan="4" scope="row">Total</th><td>${format(total)}</td><td>${format(totalStems)}</td></tr></tfoot></table></div></details>`;
  }

  function renderFarm(item, months) {
    const title = item.farmCode === 'F1' ? 'P1' : 'P2';
    if (!item.configured) return `<article class="external-farm"><h3>${title}</h3><p>Falta EXTERNAL_${title}_DATABASE_URL en el servicio web de Railway.</p></article>`;
    if (item.error || item.skipped) return `<article class="external-farm"><h3>${title}</h3><p>${escape(item.error || item.message)}</p></article>`;
    const farmColumns = item.farmCode === 'F1' ? [...columns, ['solicitud_escaneo', 'Solicitud de escaneo']] : columns;
    const rows = item.rows.length ? item.rows.map((row) => `<tr>${farmColumns.map(([key]) =>
      `<td>${escape(key === 'tallos' ? format(row[key]) : key === 'es_reregistro' ? (row[key] ? 'Sí' : 'No') : row[key])}</td>`).join('')}</tr>`).join('')
      : `<tr><td colspan="${farmColumns.length}">No hay registros con estos filtros.</td></tr>`;
    return `<article class="external-farm farm-${item.farmCode.toLowerCase()}"><h3 class="reports-farm-heading">Finca ${title}</h3>
      <div class="reports-farm-stats"><div><span>Tabacos</span><strong>${format(item.records)}</strong></div><div><span>Tallos totales</span><strong>${format(item.stems)}</strong></div></div>
      <details class="reports-individual reports-farm-report"><summary>Informe de finca · ${title}</summary>
        <button type="button" class="button secondary" data-export-farm="${item.farmCode}">Descargar informe Excel</button>
        ${renderFarmBreakdown(item)}</details>
      ${renderPivot(item, months)}
      ${renderIndicators(item.farmCode)}
      ${renderBunches(item)}
      <details class="reports-individual" data-farm="${item.farmCode}" ${individualOpen.has(item.farmCode) ? 'open' : ''}>
        <summary>Ver registros individuales (${format(item.records)})</summary>
        <div class="reports-table-wrap"><table class="reports-table"><thead><tr>${farmColumns.map(([, label]) =>
          `<th>${label}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>
      </details></article>`;
  }

  function exportFarmReport(item, filters) {
    if (!item) return;
    const params = new URLSearchParams({ from: filters.from, to: filters.to, farm: item.farmCode,
      block: field('reportsBlock').value, stage: field('reportsStage').value, form: field('reportsForm').value,
      field: field('reportsField').value, search: field('reportsSearch').value,
      varietyGroup: ['red', 'color'].includes(varietyMode) ? varietyMode : '' });
    if (varietyMode === 'custom') selectedVarieties.forEach((variety) => params.append('varieties', variety));
    window.location.href = `/api/general-reports/external-excel?${params}`;
  }

  function renderFarmBreakdown(item) {
    const blocks = new Map(), varieties = new Map();
    for (const row of item.monthly || []) {
      blocks.set(row.block, (blocks.get(row.block) || 0) + row.stems);
      varieties.set(row.variety, (varieties.get(row.variety) || 0) + row.stems);
    }
    const table = (title, entries) => `<h4>${title}</h4><div class="reports-table-wrap"><table class="reports-table"><thead><tr><th>${title}</th><th>Tallos</th></tr></thead><tbody>
      ${[...entries].sort(([a], [b]) => a.localeCompare(b, 'es', { numeric: true })).map(([name, stems]) => `<tr><td>${escape(name)}</td><td>${format(stems)}</td></tr>`).join('')}
      </tbody><tfoot><tr><th>Total</th><td>${format(item.stems)}</td></tr></tfoot></table></div>`;
    return table('Total por bloque', blocks) + table('Total por variedad', varieties);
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
    field('reportsResults').querySelectorAll('[data-export-farm]').forEach((button) => {
      button.addEventListener('click', () => exportFarmReport(result[button.dataset.exportFarm], report.filters));
    });
    field('reportsResults').querySelectorAll('.reports-pivot').forEach(updateCapacityTotals);
    field('reportsResults').querySelectorAll('.reports-indicators').forEach((panel) => {
      panel.addEventListener('toggle', () => {
        if (panel.open) indicatorsOpen.add(panel.dataset.indicatorFarm);
        else indicatorsOpen.delete(panel.dataset.indicatorFarm);
      });
    });
    const bindBunches = (details) => {
      details.querySelector('.reports-bunches-form').addEventListener('change', (event) => {
        const farm = details.dataset.bunchesFarm;
        bunchesForm.set(farm, event.target.value);
        bunchesOpen.add(farm);
        const item = result[farm];
        const template = document.createElement('template');
        template.innerHTML = renderBunches(item);
        const replacement = template.content.firstElementChild;
        details.replaceWith(replacement);
        bindBunches(replacement);
      });
      details.querySelector('summary').addEventListener('click', () => {
        const farm = details.dataset.bunchesFarm;
        if (details.open) bunchesOpen.delete(farm);
        else bunchesOpen.add(farm);
      });
    };
    field('reportsResults').querySelectorAll('.reports-bunches').forEach(bindBunches);
    field('reportsResults').querySelectorAll('.reports-individual[data-farm]').forEach((details) => {
      details.addEventListener('toggle', () => {
        if (details.open) individualOpen.add(details.dataset.farm);
        else individualOpen.delete(details.dataset.farm);
        field('reportsPagination').hidden = !field('reportsResults').querySelector('.reports-individual[data-farm][open]');
      });
    });
    field('reportsPagination').hidden = !field('reportsResults').querySelector('.reports-individual[data-farm][open]');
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
      const [report, capacity] = await Promise.all([
        request(`/api/general-reports/external-production?${params}`),
        request('/api/general-reports/capacity'),
      ]);
      capacityByKey.clear();
      capacity.rows.forEach((row) => capacityByKey.set(capacityKey(row.farmCode, row.variety, row.block), row));
      render(report);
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
  function updateCapacityRow(row) {
    const plantsInput = row.querySelector('[data-capacity-field="plants"]');
    const bedsInput = row.querySelector('[data-capacity-field="beds"]');
    const quantity = (input) => input.value === '' ? null : Number(input.value);
    const plants = quantity(plantsInput);
    const beds = quantity(bedsInput);
    const area = beds === null ? null : beds * 47.6;
    const total = Number(row.dataset.total);
    const months = Number(row.dataset.months);
    row.querySelector('[data-output="coefficient"]').textContent = decimal(plants > 0 ? total / plants / months : null);
    row.querySelector('[data-output="area"]').textContent = decimal(area, 1);
    row.querySelector('[data-output="flowers"]').textContent = decimal(area > 0 ? total / area : null);
    return { plants, beds, valid: plantsInput.validity.valid && bedsInput.validity.valid &&
      (plants === null || Number.isInteger(plants)) && (beds === null || Number.isInteger(beds)) };
  }
  function updateCapacityTotals(table) {
    updateIndicators(table);
    const rows = [...table.querySelectorAll('tbody tr.reports-pivot-block')];
    const generalRows = new Map([...capacityByKey.entries()]
      .filter(([, row]) => row.farmCode === table.dataset.capacityFarm));
    let plants = 0;
    let beds = 0;
    let plantRows = 0;
    let bedRows = 0;
    let invalidPlants = false;
    let invalidBeds = false;
    for (const row of rows) {
      const plantInput = row.querySelector('[data-capacity-field="plants"]');
      const bedInput = row.querySelector('[data-capacity-field="beds"]');
      generalRows.set(capacityKey(table.dataset.capacityFarm, row.dataset.capacityVariety,
        row.dataset.capacityBlock), {
        plants: plantInput.value !== '' && plantInput.validity.valid ? Number(plantInput.value) : null,
        beds: bedInput.value !== '' && bedInput.validity.valid ? Number(bedInput.value) : null,
      });
      if (plantInput.value !== '') {
        if (plantInput.validity.valid && Number.isInteger(Number(plantInput.value))) {
          plants += Number(plantInput.value); plantRows += 1;
        } else invalidPlants = true;
      }
      if (bedInput.value !== '') {
        if (bedInput.validity.valid && Number.isInteger(Number(bedInput.value))) {
          beds += Number(bedInput.value); bedRows += 1;
        } else invalidBeds = true;
      }
    }
    const total = Number(table.dataset.totalProduction);
    const months = Number(table.dataset.months);
    const area = beds * 47.6;
    table.querySelector('[data-capacity-total="plants"]').textContent = plantRows && !invalidPlants ? format(plants) : '—';
    table.querySelector('[data-capacity-total="beds"]').textContent = bedRows && !invalidBeds ? format(beds) : '—';
    table.querySelector('[data-capacity-total="area"]').textContent = bedRows && !invalidBeds ? decimal(area, 1) : '—';
    table.querySelector('[data-capacity-total="coefficient"]').textContent =
      decimal(!invalidPlants && plantRows === rows.length && plants > 0 ? total / plants / months : null);
    table.querySelector('[data-capacity-total="flowers"]').textContent =
      decimal(!invalidBeds && bedRows === rows.length && area > 0 ? total / area : null);
    let generalPlants = 0;
    let generalBeds = 0;
    let generalPlantRows = 0;
    let generalBedRows = 0;
    for (const row of generalRows.values()) {
      if (Number.isInteger(row.plants)) { generalPlants += row.plants; generalPlantRows += 1; }
      if (Number.isInteger(row.beds)) { generalBeds += row.beds; generalBedRows += 1; }
    }
    const generalArea = generalBeds * 47.6;
    const hectares = area / 10000;
    table.querySelector('[data-general-total="plants"]').textContent = generalPlantRows ? format(generalPlants) : '—';
    table.querySelector('[data-general-total="beds"]').textContent = generalBedRows ? format(generalBeds) : '—';
    table.querySelector('[data-general-total="area"]').textContent = generalBedRows ? decimal(generalArea, 1) : '—';
    const summary = table.closest('.external-farm');
    summary.querySelector('[data-land-total="hectares"]').textContent = bedRows && !invalidBeds ? decimal(hectares, 4) : '—';
    summary.querySelector('[data-land-total="plantsPerHectare"]').textContent =
      plantRows && !invalidPlants && bedRows && !invalidBeds && hectares > 0 ? decimal(plants / hectares, 0) : '—';
    const generalHectares = generalArea / 10000;
    summary.querySelector('[data-land-total="generalHectares"]').textContent =
      generalBedRows ? decimal(generalHectares, 4) : '—';
    summary.querySelector('[data-land-total="generalDensity"]').textContent =
      generalPlantRows && generalHectares > 0 ? decimal(generalPlants / generalHectares, 0) : '—';
  }
  field('reportsResults').addEventListener('input', (event) => {
    const input = event.target.closest('.reports-capacity-input');
    if (input) {
      const row = input.closest('tr');
      const values = updateCapacityRow(row);
      updateCapacityTotals(row.closest('table'));
      row.querySelector('[data-capacity-status]').textContent = values.valid ? 'Sin guardar' : 'Número inválido';
    }
  });
  field('reportsResults').addEventListener('change', (event) => {
    const input = event.target.closest('.reports-capacity-input');
    if (!input) return;
    const row = input.closest('tr');
    const status = row.querySelector('[data-capacity-status]');
    const values = updateCapacityRow(row);
    updateCapacityTotals(row.closest('table'));
    if (!values.valid) { status.textContent = 'Número inválido'; return; }
    const payload = { farmCode: row.dataset.capacityFarm, variety: row.dataset.capacityVariety,
      block: row.dataset.capacityBlock, plants: values.plants, beds: values.beds };
    const key = capacityKey(payload.farmCode, payload.variety, payload.block);
    status.textContent = 'Guardando…';
    capacitySaving += 1;
    const previous = capacitySaveQueues.get(key) || Promise.resolve();
    const task = previous.catch(() => {}).then(() => request('/api/general-reports/capacity', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    }));
    capacitySaveQueues.set(key, task);
    task.then((saved) => {
      capacityByKey.set(key, saved);
      if (row.isConnected) status.textContent = 'Guardado';
    }, (error) => {
      if (row.isConnected) status.textContent = error.message;
    }).finally(() => {
      capacitySaving -= 1;
      if (capacitySaveQueues.get(key) === task) capacitySaveQueues.delete(key);
    });
  });
  for (const id of ['reportsFrom', 'reportsTo']) {
    field(id).addEventListener('input', () => { selectedWeek = null; updateRangeLabels(); });
    field(id).addEventListener('change', () => { selectedWeek = null; updateRangeLabels(); });
  }
  field('reportsWeekYear').addEventListener('input', () => updateWeekOptions());
  field('reportsWeekNumber').addEventListener('change', updateWeekPreview);
  field('reportsUseWeek').addEventListener('click', () => {
    const year = Number(field('reportsWeekYear').value);
    const week = Number(field('reportsWeekNumber').value);
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(week) ||
      week < 1 || week > weeksInYear(year)) return;
    const dates = weekDates(year, week);
    field('reportsFrom').value = dates.from;
    field('reportsTo').value = dates.to;
    selectedWeek = { year, week };
    updateRangeLabels();
    page = 1;
    void load();
  });
  field('reportsFarm').addEventListener('change', () => { page = 1; void load(); });
  field('reportsPrevious').addEventListener('click', () => { if (page > 1) { page -= 1; void load(); } });
  field('reportsNext').addEventListener('click', () => { page += 1; void load(); });
  window.generalReportsApp = { show, refresh: () => {
    if (root.classList.contains('active') && unlocked && capacitySaving === 0 &&
      !filters.contains(document.activeElement) && !root.querySelector('.reports-capacity-input:focus')) return load();
    return Promise.resolve();
  } };
})();
