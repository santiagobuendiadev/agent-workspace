// Ensayos y medición.
//
// Un ensayo es una petición real (sesiones reales de Claude Code, con las skills
// y los datos reales) que se frena justo antes de lo caro o lo que no tiene
// vuelta atrás: producir video, audio o imágenes, publicar, escribir en Notion,
// Docs, Google o en un repositorio. Los agentes hacen su parte de pensar,
// investigar y redactar, y describen lo que harían en los pasos que se saltan.
// Sirve para medir qué tan bien y qué tan rápido trabaja la oficina.
//
// La medición sale de los datos que la oficina ya guarda de cada tarea, así que
// sirve igual para cualquier petición, sea ensayo o no.
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Herramientas que nunca cambian nada fuera de la sesión.
const LECTURA = new Set(['Read', 'Skill', 'ToolSearch', 'WebSearch', 'WebFetch']);
const BASH_LECTURA = /^(grep|ls|wc|cat|head|tail|file|stat|ffprobe|du|tree)\b/; // sin find: admite -exec y -delete
const GIT_LECTURA = /\b(log|show|status|diff|rev-parse|branch|ls-files|blame|describe)\b/;
const GIT_ESCRITURA = /\b(commit|push|pull|checkout|switch|reset|add|rm|mv|merge|rebase|stash|tag|clean|restore|apply|cherry-pick|fetch|clone|init)\b/;
const MCP_LECTURA = /(^|[_-])(read|get|guide|query|search|fetch|list|view|whoami|info|status)([_-]|$)/i;
const MCP_ESCRITURA = /(create|update|write|delete|send|move|upload|set|edit|trash|share|copy|publish|replace|insert|remove|label|reply|forward|draft|apply|resolve|restore|execute|transition|comment|duplicate|spawn|stop|cancel)/i;

/** Lo que se le prohíbe a una sesión de ensayo aunque el modo de permisos lo aceptara. */
export const PROHIBIDAS_EN_ENSAYO = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'RemoteTrigger'];

/**
 * Deja solo las herramientas de lectura. De un conector entero (mcp__servidor)
 * no se sabe qué hace cada herramienta, así que no pasa; las herramientas
 * nombradas pasan si su nombre es de lectura.
 */
export function herramientasDeEnsayo(lista = []) {
  return lista.filter((h) => {
    if (LECTURA.has(h)) return true;
    const bash = /^Bash\((.*)\)$/.exec(h);
    if (bash) {
      const cmd = bash[1].replace(/:\*$/, '').trim();
      if (/^git\b/.test(cmd)) return GIT_LECTURA.test(cmd) && !GIT_ESCRITURA.test(cmd);
      return BASH_LECTURA.test(cmd);
    }
    if (h.startsWith('mcp__')) {
      const partes = h.split('__');
      if (partes.length < 3) return false;
      const nombre = partes.slice(2).join('__');
      return MCP_LECTURA.test(nombre) && !MCP_ESCRITURA.test(nombre);
    }
    return false;
  });
}

export function textoEnsayo(persona = 'quien usa la oficina') {
  return [
    '## Esto es un ensayo',
    `${persona.charAt(0).toUpperCase()}${persona.slice(1)} está midiendo cómo trabaja la oficina. Haz tu parte de verdad: lee, investiga, piensa, decide y redacta como en un trabajo real, con tu skill y los datos reales.`,
    'Frena justo antes de producir o publicar. En este ensayo no puedes crear ni cambiar archivos, ni generar video, audio o imágenes, ni publicar o escribir en Notion, Claude Docs, Google, una página web o un repositorio. Aunque tu skill o tus instrucciones digan que guardes, publiques o produzcas, no lo hagas.',
    'Por cada paso que te saltes, escribe en tu entrega una sección «## Lo que haría» con: qué harías, con qué herramienta o comando, qué archivo o resultado saldría, dónde quedaría y cuánto tardaría aproximadamente.',
    'Todo lo que en un trabajo real iría en un archivo (brief, guion, informe, JSON de la semana), entrégalo completo en tu respuesta.',
    'Si eres coordinador, reparte y consolida igual que en un trabajo real: también se mide.',
    'Pregunta solo lo que preguntarías en un trabajo real.',
  ];
}

const seg = (ms) => Math.round((ms ?? 0) / 1000);

function arbol(raiz, tareas) {
  return [...tareas.values()].filter((t) => t.id === raiz.id || t.raiz === raiz.id).sort((a, b) => a.creada - b.creada);
}

/** Números de una petición y de cada agente que trabajó en ella. */
export function medir(raiz, tareas, agentesPorId, ahora = Date.now()) {
  const todas = arbol(raiz, tareas);
  const fin = raiz.terminada ?? ahora;
  const tokens = { entrada: 0, salida: 0, cache_leida: 0, cache_creada: 0 };
  const porAgente = new Map();
  let trabajo = 0;
  let reparto = 0;
  let especialistas = 0;
  let consolidacion = 0;
  let esperaRespuesta = 0;
  let sesiones = 0;
  let turnos = 0;
  let costo = 0;
  let preguntas = 0;
  let devoluciones = 0;

  for (const t of todas) {
    const a = agentesPorId.get(t.agente);
    const ms = t.trabajo_ms ?? 0;
    trabajo += ms;
    if (t.tipo === 'consolidacion') consolidacion += ms;
    else if (a?.coordinador && (t.hijas ?? []).length) reparto += ms;
    else especialistas += ms;
    sesiones += t.sesiones ?? (t.trabajo_ms ? 1 : 0);
    turnos += t.turnos ?? 0;
    costo += t.costo_usd ?? 0;
    for (const k of Object.keys(tokens)) tokens[k] += t.tokens?.[k] ?? 0;
    preguntas += t.respuestas?.length ?? 0;
    if (t.estado === 'pregunta') preguntas += 1;
    devoluciones += t.devoluciones?.length ?? 0;
    for (const r of t.respuestas ?? []) if (r.desde && r.t) esperaRespuesta += r.t - r.desde;
    if (t.estado === 'pregunta' && t.pregunta?.t) esperaRespuesta += ahora - t.pregunta.t;

    const fila = porAgente.get(t.agente) ?? {
      agente: t.agente,
      nombre: a?.nombre ?? t.agente,
      rol: a?.rol ?? '',
      modelo: t.modelo ?? a?.modelo ?? null,
      encargos: 0,
      trabajo_seg: 0,
      sesiones: 0,
      turnos: 0,
      tokens_salida: 0,
      tokens_entrada: 0,
      costo_usd: 0,
      herramientas: {},
      preguntas: 0,
      devuelto: 0,
    };
    fila.encargos += 1;
    fila.trabajo_seg += seg(ms);
    fila.sesiones += t.sesiones ?? (t.trabajo_ms ? 1 : 0);
    fila.turnos += t.turnos ?? 0;
    fila.tokens_salida += t.tokens?.salida ?? 0;
    fila.tokens_entrada += (t.tokens?.entrada ?? 0) + (t.tokens?.cache_leida ?? 0) + (t.tokens?.cache_creada ?? 0);
    fila.costo_usd += t.costo_usd ?? 0;
    fila.preguntas += (t.respuestas?.length ?? 0) + (t.estado === 'pregunta' ? 1 : 0);
    fila.devuelto += t.devoluciones?.length ?? 0;
    for (const [nombre, n] of Object.entries(t.uso_herramientas ?? {})) fila.herramientas[nombre] = (fila.herramientas[nombre] ?? 0) + n;
    porAgente.set(t.agente, fila);
  }

  const total = fin - raiz.creada;
  return {
    folio: raiz.folio,
    titulo: raiz.titulo,
    ensayo: Boolean(raiz.ensayo),
    estado: raiz.estado,
    creada: raiz.creada,
    terminada: raiz.terminada ?? null,
    total_seg: seg(total),
    trabajo_seg: seg(trabajo),
    reparto_seg: seg(reparto),
    especialistas_seg: seg(especialistas),
    consolidacion_seg: seg(consolidacion),
    espera_respuesta_seg: seg(esperaRespuesta),
    // Lo que no fue trabajo ni espera de tu respuesta: fila, arranque de sesiones y traspasos.
    otros_seg: Math.max(0, seg(total) - seg(esperaRespuesta) - seg(caminoCritico(raiz, tareas))),
    sesiones,
    turnos,
    tokens,
    costo_usd: Math.round(costo * 100) / 100,
    preguntas,
    devoluciones,
    encargos: todas.filter((t) => t.tipo === 'subtarea').length,
    ruta: ruta(raiz, tareas, agentesPorId),
    agentes: [...porAgente.values()].map((f) => ({ ...f, costo_usd: Math.round(f.costo_usd * 100) / 100 })),
  };
}

// Tiempo de trabajo en la cadena más larga (lo que no se podía hacer en paralelo).
function caminoCritico(t, tareas) {
  const propio = t.trabajo_ms ?? 0;
  const hijas = (t.hijas ?? []).map((id) => tareas.get(id)).filter(Boolean);
  if (!hijas.length) return propio;
  const trabajo = hijas.filter((h) => h.tipo !== 'consolidacion');
  const fin = new Map();
  const calcular = (h) => {
    if (fin.has(h.id)) return fin.get(h.id);
    const antes = Math.max(0, ...(h.depende_de ?? []).map((id) => tareas.get(id)).filter(Boolean).map(calcular));
    const v = antes + caminoCritico(h, tareas);
    fin.set(h.id, v);
    return v;
  };
  const equipo = Math.max(0, ...trabajo.map(calcular));
  const cierre = hijas.filter((h) => h.tipo === 'consolidacion').reduce((s, h) => s + (h.trabajo_ms ?? 0), 0);
  return propio + equipo + cierre;
}

function ruta(t, tareas, agentesPorId, nivel = 0) {
  const nombre = agentesPorId.get(t.agente)?.nombre ?? t.agente;
  const lineas = [`${'  '.repeat(nivel)}${t.folio} ${nombre}${t.tipo === 'consolidacion' ? ' (consolida)' : ''}`];
  for (const id of t.hijas ?? []) {
    const h = tareas.get(id);
    if (h) lineas.push(...ruta(h, tareas, agentesPorId, nivel + 1));
  }
  return nivel ? lineas : lineas.join('\n');
}

const reloj = (s) => (s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`);
const miles = (n) => Number(n ?? 0).toLocaleString('es-CO');

export function informe(m) {
  const fecha = new Date(m.creada).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
  const lineas = [
    `# ${m.ensayo ? 'Ensayo' : 'Medición'} ${m.folio}: ${m.titulo}`,
    '',
    `${fecha}. Estado: ${m.estado}.`,
    '',
    '## Tiempos',
    '',
    '| | |',
    '|---|---|',
    `| De principio a fin | ${reloj(m.total_seg)} |`,
    `| Repartir (coordinadores) | ${reloj(m.reparto_seg)} |`,
    `| Trabajo de especialistas (sumado; pueden ir en paralelo) | ${reloj(m.especialistas_seg)} |`,
    `| Consolidar | ${reloj(m.consolidacion_seg)} |`,
    `| Esperando tu respuesta | ${reloj(m.espera_respuesta_seg)} |`,
    `| Fila, arranques y traspasos | ${reloj(m.otros_seg)} |`,
    '',
    '## Volumen',
    '',
    `- ${m.encargos} encargos, ${m.sesiones} sesiones, ${m.turnos} turnos.`,
    `- Tokens: ${miles(m.tokens.salida)} escritos; ${miles(m.tokens.entrada + m.tokens.cache_leida + m.tokens.cache_creada)} leídos (${miles(m.tokens.cache_leida)} desde caché).`,
    `- Equivalente en la API: US$ ${m.costo_usd.toFixed(2)} (con el plan Max no se cobra).`,
    `- Preguntas: ${m.preguntas}. Devoluciones: ${m.devoluciones}.`,
    '',
    '## Ruta',
    '',
    '```',
    m.ruta,
    '```',
    '',
    '## Por agente',
    '',
    '| Agente | Modelo | Encargos | Trabajo | Turnos | Tokens escritos | US$ | Herramientas |',
    '|---|---|---|---|---|---|---|---|',
    ...m.agentes.map((a) => `| ${a.nombre} | ${a.modelo ?? '—'} | ${a.encargos} | ${reloj(a.trabajo_seg)} | ${a.turnos} | ${miles(a.tokens_salida)} | ${a.costo_usd.toFixed(2)} | ${Object.entries(a.herramientas).map(([k, v]) => `${k} ×${v}`).join(', ') || '—'} |`),
    '',
  ];
  return lineas.join('\n');
}

const COLUMNAS = ['fecha', 'folio', 'titulo', 'estado', 'total_seg', 'reparto_seg', 'especialistas_seg', 'consolidacion_seg', 'espera_respuesta_seg', 'otros_seg', 'encargos', 'sesiones', 'turnos', 'tokens_escritos', 'tokens_leidos', 'costo_usd', 'preguntas', 'devoluciones', 'agentes'];

function filaCsv(m) {
  const valores = {
    fecha: new Date(m.creada).toISOString(),
    folio: m.folio,
    titulo: m.titulo,
    estado: m.estado,
    total_seg: m.total_seg,
    reparto_seg: m.reparto_seg,
    especialistas_seg: m.especialistas_seg,
    consolidacion_seg: m.consolidacion_seg,
    espera_respuesta_seg: m.espera_respuesta_seg,
    otros_seg: m.otros_seg,
    encargos: m.encargos,
    sesiones: m.sesiones,
    turnos: m.turnos,
    tokens_escritos: m.tokens.salida,
    tokens_leidos: m.tokens.entrada + m.tokens.cache_leida + m.tokens.cache_creada,
    costo_usd: m.costo_usd,
    preguntas: m.preguntas,
    devoluciones: m.devoluciones,
    agentes: m.agentes.map((a) => a.nombre).join(' / '),
  };
  return COLUMNAS.map((c) => {
    const v = String(valores[c] ?? '');
    return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  }).join(',');
}

const slug = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'ensayo';

/**
 * Al cerrar un ensayo deja en espacios/ensayos/<folio>-<título>/ la medición y
 * la entrega de cada encargo, y agrega una fila a espacios/ensayos/mediciones.csv
 * para comparar ensayos entre sí.
 */
export async function guardarEnsayo({ carpetaBase, raiz, tareas, agentesPorId, ahora }) {
  const m = medir(raiz, tareas, agentesPorId, ahora);
  const base = path.join(carpetaBase, 'ensayos');
  const carpeta = path.join(base, `${raiz.folio}-${slug(raiz.titulo)}`);
  await mkdir(carpeta, { recursive: true });
  await writeFile(path.join(carpeta, 'medicion.md'), informe(m));
  await writeFile(path.join(carpeta, 'medicion.json'), `${JSON.stringify(m, null, 2)}\n`);
  for (const t of arbol(raiz, tareas)) {
    if (!t.resultado && !t.error) continue;
    const nombre = agentesPorId.get(t.agente)?.nombre ?? t.agente;
    const tipo = t.tipo === 'consolidacion' ? '-consolidacion' : '';
    await writeFile(path.join(carpeta, `${t.folio}${tipo}-${slug(nombre)}.md`), `# ${t.folio} ${t.titulo}\n\n${nombre}. Estado: ${t.estado}.\n\n${t.resultado ?? `Error: ${t.error}`}\n`);
  }
  const csv = path.join(base, 'mediciones.csv');
  const existe = await readFile(csv, 'utf8').then(() => true, () => false);
  await appendFile(csv, `${existe ? '' : `${COLUMNAS.join(',')}\n`}${filaCsv(m)}\n`);
  return { carpeta, medicion: m };
}
