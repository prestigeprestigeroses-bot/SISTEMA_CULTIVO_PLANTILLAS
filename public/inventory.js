(() => {
  const ui = {
    view: document.querySelector('#inventoryView'),
    templates: document.querySelector('#inventoryTemplates'),
    sections: document.querySelector('#inventorySections'),
    date: document.querySelector('#inventoryDate'),
    dateCaption: document.querySelector('#inventoryDateCaption'),
    day: document.querySelector('#inventoryDay'),
    dayLabel: document.querySelector('#inventoryDayLabel'),
    metrics: document.querySelector('#inventoryMetrics'),
    editor: document.querySelector('#inventoryEditor'),
    save: document.querySelector('#inventorySave'),
    export: document.querySelector('#inventoryExport'),
    farmExport: document.querySelector('#inventoryFarmExport'),
    monthToggle: document.querySelector('#inventoryMonthToggle'),
    farmTotal: document.querySelector('#inventoryFarmTotal'),
    farmTotalCaption: document.querySelector('#inventoryFarmTotalCaption'),
    farmBreakdown: document.querySelector('#inventoryFarmBreakdown'),
    bothFarms: document.querySelector('#inventoryBothFarms'),
  };
  const sectionNames = { processed: 'Inventario ramos', bulk: 'Flor a granel', guard: 'Flor de guarde' };
  function sectionBreakdown(inventories, processedDay) {
    return inventories.flatMap((item) => Object.entries(item.summary?.sections || item.sections || {}).map(([section, values]) =>
      `${item.key === 'p1_p2' ? item.label : sectionNames[section]}${section === 'processed' && processedDay ? ` (día ${processedDay})` : ''}: ${format(values.stems)} tallos`)).join('\n');
  }
  const model = {
    farmId: null, templates: [], key: null, template: null, data: null,
    section: 'processed', date: localDate(), variety: 0, process: null, gridDay: null,
    dirty: false, saved: false, farmSummary: null, monthView: false,
    historical: false, snapshot: null, businessDate: null, dirtySections: new Set(),
  };

  function localDate() {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Bogota',
      year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  function period() {
    const [year, month, calendarDay] = model.date.split('-').map(Number);
    return { year, month, calendarDay, day: model.gridDay || calendarDay, days: 31, extended: true };
  }

  function format(value) { return new Intl.NumberFormat('es-CO').format(value || 0); }
  function processClass(process) {
    const name = process.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (name.includes('terceros')) return 'inventory-process-terceros';
    if (name.includes('nacional')) return 'inventory-process-nacional';
    const color = ['pvc', 'verde', 'negra', 'blanca', 'azul', 'amarilla', 'morada', 'roja'].find((item) => name.includes(item));
    return `inventory-process-${color || 'neutral'}`;
  }
  function keyFor(section, row, column) {
    return section === 'processed' ? `${period().day}:${row}:${column}` : `${row}:${column}`;
  }
  function amount(section, row, column) { return model.data?.[section]?.[keyFor(section, row, column)] || 0; }
  function input(section, row, column, label) {
    const value = amount(section, row, column);
    return `<input class="inventory-input" type="number" min="0" max="1000000" step="1" inputmode="numeric" data-section="${section}" data-inventory-key="${keyFor(section, row, column)}" value="${value || ''}" aria-label="${escapeHtml(label)}" placeholder="—" ${model.historical ? 'disabled' : ''}>`;
  }

  function summary() {
    if (!model.template || !model.data) return null;
    const section = model.section;
    const rows = section === 'processed' ? model.template.processed.varieties : model.template[section];
    const details = rows.map((item, row) => {
      if (item.retired) return { units: 0, stems: 0, unweighted: 0, fnStems: 0 };
      let units = 0; let stems = 0; let unweighted = 0; let fnStems = 0;
      if (section === 'processed') {
        for (const column of model.template.processed.columns) {
          const count = amount(section, row, column.key);
          units += count;
          if (column.stems === null) unweighted += count;
          else stems += count * column.stems;
        }
      } else {
        // Granel y guarde muestran el inventario de los 31 días de flor.
        for (let day = 1; day <= 31; day += 1) units += amount(section, row, day);
        if (item.stemsPerBunch === null) unweighted = units;
        else stems = units * item.stemsPerBunch;
        if (section === 'bulk') {
          fnStems = amount(section, row, 'FN');
          stems += fnStems;
        }
      }
      return { units, stems, unweighted, fnStems };
    });
    const totals = details.reduce((result, item, index) => {
      result.units += item.units;
      result.stems += item.stems;
      result.fnStems += item.fnStems;
      result.unweighted += item.unweighted;
      if (section === 'processed' ? index === 0 : index < 3) result.red += item.stems;
      else result.color += item.stems;
      return result;
    }, { units: 0, stems: 0, fnStems: 0, unweighted: 0, red: 0, color: 0 });
    return { details, totals };
  }

  function renderMetrics() {
    const result = summary();
    const inventories = model.farmSummary?.inventories;
    ui.metrics.innerHTML = inventories ? inventories.flatMap((item) =>
      Object.entries(item.sections || {}).map(([section, totals]) => {
        const label = item.key === 'p1_p2' ? item.label :
          `${sectionNames[section]} · ${item.label || ''}`;
        return `<article><span>${escapeHtml(label.toUpperCase())}</span><strong>${format(totals.stems)}</strong><small>tallos</small></article>`;
      })).join('') : '';
    if (result) {
    ui.save.textContent = model.historical ? 'Consulta histórica' : model.dirty ? '✓ Guardar cambios' : model.saved ? '✓ Guardado' : '✓ Guardar inventario';
    }
  }

  let farmTotalsRequest = 0;
  async function loadBothFarmTotals(date) {
    const request = ++farmTotalsRequest;
    const expanded = new Set([...ui.bothFarms.querySelectorAll('details[open]')].map((item) => item.dataset.farm));
    if (!ui.bothFarms.children.length) ui.bothFarms.textContent = 'Cargando P1 y P2…';
    try {
      const result = await api(`/api/inventory/farm-totals/${date}`, { cache: 'no-store' });
      if (request !== farmTotalsRequest || date !== model.date) return;
      ui.bothFarms.innerHTML = result.farms.map((farm) => `<article class="inventory-both-farm ${farm.farmCode === 'F2' ? 'inventory-both-p2' : ''}">
        <div class="inventory-farm-glance"><b>${farm.farmCode === 'F1' ? 'P1' : 'P2'}</b>
          <span class="inventory-red-total">Rojo <strong>${farm.referenceOnly ? '—' : format(farm.red)}</strong></span>
          <span>Color <strong>${farm.referenceOnly ? '—' : format(farm.color)}</strong></span>
          <span>Total sin ramos <strong>${farm.referenceOnly ? '—' : format(farm.stems)}</strong></span>
        </div>
        <details data-farm="${farm.farmCode}" ${expanded.has(farm.farmCode) ? 'open' : ''}><summary>Ramos proceso c/frío · ${farm.referenceOnly ? '—' : format(farm.ramos)} tallos</summary>
          <div class="inventory-ramos-detail"><span class="inventory-red-total">Rojo <strong>${farm.referenceOnly ? '—' : format(farm.ramosRed)}</strong></span>
          <span>Color <strong>${farm.referenceOnly ? '—' : format(farm.ramosColor)}</strong></span></div>
        </details>
      </article>`).join('');
    } catch (error) {
      if (request === farmTotalsRequest && date === model.date) ui.bothFarms.textContent = `No se pudo cargar el resumen P1 y P2: ${error.message}`;
    }
  }

  async function loadFarmSummary() {
    if (!model.farmId) return;
    const { year, month } = period();
    const farmId = model.farmId;
    const selectedDate = model.date;
    void loadBothFarmTotals(selectedDate);
    const selectedDay = period().day;
    ui.farmTotalCaption.textContent = `TOTAL FINCA CON RAMOS · ${selectedDate}`;
    try {
      const result = await api(`/api/inventory/snapshot/${farmId}/${year}/${month}/${selectedDate}?flowerDay=${selectedDay}`, { cache: 'no-store' });
      if (farmId !== model.farmId || selectedDate !== model.date || selectedDay !== period().day) return;
      model.farmSummary = result.saved ? { inventories: result.inventories.map((item) => ({
        ...item, label: model.templates.find((template) => template.key === item.key)?.label || item.key
      })) } : null;
      renderMetrics();
      ui.farmTotal.textContent = result.monthlyFallback ? `Referencia mensual: ${format(result.referenceStems)}`
        : result.totalStems === null ? '—' : format(result.totalStems);
      ui.farmBreakdown.textContent = result.entryDateOnly
        ? (result.hasEntries ? `Cambios registrados el ${selectedDate}.\n${sectionBreakdown(result.inventories.map((item) => ({
          ...item, label: model.templates.find((template) => template.key === item.key)?.label || item.key
        })), null)}` : `Sin ingresos nuevos en esta fecha. Total 0; la planilla mensual se conserva.\n${sectionBreakdown(result.inventories.map((item) => ({
          ...item, label: model.templates.find((template) => template.key === item.key)?.label || item.key
        })), null)}`)
        : !result.saved
        ? 'No hay copia completa guardada para esta fecha de inventario.'
        : result.monthlyFallback
        ? `No hay copia fechada para este día. Se muestra la planilla mensual disponible como referencia; no confirma el saldo de esa fecha.\n${sectionBreakdown(result.inventories.map((item) => ({
          ...item, label: model.templates.find((template) => template.key === item.key)?.label || item.key
        })), null)}`
        : result.fullSnapshot
        ? `Suma de los 31 días de flor de esta única fecha de inventario.\n${sectionBreakdown(result.inventories.map((item) => ({
          ...item, label: model.templates.find((template) => template.key === item.key)?.label || item.key
        })), null)}`
        : result.legacySnapshot
        ? 'Total de la copia histórica guardada para esta fecha.'
        : result.monthlyFallback
        ? 'Total de la planilla mensual disponible. No hay copia fechada para confirmar el estado de ese día.'
        : result.hasEntries
        ? `${result.legacySnapshot ? 'Copia histórica de esa fecha. Puede incluir datos anteriores.' : `Ingresado el ${selectedDate}.`}\n${sectionBreakdown(result.inventories.map((item) => ({
          ...item, label: model.templates.find((template) => template.key === item.key)?.label || item.key
        })), null)}`
        : 'Sin ingresos registrados para esta fecha de inventario.';
    } catch (error) {
      if (farmId !== model.farmId || selectedDate !== model.date) return;
      model.farmSummary = null;
      renderMetrics();
      ui.farmTotal.textContent = '—';
      ui.farmBreakdown.textContent = error.message;
    }
  }

  function summaryForFlowerDay(inventories, total, sourceDay) {
    const day = period().day;
    if (model.key !== 'p1' || !model.template?.processed || !inventories) return { inventories, total };
    const entry = inventories.find((item) => item.key === 'p1');
    if (!entry) return { inventories, total };
    const previous = (entry.sections || entry.summary?.sections)?.processed?.stems || 0;
    const data = model.data || entry.data;
    if (!data?.processed) return { inventories, total };
    const stems = model.template.processed.varieties.reduce((sum, _, row) => sum +
      model.template.processed.columns.reduce((n, col) => n + (col.stems || 0) *
        (data.processed[`${day}:${row}:${col.key}`] || 0), 0), 0);
    return { total: total - previous + stems,
      inventories: inventories.map((item) => item.key !== 'p1' ? item : { ...item,
        sections: { ...(item.sections || item.summary?.sections), processed: { stems } },
        summary: undefined }) };
  }

  function renderTabs() {
    ui.templates.innerHTML = model.templates.map((item) => `<button type="button" data-template="${item.key}" class="${item.key === model.key ? 'active' : ''}">${escapeHtml(item.label)}</button>`).join('');
    const available = model.template?.sections || Object.keys(sectionNames);
    ui.sections.innerHTML = available.map((key) => `<button type="button" data-inventory-section="${key}" class="${key === model.section ? 'active' : ''}">${sectionNames[key]}</button>`).join('');
    const { day } = period();
    ui.date.type = 'date';
    ui.date.max = localDate();
    ui.date.value = model.date;
    ui.dateCaption.textContent = model.businessDate ? `Fecha del inventario · Ramos P1: ${model.businessDate} (desde las 6:00 Bogotá)` : 'Fecha del inventario';
    ui.dayLabel.hidden = false;
    ui.day.disabled = false;
    ui.day.innerHTML = Array.from({ length: 31 }, (_, index) =>
      `<option value="${index + 1}" ${day === index + 1 ? 'selected' : ''}>Día ${index + 1}</option>`).join('');
  }

  function processedEditor(result) {
    const { varieties, columns } = model.template.processed;
    const groups = [...new Set(columns.map((column) => column.process))];
    if (!groups.includes(model.process)) model.process = groups[0];
    const contiguousGroups = (getValue) => columns.reduce((runs, column) => {
      const value = getValue(column);
      const last = runs[runs.length - 1];
      if (last && last.value === value) last.count += 1;
      else runs.push({ value, count: 1 });
      return runs;
    }, []);
    const factorHead = contiguousGroups((column) => column.stems).map(({ value, count }) =>
      `<th class="inventory-factor-header" colspan="${count}">${value === null ? 'Sin factor' : `×${value} tallos`}</th>`).join('');
    const groupedHead = contiguousGroups((column) => column.process).map(({ value, count }) =>
      `<th class="inventory-process-header ${processClass(value)}" colspan="${count}">${escapeHtml(value)}</th>`).join('');
    const gradeLabel = (grade) => typeof grade === 'number' ? `Grado ${grade}` : escapeHtml(grade);
    const columnHead = columns.map((column) => `<th class="inventory-process-column ${processClass(column.process)}" title="${column.stems === null ? 'No se convierte a tallos' : `${column.stems} tallos por unidad`}">${gradeLabel(column.grade)}<small>${column.stems === null ? 'sin factor' : `${column.stems} tallos`}</small></th>`).join('');
    const rows = varieties.map((variety, row) => `<tr><th class="inventory-identity ${row === 0 ? 'inventory-freedom' : ''}">${escapeHtml(variety)}</th>${columns.map((column) => `<td class="inventory-process-cell ${processClass(column.process)}">${input('processed', row, column.key, `${variety} ${column.process} grado ${column.grade}`)}</td>`).join('')}<td class="inventory-total" data-row-stems="${row}">${format(result.details[row].stems)}</td></tr>`).join('');
    const totals = columns.map((column) => `<td class="inventory-total" data-col-total="${column.key}">${format(varieties.reduce((sum, _, row) => sum + amount('processed', row, column.key), 0))}</td>`).join('');
    const current = model.variety;
    const mobileColumns = columns.filter((column) => column.process === model.process);
    const mobileCards = mobileColumns.map((column, index) => {
      const heading = index === 0 || column.stems !== mobileColumns[index - 1].stems
        ? `<h3 class="inventory-mobile-factor">${column.stems === null ? 'Sin factor de tallos' : `×${column.stems} tallos`}</h3>`
        : '';
      return `${heading}<div class="inventory-mobile-card ${processClass(column.process)}"><strong>${gradeLabel(column.grade)}</strong>${input('processed', current, column.key, `${varieties[current]} ${column.process} grado ${column.grade}`)}</div>`;
    }).join('');
    const mobile = `<div class="inventory-mobile-capture"><label>Variedad<select id="inventoryVariety">${varieties.map((name, index) => `<option value="${index}" ${index === current ? 'selected' : ''}>${escapeHtml(name)}</option>`).join('')}</select></label>
      <label>Proceso<select id="inventoryProcess">${groups.map((name) => `<option value="${escapeHtml(name)}" ${name === model.process ? 'selected' : ''}>${escapeHtml(name)}</option>`).join('')}</select></label>
      <div class="inventory-mobile-process ${processClass(model.process)}">${escapeHtml(model.process)}</div>
      <div class="inventory-mobile-grid">${mobileCards}</div>
      <div class="inventory-mobile-total">${escapeHtml(varieties[current])}: <strong data-row-stems="${current}">${format(result.details[current].stems)}</strong> tallos</div></div>`;
    return `<div class="inventory-note">Captura de flor del día ${period().day}. Las presentaciones se muestran por cantidad de tallos (de mayor a menor); las casillas y sus registros se conservan. “Nacional” y “NAL” quedan aparte porque no tienen factor.</div>
      <div class="inventory-table-scroll"><table class="inventory-table inventory-processed-table"><thead><tr><th rowspan="3" class="inventory-identity">VARIEDAD</th>${factorHead}<th rowspan="3">TOTAL TALLOS</th></tr><tr>${groupedHead}</tr><tr>${columnHead}</tr></thead><tbody>${rows}</tbody><tfoot><tr><th class="inventory-identity">TOTAL</th>${totals}<td class="inventory-total" data-all-stems>${format(result.totals.stems)}</td></tr></tfoot></table></div>${mobile}`;
  }

  function gridEditor(result) {
    const section = model.section;
    const isBulk = section === 'bulk';
    const unit = 'tabacos';
    const factorUnit = 'tabaco';
    const rows = model.template[section];
    const visibleRows = rows.map((item, row) => ({ item, row })).filter(({ item }) => !item.retired);
    const days = period().days;
    const displayDays = section === 'bulk' ? 31 : days;
    const headers = Array.from({ length: displayDays }, (_, i) => `<th class="${i + 1 === model.gridDay ? 'inventory-selected-day' : ''}">${i + 1}</th>`).join('');
    const fnHeader = isBulk ? '<th class="inventory-fn-heading" title="Fin de corte: ingresar tallos, no tabacos">FN<small>TALLOS</small></th>' : '';
    const desktopRows = visibleRows.map(({ item, row }) => `<tr><th class="inventory-identity ${row < 3 ? 'inventory-freedom' : ''}">${escapeHtml(item.name)}<small>${item.stemsPerBunch === null ? 'Sin factor' : `${item.stemsPerBunch} tallos/${factorUnit}`}</small></th>${Array.from({ length: displayDays }, (_, i) => i < days ? `<td class="${i + 1 === model.gridDay ? 'inventory-selected-day' : ''}">${input(section, row, i + 1, `${item.name} día ${i + 1} ${unit}`)}</td>` : '<td class="inventory-day-unavailable">—</td>').join('')}${isBulk ? `<td class="inventory-fn-cell">${input(section, row, 'FN', `${item.name} FN fin de corte en tallos`)}</td>` : ''}<td class="inventory-total" data-row-units="${row}">${format(result.details[row].units)}</td><td class="inventory-total" data-row-stems="${row}">${format(result.details[row].stems)}</td></tr>`).join('');
    const dayTotals = Array.from({ length: displayDays }, (_, i) => i < days ? `<td class="inventory-total ${i + 1 === model.gridDay ? 'inventory-selected-day' : ''}" data-day-total="${i + 1}">${format(visibleRows.reduce((sum, { row }) => sum + amount(section, row, i + 1), 0))}</td>` : '<td class="inventory-day-unavailable">—</td>').join('');
    const mobileRows = visibleRows.map(({ item, row }) => `<div class="inventory-mobile-row"><div><strong>${escapeHtml(item.name)}</strong><small>${item.stemsPerBunch === null ? 'Sin factor' : `${item.stemsPerBunch} tallos/${factorUnit}`}</small></div>${input(section, row, model.gridDay, `${item.name} día ${model.gridDay} ${unit}`)}<span data-row-stems="${row}">${format(result.details[row].stems)}</span></div>`).join('');
    const fnMobile = isBulk ? `<div class="inventory-fn-mobile"><h3>FN · Fin de corte</h3><p>Ingresa tallos directamente. No se multiplican por tallos/${factorUnit}.</p>${visibleRows.map(({ item, row }) => `<div class="inventory-fn-mobile-row"><strong>${escapeHtml(item.name)}</strong>${input(section, row, 'FN', `${item.name} FN fin de corte en tallos`)}</div>`).join('')}</div>` : '';
    return `<div class="inventory-note">Mes de ${new Intl.DateTimeFormat('es-CO', { month: 'long', year: 'numeric' }).format(new Date(period().year, period().month - 1, 1))}. Cada columna diaria registra ${unit}; total tallos = ${unit} × tallos por ${factorUnit}${isBulk ? ' + FN. FN (fin de corte) registra tallos directos.' : '.'}</div>
      <div class="inventory-table-scroll"><table class="inventory-table inventory-grid-table"><thead><tr><th class="inventory-identity">VARIEDAD</th>${headers}${fnHeader}<th>TOTAL ${unit.toUpperCase()}</th><th>TOTAL TALLOS</th></tr></thead><tbody>${desktopRows}</tbody><tfoot><tr><th class="inventory-identity">TOTAL</th>${dayTotals}${isBulk ? `<td class="inventory-total inventory-fn-total" data-all-fn>${format(result.totals.fnStems)}</td>` : ''}<td class="inventory-total" data-all-units>${format(result.totals.units)}</td><td class="inventory-total" data-all-stems>${format(result.totals.stems)}</td></tr></tfoot></table></div>
      <div class="inventory-mobile-capture"><div class="inventory-mobile-head"><span>VARIEDAD</span><span>${unit.toUpperCase()}</span><span>TALLOS MES</span></div>${mobileRows}${fnMobile}</div>`;
  }

  function mobileMonthEditor() {
    const { days } = period();
    const section = model.section;
    const processed = section === 'processed';
    const bulk = section === 'bulk';
    const sourceRows = processed ? model.template.processed.varieties : model.template[section];
    const rows = sourceRows.map((item, index) => ({ item, index })).filter(({ item }) => processed || !item.retired);
    const valueFor = (row, day) => processed
      ? model.template.processed.columns.reduce((sum, column) => sum +
        (column.stems === null ? 0 : (model.data.processed[`${day}:${row}:${column.key}`] || 0) * column.stems), 0)
      : (model.data[section][`${row}:${day}`] || 0);
    const totalsByDay = Array(days).fill(0);
    let totalUnits = 0;
    let totalStems = 0;
    let totalFn = 0;
    const body = rows.map(({ item, index }) => {
      const name = processed ? item : item.name;
      const values = Array.from({ length: days }, (_, day) => valueFor(index, day + 1));
      values.forEach((value, day) => { totalsByDay[day] += value; });
      const units = values.reduce((sum, value) => sum + value, 0);
      const fn = bulk ? (model.data.bulk[`${index}:FN`] || 0) : 0;
      const stems = processed ? units : (item.stemsPerBunch === null ? 0 : units * item.stemsPerBunch) + fn;
      totalUnits += units;
      totalStems += stems;
      totalFn += fn;
      return `<tr><th scope="row" class="inventory-month-name ${String(name).startsWith('FREEDOM') ? 'inventory-freedom' : ''}">${escapeHtml(name)}${processed ? '' : `<small>${item.stemsPerBunch === null ? 'Sin factor' : `${item.stemsPerBunch} tallos/tabaco`}</small>`}</th>${values.map((value) => `<td>${value ? format(value) : '—'}</td>`).join('')}${bulk ? `<td class="inventory-month-fn">${fn ? format(fn) : '—'}</td>` : ''}<td class="inventory-month-total">${format(units)}</td>${processed ? '' : `<td class="inventory-month-total">${format(stems)}</td>`}</tr>`;
    }).join('');
    const unitsLabel = processed ? 'TOTAL TALLOS' : 'TOTAL TABACOS';
    return `<div class="inventory-month-view"><p>Desliza la tabla hacia los lados para consultar todos los días. ${processed ? 'En ramos se muestran tallos por variedad y día.' : 'Cada día muestra tabacos; FN muestra tallos directos.'}</p><div class="inventory-month-scroll" tabindex="0" aria-label="Tabla de todos los días del mes"><table class="inventory-month-table"><thead><tr><th class="inventory-month-name" scope="col">VARIEDAD</th>${Array.from({ length: days }, (_, day) => `<th scope="col">${day + 1}</th>`).join('')}${bulk ? '<th scope="col" class="inventory-month-fn">FN<small>TALLOS</small></th>' : ''}<th scope="col" class="inventory-month-total">${unitsLabel}</th>${processed ? '' : '<th scope="col" class="inventory-month-total">TOTAL TALLOS</th>'}</tr></thead><tbody>${body}</tbody><tfoot><tr><th scope="row" class="inventory-month-name">TOTAL</th>${totalsByDay.map((value) => `<td>${format(value)}</td>`).join('')}${bulk ? `<td class="inventory-month-fn">${format(totalFn)}</td>` : ''}<td class="inventory-month-total">${format(totalUnits)}</td>${processed ? '' : `<td class="inventory-month-total">${format(totalStems)}</td>`}</tr></tfoot></table></div></div>`;
  }

  function renderEditor() {
    if (!model.template || !model.data) {
      ui.editor.innerHTML = `<p class="${model.historical ? 'inventory-history-note' : 'inventory-note'}">${model.historical ? `No hay una copia detallada del inventario guardada para esta fecha. ${model.snapshot?.saved ? `Total mensual al ${escapeHtml(model.snapshot.recordedDate)}: ${format(model.snapshot.totalStems)} tallos.` : 'No hay registros guardados hasta esa fecha.'} Para ingresar flor de días anteriores, vuelve a la fecha de hoy y elige el Día de la flor.` : 'Cargando inventario…'}</p>`;
      ui.metrics.innerHTML = '';
      ui.save.textContent = model.historical ? 'Consulta histórica' : '✓ Guardar inventario';
      return;
    }
    const result = summary();
    const historyNote = model.historical && model.snapshot?.entryDateOnly
      ? '<p class="inventory-history-note">Se muestra el saldo de granel, guarde y flor que amanece de los 31 días. Ramos corresponde a la fecha roja. Solo lectura.</p>'
      : model.historical ? `<p class="inventory-history-note">${model.snapshot?.monthlyFallback
      ? 'Planilla mensual de referencia. No hay copia fechada que confirme estos valores para la fecha seleccionada.'
      : model.snapshot?.legacySnapshot
      ? 'Copia histórica guardada en esa fecha; puede incluir registros anteriores.'
      : `Ingresos registrados el ${escapeHtml(model.date)}.`} Solo lectura.</p>` : '';
    const captureMonth = new Intl.DateTimeFormat('es-CO', { month: 'long', year: 'numeric' }).format(new Date(period().year, period().month - 1, 1));
    ui.editor.innerHTML = `${historyNote}<section class="inventory-card inventory-template-${model.key}"><h2>${sectionNames[model.section]} · ${escapeHtml(model.template.label)}</h2><div class="inventory-selected-date">Flor: día ${period().day} · Planilla: ${captureMonth}</div>${model.section === 'processed' ? processedEditor(result) : gridEditor(result)}${model.monthView ? mobileMonthEditor() : ''}</section>`;
    ui.view.classList.toggle('inventory-month-mode', model.monthView);
    renderMetrics();
  }

  function updateCalculations() {
    const result = summary();
    renderMetrics();
    ui.editor.querySelectorAll('[data-row-stems]').forEach((element) => { element.textContent = format(result.details[Number(element.dataset.rowStems)].stems); });
    ui.editor.querySelectorAll('[data-row-units]').forEach((element) => { element.textContent = format(result.details[Number(element.dataset.rowUnits)].units); });
    ui.editor.querySelectorAll('[data-all-stems]').forEach((element) => { element.textContent = format(result.totals.stems); });
    ui.editor.querySelectorAll('[data-all-units]').forEach((element) => { element.textContent = format(result.totals.units); });
    ui.editor.querySelectorAll('[data-all-fn]').forEach((element) => { element.textContent = format(result.totals.fnStems); });
    ui.editor.querySelectorAll('[data-col-total]').forEach((element) => { element.textContent = format(model.template.processed.varieties.reduce((sum, _, row) => sum + amount('processed', row, element.dataset.colTotal), 0)); });
    ui.editor.querySelectorAll('[data-day-total]').forEach((element) => { element.textContent = format(model.template[model.section].reduce((sum, item, row) => sum + (item.retired ? 0 : amount(model.section, row, Number(element.dataset.dayTotal))), 0)); });
    const monthView = ui.editor.querySelector('.inventory-month-view');
    if (monthView) monthView.outerHTML = mobileMonthEditor();
  }

  async function loadTemplate() {
    if (!model.key) return;
    autosave.reset();
    const { year, month } = period();
    model.snapshot = null;
    ui.editor.innerHTML = '<p class="inventory-note">Cargando inventario…</p>';
    try {
      if (!model.historical && window.authApp?.canEdit('inventory')) {
        const initialized = await api(`/api/inventory/initialize/${model.farmId}/${year}/${month}`, { method: 'POST' });
        if (initialized.copied.length) showToast(`Inventario del mes anterior copiado al nuevo mes.`);
      }
      const response = await api(`/api/inventory/${model.farmId}/${model.key}/${year}/${month}${model.historical ? '?history=1' : ''}`);
      model.template = response.template;
      model.businessDate = response.businessDate || null;
      if (model.historical) {
      model.snapshot = await api(`/api/inventory/snapshot/${model.farmId}/${year}/${month}/${model.date}?flowerDay=${period().day}`, { cache: 'no-store' });
        model.data = model.snapshot.inventories.find((item) => item.key === model.key)?.data ||
          model.snapshot.monthlyInventories?.find((item) => item.key === model.key)?.data || null;
        if (model.snapshot.monthlyFallback) {
          model.monthView = true;
          ui.monthToggle.setAttribute('aria-pressed', 'true');
          ui.monthToggle.textContent = '← Captura por día';
        }
      } else model.data = response.data;
      if (!model.template.sections?.includes(model.section) && model.template.sections) model.section = model.template.sections[0];
      model.saved = model.historical ? Boolean(model.data) : response.saved;
      model.dirty = false;
      model.dirtySections.clear();
      model.variety = 0;
      model.process = null;
      model.gridDay = model.gridDay || period().calendarDay;
      renderTabs();
      renderEditor();
      ui.save.disabled = model.historical;
      ui.export.disabled = model.historical && !model.snapshot?.saved;
      ui.farmExport.disabled = model.historical && !model.snapshot?.saved;
      renderSaveState();
      await loadFarmSummary();
    } catch (error) {
      ui.editor.innerHTML = `<p class="field-error">${escapeHtml(error.message)}</p>`;
      showToast(error.message, 'error');
    }
  }

  async function loadFarm() {
    const farmId = Number(document.querySelector('#farmSelect').value);
    if (!farmId || (model.farmId === farmId && model.templates.length)) return;
    model.farmId = farmId;
    model.date = localDate();
    model.gridDay = null;
    model.historical = false;
    model.key = null;
    model.template = null;
    model.data = null;
    model.farmSummary = null;
    try {
      model.templates = await api(`/api/inventory/templates/${farmId}`);
      model.key = model.templates[0]?.key || null;
      renderTabs();
      await loadTemplate();
    } catch (error) {
      ui.editor.innerHTML = `<p class="field-error">${escapeHtml(error.message)}</p>`;
      showToast(error.message, 'error');
    }
  }

  const autosave = window.createAutosave(async (isCurrent) => {
    if (!window.authApp?.canEdit('inventory')) return false;
    if (!model.data || !model.template) return false;
    const bad = ui.editor.querySelector('.inventory-input:invalid');
    if (bad) { bad.reportValidity(); return false; }
    const { year, month } = period();
    const farmId = model.farmId;
    const key = model.key;
    const payload = JSON.stringify(model.data);
    const daily = key === 'p1' && Boolean(model.businessDate);
    const businessDate = model.businessDate;
    const sections = [...model.dirtySections];
    ui.save.disabled = true;
    ui.save.textContent = 'Guardando…';
    renderSaveState();
    try {
      const headers = { 'Content-Type': 'application/json' };
      let response;
      if (daily && sections.includes('processed')) {
        response = await api('/api/inventory/p1-ramos-daily', { method: 'PUT', headers,
          body: JSON.stringify({ businessDate, flowerDay: period().day, processed: JSON.parse(payload).processed }) });
      }
      if (!daily || sections.some((section) => section !== 'processed')) {
        const data = JSON.parse(payload);
        if (daily) delete data.processed;
        const query = new URLSearchParams({ flowerDay: String(period().day), sections: sections.join(',') });
        response = await api(`/api/inventory/${farmId}/${key}/${year}/${month}?${query}`, {
          method: 'PUT', headers, body: JSON.stringify(data),
        });
      }
      if (isCurrent()) {
        if (response?.data && !daily) model.data = response.data;
        model.saved = true;
        model.dirty = false;
        model.dirtySections.clear();
      }
      renderSaveState();
      if (isCurrent()) await loadFarmSummary();
      return true;
    } catch (error) { showToast(error.message, 'error'); return false; }
    finally { ui.save.disabled = false; renderMetrics(); }
  });

  function inventoryInputFocused() {
    const active = document.activeElement;
    return ui.view.contains(active) && active?.matches('input, select, textarea');
  }

  async function refresh() {
    if (!model.farmId || !model.key || !model.data || model.historical || model.dirty || autosave.saving || inventoryInputFocused()) return;
    const farmId = model.farmId;
    const key = model.key;
    const { year, month } = period();
    const revision = autosave.revision;
    const response = await api(`/api/inventory/${farmId}/${key}/${year}/${month}`, { cache: 'no-store' });
    if (farmId !== model.farmId || key !== model.key || year !== period().year || month !== period().month ||
      revision !== autosave.revision || model.dirty || autosave.saving || inventoryInputFocused()) return;
    const businessChanged = response.businessDate !== model.businessDate && Boolean(response.businessDate);
    if (businessChanged) {
      model.businessDate = response.businessDate;
      renderTabs();
    }
    if (businessChanged || JSON.stringify(model.data) !== JSON.stringify(response.data) ||
      JSON.stringify(model.template) !== JSON.stringify(response.template) || model.saved !== response.saved) {
      const scrollTop = ui.editor.scrollTop;
      const table = ui.editor.querySelector('.inventory-table-scroll');
      const tablePosition = table && { top: table.scrollTop, left: table.scrollLeft };
      model.template = response.template;
      model.data = response.data;
      model.saved = response.saved;
      if (model.template.sections && !model.template.sections.includes(model.section)) model.section = model.template.sections[0];
      model.variety = Math.min(model.variety, Math.max(0, (model.template.processed?.varieties.length || 1) - 1));
      renderTabs();
      renderEditor();
      ui.editor.scrollTop = scrollTop;
      const nextTable = ui.editor.querySelector('.inventory-table-scroll');
      if (tablePosition && nextTable) nextTable.scrollTo(tablePosition.left, tablePosition.top);
    }
    await loadFarmSummary();
  }

  async function save() {
    if (model.historical || !window.authApp?.canEdit('inventory') || !model.data) return false;
    if (!model.dirty) return true;
    const saved = await autosave.flush();
    if (saved) showToast(`${model.template.label} guardado.`);
    return saved;
  }

  ui.templates.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-template]');
    if (!button || button.dataset.template === model.key) return;
    if (!(await autosave.flush())) return;
    model.key = button.dataset.template;
    model.section = 'processed';
    await loadTemplate();
  });
  ui.sections.addEventListener('click', (event) => {
    const button = event.target.closest('[data-inventory-section]');
    if (!button || button.dataset.inventorySection === model.section ||
      (model.template?.sections && !model.template.sections.includes(button.dataset.inventorySection))) return;
    model.section = button.dataset.inventorySection;
    renderTabs(); renderEditor();
  });
  ui.date.addEventListener('change', async () => {
    const oldDate = model.date;
    const nextDate = ui.date.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) { renderTabs(); return; }
    const oldMonth = oldDate.slice(0, 7);
    const nextMonth = nextDate.slice(0, 7);
    if (!(await autosave.flush())) {
      model.date = oldDate; renderTabs(); return;
    }
    model.date = nextDate;
    model.gridDay = null;
    model.historical = nextDate < localDate();
    if (oldMonth !== nextMonth) model.farmSummary = null;
    await loadTemplate();
  });
  ui.day.addEventListener('change', async () => {
    const day = Number(ui.day.value);
    if (!Number.isInteger(day) || day < 1 || day > 31) return;
    if (!(await autosave.flush())) { renderTabs(); return; }
    model.gridDay = day;
    if (model.historical) void loadTemplate();
    else { renderEditor(); void loadFarmSummary(); }
  });
  ui.editor.addEventListener('change', (event) => {
    if (event.target.id === 'inventoryVariety') model.variety = Number(event.target.value);
    else if (event.target.id === 'inventoryProcess') model.process = event.target.value;
    else return;
    renderEditor();
  });
  ui.editor.addEventListener('input', (event) => {
    const target = event.target.closest('.inventory-input');
    if (!target || !model.data || model.historical) return;
    const raw = target.value;
    if (raw && (!/^\d+$/.test(raw) || Number(raw) > 1000000)) { target.setCustomValidity('Ingresa una cantidad entera entre 0 y 1.000.000'); return; }
    target.setCustomValidity('');
    const section = target.dataset.section;
    const key = target.dataset.inventoryKey;
    const value = Number(raw);
    if (value) model.data[section][key] = value;
    else delete model.data[section][key];
    ui.editor.querySelectorAll(`.inventory-input[data-section="${section}"][data-inventory-key="${key}"]`).forEach((other) => { if (other !== target) other.value = target.value; });
    model.dirty = true;
    model.dirtySections.add(section);
    autosave.mark();
    renderSaveState();
    updateCalculations();
  });
  ui.save.addEventListener('click', save);
  ui.monthToggle.addEventListener('click', () => {
    if (!model.data || !model.template) return;
    model.monthView = !model.monthView;
    ui.monthToggle.setAttribute('aria-pressed', String(model.monthView));
    ui.monthToggle.textContent = model.monthView ? '← Captura por día' : '▦ Ver mes completo';
    renderEditor();
  });
  async function exportInventory(allFarm) {
    if (!model.template) return;
    if (model.dirty && window.authApp?.canEdit('inventory') && !(await save())) return;
    const { year, month } = period();
    const url = allFarm
      ? `/api/reports/inventory-summary/${model.farmId}/${year}/${month}.xlsx`
      : `/api/reports/inventory/${model.farmId}/${model.key}/${year}/${month}.xlsx`;
    window.location.href = `${url}?date=${encodeURIComponent(model.date)}&flowerDay=${period().day}`;
    showToast('Preparando archivo Excel…');
  }
  ui.export.addEventListener('click', () => exportInventory(false));
  ui.farmExport.addEventListener('click', () => exportInventory(true));
  window.inventoryApp = { get dirty() { return model.dirty; }, get saving() { return autosave.saving; }, flush: autosave.flush, show: loadFarm, farmChanged: loadFarm, refresh };
})();
