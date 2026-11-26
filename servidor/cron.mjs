// Expresiones cron de 5 campos (minuto hora día-del-mes mes día-de-semana)
// en la hora local del equipo. Admite *, listas (1,3), rangos (1-5),
// pasos (*/15, 0-30/10) y 7 como domingo.

const CAMPOS = [
  { nombre: 'minuto', min: 0, max: 59 },
  { nombre: 'hora', min: 0, max: 23 },
  { nombre: 'día del mes', min: 1, max: 31 },
  { nombre: 'mes', min: 1, max: 12 },
  { nombre: 'día de la semana', min: 0, max: 7 },
];

function leerCampo(texto, { nombre, min, max }) {
  const valores = new Set();
  for (const parte of texto.split(',')) {
    const m = parte.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
    if (!m) throw new Error(`No entiendo "${parte}" en ${nombre}`);
    let [desde, hasta] = m[1] === '*' ? [min, max] : m[1].split('-').map(Number);
    if (hasta === undefined) hasta = m[2] ? max : desde;
    const paso = m[2] ? Number(m[2]) : 1;
    if (desde < min || hasta > max || desde > hasta || paso < 1) throw new Error(`Valor fuera de rango en ${nombre}: "${parte}"`);
    for (let v = desde; v <= hasta; v += paso) valores.add(v);
  }
  return valores;
}

export function leerCron(expresion) {
  const partes = String(expresion ?? '').trim().split(/\s+/);
  if (partes.length !== 5) throw new Error('El horario debe tener 5 partes: minuto hora día mes día-de-semana');
  const [minutos, horas, dias, meses, semana] = partes.map((p, i) => leerCampo(p, CAMPOS[i]));
  if (semana.has(7)) semana.add(0);
  return {
    expresion: partes.join(' '),
    minutos,
    horas,
    dias,
    meses,
    semana,
    diaLibre: partes[2] === '*',
    semanaLibre: partes[4] === '*',
  };
}

function diaCoincide(c, fecha) {
  const dia = c.dias.has(fecha.getDate());
  const sem = c.semana.has(fecha.getDay());
  if (c.diaLibre && c.semanaLibre) return true;
  if (c.diaLibre) return sem;
  if (c.semanaLibre) return dia;
  return dia || sem; // como cron clásico: si ambos están restringidos, basta uno
}

export function coincide(c, fecha) {
  return c.minutos.has(fecha.getMinutes()) && c.horas.has(fecha.getHours()) && c.meses.has(fecha.getMonth() + 1) && diaCoincide(c, fecha);
}

/** Próxima fecha (estrictamente después de `desde`) que cumple el horario. */
export function siguiente(c, desde = new Date()) {
  const f = new Date(desde.getTime());
  f.setSeconds(0, 0);
  f.setMinutes(f.getMinutes() + 1);
  const limite = desde.getTime() + 366 * 24 * 3600 * 1000 * 2;
  while (f.getTime() <= limite) {
    if (!c.meses.has(f.getMonth() + 1)) {
      f.setMonth(f.getMonth() + 1, 1);
      f.setHours(0, 0, 0, 0);
      continue;
    }
    if (!diaCoincide(c, f)) {
      f.setDate(f.getDate() + 1);
      f.setHours(0, 0, 0, 0);
      continue;
    }
    if (!c.horas.has(f.getHours())) {
      f.setHours(f.getHours() + 1, 0, 0, 0);
      continue;
    }
    if (!c.minutos.has(f.getMinutes())) {
      f.setMinutes(f.getMinutes() + 1, 0, 0);
      continue;
    }
    return f;
  }
  return null;
}

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const DIAS_PLURAL = ['los domingos', 'los lunes', 'los martes', 'los miércoles', 'los jueves', 'los viernes', 'los sábados'];

function lista(nombres) {
  return nombres.length <= 1 ? nombres.join('') : `${nombres.slice(0, -1).join(', ')} y ${nombres.at(-1)}`;
}

/** Descripción en español para las combinaciones más comunes. */
export function describir(expresion) {
  let c;
  try {
    c = leerCron(expresion);
  } catch {
    return 'Horario inválido';
  }
  const [mi, ho, di, me, se] = c.expresion.split(' ');
  const hora = (h, m) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  const unico = (s) => /^\d+$/.test(s);
  const paso = mi.match(/^\*\/(\d+)$/);
  if (paso && ho === '*' && di === '*' && me === '*' && se === '*') return Number(paso[1]) === 1 ? 'Cada minuto' : `Cada ${paso[1]} minutos`;
  if (mi === '*' && ho === '*' && di === '*' && me === '*' && se === '*') return 'Cada minuto';
  if (unico(mi) && ho === '*' && di === '*' && me === '*' && se === '*') return `Cada hora, en el minuto ${mi}`;
  const pasoHora = ho.match(/^\*\/(\d+)$/);
  if (unico(mi) && pasoHora && di === '*' && me === '*' && se === '*') return `Cada ${pasoHora[1]} horas, en el minuto ${mi}`;
  if (unico(mi) && unico(ho) && me === '*') {
    const h = hora(ho, mi);
    if (di === '*' && se === '*') return `Todos los días a las ${h}`;
    if (di === '*' && se === '1-5') return `De lunes a viernes a las ${h}`;
    if (di === '*' && (se === '0,6' || se === '6,0' || se === '6,7')) return `Fines de semana a las ${h}`;
    if (di === '*') {
      const dias = [...c.semana].filter((d) => d !== 7).sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
      return `${lista(dias.map((d) => DIAS_PLURAL[d])).replace(/^l/, 'L')} a las ${h}`;
    }
    if (se === '*' && unico(di)) return `El día ${di} de cada mes a las ${h}`;
  }
  return `Horario: ${c.expresion}`;
}

export const NOMBRES_DIAS = DIAS;
