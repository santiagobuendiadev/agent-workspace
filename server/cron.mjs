// 5-field cron expressions (minute hour day-of-month month day-of-week)
// in the team's local time. Supports *, lists (1,3), ranges (1-5),
// steps (*/15, 0-30/10) and 7 as Sunday.

const FIELDS = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'día del mes', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12 },
  { name: 'día de la semana', min: 0, max: 7 },
];

function readField(text, { name, min, max }) {
  const values = new Set();
  for (const part of text.split(',')) {
    const m = part.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
    if (!m) throw new Error(`No entiendo "${part}" en ${name}`);
    let [since, until] = m[1] === '*' ? [min, max] : m[1].split('-').map(Number);
    if (until === undefined) until = m[2] ? max : since;
    const step = m[2] ? Number(m[2]) : 1;
    if (since < min || until > max || since > until || step < 1) throw new Error(`Valor fuera de rango en ${name}: "${part}"`);
    for (let v = since; v <= until; v += step) values.add(v);
  }
  return values;
}

export function readCron(expression) {
  const parts = String(expression ?? '').trim().split(/\s+/);
  if (parts.length !== 5) throw new Error('El horario debe tener 5 partes: minuto hora día mes día-de-semana');
  const [minutes, hours, days, months, week] = parts.map((p, i) => readField(p, FIELDS[i]));
  if (week.has(7)) week.add(0);
  return {
    expression: parts.join(' '),
    minutes,
    hours,
    days,
    months,
    week,
    freeDay: parts[2] === '*',
    freeWeek: parts[4] === '*',
  };
}

function matchesDay(c, date) {
  const day = c.days.has(date.getDate());
  const sem = c.week.has(date.getDay());
  if (c.freeDay && c.freeWeek) return true;
  if (c.freeDay) return sem;
  if (c.freeWeek) return day;
  return day || sem; // like classic cron: if both are restricted, either one is enough
}

export function matches(c, date) {
  return c.minutes.has(date.getMinutes()) && c.hours.has(date.getHours()) && c.months.has(date.getMonth() + 1) && matchesDay(c, date);
}

/** Next date (strictly after `since`) that matches the schedule. */
export function next(c, since = new Date()) {
  const f = new Date(since.getTime());
  f.setSeconds(0, 0);
  f.setMinutes(f.getMinutes() + 1);
  const limit = since.getTime() + 366 * 24 * 3600 * 1000 * 2;
  while (f.getTime() <= limit) {
    if (!c.months.has(f.getMonth() + 1)) {
      f.setMonth(f.getMonth() + 1, 1);
      f.setHours(0, 0, 0, 0);
      continue;
    }
    if (!matchesDay(c, f)) {
      f.setDate(f.getDate() + 1);
      f.setHours(0, 0, 0, 0);
      continue;
    }
    if (!c.hours.has(f.getHours())) {
      f.setHours(f.getHours() + 1, 0, 0, 0);
      continue;
    }
    if (!c.minutes.has(f.getMinutes())) {
      f.setMinutes(f.getMinutes() + 1, 0, 0);
      continue;
    }
    return f;
  }
  return null;
}

const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const DAYS_PLURAL = ['los domingos', 'los lunes', 'los martes', 'los miércoles', 'los jueves', 'los viernes', 'los sábados'];

function list(names) {
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} y ${names.at(-1)}`;
}

/** Description in Spanish for the most common combinations. */
export function describe(expression) {
  let c;
  try {
    c = readCron(expression);
  } catch {
    return 'Horario inválido';
  }
  const [minuteField, hourField, dayField, monthField, weekdayField] = c.expression.split(' ');
  const hour = (h, m) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  const unique = (s) => /^\d+$/.test(s);
  const step = minuteField.match(/^\*\/(\d+)$/);
  if (step && hourField === '*' && dayField === '*' && monthField === '*' && weekdayField === '*') return Number(step[1]) === 1 ? 'Cada minuto' : `Cada ${step[1]} minutos`;
  if (minuteField === '*' && hourField === '*' && dayField === '*' && monthField === '*' && weekdayField === '*') return 'Cada minuto';
  if (unique(minuteField) && hourField === '*' && dayField === '*' && monthField === '*' && weekdayField === '*') return `Cada hora, en el minuto ${minuteField}`;
  const hourStep = hourField.match(/^\*\/(\d+)$/);
  if (unique(minuteField) && hourStep && dayField === '*' && monthField === '*' && weekdayField === '*') return `Cada ${hourStep[1]} horas, en el minuto ${minuteField}`;
  if (unique(minuteField) && unique(hourField) && monthField === '*') {
    const h = hour(hourField, minuteField);
    if (dayField === '*' && weekdayField === '*') return `Todos los días a las ${h}`;
    if (dayField === '*' && weekdayField === '1-5') return `De lunes a viernes a las ${h}`;
    if (dayField === '*' && (weekdayField === '0,6' || weekdayField === '6,0' || weekdayField === '6,7')) return `Fines de semana a las ${h}`;
    if (dayField === '*') {
      const days = [...c.week].filter((d) => d !== 7).sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
      return `${list(days.map((d) => DAYS_PLURAL[d])).replace(/^l/, 'L')} a las ${h}`;
    }
    if (weekdayField === '*' && unique(dayField)) return `El día ${dayField} de cada mes a las ${h}`;
  }
  return `Horario: ${c.expression}`;
}

export const DAYS_NAMES = DAYS;
