import {
  ROLES, roleLabel, emptyTeam, sortLoads, allocationByPerson, busyMap,
  validateLoad, normalizeBackup, loadsToCsv, peopleToCsv, reportData,
  visibleLoadsForView, loadCountsByDate, calendarMonth,
} from './core.js?v=5';

const APP_VERSION = 'v5';
const DB_NAME = 'controle-carregamentos-pwa';
const DB_VERSION = 1;
let db;
let people = [];
let loads = [];
let editingTeams = [emptyTeam()];
let deferredInstallPrompt = null;
let selectedDate = null; // null = visão inicial: hoje + cargas abertas de qualquer data
let calendarCursor = null;

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const on = (selector, eventName, handler) => {
  const element = typeof selector === 'string' ? $(selector) : selector;
  element?.addEventListener?.(eventName, handler);
  return element;
};
const closeDialog = (selector) => {
  const dialog = $(selector);
  if (dialog?.open && typeof dialog.close === 'function') dialog.close();
  else dialog?.removeAttribute?.('open');
};
const showDialog = (selector) => {
  const dialog = $(selector);
  if (!dialog || dialog.open) return dialog;
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
  return dialog;
};
const today = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const uid = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
const numberOrNull = (value) => value === '' || value == null ? null : Number(value);
const fmtNumber = (value) => value == null || value === '' ? '—' : Number(value).toLocaleString('pt-BR');
const fmtDate = (isoDate) => {
  if (!isoDate) return '—';
  const [year, month, day] = isoDate.split('-');
  return `${day}/${month}/${year}`;
};
const fmtDateTime = (iso) => iso ? new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
}).format(new Date(iso)) : '—';
const escapeHtml = (value) => String(value ?? '').replace(/[&<>'"]/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
}[char]));

function toast(message) {
  const element = $('#toast');
  if (!element) return;
  element.textContent = message;
  element.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => element.classList.add('hidden'), 3200);
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

async function openDb() {
  db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains('people')) database.createObjectStore('people', { keyPath: 'id' });
      if (!database.objectStoreNames.contains('loads')) database.createObjectStore('loads', { keyPath: 'id' });
      if (!database.objectStoreNames.contains('meta')) database.createObjectStore('meta', { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readAll() {
  const transaction = db.transaction(['people', 'loads'], 'readonly');
  const [storedPeople, storedLoads] = await Promise.all([
    requestToPromise(transaction.objectStore('people').getAll()),
    requestToPromise(transaction.objectStore('loads').getAll()),
  ]);
  await transactionDone(transaction);
  people = storedPeople;
  loads = storedLoads;
}

async function replaceAll(nextPeople, nextLoads) {
  const transaction = db.transaction(['people', 'loads'], 'readwrite');
  const peopleStore = transaction.objectStore('people');
  const loadsStore = transaction.objectStore('loads');
  peopleStore.clear();
  loadsStore.clear();
  nextPeople.forEach((person) => peopleStore.put(person));
  nextLoads.forEach((load) => loadsStore.put(load));
  await transactionDone(transaction);
}

async function saveRecord(storeName, record) {
  const transaction = db.transaction(storeName, 'readwrite');
  transaction.objectStore(storeName).put(record);
  await transactionDone(transaction);
}

async function deleteRecord(storeName, id) {
  const transaction = db.transaction(storeName, 'readwrite');
  transaction.objectStore(storeName).delete(id);
  await transactionDone(transaction);
}

function sortedPeople(role = null) {
  return people
    .filter((person) => !role || person.role === role)
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

function switchView(view) {
  $$('.view').forEach((section) => section.classList.toggle('active', section.id === `view-${view}`));
  $$('.nav-button').forEach((button) => button.classList.toggle('active', button.dataset.view === view));
  $('#newLoadButton')?.classList.toggle('hidden', view !== 'cargas');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function teamText(load) {
  return (load.teams || []).map((currentTeam, index) => {
    const lines = ROLES.map((role) => {
      const names = (currentTeam[role.id] || []).map((person) => person.name).join(', ') || '—';
      return `<p><b>${escapeHtml(role.label)}:</b> ${escapeHtml(names)}</p>`;
    }).join('');
    return `${load.teams.length > 1 ? `<p><b>Equipe ${index + 1}</b></p>` : ''}${lines}`;
  }).join('');
}

function filteredLoads() {
  const query = ($('#searchInput')?.value || '').trim().toLowerCase();
  return visibleLoadsForView(loads, selectedDate, today()).filter((load) => {
    if (!query) return true;
    const peopleNames = (load.teams || []).flatMap((currentTeam) =>
      ROLES.flatMap((role) => (currentTeam[role.id] || []).map((person) => person.name))).join(' ');
    return `${load.code} ${load.dock} ${load.market} ${load.loadType} ${peopleNames}`.toLowerCase().includes(query);
  });
}

function updateDateFilterLabel() {
  const label = $('#dateFilterLabel');
  if (label) label.textContent = selectedDate ? fmtDate(selectedDate) : 'Hoje + abertas';
  $('#todayViewButton')?.classList.toggle('hidden', !selectedDate);
}

function setSelectedDate(date) {
  selectedDate = date || null;
  updateDateFilterLabel();
  renderLoads();
}

function renderCalendar() {
  if (!calendarCursor) {
    const base = selectedDate || today();
    const [year, month] = base.split('-').map(Number);
    calendarCursor = { year, monthIndex: month - 1 };
  }
  const { year, monthIndex } = calendarCursor;
  const monthName = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, monthIndex, 1)));
  const monthLabel = $('#calendarMonthLabel');
  if (monthLabel) monthLabel.textContent = monthName.charAt(0).toUpperCase() + monthName.slice(1);
  const counts = loadCountsByDate(loads);
  const todayDate = today();
  const calendarGrid = $('#calendarGrid');
  if (!calendarGrid) return;
  calendarGrid.innerHTML = calendarMonth(year, monthIndex).map((date) => {
    if (!date) return '<span class="calendar-blank" aria-hidden="true"></span>';
    const day = Number(date.slice(-2));
    const count = counts.get(date) || 0;
    const classes = ['calendar-day'];
    if (date === todayDate) classes.push('is-today');
    if (date === selectedDate) classes.push('is-selected');
    if (count) classes.push('has-loads');
    const label = `${fmtDate(date)}${date === todayDate ? ', hoje' : ''}${count ? `, ${count} carga(s) registrada(s)` : ', sem cargas registradas'}`;
    return `<button class="${classes.join(' ')}" type="button" data-calendar-date="${date}" aria-label="${label}" ${date === selectedDate ? 'aria-current="date"' : ''}>
      <span>${day}</span>${count ? '<span class="calendar-dot" aria-hidden="true"></span>' : ''}
    </button>`;
  }).join('');
}

function openCalendar() {
  const base = selectedDate || today();
  const [year, month] = base.split('-').map(Number);
  calendarCursor = { year, monthIndex: month - 1 };
  renderCalendar();
  showDialog('#calendarDialog');
}

function moveCalendarMonth(delta) {
  if (!calendarCursor) openCalendar();
  if (!calendarCursor) return;
  const next = new Date(Date.UTC(calendarCursor.year, calendarCursor.monthIndex + delta, 1));
  calendarCursor = { year: next.getUTCFullYear(), monthIndex: next.getUTCMonth() };
  renderCalendar();
}

function loadCard(load) {
  const isOpen = load.status === 'em-andamento';
  return `<article class="card load-card">
    <div class="load-head">
      <div>
        <h3 class="load-code">Carga ${escapeHtml(load.code)}</h3>
        <p class="load-meta">${fmtDate(load.date)} · Doca ${escapeHtml(load.dock)} · ${escapeHtml(load.market)} · ${escapeHtml(load.loadType)} · dificuldade ${load.difficulty === 'media' ? 'média' : escapeHtml(load.difficulty)}</p>
        <p class="load-meta">Início: ${fmtDateTime(load.startedAt || load.createdAt)}${load.finishedAt ? ` · Fim: ${fmtDateTime(load.finishedAt)}` : ''}</p>
      </div>
      <span class="badge ${isOpen ? 'open' : 'done'}">${isOpen ? 'Em andamento' : 'Finalizada'}</span>
    </div>
    <div class="metrics">
      <div class="metric"><strong>${fmtNumber(load.boxes)}</strong><span>caixas</span></div>
      <div class="metric"><strong>${fmtNumber(load.netWeight)} kg</strong><span>peso líquido</span></div>
      <div class="metric"><strong>${fmtNumber(load.grossWeight)} kg</strong><span>peso bruto</span></div>
    </div>
    <div class="team-lines">${teamText(load)}</div>
    ${load.remounted ? `<p class="notes">Remontou ${fmtNumber(load.remountedBoxes)} caixas.</p>` : ''}
    ${load.notes ? `<p class="notes">${escapeHtml(load.notes)}</p>` : ''}
    <div class="card-actions">
      <button class="button ghost" data-action="edit-load" data-id="${load.id}" type="button">Editar</button>
      ${isOpen
        ? `<button class="button primary" data-action="finish-load" data-id="${load.id}" type="button">Finalizar carregamento</button>`
        : `<button class="button secondary" data-action="reopen-load" data-id="${load.id}" type="button">Reabrir</button>`}
      <button class="button danger" data-action="delete-load" data-id="${load.id}" type="button">Excluir</button>
    </div>
  </article>`;
}

function renderLoads() {
  const visible = filteredLoads();
  const open = visible.filter((load) => load.status === 'em-andamento');
  const done = visible.filter((load) => load.status === 'finalizada');
  updateDateFilterLabel();
  const summary = $('#loadSummary');
  if (summary) summary.innerHTML = `
    <span>${selectedDate ? `Data: ${fmtDate(selectedDate)}` : 'Hoje + abertas'}</span><span>${open.length} em andamento</span><span>${done.length} finalizada(s)</span><span>${loads.length} no histórico</span>`;
  if ($('#calendarDialog')?.open) renderCalendar();
  const list = $('#loadList');
  if (!list) return;
  list.innerHTML = visible.length ? `
    ${open.length ? `<h2 class="group-title">Em andamento (${open.length})</h2>${open.map(loadCard).join('')}` : ''}
    ${done.length ? `<h2 class="group-title">Finalizadas (${done.length})</h2>${done.map(loadCard).join('')}` : ''}
  ` : '<div class="card empty">Nenhuma carga encontrada com esses filtros.</div>';
}

function renderAllocation() {
  const allocation = allocationByPerson(people, loads);
  const busyCount = [...allocation.values()].filter((item) => item.load).length;
  const allocationSummary = $('#allocationSummary');
  if (allocationSummary) allocationSummary.innerHTML = `<span>${busyCount} em carga</span><span>${people.length - busyCount} disponível(is)</span>`;
  const allocationList = $('#allocationList');
  if (!allocationList) return;
  allocationList.innerHTML = ROLES.map((role) => {
    const cards = sortedPeople(role.id).map((person) => {
      const load = allocation.get(person.id)?.load;
      return `<article class="card person-card">
        <h3>${escapeHtml(person.name)}</h3>
        ${load ? `<span class="badge busy">Em carga ${escapeHtml(load.code)}</span>
          <p>Doca ${escapeHtml(load.dock)} · ${escapeHtml(load.market)} · ${escapeHtml(load.loadType)} · dificuldade ${load.difficulty === 'media' ? 'média' : escapeHtml(load.difficulty)}</p>
          <p>Início: ${fmtDateTime(load.startedAt || load.createdAt)}</p>`
        : '<span class="badge free">Disponível</span>'}
      </article>`;
    }).join('');
    return `<h2 class="group-title">${escapeHtml(role.plural)}</h2><div class="allocation-grid">${cards || '<div class="card empty">Ninguém cadastrado.</div>'}</div>`;
  }).join('');
}

function renderPeople() {
  const peopleList = $('#peopleList');
  if (!peopleList) return;
  peopleList.innerHTML = ROLES.map((role) => {
    const cards = sortedPeople(role.id).map((person) => `<article class="card person-card">
      <h3>${escapeHtml(person.name)}</h3><p>${escapeHtml(roleLabel(person.role))}</p>
      <div class="person-actions">
        <button class="button ghost" data-action="edit-person" data-id="${person.id}" type="button">Editar</button>
        <button class="button danger" data-action="delete-person" data-id="${person.id}" type="button">Excluir</button>
      </div>
    </article>`).join('');
    return `<h2 class="group-title">${escapeHtml(role.plural)} (${sortedPeople(role.id).length})</h2><div class="people-grid">${cards || '<div class="card empty">Ninguém cadastrado.</div>'}</div>`;
  }).join('');
}

function renderReportPreview() {
  const date = $('#reportDate')?.value || today();
  const report = reportData(loads, date);
  const preview = $('#reportPreview');
  if (!preview) return;
  preview.innerHTML = `
    <strong>${fmtDate(date)}</strong>
    <p>${report.totalLoads} carga(s) · Líquido total: ${fmtNumber(report.totalNet)} kg · Bruto total: ${fmtNumber(report.totalGross)} kg</p>
    ${report.loads.length ? `<ul>${report.loads.map((load) => `<li>${escapeHtml(load.code)} — ${fmtNumber(load.boxes)} caixas · líquido ${fmtNumber(load.netWeight)} kg · bruto ${fmtNumber(load.grossWeight)} kg</li>`).join('')}</ul>` : '<p class="muted">Nenhuma carga nesta data.</p>'}`;
}

function renderAll() {
  renderLoads();
  renderAllocation();
  renderPeople();
  renderReportPreview();
}

function updateBoxesHighlight() {
  const field = $('#boxesField');
  if (!field) return;
  const isEstivada = $('#loadType')?.value === 'estivada';
  field.classList.toggle('highlight', isEstivada);
  if (field.firstChild) field.firstChild.textContent = isEstivada ? 'Caixas — quantidade da estivada ' : 'Caixas ';
}

function renderTeamsEditor() {
  const editingId = $('#loadId').value || null;
  const busy = busyMap(loads, editingId);
  const teamsEditor = $('#teamsEditor');
  if (!teamsEditor) return;
  teamsEditor.innerHTML = editingTeams.map((currentTeam, teamIndex) => `
    <section class="team-editor" data-team="${teamIndex}">
      <div class="team-editor-head">
        <h4>Equipe ${teamIndex + 1}</h4>
        ${editingTeams.length > 1 ? `<button class="button danger small" data-remove-team="${teamIndex}" type="button">Remover equipe</button>` : ''}
      </div>
      ${ROLES.map((role) => `
        <div class="role-group">
          <h5>${escapeHtml(role.plural)}</h5>
          <div class="chips">
            ${sortedPeople(role.id).map((person) => {
              const selected = (currentTeam[role.id] || []).some((member) => member.id === person.id);
              const busyLoad = busy.get(person.id);
              return `<label class="chip ${selected ? 'selected' : ''}">
                <input type="checkbox" data-team-index="${teamIndex}" data-role="${role.id}" data-person-id="${person.id}" ${selected ? 'checked' : ''}>
                <span>${escapeHtml(person.name)}</span>
                ${busyLoad ? `<span class="busy-note">em carga ${escapeHtml(busyLoad.code)}</span>` : ''}
              </label>`;
            }).join('') || '<span class="muted">Cadastre pessoas na aba Equipe.</span>'}
          </div>
        </div>`).join('')}
    </section>`).join('');

  $$('#teamsEditor input[type="checkbox"]').forEach((checkbox) => {
    checkbox.addEventListener('change', () => {
      const teamIndex = Number(checkbox.dataset.teamIndex);
      const role = checkbox.dataset.role;
      const person = people.find((item) => item.id === checkbox.dataset.personId);
      if (!person) return;
      const members = editingTeams[teamIndex][role];
      if (checkbox.checked && !members.some((member) => member.id === person.id)) members.push({ id: person.id, name: person.name });
      if (!checkbox.checked) editingTeams[teamIndex][role] = members.filter((member) => member.id !== person.id);
      checkbox.closest('.chip').classList.toggle('selected', checkbox.checked);
    });
  });
  $$('[data-remove-team]').forEach((button) => button.addEventListener('click', () => {
    editingTeams.splice(Number(button.dataset.removeTeam), 1);
    renderTeamsEditor();
  }));
}

function openLoadForm(load = null) {
  const isEdit = Boolean(load);
  $('#loadFormTitle').textContent = isEdit ? `Editar carga ${load.code}` : 'Nova carga';
  $('#loadId').value = load?.id || '';
  $('#loadCode').value = load?.code || '';
  $('#loadDate').value = load?.date || today();
  $('#loadDock').value = load?.dock || '';
  $('#loadMarket').value = load?.market || 'MI';
  $('#loadType').value = load?.loadType || 'paletizada';
  $('#loadDifficulty').value = load?.difficulty || 'media';
  $('#loadInitialStatus').value = 'em-andamento';
  $('#initialStatusField').classList.toggle('hidden', isEdit);
  $('#loadBoxes').value = load?.boxes ?? '';
  $('#loadNetWeight').value = load?.netWeight ?? '';
  $('#loadGrossWeight').value = load?.grossWeight ?? '';
  $('#loadNotes').value = load?.notes || '';
  $('#remountedSection').classList.toggle('hidden', !isEdit);
  $('#loadRemounted').checked = Boolean(load?.remounted);
  $('#loadRemountedBoxes').value = load?.remountedBoxes ?? '';
  $('#remountedBoxesField')?.classList.toggle('hidden', !load?.remounted);
  editingTeams = structuredClone(load?.teams?.length ? load.teams : [emptyTeam()]);
  $('#loadFormErrors').classList.add('hidden');
  updateBoxesHighlight();
  renderTeamsEditor();
  showDialog('#loadDialog');
  setTimeout(() => $('#loadCode')?.focus(), 50);
}

async function submitLoad(event) {
  event.preventDefault();
  const id = $('#loadId').value;
  const existing = loads.find((load) => load.id === id);
  const now = new Date().toISOString();
  const initialStatus = existing ? existing.status : $('#loadInitialStatus').value;
  const selectedDate = $('#loadDate').value;
  const retroactiveTimestamp = !existing && initialStatus === 'finalizada' && selectedDate !== today()
    ? new Date(`${selectedDate}T12:00:00`).toISOString()
    : now;
  const load = {
    id: existing?.id || uid('carga'),
    code: $('#loadCode').value.trim(),
    date: $('#loadDate').value,
    dock: $('#loadDock').value.trim(),
    market: $('#loadMarket').value,
    loadType: $('#loadType').value,
    difficulty: $('#loadDifficulty').value,
    boxes: numberOrNull($('#loadBoxes').value),
    netWeight: numberOrNull($('#loadNetWeight').value),
    grossWeight: numberOrNull($('#loadGrossWeight').value),
    notes: $('#loadNotes').value.trim(),
    remounted: existing ? $('#loadRemounted').checked : false,
    remountedBoxes: existing && $('#loadRemounted').checked ? numberOrNull($('#loadRemountedBoxes').value) : null,
    status: initialStatus,
    teams: structuredClone(editingTeams),
    createdAt: existing?.createdAt || now,
    startedAt: existing?.startedAt || retroactiveTimestamp,
    finishedAt: existing?.finishedAt || (initialStatus === 'finalizada' ? retroactiveTimestamp : null),
    updatedAt: now,
  };
  const errors = validateLoad(load, loads);
  if (errors.length) {
    const box = $('#loadFormErrors');
    box.innerHTML = errors.map(escapeHtml).join('<br>');
    box.classList.remove('hidden');
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  await saveRecord('loads', load);
  const index = loads.findIndex((item) => item.id === load.id);
  if (index >= 0) loads[index] = load; else loads.push(load);
  closeDialog('#loadDialog');
  renderAll();
  toast(existing ? 'Carga atualizada.' : 'Carga lançada.');
}

async function changeLoadStatus(load, status) {
  const updated = {
    ...load,
    status,
    finishedAt: status === 'finalizada' ? new Date().toISOString() : null,
    updatedAt: new Date().toISOString(),
  };
  await saveRecord('loads', updated);
  loads = loads.map((item) => item.id === updated.id ? updated : item);
  renderAll();
  toast(status === 'finalizada' ? 'Carregamento finalizado. Equipe liberada.' : 'Carga reaberta.');
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportBackup() {
  const backup = {
    app: 'controle-de-carregamentos-pwa', version: 1, exportedAt: new Date().toISOString(), people, loads,
  };
  downloadBlob(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }),
    `backup-carregamentos-${today()}.json`);
  toast('Backup JSON exportado.');
}

async function importBackup(file) {
  try {
    const parsed = JSON.parse(await file.text());
    const clean = normalizeBackup(parsed);
    if (!confirm(`Importar ${clean.loads.length} carga(s) e ${clean.people.length} pessoa(s)? Isso substituirá os dados atuais deste aparelho.`)) return;
    await replaceAll(clean.people, clean.loads);
    people = clean.people;
    loads = clean.loads;
    renderAll();
    toast('Backup importado com sucesso.');
  } catch (error) {
    alert(`Não foi possível importar: ${error.message}`);
  }
}

async function makeReportBlob() {
  const date = $('#reportDate')?.value || today();
  const report = reportData(loads, date);
  const width = 1080;
  const rowHeight = 74;
  const height = Math.max(760, 430 + Math.max(1, report.loads.length) * rowHeight + 90);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#14532d';
  ctx.fillRect(0, 0, width, 170);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 52px system-ui, sans-serif';
  ctx.fillText('Carregamentos do dia', 56, 76);
  ctx.font = '36px system-ui, sans-serif';
  ctx.fillText(fmtDate(date), 56, 128);

  ctx.fillStyle = '#17211a';
  ctx.font = 'bold 42px system-ui, sans-serif';
  ctx.fillText(`Total de cargas: ${report.totalLoads}`, 56, 245);
  ctx.font = '38px system-ui, sans-serif';
  ctx.fillText(`Peso líquido total: ${fmtNumber(report.totalNet)} kg`, 56, 310);
  ctx.fillText(`Peso bruto total: ${fmtNumber(report.totalGross)} kg`, 56, 368);

  let y = 455;
  ctx.font = 'bold 32px system-ui, sans-serif';
  ctx.fillStyle = '#14532d';
  ctx.fillText('Carga', 56, y);
  ctx.fillText('Caixas', 330, y);
  ctx.fillText('Líquido', 560, y);
  ctx.fillText('Bruto', 810, y);
  y += 28;
  ctx.strokeStyle = '#bbf7d0';
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(56, y); ctx.lineTo(width - 56, y); ctx.stroke();
  y += 58;
  ctx.fillStyle = '#17211a';
  ctx.font = '34px system-ui, sans-serif';
  if (!report.loads.length) ctx.fillText('Nenhuma carga nesta data.', 56, y);
  for (const load of report.loads) {
    ctx.fillText(String(load.code), 56, y);
    ctx.fillText(fmtNumber(load.boxes), 330, y);
    ctx.fillText(`${fmtNumber(load.netWeight)} kg`, 560, y);
    ctx.fillText(`${fmtNumber(load.grossWeight)} kg`, 810, y);
    y += rowHeight;
  }
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

async function downloadReport() {
  const blob = await makeReportBlob();
  downloadBlob(blob, `relatorio-carregamentos-${$('#reportDate')?.value || today()}.png`);
}

async function shareReport() {
  const blob = await makeReportBlob();
  const file = new File([blob], `relatorio-carregamentos-${$('#reportDate')?.value || today()}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title: 'Relatório de carregamentos' });
  } else {
    downloadBlob(blob, file.name);
    toast('Compartilhamento direto não disponível; imagem baixada.');
  }
}

function bindEvents() {
  $$('.nav-button').forEach((button) => button.addEventListener('click', () => switchView(button.dataset.view)));
  on('#newLoadButton', 'click', () => openLoadForm());
  on('#searchInput', 'input', renderLoads);
  on('#dateFilterButton', 'click', openCalendar);
  on('#todayViewButton', 'click', () => setSelectedDate(null));
  on('#previousMonth', 'click', () => moveCalendarMonth(-1));
  on('#nextMonth', 'click', () => moveCalendarMonth(1));
  on('#calendarGrid', 'click', (event) => {
    const button = event.target.closest('[data-calendar-date]');
    if (!button) return;
    setSelectedDate(button.dataset.calendarDate);
    closeDialog('#calendarDialog');
  });
  on('#calendarTodayView', 'click', () => {
    setSelectedDate(null);
    closeDialog('#calendarDialog');
  });
  on('#closeCalendarDialog', 'click', () => $('#calendarDialog').close());
  on('#calendarClose', 'click', () => $('#calendarDialog').close());
  on('#clearFilters', 'click', () => {
    const searchInput = $('#searchInput');
    if (searchInput) searchInput.value = '';
    setSelectedDate(null);
  });
  on('#loadType', 'change', updateBoxesHighlight);
  on('#loadRemounted', 'change', (event) => {
    $('#remountedBoxesField')?.classList.toggle('hidden', !event.target.checked);
  });
  on('#addTeamButton', 'click', () => {
    editingTeams.push(emptyTeam());
    renderTeamsEditor();
  });
  on('#closeLoadDialog', 'click', () => $('#loadDialog').close());
  on('#cancelLoad', 'click', () => $('#loadDialog').close());
  on('#loadForm', 'submit', submitLoad);

  document.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const { action, id } = button.dataset;
    if (action === 'edit-load') openLoadForm(loads.find((load) => load.id === id));
    if (action === 'finish-load') await changeLoadStatus(loads.find((load) => load.id === id), 'finalizada');
    if (action === 'reopen-load') await changeLoadStatus(loads.find((load) => load.id === id), 'em-andamento');
    if (action === 'delete-load') {
      const load = loads.find((item) => item.id === id);
      if (confirm(`Excluir a carga ${load.code}? Esta ação não pode ser desfeita.`)) {
        await deleteRecord('loads', id);
        loads = loads.filter((item) => item.id !== id);
        renderAll();
        toast('Carga excluída.');
      }
    }
    if (action === 'edit-person') {
      const person = people.find((item) => item.id === id);
      $('#personId').value = person.id;
      $('#personName').value = person.name;
      $('#personRole').value = person.role;
      $('#cancelPersonEdit').classList.remove('hidden');
      $('#personName').focus();
    }
    if (action === 'delete-person') {
      const person = people.find((item) => item.id === id);
      const inOpenLoad = loads.some((load) => load.status === 'em-andamento' &&
        (load.teams || []).some((currentTeam) => ROLES.some((role) =>
          (currentTeam[role.id] || []).some((member) => member.id === id))));
      if (inOpenLoad) {
        alert(`${person.name} está em uma carga em andamento. Finalize ou edite a carga antes de excluir.`);
        return;
      }
      if (confirm(`Excluir ${person.name} do cadastro? O nome continuará no histórico das cargas antigas.`)) {
        await deleteRecord('people', id);
        people = people.filter((item) => item.id !== id);
        renderAll();
        toast('Pessoa excluída do cadastro.');
      }
    }
  });

  on('#personForm', 'submit', async (event) => {
    event.preventDefault();
    const id = $('#personId').value;
    const name = $('#personName').value.trim();
    const role = $('#personRole').value;
    const duplicate = people.some((person) => person.id !== id && person.role === role &&
      person.name.toLowerCase() === name.toLowerCase());
    if (duplicate) {
      alert('Já existe uma pessoa com esse nome neste posto.');
      return;
    }
    const existing = people.find((person) => person.id === id);
    const person = { id: existing?.id || uid('pessoa'), name, role, createdAt: existing?.createdAt || new Date().toISOString() };
    await saveRecord('people', person);
    if (existing) {
      people = people.map((item) => item.id === person.id ? person : item);
      // Mantém o nome atual também nas cargas abertas; o histórico antigo preserva o nome lançado.
      for (const load of loads.filter((item) => item.status === 'em-andamento')) {
        let changed = false;
        for (const currentTeam of load.teams || []) {
          for (const roleItem of ROLES) {
            for (const member of currentTeam[roleItem.id] || []) {
              if (member.id === person.id && member.name !== person.name) { member.name = person.name; changed = true; }
            }
          }
        }
        if (changed) await saveRecord('loads', load);
      }
    } else people.push(person);
    event.target.reset();
    $('#personId').value = '';
    $('#cancelPersonEdit').classList.add('hidden');
    renderAll();
    toast('Pessoa salva.');
  });
  on('#cancelPersonEdit', 'click', () => {
    $('#personForm').reset();
    $('#personId').value = '';
    $('#cancelPersonEdit').classList.add('hidden');
  });

  on('#reportDate', 'change', renderReportPreview);
  on('#downloadReport', 'click', downloadReport);
  on('#shareReport', 'click', () => shareReport().catch(() => {}));
  on('#exportBackup', 'click', exportBackup);
  on('#importBackup', 'change', async (event) => {
    const [file] = event.target.files;
    if (file) await importBackup(file);
    event.target.value = '';
  });
  on('#exportLoadsCsv', 'click', () => {
    downloadBlob(new Blob([loadsToCsv(loads)], { type: 'text/csv;charset=utf-8' }), `carregamentos-${today()}.csv`);
  });
  on('#exportPeopleCsv', 'click', () => {
    downloadBlob(new Blob([peopleToCsv(people)], { type: 'text/csv;charset=utf-8' }), `equipe-carregamentos-${today()}.csv`);
  });

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    $('#installButton')?.classList.remove('hidden');
  });
  on('#installButton', 'click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    $('#installButton')?.classList.add('hidden');
  });
  const updateConnection = () => {
    const status = $('#connectionStatus');
    if (status) status.textContent = navigator.onLine
      ? 'Dados salvos neste aparelho'
      : 'Offline — lançamentos salvos neste aparelho';
  };
  window.addEventListener('online', updateConnection);
  window.addEventListener('offline', updateConnection);
  updateConnection();
}

const REQUIRED_SHELL_SELECTORS = [
  '#loadList', '#searchInput', '#dateFilterButton', '#dateFilterLabel',
  '#calendarDialog', '#calendarGrid', '#loadDialog', '#loadForm',
  '#personForm', '#reportDate',
];

class ShellVersionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ShellVersionError';
  }
}

function assertCompatibleShell() {
  const pageVersion = document.querySelector('meta[name="app-version"]')?.content;
  const missing = REQUIRED_SHELL_SELECTORS.filter((selector) => !$(selector));
  if (pageVersion !== APP_VERSION || missing.length) {
    throw new ShellVersionError(
      `Versão da página (${pageVersion || 'antiga'}) incompatível com o aplicativo (${APP_VERSION})` +
      (missing.length ? `; elementos ausentes: ${missing.join(', ')}` : ''),
    );
  }
}

function reloadOnceForUpdate() {
  const key = `controle-carregamentos-shell-reload-${APP_VERSION}`;
  try {
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, '1');
  } catch {
    return false;
  }
  const url = new URL(window.location.href);
  url.searchParams.set('_atualizacao', APP_VERSION);
  window.location.replace(url.toString());
  return true;
}

function clearUpdateReloadFlag() {
  try { sessionStorage.removeItem(`controle-carregamentos-shell-reload-${APP_VERSION}`); } catch {}
}

function showStartupMessage(message) {
  const list = $('#loadList') || document.querySelector('main') || document.body;
  if (list) list.innerHTML = `<div class="card empty">${escapeHtml(message)}</div>`;
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
    registration.update().catch(() => {});
  } catch (error) {
    console.warn('Service worker não registrado', error);
  }
}

async function init() {
  assertCompatibleShell();

  const personRole = $('#personRole');
  if (personRole) {
    personRole.innerHTML = ROLES.map((role) => `<option value="${role.id}">${escapeHtml(role.label)}</option>`).join('');
  }
  const reportDate = $('#reportDate');
  if (reportDate) reportDate.value = today();

  bindEvents();
  await registerServiceWorker();

  try {
    await openDb();
    await readAll();
  } catch (error) {
    error.isStorageError = true;
    throw error;
  }

  renderAll();
  window.__controleCarregamentosReady = true;
  clearUpdateReloadFlag();
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
}

init().catch((error) => {
  console.error(error);
  if (error?.name === 'ShellVersionError') {
    if (!reloadOnceForUpdate()) {
      showStartupMessage('O aplicativo foi atualizado, mas o aparelho ainda está usando arquivos antigos. Feche o app, abra novamente com internet e tente outra vez. Seus dados salvos não foram apagados.');
    }
    return;
  }
  if (error?.isStorageError) {
    showStartupMessage(`Não foi possível abrir o armazenamento local: ${error.message || error}`);
    return;
  }
  showStartupMessage(`Não foi possível iniciar o aplicativo: ${error?.message || error}. Feche e abra novamente; seus dados salvos não foram apagados.`);
});
