export const ROLES = [
  { id: 'operador', label: 'Operador de empilhadeira', plural: 'Operadores de empilhadeira' },
  { id: 'preparacao', label: 'Preparação', plural: 'Preparação' },
  { id: 'bipador', label: 'Bipador', plural: 'Bipadores' },
  { id: 'conferente', label: 'Conferente', plural: 'Conferentes' },
];

export const roleLabel = (id) => ROLES.find((r) => r.id === id)?.label || id;

export function emptyTeam() {
  return { operador: [], preparacao: [], bipador: [], conferente: [] };
}

export function sortLoads(loads) {
  return [...loads].sort((a, b) => {
    if (a.status !== b.status) return a.status === 'em-andamento' ? -1 : 1;
    return String(b.startedAt || b.createdAt || b.date).localeCompare(String(a.startedAt || a.createdAt || a.date));
  });
}

export function allocationByPerson(people, loads) {
  const result = new Map(people.map((person) => [person.id, { person, load: null }]));
  for (const load of loads.filter((item) => item.status === 'em-andamento')) {
    for (const currentTeam of load.teams || []) {
      for (const role of ROLES) {
        for (const member of currentTeam[role.id] || []) {
          if (result.has(member.id) && !result.get(member.id).load) result.get(member.id).load = load;
        }
      }
    }
  }
  return result;
}

export function busyMap(loads, exceptLoadId = null) {
  const result = new Map();
  for (const load of loads) {
    if (load.status !== 'em-andamento' || load.id === exceptLoadId) continue;
    for (const currentTeam of load.teams || []) {
      for (const role of ROLES) {
        for (const member of currentTeam[role.id] || []) {
          if (!result.has(member.id)) result.set(member.id, load);
        }
      }
    }
  }
  return result;
}

export function validateLoad(load, loads = []) {
  const errors = [];
  if (!String(load.code || '').trim()) errors.push('Informe o código da carga.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(load.date || '')) errors.push('Informe a data da carga.');
  if (!String(load.dock || '').trim()) errors.push('Informe a doca.');
  if (!['MI', 'ME'].includes(load.market)) errors.push('Selecione MI ou ME.');
  if (!['paletizada', 'estivada'].includes(load.loadType)) errors.push('Selecione paletizada ou estivada.');
  if (!['baixa', 'media', 'alta'].includes(load.difficulty)) errors.push('Selecione a dificuldade.');
  for (const [field, label] of [['boxes', 'caixas'], ['netWeight', 'peso líquido'], ['grossWeight', 'peso bruto'], ['remountedBoxes', 'caixas remontadas']]) {
    const value = load[field];
    if (value !== null && value !== undefined && value !== '' && (!Number.isFinite(Number(value)) || Number(value) < 0)) {
      errors.push(`Confira o campo ${label}.`);
    }
  }
  if (load.remounted && !(Number(load.remountedBoxes) > 0)) errors.push('Informe quantas caixas foram remontadas.');
  const duplicate = loads.some((item) => item.id !== load.id && String(item.code).trim() === String(load.code).trim() && item.date === load.date);
  if (duplicate) errors.push('Já existe uma carga com esse código nesta data.');
  return errors;
}

export function normalizeBackup(data) {
  if (!data || typeof data !== 'object') throw new Error('Arquivo de backup inválido.');
  const people = data.people;
  const loads = data.loads;
  if (!Array.isArray(people) || !Array.isArray(loads)) throw new Error('O backup precisa conter pessoas e cargas.');
  const cleanPeople = people.map((person) => {
    if (!person?.id || !person?.name || !ROLES.some((r) => r.id === person.role)) throw new Error('Há uma pessoa inválida no backup.');
    return { id: String(person.id), name: String(person.name), role: person.role, createdAt: person.createdAt || new Date().toISOString() };
  });
  const cleanLoads = loads.map((load) => {
    if (!load?.id || !load?.code || !load?.date || !Array.isArray(load.teams)) throw new Error('Há uma carga inválida no backup.');
    return {
      ...load,
      id: String(load.id), code: String(load.code), dock: String(load.dock || ''),
      boxes: load.boxes === '' || load.boxes == null ? null : Number(load.boxes),
      netWeight: load.netWeight === '' || load.netWeight == null ? null : Number(load.netWeight),
      grossWeight: load.grossWeight === '' || load.grossWeight == null ? null : Number(load.grossWeight),
      remounted: Boolean(load.remounted),
      remountedBoxes: load.remountedBoxes === '' || load.remountedBoxes == null ? null : Number(load.remountedBoxes),
      notes: String(load.notes || ''),
      status: load.status === 'finalizada' ? 'finalizada' : 'em-andamento',
    };
  });
  const uniqueById = (items) => [...new Map(items.map((item) => [item.id, item])).values()];
  return { people: uniqueById(cleanPeople), loads: uniqueById(cleanLoads) };
}

const csvCell = (value) => {
  const text = value == null ? '' : String(value);
  return /[";\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export function loadsToCsv(loads) {
  const header = ['Código', 'Data', 'Status', 'Doca', 'MI/ME', 'Tipo', 'Dificuldade', 'Caixas', 'Peso líquido (kg)', 'Peso bruto (kg)', 'Remontou caixas', 'Qtd. remontada', 'Início', 'Fim', 'Equipes', 'Observações'];
  const rows = sortLoads(loads).map((load) => [
    load.code, load.date, load.status === 'finalizada' ? 'Finalizada' : 'Em andamento', load.dock, load.market,
    load.loadType, load.difficulty === 'media' ? 'média' : load.difficulty, load.boxes, load.netWeight, load.grossWeight,
    load.remounted ? 'Sim' : 'Não', load.remountedBoxes, load.startedAt || '', load.finishedAt || '',
    (load.teams || []).map((currentTeam, index) => `Equipe ${index + 1}: ` + ROLES.map((role) =>
      `${role.label}: ${(currentTeam[role.id] || []).map((p) => p.name).join(', ') || '-'}`).join(' | ')).join(' || '),
    load.notes || '',
  ]);
  return '\uFEFF' + [header, ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n');
}

export function peopleToCsv(people) {
  const rows = [...people]
    .sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name, 'pt-BR'))
    .map((person) => [person.name, roleLabel(person.role)]);
  return '\uFEFF' + [['Nome', 'Posto'], ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n');
}

export function reportData(loads, date) {
  const dayLoads = sortLoads(loads.filter((load) => load.date === date));
  return {
    date,
    loads: dayLoads,
    totalLoads: dayLoads.length,
    totalBoxes: dayLoads.reduce((sum, load) => sum + (Number(load.boxes) || 0), 0),
    totalNet: dayLoads.reduce((sum, load) => sum + (Number(load.netWeight) || 0), 0),
    totalGross: dayLoads.reduce((sum, load) => sum + (Number(load.grossWeight) || 0), 0),
  };
}

export function visibleLoadsForView(loads, selectedDate, todayDate) {
  const visible = selectedDate
    ? loads.filter((load) => load.date === selectedDate)
    : loads.filter((load) => load.date === todayDate || load.status === 'em-andamento');
  return sortLoads(visible);
}

export function loadCountsByDate(loads) {
  const counts = new Map();
  for (const load of loads) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(load.date || '')) {
      counts.set(load.date, (counts.get(load.date) || 0) + 1);
    }
  }
  return counts;
}

export function calendarMonth(year, monthIndex) {
  const firstDay = new Date(Date.UTC(year, monthIndex, 1));
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const cells = Array.from({ length: firstDay.getUTCDay() }, () => null);
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(`${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
  }
  while (cells.length % 7) cells.push(null);
  return cells;
}
