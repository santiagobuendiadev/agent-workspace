// Interfaz: conexión en vivo con el servidor, panel (tablero, agenda,
// agente, actividad), caja de peticiones (petición o cadena) y modo texto.
// Todo el contenido que viene de los agentes se pone con textContent: nunca
// se interpreta como HTML.
import { Oficina, textoDetalle, ESTADOS as ESTADOS_OFICINA } from './oficina/oficina.mjs';
import { dibujarMiniatura } from './oficina/miniatura.mjs';

const $ = (sel) => document.querySelector(sel);

function el(etiqueta, atributos = {}, ...hijos) {
  const nodo = document.createElement(etiqueta);
  for (const [k, v] of Object.entries(atributos ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') nodo.className = v;
    else if (k === 'style') for (const [p, val] of Object.entries(v)) nodo.style.setProperty(p, val);
    else if (k.startsWith('on')) nodo.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(nodo.dataset, v);
    else if (k === 'value') nodo.value = v;
    else if (k === 'checked') nodo.checked = Boolean(v);
    else nodo.setAttribute(k, v === true ? '' : v);
  }
  for (const h of hijos.flat(Infinity)) {
    if (h === null || h === undefined || h === false) continue;
    nodo.append(h instanceof Node ? h : document.createTextNode(String(h)));
  }
  return nodo;
}

// ------------------------------------------------------------------ estado

const estado = {
  listo: false,
  adjuntos: new Map(), // clave (pedido, r:<id>, c:<id>) → [{ id, tipo, nombre, ruta?, vista?, subiendo? }]
  mediciones: new Map(),
  oficina: null,
  motor: null,
  coordinador: null,
  areas: new Map(),
  agentes: new Map(),
  tareas: new Map(),
  programaciones: new Map(),
  avisos: new Map(),
  comandos: [],
  actividad: [],
  pestana: 'tablero',
  tareaAbierta: null,
  detalleCompleto: null,
  agenteSeleccionado: null,
  vista: 'oficina',
  modo: 'peticion',
  participantes: [],
  formulario: null, // borrador de tarea programada en edición
  progAbierta: null,
  confirmarBorrado: null,
  borradores: {},
  subvista: 'respuesta',
  pausas: { oficina: false, areas: [], agentes: [] },
  edicion: null,
  vistaActividad: 'vivo',
  filtroActividad: { area: '', hitos: false, agrupar: 'peticion' },
  seccionesAbiertas: new Set(),
  gruposAbiertos: new Set(), // lo que desplegaste (detalles, pasos, respuestas anteriores): sigue abierto al redibujar
  historial: { q: '', items: [], total: 0, pagina: 0, cargado: false, cargando: false },
  confirmarEliminar: null,
  config: null, // la configuración abierta: { seccion, vista, probando, … }
  tema: null,
};

const PESTANAS = ['tablero', 'agenda', 'agente', 'actividad'];
const TERMINALES = new Set(['hecha', 'fallida', 'cancelada']);

// ------------------------------------------------------------------ textos y tiempo

const formatoHora = new Intl.DateTimeFormat('es-CO', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const formatoDia = new Intl.DateTimeFormat('es-CO', { weekday: 'short' });
const formatoFecha = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short' });

function hace(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 45) return 'hace un momento';
  const m = Math.round(s / 60);
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  return formatoFecha.format(ms);
}
function duracion(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${s % 60 ? `${s % 60} s` : ''}`.trim();
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}
function cuando(ms) {
  if (!ms) return '—';
  const f = new Date(ms);
  const hoy = new Date();
  const manana = new Date();
  manana.setDate(hoy.getDate() + 1);
  const hora = formatoHora.format(f);
  if (f.toDateString() === hoy.toDateString()) return `hoy ${hora}`;
  if (f.toDateString() === manana.toDateString()) return `mañana ${hora}`;
  if (ms - Date.now() < 6 * 86400_000) return `${formatoDia.format(f).replace('.', '')} ${hora}`;
  return `${formatoFecha.format(f)} ${hora}`;
}

const NOMBRE_ESTADO = { pregunta: 'Espera tu respuesta', pendiente: 'En la fila', en_curso: 'Trabajando', esperando: 'Esperando a su equipo', hecha: 'Terminada', fallida: 'Falló', cancelada: 'Cancelada' };
const NOMBRE_TIPO = { peticion: 'Petición', subtarea: 'Encargo', consolidacion: 'Respuesta final', cadena: 'Tarea en cadena', paso: 'Paso de una cadena' };
const NOMBRE_PRIORIDAD = { urgente: 'Urgente', normal: 'Normal', baja: 'Baja' };
const TIPOS_PROG = {
  peticion: { nombre: 'Petición a un agente', nota: 'usa IA' },
  recordatorio: { nombre: 'Recordatorio', nota: 'sin IA' },
  verificar: { nombre: 'Revisar web o servicio', nota: 'sin IA' },
  comando: { nombre: 'Comando del catálogo', nota: 'sin IA' },
};

const nombreAgente = (id) => estado.agentes.get(id)?.nombre ?? id;
const colorDe = (agenteId) => estado.areas.get(estado.agentes.get(agenteId)?.area)?.color ?? '#B8C4D1';
const agentesIa = () => [...estado.agentes.values()].filter((a) => a.tipo !== 'automata');
const rolCorto = (a) => `${a.rol.charAt(0).toLowerCase()}${a.rol.slice(1)}`;

// ------------------------------------------------------------------ avisos en pantalla

let temporizadorAviso = null;
function avisar(texto, tipo = 'info') {
  const a = $('#aviso');
  a.textContent = texto;
  a.dataset.tipo = tipo;
  a.dataset.visible = 'true';
  clearTimeout(temporizadorAviso);
  temporizadorAviso = setTimeout(() => (a.dataset.visible = 'false'), tipo === 'error' ? 6500 : 3200);
}
function anunciar(texto) {
  $('#anuncios').textContent = texto;
}

// ------------------------------------------------------------------ vocabulario del tema
// Cómo llama el tema a las cosas («misión» en vez de «petición», «cuartel» en vez de «oficina»).
const VOCABULARIO_BASE = { oficina: 'oficina', la_oficina: 'la oficina', a_la_oficina: 'a la oficina', de_la_oficina: 'de la oficina', peticion: 'petición', peticiones: 'peticiones', nueva_peticion: 'Nueva petición', enviar: 'Enviar petición', encargo: 'encargo', encargos: 'encargos', entrega: 'entrega', agente: 'agente', agentes: 'agentes', director: 'director', equipo: 'equipo' };
let vocabulario = VOCABULARIO_BASE;
function v(clave) {
  return vocabulario[clave] ?? VOCABULARIO_BASE[clave] ?? clave;
}
function aplicarVocabulario(tema) {
  vocabulario = { ...VOCABULARIO_BASE, ...(tema?.vocabulario ?? {}) };
  const titulo = $('.peticion-cabeza h2');
  if (titulo) titulo.textContent = v('nueva_peticion');
  $('#peticion')?.setAttribute('aria-label', v('nueva_peticion'));
  const modo = document.querySelector('.modo[data-modo="peticion"]');
  if (modo) modo.textContent = v('peticion').charAt(0).toUpperCase() + v('peticion').slice(1);
  document.documentElement.dataset.tema = tema?.id ?? 'oficina';
}

// ------------------------------------------------------------------ API

async function enviar(ruta, cuerpo = {}) {
  const r = await fetch(ruta, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo), credentials: 'same-origin' });
  const datos = await r.json().catch(() => ({}));
  if (r.status === 404 && datos.error === 'No existe.') {
    pedirReinicio('El servidor que está corriendo es anterior a esta pantalla y no conoce esa acción.');
    throw new Error('El servidor necesita reiniciarse para hacer eso.');
  }
  if (!r.ok) throw new Error(datos.error ?? `Error ${r.status}`);
  return datos;
}
function pedirReinicio(motivo = 'El programa o la configuración cambiaron desde que arrancó el servidor.') {
  $('#banda-reinicio-texto').textContent = `${motivo} Para usar la versión nueva, corre «oficina reiniciar» en una terminal (espera a que terminen los que trabajan) y recarga esta página.`;
  $('#banda-reinicio').hidden = false;
}
async function intentar(promesa, exito) {
  try {
    const r = await promesa;
    if (exito) avisar(exito);
    return r;
  } catch (e) {
    avisar(e.message, 'error');
    return null;
  }
}

// ------------------------------------------------------------------ render

let renderPendiente = false;
let renderAplazado = false;
let renderForzado = false;
function pedirRender(forzar = false) {
  // forzar: redibujar aunque tengas el cursor en un campo (por ejemplo, al guardar un formulario).
  if (forzar) renderForzado = true;
  if (renderPendiente) return;
  renderPendiente = true;
  requestAnimationFrame(() => {
    renderPendiente = false;
    const f = renderForzado;
    renderForzado = false;
    render(f);
  });
}

// Leyenda sobre la oficina: cuántos agentes hay en cada estado. Elegir uno
// resalta a esos agentes y atenúa al resto; elegirlo otra vez lo quita.
function actualizarLeyenda() {
  const caja = $('#leyenda-estados');
  if (!caja) return;
  caja.hidden = estado.vista === 'texto';
  const cuentas = {};
  for (const a of estado.agentes.values()) cuentas[a.estado] = (cuentas[a.estado] ?? 0) + 1;
  const visibles = Object.entries(ESTADOS_OFICINA).filter(([k]) => cuentas[k] || ['trabajando', 'esperando', 'libre'].includes(k));
  const resaltado = estado.resaltado ?? null;
  if (resaltado && !cuentas[resaltado]) {
    estado.resaltado = null;
    estado.oficina.resaltar(null);
  }
  caja.replaceChildren(
    ...visibles.map(([clave, e]) =>
      el(
        'button',
        {
          type: 'button',
          class: 'leyenda-estado',
          dataset: { estado: clave },
          style: { '--color-estado': e.color },
          'aria-pressed': String(estado.resaltado === clave),
          disabled: !cuentas[clave],
          title: cuentas[clave] ? `Resaltar en la oficina a quienes están: ${e.nombre.toLowerCase()}` : `Nadie está: ${e.nombre.toLowerCase()}`,
          onclick: () => {
            estado.resaltado = estado.resaltado === clave ? null : clave;
            estado.oficina.resaltar(estado.resaltado);
            actualizarLeyenda();
          },
        },
        el('i', { 'aria-hidden': 'true' }),
        el('b', {}, String(cuentas[clave] ?? 0)),
        el('span', {}, e.nombre),
      ),
    ),
  );
}

function render(forzar = false) {
  if (!estado.listo) return;
  actualizarLeyenda();
  const enConfig = Boolean(estado.config);
  $('.pestanas').hidden = enConfig;
  $('#vista-config').hidden = !enConfig;
  $('#configuracion').setAttribute('aria-pressed', String(enConfig));
  for (const p of PESTANAS) {
    $(`#pestana-${p}`).setAttribute('aria-selected', String(estado.pestana === p));
    $(`#vista-${p}`).hidden = enConfig || estado.pestana !== p;
  }
  const pendientesAvisos = [...estado.avisos.values()].filter((a) => !a.atendido).length;
  const insignia = $('#insignia-tablero');
  insignia.hidden = !pendientesAvisos;
  insignia.textContent = String(pendientesAvisos);

  const cuerpo = $('.panel-cuerpo');
  const scroll = cuerpo.scrollTop;
  const activo = document.activeElement;
  // Mientras escribes en el panel no se redibuja, para no borrar lo que llevas.
  if (!forzar && activo && cuerpo.contains(activo) && activo.matches('textarea, input:not([type="checkbox"])')) {
    renderAplazado = true;
    return;
  }
  const enFormulario = false;
  if (enConfig) {
    $('#vista-config').replaceChildren(vistaConfiguracion());
    cuerpo.scrollTop = scroll;
    if (estado.vista === 'texto') $('#modo-texto').replaceChildren(...vistaTexto());
    return;
  }
  if (estado.pestana === 'tablero') $('#vista-tablero').replaceChildren(estado.tareaAbierta ? vistaTarea() : vistaTablero());
  if (estado.pestana === 'agenda' && !enFormulario) $('#vista-agenda').replaceChildren(vistaAgenda());
  if (estado.pestana === 'agente') $('#vista-agente').replaceChildren(vistaAgente());
  if (estado.pestana === 'actividad') $('#vista-actividad').replaceChildren(vistaActividad());
  cuerpo.scrollTop = scroll;
  if (estado.vista === 'texto') $('#modo-texto').replaceChildren(...vistaTexto());
}

// ------------------------------------------------------------------ proceso de una petición

const ETAPAS = ['Recibida', 'Análisis', 'Ejecución', 'Consolidación', 'Entrega', 'Aprobada'];

function arbol(t) {
  const salida = [];
  const bajar = (x) => {
    for (const id of x.hijas ?? []) {
      const h = estado.tareas.get(id);
      if (h) {
        salida.push(h);
        bajar(h);
      }
    }
  };
  bajar(t);
  return salida;
}
const raizDe = (t) => estado.tareas.get(t.raiz) ?? t;
const esRaiz = (t) => !t.padre;
const deEstaRonda = (raiz, lista) => lista.filter((h) => (h.ronda ?? 1) === (raiz.ronda ?? 1));

/** En qué va una petición: etapa del proceso, texto corto y si necesita algo de ti. */
function fase(t) {
  const hijos = deEstaRonda(t, arbol(t));
  const coordina = hijos.length > 0 || (estado.agentes.get(t.agente)?.coordinador && t.tipo === 'peticion');
  const etapas = t.tipo === 'cadena' || !coordina ? ['Recibida', 'Ejecución', 'Entrega', 'Aprobada'] : ETAPAS;
  let etapa;
  let nombre;
  let clave;
  if (t.estado === 'cancelada') [etapa, nombre, clave] = [null, 'Cancelada', 'cancelada'];
  else if (t.estado === 'fallida') [etapa, nombre, clave] = [null, 'Falló', 'fallida'];
  else if (t.estado === 'hecha' && t.revision === 'ensayo') [etapa, nombre, clave] = ['Entrega', 'Ensayo terminado', 'aprobada'];
  else if (t.estado === 'hecha') [etapa, nombre, clave] = t.revision === 'aprobada' ? ['Aprobada', 'Aprobada', 'aprobada'] : ['Entrega', 'Entregada, por revisar', 'entrega'];
  else if (t.estado === 'pendiente') [etapa, nombre, clave] = ['Recibida', (t.ronda ?? 1) > 1 ? 'Cambios en la fila' : 'En la fila', 'fila'];
  else if (t.estado === 'en_curso' || t.estado === 'pregunta') [etapa, nombre, clave] = coordina && etapas.includes('Análisis') ? ['Análisis', 'En análisis', 'analisis'] : ['Ejecución', 'En ejecución', 'ejecucion'];
  else if (hijos.some((h) => h.tipo === 'consolidacion' && h.padre === t.id && !TERMINALES.has(h.estado))) [etapa, nombre, clave] = ['Consolidación', 'Consolidando', 'consolidacion'];
  else [etapa, nombre, clave] = ['Ejecución', 'En ejecución', 'ejecucion'];
  const dudas = [t, ...hijos].filter((h) => h.estado === 'pregunta');
  if (dudas.length && !TERMINALES.has(t.estado)) [nombre, clave] = ['Necesita tu respuesta', 'pregunta'];
  const vivos = [t, ...hijos];
  if (!TERMINALES.has(t.estado) && !dudas.length && !vivos.some((h) => h.estado === 'en_curso') && vivos.some((h) => h.estado === 'pendiente' && enPausa(h.agente))) [nombre, clave] = ['En pausa por orden tuya', 'pausa'];
  const hojas = hijos.filter((h) => h.tipo !== 'consolidacion' && !deEstaRonda(t, (h.hijas ?? []).map((id) => estado.tareas.get(id)).filter(Boolean)).length);
  return {
    etapas,
    etapa,
    nombre,
    clave,
    dudas,
    hojas,
    hechas: hojas.filter((h) => h.estado === 'hecha').length,
    fallidas: hojas.filter((h) => h.estado === 'fallida' || h.estado === 'cancelada').length,
    activos: [t, ...hijos].filter((h) => h.estado === 'en_curso'),
  };
}

function tiempos(t) {
  const ahora = Date.now();
  const fin = t.terminada ?? ahora;
  return {
    fila: (t.primera_iniciada ?? (TERMINALES.has(t.estado) ? fin : ahora)) - t.creada,
    trabajo: (t.trabajo_ms ?? 0) + (t.estado === 'en_curso' && t.iniciada ? ahora - t.iniciada : 0),
    total: fin - t.creada,
  };
}

/** Texto que cuenta el tiempo en vivo desde `desde` (ms). */
function reloj(desde, prefijo = '') {
  return el('span', { class: 'reloj', dataset: { reloj: String(desde), prefijo } }, `${prefijo}${duracion(Date.now() - desde)}`);
}

// ------------------------------------------------------------------ markdown seguro (solo crea nodos de texto)

function enLinea(texto) {
  const partes = [];
  const patron = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let ultimo = 0;
  for (const m of texto.matchAll(patron)) {
    if (m.index > ultimo) partes.push(texto.slice(ultimo, m.index));
    partes.push(m[0].startsWith('**') ? el('strong', {}, m[0].slice(2, -2)) : el('code', {}, m[0].slice(1, -1)));
    ultimo = m.index + m[0].length;
  }
  if (ultimo < texto.length) partes.push(texto.slice(ultimo));
  return partes;
}

function md(texto) {
  const raiz = el('div', { class: 'md' });
  const lineas = String(texto ?? '').split('\n');
  let lista = null;
  let parrafo = [];
  const cerrarParrafo = () => {
    if (parrafo.length) raiz.append(el('p', {}, enLinea(parrafo.join(' '))));
    parrafo = [];
  };
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    if (l.startsWith('```')) {
      cerrarParrafo();
      lista = null;
      const codigo = [];
      for (i++; i < lineas.length && !lineas[i].startsWith('```'); i++) codigo.push(lineas[i]);
      raiz.append(el('pre', { class: 'salida' }, codigo.join('\n')));
      continue;
    }
    // tabla: filas que empiezan con «|»; si la segunda es «|---|», la primera es la cabecera
    if (/^\s*\|.*\|\s*$/.test(l)) {
      cerrarParrafo();
      lista = null;
      const filas = [];
      for (; i < lineas.length && /^\s*\|.*\|\s*$/.test(lineas[i]); i++) filas.push(lineas[i]);
      i--;
      const celdas = (f) => f.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const separador = (f) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(f);
      const conCabecera = filas.length > 1 && separador(filas[1]);
      const cuerpo = filas.filter((f, k) => !(conCabecera && k <= 1)).map(celdas);
      raiz.append(
        el(
          'table',
          {},
          conCabecera ? el('thead', {}, el('tr', {}, celdas(filas[0]).map((c) => el('th', {}, enLinea(c))))) : null,
          el('tbody', {}, cuerpo.map((fila) => el('tr', {}, fila.map((c) => el('td', {}, enLinea(c)))))),
        ),
      );
      continue;
    }
    const titulo = l.match(/^(#{1,4})\s+(.*)$/);
    const item = l.match(/^\s*(?:[-*]|\d+[.)])\s+(.*)$/);
    if (titulo) {
      cerrarParrafo();
      lista = null;
      raiz.append(el(titulo[1].length <= 2 ? 'h4' : 'h5', {}, enLinea(titulo[2])));
    } else if (item) {
      cerrarParrafo();
      if (!lista) {
        lista = el(/^\s*\d/.test(l) ? 'ol' : 'ul');
        raiz.append(lista);
      }
      lista.append(el('li', {}, enLinea(item[1])));
    } else if (!l.trim()) {
      cerrarParrafo();
      lista = null;
    } else if (l.startsWith('>')) {
      cerrarParrafo();
      lista = null;
      raiz.append(el('blockquote', {}, enLinea(l.replace(/^>\s?/, ''))));
    } else {
      lista = null;
      parrafo.push(l.trim());
    }
  }
  cerrarParrafo();
  return raiz;
}

// ------------------------------------------------------------------ tablero

const enPausa = (agenteId) => {
  const a = estado.agentes.get(agenteId);
  return Boolean(a) && (estado.pausas.oficina || estado.pausas.areas.includes(a.area) || estado.pausas.agentes.includes(agenteId));
};

async function ordenar(orden, alcance = 'oficina', id = null) {
  const r = await intentar(enviar('/api/ordenes', { orden, alcance, id }));
  if (!r) return;
  const quien = alcance === 'oficina' ? 'Toda la oficina' : alcance === 'area' ? estado.areas.get(id)?.nombre : nombreAgente(id);
  if (orden === 'reanudar') avisar(`${quien}: de vuelta al trabajo.`);
  else if (orden === 'detener') avisar(`${quien}: en descanso. ${r.detenidas ? `${r.detenidas} ${r.detenidas === 1 ? 'tarea volvió' : 'tareas volvieron'} a la fila.` : 'No había nada en curso.'}`);
  else avisar(`${quien}: a descansar cuando termine lo que tiene en curso.`);
}

function actualizarBanda() {
  const p = estado.pausas;
  const partes = [...p.areas.map((id) => estado.areas.get(id)?.nombre ?? id), ...p.agentes.map(nombreAgente)];
  const activa = p.oficina || partes.length > 0;
  $('#banda').hidden = !activa;
  document.body.dataset.pausa = String(activa);
  const corriendo = [...estado.agentes.values()].filter((a) => a.estado === 'trabajando' && enPausa(a.id)).length;
  $('#banda-texto').textContent = `${p.oficina ? 'Toda la oficina está en descanso' : `En descanso: ${partes.join(', ')}`}. ${corriendo ? `${corriendo} ${corriendo === 1 ? 'agente termina' : 'agentes terminan'} lo que tenía en curso.` : 'Nada nuevo empieza hasta reanudar.'}`;
}

// Tope de gasto con llave de API: aviso desde el 80 % y freno al 100 %.
function textoGasto(g) {
  const usd = g.limite.usd ? g.usd / g.limite.usd : 0;
  const tok = g.limite.tokens ? g.tokens / g.limite.tokens : 0;
  return usd >= tok ? `US$ ${g.usd.toFixed(2)} de US$ ${g.limite.usd}` : `${g.tokens.toLocaleString('es')} de ${g.limite.tokens.toLocaleString('es')} tokens`;
}
function actualizarBandaGasto() {
  const g = estado.gasto;
  const ver = Boolean(g && g.fraccion >= 0.8);
  $('#banda-gasto').hidden = !ver;
  if (!ver) return;
  $('#banda-gasto').dataset.alcanzado = String(g.alcanzado);
  $('#banda-gasto-texto').textContent = g.alcanzado
    ? `Se llegó al tope de gasto de hoy con tu llave de API (${textoGasto(g)}). Lo que está trabajando termina; lo nuevo espera hasta mañana.`
    : `Hoy van ${textoGasto(g)} del tope de gasto con tu llave de API.`;
}

const minuscula = (x) => `${x.charAt(0).toLowerCase()}${x.slice(1)}`;

function estadoCorto(t) {
  if (t.estado === 'en_curso') {
    const a = estado.agentes.get(t.agente);
    return a?.tarea === t.id ? textoDetalle(a) ?? 'Trabajando' : 'Trabajando';
  }
  if (t.estado === 'pendiente') {
    if (enPausa(t.agente)) return "Descansa por orden tuya";
    if (estado.gasto?.alcanzado && estado.agentes.get(t.agente)?.tipo !== 'automata') return 'Espera: se llegó al tope de gasto de hoy';
    const espera = (t.depende_de ?? []).map((id) => estado.tareas.get(id)).filter((d) => d && d.estado !== 'hecha');
    if (espera.length) return `Espera a ${espera.map((d) => nombreAgente(d.agente)).join(' y ')}`;
    const fila = colaDe(t.agente);
    const ocupado = estado.agentes.get(t.agente)?.estado === 'trabajando';
    const puesto = fila.findIndex((x) => x.id === t.id) + 1;
    return ocupado || puesto > 1 ? `En la fila, puesto ${puesto}` : 'Por empezar';
  }
  return { esperando: 'Esperando a su equipo', pregunta: 'Espera tu respuesta', hecha: 'Terminada', fallida: 'Falló', cancelada: 'Cancelada' }[t.estado] ?? t.estado;
}

function filaTarea(t, { acciones = null, conFolio = true } = {}) {
  const titulo = t.tipo === 'consolidacion' ? `Respuesta final de ${nombreAgente(t.agente)}` : t.titulo;
  const tm = tiempos(t);
  const meta = el('span', { class: 'fila-meta' }, t.tipo === 'cadena' ? (t.participantes ?? []).map(nombreAgente).join(' → ') : nombreAgente(t.agente), ', ', minuscula(estadoCorto(t)));
  if (t.estado === 'en_curso') meta.append(', ', reloj(Date.now() - tm.trabajo));
  else if (t.estado === 'hecha' && tm.trabajo) meta.append(`, ${duracion(tm.trabajo)}`);
  return el(
    'li',
    { class: acciones ? 'fila-con-acciones' : null },
    el(
      'button',
      { type: 'button', class: 'fila', dataset: { estado: t.estado, prioridad: t.prioridad ?? 'normal' }, style: { '--color-area': colorDe(t.agente) }, onclick: () => abrirTarea(t.id) },
      el('span', { class: 'fila-titulo' }, t.prioridad === 'urgente' && !TERMINALES.has(t.estado) ? el('span', { class: 'marca-urgente' }, 'Urgente') : null, conFolio && t.tipo !== 'consolidacion' ? el('span', { class: 'folio' }, t.folio) : null, titulo),
      meta,
    ),
    acciones,
  );
}

function cajaTexto(clave, placeholder, etiqueta) {
  return el('textarea', {
    class: 'respuesta',
    rows: '2',
    maxlength: '5000',
    placeholder,
    'aria-label': etiqueta,
    oninput: (e) => (estado.borradores[clave] = e.target.value),
  }, estado.borradores[clave] ?? '');
}

async function responderPregunta(t, elegida = null) {
  const clave = `r:${t.id}`;
  const texto = (elegida ?? estado.borradores[clave] ?? '').trim();
  if (subiendo(clave)) return avisar('Espera a que terminen de subir los adjuntos.', 'error');
  const adjuntos = listos(clave);
  if (!texto && !adjuntos.length) return avisar('Escribe la respuesta.', 'error');
  if (await intentar(enviar(`/api/tareas/${t.id}/responder`, { texto, adjuntos }), `${nombreAgente(t.agente)} ya tiene tu respuesta`)) {
    delete estado.borradores[clave];
    limpiarAdjuntos(clave);
  }
}

async function pedirCambios(t) {
  const clave = `c:${t.id}`;
  const texto = (estado.borradores[clave] ?? '').trim();
  if (subiendo(clave)) return avisar('Espera a que terminen de subir los adjuntos.', 'error');
  const adjuntos = listos(clave);
  if (!texto && !adjuntos.length) return avisar('Escribe qué hay que cambiar.', 'error');
  if (await intentar(enviar(`/api/tareas/${t.id}/cambios`, { texto, adjuntos }), `${nombreAgente(t.agente)} ya tiene tu mensaje`)) {
    delete estado.borradores[clave];
    limpiarAdjuntos(clave);
  }
}

function opcionesPregunta(t) {
  const opciones = t.pregunta?.opciones ?? [];
  if (!opciones.length) return null;
  return el('div', { class: 'opciones', role: 'group', 'aria-label': 'Respuestas posibles' }, opciones.map((o) => el('button', { type: 'button', class: 'opcion', onclick: () => responderPregunta(t, o) }, o)));
}

function tarjetaPregunta(t) {
  const raiz = raizDe(t);
  return el(
    'li',
    { class: 'atencion', dataset: { tipo: 'pregunta' } },
    el('p', { class: 'atencion-cabeza' }, el('strong', {}, `${nombreAgente(t.agente)} te pregunta`), ' ', el('button', { type: 'button', class: 'enlace', onclick: () => abrirTarea(raiz.id) }, raiz.titulo)),
    el('div', { class: 'pregunta-texto' }, md(textoLimpio(t.pregunta?.texto ?? ''))),
    opcionesPregunta(t),
    cajaEnvio(`r:${t.id}`, t.pregunta?.opciones?.length ? 'U otra respuesta…' : 'Tu respuesta…', `Respuesta para ${nombreAgente(t.agente)}`, () => responderPregunta(t)),
  );
}

// ------------------------------------------------------------ adjuntos
// Imágenes y archivos se suben a la oficina; las carpetas se eligen de tu Mac.

const ACEPTA = 'image/png,image/jpeg,image/gif,image/webp,application/pdf,text/plain,text/markdown,text/csv,application/json,.md,.csv,.json,.txt';

function adjuntosDe(clave) {
  if (!estado.adjuntos.has(clave)) estado.adjuntos.set(clave, []);
  return estado.adjuntos.get(clave);
}
function listos(clave) {
  return (estado.adjuntos.get(clave) ?? []).filter((a) => !a.subiendo && a.ruta).map(({ tipo, ruta, nombre }) => ({ tipo, ruta, nombre }));
}
function subiendo(clave) {
  return (estado.adjuntos.get(clave) ?? []).some((a) => a.subiendo);
}
function limpiarAdjuntos(clave) {
  for (const a of estado.adjuntos.get(clave) ?? []) if (a.vista?.startsWith('blob:')) URL.revokeObjectURL(a.vista);
  estado.adjuntos.delete(clave);
  avisarCambioAdjuntos(clave);
}
function avisarCambioAdjuntos(clave) {
  if (clave === 'pedido') return dibujarAdjuntosPedido();
  // Redibuja aunque estés escribiendo, y te devuelve el cursor donde estaba.
  const activo = document.activeElement;
  const enCaja = activo?.dataset?.clave;
  const [ini, fin] = enCaja ? [activo.selectionStart, activo.selectionEnd] : [0, 0];
  render(true);
  if (enCaja) {
    const nueva = document.querySelector(`textarea[data-clave="${CSS.escape(enCaja)}"]`);
    nueva?.focus();
    nueva?.setSelectionRange(ini, fin);
  }
}

async function subirArchivos(clave, archivos) {
  const lista = adjuntosDe(clave);
  for (const archivo of [...archivos]) {
    if (lista.length >= 10) {
      avisar('Máximo 10 adjuntos por mensaje.', 'error');
      break;
    }
    const tipo = archivo.type || ({ md: 'text/markdown', csv: 'text/csv', json: 'application/json', txt: 'text/plain' }[archivo.name.split('.').pop()?.toLowerCase()] ?? '');
    const a = { id: Math.random().toString(36).slice(2), tipo: tipo.startsWith('image/') ? 'imagen' : 'archivo', nombre: archivo.name || 'imagen pegada.png', subiendo: true, vista: tipo.startsWith('image/') ? URL.createObjectURL(archivo) : null };
    lista.push(a);
    avisarCambioAdjuntos(clave);
    try {
      const r = await fetch('/api/adjuntos', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': tipo || 'application/octet-stream', 'X-Nombre': encodeURIComponent(a.nombre) }, body: archivo });
      const datos = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(datos.error ?? 'No se pudo subir.');
      Object.assign(a, { ruta: datos.ruta, nombre: datos.nombre, tipo: datos.tipo, subiendo: false });
    } catch (e) {
      lista.splice(lista.indexOf(a), 1);
      avisar(`${a.nombre}: ${e.message}`, 'error');
    }
    avisarCambioAdjuntos(clave);
  }
}

function quitarAdjunto(clave, id) {
  const lista = adjuntosDe(clave);
  const i = lista.findIndex((a) => a.id === id);
  if (i >= 0) {
    if (lista[i].vista?.startsWith('blob:')) URL.revokeObjectURL(lista[i].vista);
    lista.splice(i, 1);
  }
  avisarCambioAdjuntos(clave);
}

/** Chips de lo adjuntado: miniatura si es imagen, ícono si es carpeta o archivo, y × para quitar. */
function dibujarAdjuntosPedido() {
  const fila = $('#adjuntos-pedido');
  if (!fila) return;
  fila.replaceChildren(botonAdjuntar('pedido'), chipsAdjuntos('pedido') ?? el('span', { class: 'fila-meta adjuntos-ayuda' }, 'Adjunta imágenes, archivos o carpetas. Enter envía; Mayúsculas+Enter, otra línea.'));
}

function chipsAdjuntos(clave) {
  const lista = estado.adjuntos.get(clave) ?? [];
  if (!lista.length) return null;
  return el(
    'ul',
    { class: 'adjuntos', 'aria-label': 'Adjuntos' },
    lista.map((a) =>
      el(
        'li',
        { class: 'adjunto', dataset: { tipo: a.tipo, subiendo: a.subiendo ? 'si' : 'no' }, title: a.tipo === 'carpeta' ? textoLimpio(a.ruta) : a.nombre },
        a.vista ? el('img', { src: a.vista, alt: '' }) : el('span', { class: 'adjunto-icono', 'aria-hidden': 'true' }, a.tipo === 'carpeta' ? '▤' : '▧'),
        el('span', { class: 'adjunto-nombre' }, a.subiendo ? `Subiendo ${a.nombre}…` : a.nombre),
        el('button', { type: 'button', class: 'adjunto-quitar', 'aria-label': `Quitar ${a.nombre}`, onclick: () => quitarAdjunto(clave, a.id) }, '×'),
      ),
    ),
  );
}

let menuAbierto = null;
let anclaMenu = null;
/** El clip: un menú con «Imagen o archivo» y «Carpeta de tu Mac». */
function botonAdjuntar(clave) {
  const entrada = el('input', { type: 'file', multiple: true, accept: ACEPTA, hidden: true, onchange: (e) => (subirArchivos(clave, e.target.files), (e.target.value = '')) });
  const abierto = menuAbierto === clave;
  return el(
    'div',
    { class: 'adjuntar' },
    entrada,
    el('button', { type: 'button', class: 'adjuntar-boton', 'aria-label': 'Adjuntar', title: 'Adjuntar una imagen, un archivo o una carpeta', 'aria-expanded': String(abierto), onclick: (e) => (e.stopPropagation(), (anclaMenu = e.currentTarget.getBoundingClientRect()), (menuAbierto = abierto ? null : clave), avisarCambioAdjuntos(clave)) }, iconoClip()),
    abierto
      ? el(
          'div',
          // Fijo en la pantalla, sobre el clip: así no lo recorta la caja donde está.
          { class: 'adjuntar-menu', role: 'menu', style: anclaMenu ? { left: `${Math.round(anclaMenu.left)}px`, bottom: `${Math.round(window.innerHeight - anclaMenu.top + 6)}px` } : null },
          el('button', { type: 'button', role: 'menuitem', onclick: () => ((menuAbierto = null), entrada.click(), avisarCambioAdjuntos(clave)) }, 'Imagen o archivo…'),
          el('button', { type: 'button', role: 'menuitem', onclick: () => ((menuAbierto = null), avisarCambioAdjuntos(clave), abrirSelectorCarpetas(clave)) }, 'Carpeta de tu Mac…'),
          el('p', { class: 'fila-meta' }, 'También puedes pegar o arrastrar imágenes.'),
        )
      : null,
  );
}
document.addEventListener('click', (e) => {
  if (menuAbierto && !e.target.closest?.('.adjuntar')) {
    const c = menuAbierto;
    menuAbierto = null;
    avisarCambioAdjuntos(c);
  }
});

function iconoClip() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  const ruta = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  ruta.setAttribute('d', 'M13.5 7.5l-5.6 5.6a1.6 1.6 0 0 1-2.3-2.3l6-6a2.8 2.8 0 0 1 4 4l-6.4 6.4a4 4 0 0 1-5.7-5.7l5.8-5.8');
  svg.append(ruta);
  return svg;
}

/** Pegar o soltar imágenes en un campo de texto las adjunta. */
function aceptarSoltar(nodo, clave) {
  nodo.addEventListener('paste', (e) => {
    const archivos = [...(e.clipboardData?.files ?? [])];
    if (!archivos.length) return;
    e.preventDefault();
    subirArchivos(clave, archivos);
  });
  nodo.addEventListener('dragover', (e) => {
    if ([...(e.dataTransfer?.types ?? [])].includes('Files')) {
      e.preventDefault();
      nodo.closest('.caja-envio, .peticion')?.setAttribute('data-soltando', 'si');
    }
  });
  nodo.addEventListener('dragleave', () => nodo.closest('.caja-envio, .peticion')?.removeAttribute('data-soltando'));
  nodo.addEventListener('drop', (e) => {
    nodo.closest('.caja-envio, .peticion')?.removeAttribute('data-soltando');
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    subirArchivos(clave, e.dataTransfer.files);
  });
}

// Selector de carpetas: navega tu carpeta personal (sin carpetas ocultas ni del sistema).
const selector = { clave: null, datos: null, cargando: false, ultima: '' };
async function abrirSelectorCarpetas(clave, ruta = selector.ultima) {
  selector.clave = clave;
  selector.cargando = true;
  dibujarSelector();
  try {
    const r = await fetch(`/api/carpetas?ruta=${encodeURIComponent(ruta ?? '')}`, { credentials: 'same-origin' });
    const datos = await r.json();
    if (!r.ok) throw new Error(datos.error);
    selector.datos = datos;
    selector.ultima = datos.ruta;
  } catch (e) {
    avisar(e.message || 'No se pudo abrir esa carpeta.', 'error');
    if (!selector.datos) selector.clave = null;
  }
  selector.cargando = false;
  dibujarSelector();
}
function cerrarSelector() {
  selector.clave = null;
  selector.alElegir = null;
  dibujarSelector();
}
function dibujarSelector() {
  let capa = $('#selector-carpetas');
  if (!selector.clave) {
    capa?.remove();
    return;
  }
  if (!capa) {
    capa = el('div', { id: 'selector-carpetas', class: 'capa-dialogo', onclick: (e) => e.target === capa && cerrarSelector() });
    document.body.append(capa);
    capa.addEventListener('keydown', (e) => e.key === 'Escape' && cerrarSelector());
  }
  const d = selector.datos;
  capa.replaceChildren(
    el(
      'div',
      { class: 'dialogo selector', role: 'dialog', 'aria-modal': 'true', 'aria-label': selector.alElegir ? 'Elegir una carpeta' : 'Adjuntar una carpeta' },
      el('h2', {}, selector.alElegir ? 'Elegir una carpeta' : 'Adjuntar una carpeta'),
      el('p', { class: 'fila-meta' }, selector.alElegir ? 'El agente podrá leerla. Solo carpetas dentro de tu carpeta personal.' : 'Los agentes de la petición podrán leerla. Solo carpetas dentro de tu carpeta personal.'),
      el('div', { class: 'selector-ruta' }, d?.padre ? el('button', { type: 'button', class: 'boton boton-chico', onclick: () => abrirSelectorCarpetas(selector.clave, d.padre) }, '← Subir') : null, el('strong', {}, d?.corta ?? '~')),
      el(
        'ul',
        { class: 'selector-lista', 'aria-busy': String(selector.cargando) },
        d?.carpetas.length ? d.carpetas.map((c) => el('li', {}, el('button', { type: 'button', onclick: () => abrirSelectorCarpetas(selector.clave, c.ruta) }, el('span', { 'aria-hidden': 'true' }, '▸ '), c.nombre))) : el('li', { class: 'fila-meta' }, selector.cargando ? 'Abriendo…' : 'Sin subcarpetas.'),
      ),
      el(
        'div',
        { class: 'acciones' },
        el('button', { type: 'button', class: 'boton', onclick: cerrarSelector }, 'Cancelar'),
        el(
          'button',
          {
            type: 'button',
            class: 'boton-principal',
            disabled: !d?.padre,
            title: d?.padre ? '' : 'Elige una carpeta dentro de tu carpeta personal',
            onclick: () => {
              if (selector.alElegir) {
                const alElegir = selector.alElegir;
                selector.alElegir = null;
                cerrarSelector();
                alElegir(d.ruta);
                return;
              }
              const lista = adjuntosDe(selector.clave);
              if (!lista.some((a) => a.ruta === d.ruta)) lista.push({ id: Math.random().toString(36).slice(2), tipo: 'carpeta', ruta: d.ruta, nombre: d.ruta.split('/').pop() });
              const c = selector.clave;
              cerrarSelector();
              avisarCambioAdjuntos(c);
            },
          },
          `${selector.alElegir ? 'Elegir' : 'Adjuntar'} ${d?.corta ?? ''}`,
        ),
      ),
    ),
  );
  capa.querySelector('.selector-lista button, .acciones .boton')?.focus();
}

function iconoEnviar() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  const ruta = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  ruta.setAttribute('d', 'M10 16V4M4.5 9.5 10 4l5.5 5.5');
  svg.append(ruta);
  return svg;
}

/** Caja de una línea que crece: Enter envía, Mayúsculas+Enter hace un salto de línea. */
function cajaEnvio(clave, placeholder, etiqueta, alEnviar, extra = null) {
  const area = el('textarea', {
      class: 'caja-envio-texto',
      dataset: { clave },
      rows: '1',
      maxlength: '5000',
      placeholder,
      'aria-label': etiqueta,
      oninput: (e) => {
        estado.borradores[clave] = e.target.value;
        e.target.style.height = 'auto';
        e.target.style.height = `${Math.min(e.target.scrollHeight, 180)}px`;
      },
      onkeydown: (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          alEnviar();
        }
      },
    }, estado.borradores[clave] ?? '');
  aceptarSoltar(area, clave);
  return el(
    'div',
    { class: 'caja-envio-marco' },
    chipsAdjuntos(clave),
    el('div', { class: 'caja-envio' }, botonAdjuntar(clave), area, el('button', { type: 'button', class: 'caja-envio-boton', 'aria-label': 'Enviar', title: 'Enviar (Enter). Mayúsculas+Enter: otra línea', onclick: alEnviar }, iconoEnviar())),
    extra,
  );
}

function tarjetaEntrega(t) {
  const f = fase(t);
  return el(
    'li',
    { class: 'atencion', dataset: { tipo: 'entrega' } },
    el('p', { class: 'atencion-cabeza' }, el('strong', {}, 'Entrega por revisar'), ' ', el('span', { class: 'folio' }, t.folio)),
    el('p', {}, el('strong', {}, t.titulo)),
    el('p', { class: 'aporte-resumen' }, resumenCorto(t, 200)),
    el('p', { class: 'fila-meta' }, `${nombreAgente(t.agente)} la entregó ${hace(t.terminada)}`, f.hojas.length ? `, ${f.hechas} de ${f.hojas.length} encargos terminados` : '', f.fallidas ? `, ${f.fallidas} sin completar` : ''),
    el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'boton-principal', onclick: () => abrirTarea(t.id) }, 'Revisar entrega'), el('button', { type: 'button', class: 'boton', onclick: () => intentar(enviar(`/api/tareas/${t.id}/aprobar`), `${t.folio} aprobada`) }, 'Aprobar')),
  );
}

// Con varias entregas esperando, una tarjeta por cada una entierra lo demás:
// se juntan en una sola, con una fila por entrega.
let confirmarAprobarTodas = 0;
function grupoEntregas(entregas) {
  const pedir = Date.now() - confirmarAprobarTodas < 4000;
  const aprobarTodas = async () => {
    if (!pedir) {
      confirmarAprobarTodas = Date.now();
      pedirRender();
      setTimeout(pedirRender, 4100);
      return;
    }
    confirmarAprobarTodas = 0;
    let n = 0;
    for (const t of entregas) if (await intentar(enviar(`/api/tareas/${t.id}/aprobar`))) n++;
    if (n) avisar(`${n} ${n === 1 ? 'entrega aprobada' : 'entregas aprobadas'}`);
  };
  return el(
    'li',
    { class: 'atencion', dataset: { tipo: 'entrega' } },
    el('p', { class: 'atencion-cabeza' }, el('strong', {}, `${entregas.length} entregas por revisar`)),
    el(
      'ul',
      { class: 'entregas' },
      entregas.map((t) =>
        el(
          'li',
          {},
          el('button', { type: 'button', class: 'entrega-fila', title: 'Revisar esta entrega', onclick: () => abrirTarea(t.id) }, el('span', { class: 'fila-titulo' }, el('span', { class: 'folio' }, t.folio), t.titulo), el('span', { class: 'fila-meta' }, `${nombreAgente(t.agente)}, ${hace(t.terminada)}`)),
          el('button', { type: 'button', class: 'boton', 'aria-label': `Aprobar ${t.folio}`, onclick: () => intentar(enviar(`/api/tareas/${t.id}/aprobar`), `${t.folio} aprobada`) }, 'Aprobar'),
        ),
      ),
    ),
    el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'boton', dataset: { confirmar: pedir ? 'si' : 'no' }, onclick: aprobarTodas }, pedir ? `Confirma: aprobar las ${entregas.length} sin abrirlas` : 'Aprobar todas')),
  );
}

function tarjetaFalla(t) {
  return el(
    'li',
    { class: 'atencion', dataset: { tipo: 'falla' } },
    el('p', { class: 'atencion-cabeza' }, el('strong', {}, 'Falló'), ' ', el('span', { class: 'folio' }, t.folio), ` ${t.titulo}`),
    el('p', { class: 'fila-meta' }, `${nombreAgente(t.agente)}: ${String(t.error ?? '').split('\n')[0].slice(0, 180)}`),
    el('div', { class: 'acciones' }, t.tipo !== 'cadena' ? el('button', { type: 'button', class: 'boton', onclick: () => accionTarea(t.id, 'reintentar') }, 'Reintentar') : null, el('button', { type: 'button', class: 'boton', onclick: () => abrirTarea(t.id) }, 'Ver')),
  );
}

function tarjetaAviso(a) {
  const prog = estado.programaciones.get(a.programacion);
  return el(
    'li',
    { class: 'atencion', dataset: { tipo: a.tipo } },
    el('p', { class: 'atencion-cabeza' }, el('strong', {}, a.tipo === 'alerta' ? 'Alerta' : 'Recordatorio'), ` ${a.titulo}`),
    el('p', {}, a.texto),
    el('p', { class: 'fila-meta' }, `${hace(a.t)}${a.veces > 1 ? `, ${a.veces} veces seguidas` : ''}`),
    el(
      'div',
      { class: 'acciones' },
      prog && a.tipo === 'alerta' ? el('button', { type: 'button', class: 'boton', onclick: () => ejecutarProgramacion(prog.id) }, 'Revisar de nuevo') : null,
      el('button', { type: 'button', class: 'boton', onclick: () => intentar(enviar(`/api/avisos/${a.id}/atender`)) }, a.tipo === 'alerta' ? 'Entendido' : 'Listo'),
    ),
  );
}

function barraEtapas(f) {
  const actual = f.etapas.indexOf(f.etapa);
  return el(
    'ol',
    { class: 'etapas', 'aria-label': 'Etapas de la petición' },
    f.etapas.map((nombre, i) => el('li', { dataset: { estado: f.etapa === 'Aprobada' || i < actual ? 'hecha' : i === actual ? 'actual' : 'falta' }, 'aria-current': i === actual ? 'step' : null }, nombre)),
  );
}

function tarjetaPeticion(t) {
  const f = fase(t);
  const ahora = f.activos.map((x) => `${nombreAgente(x.agente)} (${minuscula(estadoCorto(x))})`).join(', ');
  return el(
    'li',
    {},
    el(
      'button',
      { type: 'button', class: 'peticion-tarjeta', dataset: { fase: f.clave }, style: { '--color-area': colorDe(t.agente) }, onclick: () => abrirTarea(t.id) },
      el('span', { class: 'fila-titulo' }, t.prioridad === 'urgente' ? el('span', { class: 'marca-urgente' }, 'Urgente') : null, el('span', { class: 'folio' }, t.folio), t.titulo),
      el('span', { class: 'peticion-linea' }, el('span', { class: 'chip', dataset: { fase: f.clave } }, f.nombre), t.ensayo ? el('span', { class: 'chip', dataset: { ensayo: 'si' } }, 'Ensayo') : null, (t.ronda ?? 1) > 1 ? el('span', { class: 'chip' }, `Ronda ${t.ronda}`) : null, el('span', { class: 'fila-meta' }, reloj(t.creada))),
      f.hojas.length
        ? el('span', { class: 'avance', role: 'img', 'aria-label': `${f.hechas} de ${f.hojas.length} encargos terminados` }, f.hojas.map((h) => el('i', { dataset: { estado: h.estado }, title: `${nombreAgente(h.agente)}: ${estadoCorto(h)}` })), el('span', { class: 'fila-meta' }, `${f.hechas} de ${f.hojas.length}`))
        : null,
      el('span', { class: 'fila-meta' }, ahora ? `Ahora: ${ahora}` : t.estado === 'pendiente' ? `${nombreAgente(t.agente)}: ${minuscula(estadoCorto(t))}` : f.clave === 'pregunta' ? `${f.dudas.map((d) => nombreAgente(d.agente)).join(', ')} espera tu respuesta` : 'Encargos en la fila de cada agente'),
    ),
  );
}

function vistaTablero() {
  const todas = [...estado.tareas.values()].filter((t) => !t.archivada);
  const raices = todas.filter(esRaiz);
  const preguntas = todas.filter((t) => t.estado === 'pregunta').sort((a, b) => (a.pregunta?.t ?? 0) - (b.pregunta?.t ?? 0));
  const entregas = raices.filter((t) => t.estado === 'hecha' && t.revision === 'pendiente').sort((a, b) => a.terminada - b.terminada);
  const fallas = todas.filter((t) => t.estado === 'fallida' && !String(t.error).startsWith('No se pudo hacer porque') && (esRaiz(t) ? Date.now() - t.terminada < 86400_000 : !TERMINALES.has(raizDe(t).estado)));
  const avisos = [...estado.avisos.values()].filter((a) => !a.atendido).sort((a, b) => (a.tipo === 'alerta' ? 0 : 1) - (b.tipo === 'alerta' ? 0 : 1) || b.t - a.t);
  const atencion = preguntas.length + entregas.length + fallas.length + avisos.length;
  const enMarcha = raices.filter((t) => !TERMINALES.has(t.estado)).sort((a, b) => ({ urgente: 0, normal: 1, baja: 2 })[a.prioridad] - ({ urgente: 0, normal: 1, baja: 2 })[b.prioridad] || a.creada - b.creada);
  const cerradas = raices.filter((t) => TERMINALES.has(t.estado) && !(t.estado === 'hecha' && t.revision === 'pendiente')).sort((a, b) => b.terminada - a.terminada);

  const nodo = el('div');
  if (atencion) {
    nodo.append(
      el('section', { class: 'grupo', 'aria-label': 'Necesitan tu atención' }, el('h2', {}, el('span', {}, 'Necesitan tu atención'), el('span', { class: 'cuenta' }, String(atencion))), el('ul', { class: 'lista' }, preguntas.map(tarjetaPregunta), entregas.length > 2 ? grupoEntregas(entregas) : entregas.map(tarjetaEntrega), fallas.map(tarjetaFalla), avisos.map(tarjetaAviso))),
    );
  }
  nodo.append(
    el(
      'section',
      { class: 'grupo', 'aria-label': 'En marcha' },
      el('h2', {}, el('span', {}, 'En marcha'), el('span', { class: 'cuenta' }, String(enMarcha.length))),
      enMarcha.length
        ? el('ul', { class: 'lista' }, enMarcha.map(tarjetaPeticion))
        : el('p', { class: 'vacio' }, raices.length ? `No hay ${v('peticiones')} en curso.` : `Escribe abajo lo que necesitas. ${nombreAgente(estado.coordinador)} lo recibe, lo reparte y aquí sigues cada etapa hasta que lo apruebes.`),
    ),
  );
  if (cerradas.length) {
    nodo.append(
      el(
        'section',
        { class: 'grupo', 'aria-label': 'Cerradas' },
        el('h2', {}, el('span', {}, 'Cerradas hace poco'), el('span', { class: 'cuenta' }, String(cerradas.length))),
        el(
          'ul',
          { class: 'lista' },
          cerradas.slice(0, 5).map((t) =>
            el(
              'li',
              {},
              el(
                'button',
                { type: 'button', class: 'fila', dataset: { estado: t.estado }, style: { '--color-area': colorDe(t.agente) }, onclick: () => abrirTarea(t.id) },
                el('span', { class: 'fila-titulo' }, el('span', { class: 'folio' }, t.folio), t.titulo),
                el('span', { class: 'fila-meta' }, `${t.ensayo && t.estado !== 'hecha' ? 'Ensayo: ' : ''}${fase(t).nombre} ${hace(t.terminada)}, ${duracion(tiempos(t).total)} en total${(t.ronda ?? 1) > 1 ? `, ${t.ronda} rondas` : ''}`),
              ),
            ),
          ),
        ),
        el(
          'div',
          { class: 'acciones' },
          el('button', { type: 'button', class: 'boton', title: 'Las saca del tablero; quedan en Actividad, Historial', onclick: () => intentar(enviar('/api/archivar-cerradas'), cerradas.length === 1 ? '1 petición archivada.' : `${cerradas.length} peticiones archivadas.`) }, 'Archivar las cerradas'),
          el('button', { type: 'button', class: 'boton', onclick: () => ((estado.pestana = 'actividad'), (estado.vistaActividad = 'historial'), (estado.historial.cargado = false), pedirRender()) }, 'Ver todo el historial'),
        ),
      ),
    );
  }
  return nodo;
}

function registro(entradas, { conAgente = false } = {}) {
  return el(
    'ol',
    { class: 'registro' },
    entradas.map((e) => {
      const tarea = conAgente && e.tarea ? estado.tareas.get(e.tarea) : null;
      const texto = textoLimpio(e.texto);
      return el(
        'li',
        { dataset: { tipo: e.tipo } },
        el('time', { datetime: new Date(e.t).toISOString() }, formatoHora.format(e.t)),
        conAgente
          ? el(tarea ? 'button' : 'span', tarea ? { type: 'button', class: 'registro-fila', onclick: () => abrirTarea(tarea.id) } : {}, el('span', { class: 'quien' }, nombreAgente(e.agente)), tarea ? el('span', { class: 'folio' }, tarea.folio) : null, el('span', { class: 'registro-texto' }, texto))
          : el('span', {}, texto),
      );
    }),
  );
}

function selectorPrioridad(valor, alCambiar, etiqueta = 'Prioridad') {
  return el('label', { class: 'para' }, el('span', {}, etiqueta), el('select', { onchange: (e) => alCambiar(e.target.value) }, Object.entries(NOMBRE_PRIORIDAD).map(([v, n]) => el('option', { value: v, selected: v === valor ? true : null }, n))));
}

function arbolEncargos(t) {
  const hijas = (t.hijas ?? []).map((id) => estado.tareas.get(id)).filter(Boolean);
  if (!hijas.length) return null;
  return el(
    'ul',
    { class: 'lista arbol' },
    hijas.map((h) => {
      const fila = filaTarea(h);
      const sub = arbolEncargos(h);
      if (sub) fila.append(sub);
      return fila;
    }),
  );
}

// ------------------------------------------------------------------ detalle de una petición o encargo

const textoLimpio = (x) => String(x ?? '').replace(/\/(?:Users|home)\/[^/\s]+\//g, '~/').replace(/\/root\//g, '~/');

/** Separa una entrega en Resumen, Entregables, Pendientes y lo demás. */
function secciones(texto) {
  const salida = { resto: [] };
  let actual = null;
  let lineas = [];
  const cerrar = () => {
    const cuerpo = lineas.join('\n').trim();
    if (actual && ['resumen', 'entregables', 'pendientes'].includes(actual.clave)) salida[actual.clave] = cuerpo;
    else if (cuerpo) salida.resto.push(`${actual ? `## ${actual.titulo}\n` : ''}${cuerpo}`);
    lineas = [];
  };
  for (const l of textoLimpio(texto).split('\n')) {
    const m = l.match(/^#{1,3}\s+(.+?)\s*:?\s*$/);
    if (m) {
      cerrar();
      actual = { titulo: m[1], clave: m[1].toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '') };
    } else lineas.push(l);
  }
  cerrar();
  salida.resto = salida.resto.join('\n\n');
  return salida;
}

/**
 * Una entrega es una conversación: el mensaje del agente arriba y el detalle
 * (lo técnico) después de «## Detalle». Las entregas con el formato anterior
 * (Resumen, Entregables, Pendientes) se leen igual: el resumen es el mensaje.
 */
function partirEntrega(texto) {
  const limpio = textoLimpio(texto ?? '').trim();
  const corte = limpio.match(/^#{1,3}\s*Detalle\s*:?\s*$/im);
  if (corte) return { mensaje: limpio.slice(0, corte.index).trim(), detalle: limpio.slice(corte.index + corte[0].length).trim() || null };
  const s = secciones(limpio);
  if (s.resumen !== undefined) {
    const sinPendientes = !s.pendientes || /^[-*\s]*(ninguno|ninguna|nada)\.?$/i.test(s.pendientes);
    const detalle = [s.resto, s.entregables ? `### Entregables\n${s.entregables}` : '', sinPendientes ? '' : `### Pendientes\n${s.pendientes}`].filter(Boolean).join('\n\n');
    return { mensaje: s.resumen, detalle: detalle || null };
  }
  return { mensaje: limpio, detalle: null };
}

function resumenCorto(t, largo = 220) {
  const texto = partirEntrega(t.resultado ?? '').mensaje.replace(/[#*`>|]/g, '').replace(/\s+/g, ' ').trim();
  return texto.length > largo ? `${texto.slice(0, largo - 1)}…` : texto;
}

/**
 * Un <details> que recuerda si lo abriste. La vista se vuelve a dibujar con cada
 * novedad de la oficina; sin esto, lo que desplegabas se cerraba solo a los segundos.
 */
function desplegable(clave, atributos, ...hijos) {
  if (!clave) return el('details', atributos, ...hijos);
  return el('details', { ...atributos, open: estado.gruposAbiertos.has(clave) ? true : null, ontoggle: (ev) => (ev.target.open ? estado.gruposAbiertos.add(clave) : estado.gruposAbiertos.delete(clave)) }, ...hijos);
}

/**
 * La respuesta completa en una ventana ancha, para leer con calma lo que en el
 * panel queda angosto (tablas, rutas, listas largas). Vive fuera del panel, así
 * que no se cierra ni se mueve cuando la oficina redibuja.
 */
function abrirLectura({ titulo, texto, archivos = [] }) {
  const { mensaje, detalle } = partirEntrega(texto);
  let caja = document.getElementById('lectura');
  if (!caja) {
    caja = el('dialog', { id: 'lectura', class: 'lectura', 'aria-labelledby': 'lectura-titulo' });
    caja.addEventListener('click', (ev) => ev.target === caja && caja.close());
    document.body.append(caja);
  }
  caja.replaceChildren(
    el(
      'div',
      { class: 'lectura-cabeza' },
      el('h2', { id: 'lectura-titulo' }, titulo),
      el('button', { type: 'button', class: 'boton boton-chico', onclick: (ev) => copiarTexto(texto, ev.currentTarget) }, 'Copiar'),
      el('button', { type: 'button', class: 'mini', 'aria-label': 'Cerrar', title: 'Cerrar (Esc)', onclick: () => caja.close() }, '×'),
    ),
    el(
      'div',
      { class: 'lectura-cuerpo' },
      el('div', { class: 'lectura-mensaje' }, md(mensaje || 'Terminé.')),
      detalle ? el('div', { class: 'lectura-detalle' }, md(detalle)) : null,
      archivos.length ? [el('h3', { class: 'entrega-titulo' }, archivos.length === 1 ? 'Archivo' : `Archivos (${archivos.length})`), listaArchivos(archivos)] : null,
    ),
  );
  caja.showModal();
  caja.querySelector('.lectura-cuerpo').scrollTop = 0;
}

async function copiarTexto(texto, boton) {
  try {
    await navigator.clipboard.writeText(texto);
    if (boton) {
      const antes = boton.textContent;
      boton.textContent = 'Copiado';
      setTimeout(() => (boton.textContent = antes), 1500);
    }
  } catch {
    avisar('No se pudo copiar: el navegador no dio permiso.', 'error');
  }
}

/**
 * El mensaje del agente y, plegado, el detalle con sus archivos. `clave` hace que
 * el detalle siga abierto entre redibujos; `titulo` es el de la ventana de lectura.
 */
function bloqueEntrega(texto, archivos = [], clave = null, titulo = 'Respuesta completa') {
  const { mensaje, detalle } = partirEntrega(texto);
  const hayDetalle = detalle || archivos.length;
  return [
    el('div', { class: 'msg-cuerpo' }, md(mensaje || 'Terminé.')),
    hayDetalle
      ? desplegable(
          clave && `detalle:${clave}`,
          { class: 'detalle-entrega' },
          el('summary', {}, archivos.length ? `Ver el detalle y ${archivos.length === 1 ? 'el archivo' : `los ${archivos.length} archivos`}` : 'Ver el detalle'),
          el('button', { type: 'button', class: 'enlace leer-grande', onclick: () => abrirLectura({ titulo, texto, archivos }) }, 'Leer en grande'),
          detalle ? el('div', { class: 'detalle-entrega-cuerpo' }, md(detalle)) : null,
          archivos.length ? [el('h4', { class: 'entrega-titulo' }, archivos.length === 1 ? 'Archivo' : `Archivos (${archivos.length})`), listaArchivos(archivos)] : null,
        )
      : null,
  ];
}

function listaArchivos(archivos) {
  return el(
    'ul',
    { class: 'archivos' },
    archivos.map((ruta) => {
      const corta = textoLimpio(ruta);
      const corte = corta.lastIndexOf('/');
      return el('li', {}, el('span', {}, el('strong', {}, corta.slice(corte + 1)), el('span', { class: 'archivo-carpeta' }, corta.slice(0, corte + 1))), el('button', { type: 'button', class: 'mini', title: 'Copiar la ruta', 'aria-label': `Copiar la ruta de ${corta.slice(corte + 1)}`, onclick: () => copiar(ruta) }, '⧉'));
    }),
  );
}

function adjuntosDelMensaje(adjuntos) {
  if (!adjuntos?.length) return null;
  return el(
    'ul',
    { class: 'adjuntos adjuntos-msg' },
    adjuntos.map((a) =>
      el(
        'li',
        { class: 'adjunto', dataset: { tipo: a.tipo }, title: textoLimpio(a.ruta) },
        a.tipo === 'imagen' ? el('a', { href: `/api/adjuntos/ver?ruta=${encodeURIComponent(a.ruta)}`, target: '_blank', rel: 'noopener' }, el('img', { src: `/api/adjuntos/ver?ruta=${encodeURIComponent(a.ruta)}`, alt: a.nombre, loading: 'lazy' })) : el('span', { class: 'adjunto-icono', 'aria-hidden': 'true' }, a.tipo === 'carpeta' ? '▤' : '▧'),
        el('span', { class: 'adjunto-nombre' }, a.tipo === 'carpeta' ? textoLimpio(a.ruta) : a.nombre),
      ),
    ),
  );
}

function mensaje({ de, etiqueta, texto, t, adjuntos }) {
  const tuyo = !de;
  return el(
    'div',
    { class: 'msg', dataset: { de: tuyo ? 'tu' : 'agente' }, style: tuyo ? null : { '--color-area': colorDe(de) } },
    el('p', { class: 'msg-cabeza' }, tuyo ? null : el('span', { class: 'avatar-mini', 'aria-hidden': 'true' }, nombreAgente(de).slice(0, 1)), el('strong', {}, etiqueta), el('time', {}, formatoHora.format(t))),
    el('div', { class: 'msg-cuerpo' }, md(textoLimpio(texto))),
    adjuntosDelMensaje(adjuntos),
  );
}

/** Lo que pasó con una tarea, en orden: pedido, preguntas, cambios y entregas. */
function hilo(t) {
  const ev = [];
  const autor = t.creada_por === 'usuario' ? null : t.creada_por;
  // Lo adjuntado después (en respuestas o cambios) se ve en su mensaje; lo demás, en el pedido.
  const despues = new Set([...(t.respuestas ?? []), ...(t.cambios ?? []), ...(t.padre ? [] : arbol(t).flatMap((d) => (d.id === t.id ? [] : d.respuestas ?? [])))].flatMap((x) => (x.adjuntos ?? []).map((a) => a.ruta)));
  ev.push({ t: t.creada, tipo: 'msg', de: autor, texto: t.instrucciones, etiqueta: autor ? `${nombreAgente(autor)}, al encargarlo` : t.programacion ? 'Tarea programada' : 'Tú', adjuntos: (t.adjuntos ?? []).filter((a) => !despues.has(a.ruta)) });
  for (const r of t.respuestas ?? []) {
    ev.push({ t: r.desde ?? r.t - 1, tipo: 'msg', de: t.agente, texto: r.pregunta, etiqueta: nombreAgente(t.agente) });
    ev.push({ t: r.t, tipo: 'msg', de: null, texto: r.respuesta, etiqueta: 'Tú', adjuntos: r.adjuntos });
  }
  for (const c of t.cambios ?? []) ev.push({ t: c.t, tipo: 'msg', de: null, texto: c.texto, etiqueta: 'Tú', adjuntos: c.adjuntos });
  // En la petición se ve toda la conversación: también lo que te preguntaron los del equipo.
  if (!t.padre) {
    for (const d of arbol(t)) {
      if (d.id === t.id) continue;
      for (const r of d.respuestas ?? []) {
        ev.push({ t: r.desde ?? r.t - 1, tipo: 'msg', de: d.agente, texto: r.pregunta, etiqueta: nombreAgente(d.agente) });
        ev.push({ t: r.t, tipo: 'msg', de: null, texto: r.respuesta, etiqueta: 'Tú', adjuntos: r.adjuntos });
      }
    }
  }
  for (const d of t.devoluciones ?? []) ev.push({ t: d.t, tipo: 'msg', de: d.por, texto: d.motivo, etiqueta: `${nombreAgente(d.por)} lo devolvió para corregir` });
  for (const a of t.actividad ?? []) {
    if (a.tipo === 'delegacion') ev.push({ t: a.t, tipo: 'nota', texto: t.tipo === 'cadena' ? a.texto : `${nombreAgente(t.agente)} ${minuscula(a.texto)}` });
    if (a.tipo === 'devolucion' && !t.devoluciones?.some((d) => d.t === a.t)) ev.push({ t: a.t, tipo: 'nota', texto: a.texto });
  }
  if (!t.padre) {
    const entregas = t.entregas ?? [];
    entregas.forEach((e, i) => ev.push({ t: e.t, tipo: 'entrega', ronda: e.ronda, resultado: e.resultado, vigente: i === entregas.length - 1 && t.estado === 'hecha', varias: entregas.length > 1 || (t.ronda ?? 1) > 1 }));
  } else if (t.estado === 'hecha' && t.resultado) {
    ev.push({ t: t.terminada, tipo: 'entrega', resultado: t.resultado, vigente: true });
  }
  if (t.aprobada) ev.push({ t: t.aprobada, tipo: 'nota', texto: 'Aprobaste la entrega.' });
  return ev.sort((a, b) => a.t - b.t);
}

function tarjetaEstado(t, f) {
  if (TERMINALES.has(t.estado) || t.estado === 'pregunta') return null;
  const lineas = [];
  if (f) {
    if (f.hojas.length) lineas.push(`${f.hechas} de ${f.hojas.length} encargos terminados.`);
    for (const x of f.activos) lineas.push(`${nombreAgente(x.agente)}: ${minuscula(estadoCorto(x))}.`);
    if (!f.activos.length && t.estado === 'pendiente') lineas.push(`${nombreAgente(t.agente)}: ${minuscula(estadoCorto(t))}.`);
    if (f.dudas.length) lineas.push('Hay una pregunta esperando tu respuesta.');
  } else lineas.push(`${nombreAgente(t.agente)}: ${minuscula(estadoCorto(t))}.`);
  return el('section', { class: 'estado-actual' }, el('p', { class: 'msg-cabeza' }, el('strong', {}, f ? f.nombre : NOMBRE_ESTADO[t.estado] ?? t.estado), el('span', { class: 'fila-meta' }, 'lleva ', reloj(t.creada))), lineas.map((l) => el('p', {}, l)));
}

function quienHizoQue(t, f) {
  if (!f?.hojas.length) return null;
  return [
    el('h3', {}, TERMINALES.has(t.estado) ? 'Quién hizo qué' : 'Quién hace qué'),
    el(
      'ul',
      { class: 'lista aportes' },
      f.hojas.map((h) =>
        el(
          'li',
          { style: { '--color-area': colorDe(h.agente) } },
          el('button', { type: 'button', class: 'aporte', dataset: { estado: h.estado }, onclick: () => abrirTarea(h.id) }, el('span', { class: 'aporte-cabeza' }, el('strong', {}, nombreAgente(h.agente)), h.estado === 'hecha' ? el('span', { class: 'fila-meta' }, duracion(tiempos(h).trabajo)) : null), el('span', { class: 'aporte-titulo' }, h.titulo), h.estado !== 'hecha' && !h.error ? el('span', { class: 'aporte-resumen', dataset: { vivo: String(h.estado === 'en_curso') } }, estadoCorto(h)) : null, h.estado === 'hecha' && h.resultado ? el('span', { class: 'aporte-resumen' }, resumenCorto(h, 180)) : null, h.error ? el('span', { class: 'aporte-resumen nota-falla' }, String(h.error).split('\n')[0]) : null),
        ),
      ),
    ),
  ];
}

function burbujaAgente(agente, etiqueta, hora, cuerpo, extra = {}) {
  return el(
    'div',
    { class: 'msg', dataset: { de: 'agente', ...(extra.dataset ?? {}) }, style: { '--color-area': colorDe(agente) } },
    el('p', { class: 'msg-cabeza' }, el('span', { class: 'avatar-mini', 'aria-hidden': 'true' }, nombreAgente(agente).slice(0, 1)), el('strong', {}, etiqueta), hora ? el('time', {}, formatoHora.format(hora)) : null),
    cuerpo,
  );
}

/** Las preguntas que esperan tu respuesta en esta petición (de quien sea del equipo). */
function preguntasAbiertas(t, f) {
  const lista = [];
  if (t.estado === 'pregunta') lista.push(t);
  for (const d of f?.dudas ?? []) if (d.id !== t.id) lista.push(d);
  return lista;
}

// Una sola caja al pie de la conversación: si alguien te preguntó, le respondes;
// si ya entregaron, le escribes al responsable (cambios o lo que siga).
function compositor(t, f, abiertas) {
  if (t.archivada) return el('p', { class: 'nota-hilo' }, 'Esta petición está en el archivo: solo lectura.');
  const raiz = esRaiz(t);
  if (abiertas.length) {
    const p = abiertas[0];
    return el(
      'div',
      { class: 'compositor' },
      el('p', { class: 'compositor-para' }, `Respóndele a ${nombreAgente(p.agente)}`, abiertas.length > 1 ? el('span', { class: 'fila-meta' }, ` · ${abiertas.length - 1} ${abiertas.length === 2 ? 'pregunta más' : 'preguntas más'} después`) : null),
      cajaEnvio(`r:${p.id}`, p.pregunta?.opciones?.length ? 'O escribe otra respuesta…' : 'Escribe tu respuesta…', `Respuesta para ${nombreAgente(p.agente)}`, () => responderPregunta(p)),
    );
  }
  if (!(raiz && t.estado === 'hecha')) return null;
  const pendiente = t.revision === 'pendiente';
  return el(
    'div',
    { class: 'compositor' },
    el(
      'div',
      { class: 'compositor-acciones' },
      pendiente ? el('button', { type: 'button', class: 'boton-principal boton-chico', onclick: () => intentar(enviar(`/api/tareas/${t.id}/aprobar`), 'Listo, quedó aprobada') }, 'Me sirve, aprobar') : el('span', { class: 'fila-meta' }, t.revision === 'ensayo' ? 'Ensayo: no hace falta aprobarlo.' : 'Aprobada.'),
      el('button', { type: 'button', class: 'boton boton-chico', onclick: () => copiar(partirEntrega(t.resultado).mensaje) }, 'Copiar'),
    ),
    cajaEnvio(`c:${t.id}`, `Escríbele a ${nombreAgente(t.agente)}: pide un cambio o sigue la conversación…`, `Mensaje para ${nombreAgente(t.agente)}`, () => pedirCambios(t)),
  );
}

function vistaRespuesta(t, f) {
  const raiz = esRaiz(t);
  // Solo los archivos de la ronda vigente: los de rondas anteriores ya fueron reemplazados.
  const archivos = [...new Set([...(raiz && (t.ronda ?? 1) > 1 ? [] : t.archivos ?? []), ...deEstaRonda(t, arbol(t)).flatMap((h) => h.archivos ?? [])])];
  const abiertas = preguntasAbiertas(t, f);
  return [
    el(
      'div',
      { class: 'conversacion' },
      hilo(t).map((e) => {
        if (e.tipo === 'msg') return mensaje(e);
        if (e.tipo === 'nota') return el('p', { class: 'nota-hilo' }, `${formatoHora.format(e.t)}  ${e.texto}`);
        const etiqueta = `${nombreAgente(t.agente)}${e.varias ? `, ronda ${e.ronda}` : ''}`;
        const clave = `${t.id}:${e.ronda ?? 1}:${e.t}`;
        const titulo = `${t.folio} · respuesta de ${etiqueta}`;
        if (!e.vigente) return desplegable(`vieja:${clave}`, { class: 'entrega-vieja' }, el('summary', {}, `Respuesta anterior de ${etiqueta} (${formatoHora.format(e.t)})`), el('div', { class: 'msg', dataset: { de: 'agente' } }, bloqueEntrega(e.resultado, [], `vieja:${clave}`, titulo)));
        return burbujaAgente(t.agente, etiqueta, e.t, [
          raiz && f?.fallidas ? el('p', { class: 'nota-falla' }, `Ojo: ${f.fallidas} ${f.fallidas === 1 ? 'parte no se completó' : 'partes no se completaron'}.`) : null,
          t.tipo === 'cadena' ? el('div', { class: 'msg-cuerpo' }, md(textoLimpio(e.resultado))) : bloqueEntrega(e.resultado, archivos, clave, titulo),
        ]);
      }),
      // Lo que te preguntan ahora, como un mensaje más, con las respuestas posibles para tocar.
      abiertas.map((p) =>
        burbujaAgente(p.agente, nombreAgente(p.agente), p.pregunta?.t, [el('div', { class: 'msg-cuerpo' }, md(textoLimpio(p.pregunta?.texto ?? ''))), opcionesPregunta(p)], { dataset: { pregunta: 'si' } }),
      ),
      t.error && ['fallida', 'cancelada'].includes(t.estado)
        ? el('section', { class: 'atencion', dataset: { tipo: 'falla' } }, el('p', { class: 'atencion-cabeza' }, el('strong', {}, t.estado === 'fallida' ? 'No se pudo terminar' : 'Cancelada')), el('p', {}, textoLimpio(t.error)), t.tipo !== 'cadena' && !t.archivada ? el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'boton', onclick: () => accionTarea(t.id, 'reintentar') }, 'Reintentar')) : null)
        : null,
      abiertas.length ? null : tarjetaEstado(t, f),
    ),
    quienHizoQue(t, f),
    compositor(t, f, abiertas),
  ];
}

// Medición de una petición: la calcula el servidor con todo el árbol de encargos.
async function cargarMedicion(t) {
  const previa = estado.mediciones.get(t.id);
  if (previa?.cargando) return;
  estado.mediciones.set(t.id, { ...(previa ?? {}), cargando: true });
  try {
    const r = await fetch(`/api/tareas/${encodeURIComponent(t.id)}/medicion`, { credentials: 'same-origin' });
    if (!r.ok) throw new Error();
    estado.mediciones.set(t.id, { datos: await r.json(), terminada: t.terminada, cargada: Date.now() });
  } catch {
    estado.mediciones.set(t.id, { ...(previa ?? {}), cargando: false, cargada: Date.now() });
  }
  pedirRender();
}

const seg = (s) => duracion((s ?? 0) * 1000);
const miles = (n) => Number(n ?? 0).toLocaleString('es-CO');
const modeloCorto = (m) => (m ? String(m).replace(/^claude-/, '').replace(/-\d{8}$/, '') : '—');

function vistaMedicion(t) {
  const terminal = TERMINALES.has(t.estado);
  const guardada = estado.mediciones.get(t.id);
  const vieja = !guardada?.datos || guardada.terminada !== t.terminada || (!terminal && Date.now() - (guardada.cargada ?? 0) > 5000);
  if (vieja && !t.archivada) cargarMedicion(t);
  const m = guardada?.datos;
  if (!m || !m.sesiones) return null;
  const herramientas = (h) =>
    Object.entries(h)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k, v]) => `${k} ${v}`)
      .join(', ') || '—';
  return [
    el('h3', {}, el('span', {}, t.ensayo ? 'Medición del ensayo' : 'Medición'), terminal ? null : el('span', { class: 'cuenta' }, 'en curso')),
    el(
      'dl',
      { class: 'metricas' },
      el('div', { title: 'Sesiones de quien coordina y de los directores que repartieron el trabajo' }, el('dt', {}, 'Repartir'), el('dd', {}, seg(m.reparto_seg))),
      el('div', { title: 'Trabajo de los especialistas, sumado' }, el('dt', {}, 'Especialistas'), el('dd', {}, seg(m.especialistas_seg))),
      el('div', { title: 'Sesiones que unieron las entregas' }, el('dt', {}, 'Consolidar'), el('dd', {}, seg(m.consolidacion_seg))),
      el('div', { title: 'Lo que esperaron a que respondieras sus preguntas' }, el('dt', {}, 'Tu respuesta'), el('dd', {}, seg(m.espera_respuesta_seg))),
    ),
    el(
      'p',
      { class: 'fila-meta medicion-volumen' },
      `${m.encargos} ${m.encargos === 1 ? 'encargo' : 'encargos'}, ${m.sesiones} ${m.sesiones === 1 ? 'sesión' : 'sesiones'}, ${m.turnos} turnos. ${miles(m.tokens.salida)} tokens escritos y ${miles(m.tokens.entrada + m.tokens.cache_leida + m.tokens.cache_creada)} leídos. ≈ US$ ${m.costo_usd.toFixed(2)} (no se cobra con tu plan). ${m.preguntas} ${m.preguntas === 1 ? 'pregunta' : 'preguntas'}, ${m.devoluciones} ${m.devoluciones === 1 ? 'devolución' : 'devoluciones'}. Fila, arranques y traspasos: ${seg(m.otros_seg)}.`,
    ),
    el(
      'table',
      { class: 'informe medicion-agentes' },
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Agente'), el('th', { scope: 'col' }, 'Modelo'), el('th', { scope: 'col' }, 'Trabajo'), el('th', { scope: 'col' }, 'Turnos'), el('th', { scope: 'col', title: 'Tokens que escribió el modelo' }, 'Tokens'))),
      el(
        'tbody',
        {},
        m.agentes.map((a) =>
          el('tr', { title: `Lo que más usó: ${herramientas(a.herramientas)}` }, el('th', { scope: 'row', style: { '--color-area': colorDe(a.agente) } }, a.nombre), el('td', {}, modeloCorto(a.modelo)), el('td', {}, seg(a.trabajo_seg)), el('td', {}, String(a.turnos)), el('td', {}, miles(a.tokens_salida))),
        ),
      ),
    ),
    t.carpeta_ensayo ? el('p', { class: 'fila-meta' }, `Entregas y medición: ${textoLimpio(t.carpeta_ensayo)}. Todos los ensayos, en espacios/ensayos/mediciones.csv.`) : null,
  ];
}

function vistaProceso(t, f) {
  const terminal = TERMINALES.has(t.estado);
  const raiz = esRaiz(t);
  const deps = (t.depende_de ?? []).map((id) => estado.tareas.get(id)).filter(Boolean);
  const fila = t.estado === 'pendiente' ? colaDe(t.agente) : [];
  const lugar = fila.findIndex((x) => x.id === t.id);
  const tm = tiempos(t);
  return [
    f?.etapa ? barraEtapas(f) : null,
    el(
      'dl',
      { class: 'metricas' },
      el('div', {}, el('dt', {}, 'En fila'), el('dd', {}, t.primera_iniciada || terminal ? duracion(tm.fila) : reloj(t.creada))),
      el('div', {}, el('dt', {}, raiz && (t.hijas ?? []).length ? 'Trabajo propio' : 'Trabajo'), el('dd', {}, t.estado === 'en_curso' ? reloj(Date.now() - tm.trabajo) : duracion(tm.trabajo))),
      el('div', {}, el('dt', {}, 'Total'), el('dd', {}, terminal ? duracion(tm.total) : reloj(t.creada))),
      el(
        'div',
        { title: estado.motor !== 'claude-code' && estado.motor !== 'simulado' ? (t.credito === 'api' ? 'Se cobró a tu llave de la API, si el servicio informa el costo.' : 'Esta IA no informa el costo: cuenta contra tu plan o tu llave.') : t.credito === 'api' ? 'Se cobró a la API key de Claude Code.' : 'Lo que costaría en la API. Con tu plan de claude.ai no se cobra: cuenta contra los límites del plan.' },
        el('dt', {}, t.credito === 'api' ? 'Costo (API)' : 'Uso del plan'),
        el('dd', {}, typeof t.costo_usd === 'number' && t.costo_usd > 0 ? (t.credito === 'api' ? `US$ ${t.costo_usd.toFixed(2)}` : `≈ US$ ${t.costo_usd.toFixed(2)}`) : '—'),
      ),
    ),
    raiz && t.tipo !== 'cadena' ? vistaMedicion(t) : null,
    (t.hijas ?? []).length ? [el('h3', {}, t.tipo === 'cadena' ? 'Pasos' : 'Encargos'), arbolEncargos(t)] : null,
    t.plan ? [el('h3', {}, 'Cómo lo repartió'), el('div', { class: 'entrega' }, md(textoLimpio(t.plan)))] : null,
    el('h3', {}, 'Datos'),
    el(
      'dl',
      { class: 'datos' },
      t.tipo === 'cadena'
        ? [el('dt', {}, 'Participan'), el('dd', {}, (t.participantes ?? []).map(nombreAgente).join(' → '))]
        : [el('dt', {}, 'Responsable'), el('dd', {}, el('button', { type: 'button', class: 'enlace', onclick: () => seleccionarAgente(t.agente) }, `${nombreAgente(t.agente)}, ${estado.agentes.get(t.agente)?.rol ?? ''}`))],
      el('dt', {}, 'Recibida'),
      el('dd', {}, `${formatoHora.format(t.creada)}, ${hace(t.creada)}`),
      lugar >= 0 ? [el('dt', {}, 'Fila'), el('dd', {}, estadoCorto(t))] : null,
      t.documento ? [el('dt', {}, 'Documento'), el('dd', {}, textoLimpio(t.documento))] : null,
      deps.length ? [el('dt', {}, 'Depende de'), el('dd', {}, deps.map((d, i) => [i ? ', ' : '', el('button', { type: 'button', class: 'enlace', onclick: () => abrirTarea(d.id) }, `${d.folio} ${d.titulo}`)]))] : null,
    ),
    el(
      'div',
      { class: 'acciones' },
      !terminal ? selectorPrioridad(t.prioridad, (v) => intentar(enviar(`/api/tareas/${t.id}/prioridad`, { prioridad: v }), 'Prioridad cambiada')) : null,
      lugar > 0 ? el('button', { type: 'button', class: 'boton', onclick: () => mover(t.id, 'arriba') }, 'Subir en la fila') : null,
      lugar >= 0 && lugar < fila.length - 1 ? el('button', { type: 'button', class: 'boton', onclick: () => mover(t.id, 'abajo') }, 'Bajar en la fila') : null,
      t.estado === 'pendiente' && ['peticion', 'subtarea'].includes(t.tipo) ? el('button', { type: 'button', class: 'boton', onclick: () => ((estado.edicion = { id: t.id, titulo: t.titulo, instrucciones: t.instrucciones, agente: t.agente }), pedirRender()) }, 'Editar') : null,
      !terminal ? el('button', { type: 'button', class: 'boton boton-peligro', onclick: () => accionTarea(t.id, 'cancelar') }, raiz ? 'Cancelar petición' : 'Cancelar encargo') : null,
      ['fallida', 'cancelada'].includes(t.estado) && t.tipo !== 'cadena' && !t.archivada ? el('button', { type: 'button', class: 'boton', onclick: () => accionTarea(t.id, 'reintentar') }, 'Reintentar') : null,
      raiz && terminal && !t.archivada && !(t.estado === 'hecha' && t.revision === 'pendiente') ? el('button', { type: 'button', class: 'boton', title: 'La saca del tablero y la guarda en el historial', onclick: () => intentar(enviar(`/api/tareas/${t.id}/archivar`), `${t.folio} archivada. Está en Actividad, Historial.`) }, 'Archivar') : null,
      raiz && terminal
        ? estado.confirmarEliminar === t.id
          ? el('button', { type: 'button', class: 'boton boton-peligro', onclick: () => ((estado.confirmarEliminar = null), intentar(enviar(`/api/tareas/${t.id}/eliminar`), `${t.folio} eliminada`)) }, 'Sí, eliminar para siempre')
          : el('button', { type: 'button', class: 'boton boton-peligro', onclick: () => ((estado.confirmarEliminar = t.id), pedirRender()) }, 'Eliminar')
        : null,
    ),
    raiz && terminal && estado.confirmarEliminar === t.id ? el('p', { class: 'vacio' }, 'Se borra la petición con sus encargos y su registro. Los archivos que escribieron los agentes no se tocan.') : null,
    raiz && !terminal ? el('p', { class: 'vacio' }, 'Para eliminarla, primero cancélala.') : null,
    t.estado === 'en_curso' ? el('p', { class: 'vacio' }, 'Para editarla, primero detén al agente desde su ficha: la tarea vuelve a la fila y ahí se puede cambiar.') : null,
    estado.edicion?.id === t.id && t.estado === 'pendiente' ? formularioEdicion(t) : null,
  ];
}

function formularioEdicion(t) {
  const e = estado.edicion;
  return el(
    'form',
    {
      class: 'formulario revision',
      onsubmit: async (ev) => {
        ev.preventDefault();
        if (await intentar(enviar(`/api/tareas/${t.id}/editar`, { titulo: e.titulo, instrucciones: e.instrucciones, agente: e.agente }), `${t.folio} actualizada`)) {
          estado.edicion = null;
          pedirRender();
        }
      },
    },
    campo('Título', el('input', { type: 'text', maxlength: '140', value: e.titulo, oninput: (ev) => (e.titulo = ev.target.value) })),
    campo('Instrucciones', el('textarea', { rows: '5', maxlength: '20000', oninput: (ev) => (e.instrucciones = ev.target.value) }, e.instrucciones)),
    campo('Responsable', el('select', { onchange: (ev) => (e.agente = ev.target.value) }, agentesIa().map((a) => el('option', { value: a.id, selected: a.id === e.agente ? true : null }, `${a.nombre}, ${rolCorto(a)}`)))),
    el('div', { class: 'acciones' }, el('button', { type: 'submit', class: 'boton-principal' }, 'Guardar cambios'), el('button', { type: 'button', class: 'boton', onclick: () => ((estado.edicion = null), pedirRender()) }, 'Descartar')),
  );
}

const RUIDO = /^(Creada\.|Sesión )/;

function vistaTarea() {
  const resumen = estado.tareas.get(estado.tareaAbierta);
  if (!resumen) {
    estado.tareaAbierta = null;
    return vistaTablero();
  }
  const t = estado.detalleCompleto?.id === resumen.id ? { ...estado.detalleCompleto, ...resumen, actividad: estado.detalleCompleto.actividad } : resumen;
  const raiz = esRaiz(t);
  const f = raiz ? fase(t) : null;
  const padre = t.padre ? estado.tareas.get(t.padre) : null;
  const terminal = TERMINALES.has(t.estado);
  const vistas = [
    ['respuesta', raiz ? 'Respuesta' : 'Resultado'],
    ['proceso', 'Proceso'],
    ['registro', 'Paso a paso'],
  ];
  const pasos = (t.actividad ?? []).filter((a) => !RUIDO.test(a.texto));
  return el(
    'article',
    { class: 'detalle' },
    el('button', { type: 'button', class: 'enlace', onclick: () => (padre ? abrirTarea(raizDe(t).id) : cerrarTarea()) }, padre ? `Volver a ${raizDe(t).folio}` : 'Volver al tablero'),
    el('p', { class: 'sobre-titulo' }, el('span', { class: 'folio' }, t.folio), t.tipo === 'consolidacion' ? `Respuesta final de ${nombreAgente(t.agente)}` : `${NOMBRE_TIPO[t.tipo] ?? t.tipo} para ${t.tipo === 'cadena' ? (t.participantes ?? []).map(nombreAgente).join(' → ') : nombreAgente(t.agente)}`),
    el('h2', {}, t.titulo),
    el(
      'p',
      { class: 'chips' },
      el('span', { class: 'chip', dataset: f ? { fase: f.clave } : { estado: t.estado } }, f ? f.nombre : NOMBRE_ESTADO[t.estado] ?? t.estado),
      t.prioridad !== 'normal' && !terminal ? el('span', { class: 'chip', dataset: { prioridad: t.prioridad } }, NOMBRE_PRIORIDAD[t.prioridad]) : null,
      (t.ronda ?? 1) > 1 ? el('span', { class: 'chip' }, `Ronda ${t.ronda}`) : null,
      t.ensayo ? el('span', { class: 'chip', dataset: { ensayo: 'si' }, title: 'Trabajan de verdad pero no producen, no publican ni cambian archivos' }, 'Ensayo') : null,
      t.devoluciones?.length ? el('span', { class: 'chip', dataset: { fase: 'pregunta' } }, terminal ? 'Corregido tras devolución' : 'Devuelto para corregir') : null,
    ),
    el('div', { class: 'subvistas', role: 'group', 'aria-label': 'Qué ver' }, vistas.map(([clave, nombre]) => el('button', { type: 'button', 'aria-pressed': String(estado.subvista === clave), onclick: () => ((estado.subvista = clave), pedirRender()) }, nombre))),
    estado.subvista === 'proceso' ? vistaProceso(t, f) : estado.subvista === 'registro' ? (pasos.length ? registro([...pasos].reverse()) : el('p', { class: 'vacio' }, 'Todavía no hay pasos.')) : vistaRespuesta(t, f),
  );
}

// ------------------------------------------------------------------ agente

function colaDe(agenteId) {
  const rango = { urgente: 0, normal: 1, baja: 2 };
  return [...estado.tareas.values()].filter((t) => t.agente === agenteId && t.estado === 'pendiente').sort((a, b) => rango[a.prioridad] - rango[b.prioridad] || a.orden - b.orden);
}

const ESTADO_AGENTE = { libre: 'Libre', trabajando: 'Trabajando', esperando: 'Esperando a su equipo', consulta: 'Esperando tu respuesta', descanso: 'En descanso por orden tuya' };

function vistaAgente() {
  const a = estado.agentes.get(estado.agenteSeleccionado);
  if (!a)
    return el(
      'div',
      { class: 'grupo' },
      el('h2', {}, 'Elige un agente'),
      el('p', { class: 'vacio' }, 'Haz clic en alguien de la oficina para ver qué está haciendo, su fila de tareas y para encargarle algo directamente.'),
      el('p', { class: 'campo-ayuda' }, `Para sumar, editar o retirar ${v('agentes')}, abre Configuración en la barra de arriba.`),
      el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'boton', onclick: () => abrirConfiguracion('equipo') }, `Configurar ${v('equipo')}`)),
    );
  const area = estado.areas.get(a.area);
  const actual = a.tarea ? estado.tareas.get(a.tarea) : null;
  const fila = colaDe(a.id);
  const suyas = [...estado.tareas.values()].filter((t) => t.agente === a.id && !t.archivada);
  const dudas = suyas.filter((t) => t.estado === 'pregunta');
  const esperando = suyas.filter((t) => t.estado === 'esperando' && t.tipo !== 'cadena');
  const hechas = suyas.filter((t) => TERMINALES.has(t.estado)).sort((x, y) => y.terminada - x.terminada);
  const medianoche = new Date().setHours(0, 0, 0, 0);
  const hoy = hechas.filter((t) => t.estado === 'hecha' && t.terminada >= medianoche);
  const trabajoHoy = suyas.filter((t) => (t.terminada ?? Date.now()) >= medianoche).reduce((s, t) => s + tiempos(t).trabajo, 0);
  const automata = a.tipo === 'automata';
  const programadas = automata ? [...estado.programaciones.values()].filter((p) => p.agente === a.id) : [];
  const lugar = estado.oficina?.lugarDe(a.id);
  const frase = a.estado === 'trabajando' ? textoDetalle(a) ?? 'Trabajando' : a.estado === 'libre' && lugar ? `Libre, ${lugar}` : ESTADO_AGENTE[a.estado] ?? a.estado;

  return el(
    'article',
    { class: 'detalle' },
    el('div', { class: 'ficha-cabeza' }, el('div', { class: 'avatar', style: { '--color-area': area?.color ?? '#888' }, 'aria-hidden': 'true' }, a.nombre.slice(0, 1)), el('div', {}, el('h2', {}, a.nombre), el('p', {}, `${a.rol}, ${area?.nombre ?? a.area}`))),
    el('p', {}, el('span', { class: 'chip', dataset: { estado: a.estado } }, frase, ', ', reloj(a.desde))),
    !automata
      ? el(
          'dl',
          { class: 'metricas' },
          el('div', {}, el('dt', {}, 'En fila'), el('dd', {}, String(fila.length))),
          el('div', {}, el('dt', {}, 'Terminadas hoy'), el('dd', {}, String(hoy.length))),
          el('div', {}, el('dt', {}, 'Trabajo hoy'), el('dd', {}, duracion(trabajoHoy))),
          el('div', {}, el('dt', {}, 'Promedio'), el('dd', {}, hoy.length ? duracion(hoy.reduce((s, t) => s + (t.trabajo_ms ?? 0), 0) / hoy.length) : '—')),
        )
      : null,
    el(
      'div',
      { class: 'acciones' },
      enPausa(a.id)
        ? el('button', { type: 'button', class: 'boton', onclick: () => (estado.pausas.oficina ? ordenar('reanudar') : estado.pausas.areas.includes(a.area) ? ordenar('reanudar', 'area', a.area) : ordenar('reanudar', 'agente', a.id)) }, estado.pausas.oficina ? 'Reanudar la oficina' : estado.pausas.areas.includes(a.area) ? `Reanudar ${area?.nombre}` : `Reanudar a ${a.nombre}`)
        : el('button', { type: 'button', class: 'boton', onclick: () => ordenar('descansar', 'agente', a.id) }, 'Mandar a descansar'),
      a.estado === 'trabajando' && !automata ? el('button', { type: 'button', class: 'boton boton-peligro', onclick: () => ordenar('detener', 'agente', a.id) }, 'Detener lo que hace') : null,
      el('button', { type: 'button', class: 'boton', onclick: () => abrirEditor(a.id) }, 'Editar ficha'),
    ),
    actual ? [el('h3', {}, 'Ahora'), el('ul', { class: 'lista' }, filaTarea(actual))] : null,
    dudas.length ? [el('h3', {}, 'Espera tu respuesta'), el('ul', { class: 'lista' }, dudas.map(tarjetaPregunta))] : null,
    esperando.length ? [el('h3', {}, 'Repartió y espera a su equipo'), el('ul', { class: 'lista' }, esperando.map((t) => filaTarea(t)))] : null,
    automata
      ? [el('h3', {}, 'Tareas programadas que hace'), programadas.length ? el('ul', { class: 'lista' }, programadas.map((p) => filaProgramacionCorta(p))) : el('p', { class: 'vacio' }, 'Ninguna todavía. Créalas en la pestaña Agenda.')]
      : [
          el('h3', {}, 'Su fila'),
          fila.length
            ? el(
                'ol',
                { class: 'lista' },
                fila.map((t, i) =>
                  filaTarea(t, {
                    acciones: el(
                      'span',
                      { class: 'mini-acciones' },
                      el('button', { type: 'button', class: 'mini', 'aria-label': `Subir «${t.titulo}»`, title: 'Subir', disabled: i === 0 ? true : null, onclick: () => mover(t.id, 'arriba') }, '↑'),
                      el('button', { type: 'button', class: 'mini', 'aria-label': `Bajar «${t.titulo}»`, title: 'Bajar', disabled: i === fila.length - 1 ? true : null, onclick: () => mover(t.id, 'abajo') }, '↓'),
                    ),
                  }),
                ),
              )
            : el('p', { class: 'vacio' }, 'No tiene nada esperando.'),
          el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'boton', onclick: () => encargarA(a.id) }, `Encargarle algo a ${a.nombre}`)),
          el('h3', {}, 'Lo último que cerró'),
          hechas.length ? el('ul', { class: 'lista' }, hechas.slice(0, 8).map((t) => filaTarea(t))) : el('p', { class: 'vacio' }, 'Todavía nada.'),
        ],
    el('h3', {}, 'Ficha'),
    a.descripcion ? el('p', { class: 'sutil' }, a.descripcion) : null,
    el('dl', { class: 'datos' }, automata ? [el('dt', {}, 'Tipo'), el('dd', {}, 'Autómata, no usa IA')] : null, a.skill ? [el('dt', {}, 'Skill'), el('dd', {}, a.skill, a.skill_instalada === false ? el('span', { class: 'nota-falla' }, ' No está instalada en este equipo: trabaja solo con su rol e instrucciones.') : null)] : null, !automata ? [el('dt', {}, 'Modelo'), el('dd', {}, a.modelo ? a.modelo.charAt(0).toUpperCase() + a.modelo.slice(1) : `El predeterminado de ${estado.motorNombre ?? 'Claude Code'}`)] : null, a.solo_lectura ? [el('dt', {}, 'Permisos'), el('dd', {}, 'Solo lectura: no cambia archivos')] : null, a.carpetas_extra?.length ? [el('dt', {}, 'También lee'), el('dd', {}, a.carpetas_extra.join(', '))] : null, a.coordinador ? [el('dt', {}, 'Reparte a'), el('dd', {}, a.delega_a.map(nombreAgente).join(', '))] : null, !automata ? [el('dt', {}, 'Carpeta'), el('dd', {}, a.carpeta)] : null),
  );
}

// ------------------------------------------------------------------ recorrido de bienvenida
// La primera vez (y cuando tocas «?»): cinco pasos que señalan cada parte de la pantalla.

const PASOS_RECORRIDO = [
  { donde: '#lienzo', titulo: () => `Esta es tu ${v('oficina')}`, texto: () => `Cada persona es un ${v('agente')}. Quien trabaja muestra una tarjeta con lo que hace; quien está libre, solo su nombre. Haz clic en alguien para ver su ficha.${estado.motor === 'simulado' ? ' Ahora están en modo simulado: practican sin usar IA.' : ''}` },
  { donde: '#peticion', titulo: 'Pídele algo', texto: () => `Escribe lo que necesitas y pulsa Enter. ${nombreAgente(estado.coordinador)} lo reparte con los menos pasos posibles. Puedes adjuntar imágenes o carpetas, y con «Ensayo» lo prueban sin cambiar nada.` },
  { donde: '#pestana-tablero', titulo: 'Sigue el trabajo', texto: () => 'En el Tablero ves todo lo que pediste: quién lo tiene, en qué paso va y si alguien te pregunta algo. Lo que necesita tu respuesta queda arriba.' },
  { donde: '#panel', titulo: 'La respuesta llega aquí', texto: () => 'Cuando terminan, te responden ahí mismo, como en una conversación. Apruebas o pides cambios en el mismo lugar.' },
  { donde: '#configuracion', titulo: 'Configuración', texto: () => `Aquí cambias el nombre ${v('de_la_oficina')}, el tema y ${v('equipo')}: sumas, editas o retiras ${v('agentes')} con su rol, permisos, carpetas y cómo se ven. Los cambios se aplican al momento.` },
];
const recorrido = { paso: null };

function abrirRecorrido() {
  recorrido.paso = 0;
  recorrido.foco = document.activeElement;
  dibujarRecorrido();
}
function cerrarRecorrido() {
  recorrido.paso = null;
  try {
    localStorage.setItem('aw-recorrido', 'visto');
  } catch {}
  $('#recorrido')?.remove();
  recorrido.foco?.focus?.();
}
function dibujarRecorrido() {
  let capa = $('#recorrido');
  if (recorrido.paso === null) return capa?.remove();
  const paso = PASOS_RECORRIDO[recorrido.paso];
  const ultimo = recorrido.paso === PASOS_RECORRIDO.length - 1;
  const objetivo = $(paso.donde);
  const r = objetivo?.getBoundingClientRect();
  if (!capa) {
    capa = el('div', { id: 'recorrido', class: 'recorrido' });
    capa.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') cerrarRecorrido();
      if (e.key === 'ArrowRight') siguientePaso(1);
      if (e.key === 'ArrowLeft') siguientePaso(-1);
    });
    document.body.append(capa);
  }
  const margen = 6;
  const foco = r ? { left: r.left - margen, top: r.top - margen, width: r.width + 2 * margen, height: r.height + 2 * margen } : null;
  // La tarjeta va al lado con más espacio del elemento señalado.
  const ancho = 340;
  let pos = { left: (innerWidth - ancho) / 2, top: innerHeight / 2 - 100 };
  if (foco) {
    const espacios = { abajo: innerHeight - (foco.top + foco.height), arriba: foco.top, izquierda: foco.left, derecha: innerWidth - (foco.left + foco.width) };
    const cabe = { abajo: 260, arriba: 260, derecha: ancho + 28, izquierda: ancho + 28 };
    const lado = ['abajo', 'arriba', 'derecha', 'izquierda'].find((l) => espacios[l] >= cabe[l]) ?? Object.entries(espacios).sort((a, b) => b[1] - a[1])[0][0];
    if (lado === 'abajo') pos = { left: foco.left + foco.width / 2 - ancho / 2, top: foco.top + foco.height + 14 };
    else if (lado === 'arriba') pos = { left: foco.left + foco.width / 2 - ancho / 2, bottom: innerHeight - foco.top + 14 };
    else if (lado === 'izquierda') pos = { left: foco.left - ancho - 14, top: foco.top + 24 };
    else pos = { left: foco.left + foco.width + 14, top: foco.top + 24 };
    if (foco.width > innerWidth * 0.5 && foco.height > innerHeight * 0.5) pos = { left: foco.left + 32, top: foco.top + 80 };
    pos.left = Math.max(12, Math.min(innerWidth - ancho - 12, pos.left));
    if (pos.top !== undefined) pos.top = Math.max(12, Math.min(innerHeight - 260, pos.top));
  }
  capa.replaceChildren(
    foco ? el('div', { class: 'recorrido-foco', style: { left: `${foco.left}px`, top: `${foco.top}px`, width: `${foco.width}px`, height: `${foco.height}px` } }) : el('div', { class: 'recorrido-velo' }),
    el(
      'div',
      { class: 'recorrido-tarjeta', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'recorrido-titulo', style: { left: `${pos.left}px`, ...(pos.bottom !== undefined ? { bottom: `${pos.bottom}px` } : { top: `${pos.top}px` }), width: `${ancho}px` } },
      el('p', { class: 'recorrido-paso' }, `${recorrido.paso + 1} de ${PASOS_RECORRIDO.length}`),
      el('h2', { id: 'recorrido-titulo' }, typeof paso.titulo === 'function' ? paso.titulo() : paso.titulo),
      el('p', {}, paso.texto()),
      el(
        'div',
        { class: 'acciones' },
        el('button', { type: 'button', class: 'boton', onclick: cerrarRecorrido }, ultimo ? 'Cerrar' : 'Saltar'),
        recorrido.paso > 0 ? el('button', { type: 'button', class: 'boton', onclick: () => siguientePaso(-1) }, 'Atrás') : null,
        el('button', { type: 'button', class: 'boton-principal', id: 'recorrido-siguiente', onclick: () => (ultimo ? cerrarRecorrido() : siguientePaso(1)) }, ultimo ? 'Empezar' : 'Siguiente'),
      ),
    ),
  );
  $('#recorrido-siguiente')?.focus();
}
function siguientePaso(delta) {
  const n = recorrido.paso + delta;
  if (n < 0) return;
  if (n >= PASOS_RECORRIDO.length) return cerrarRecorrido();
  recorrido.paso = n;
  dibujarRecorrido();
}
window.addEventListener('resize', () => recorrido.paso !== null && dibujarRecorrido());
function recorridoVisto() {
  try {
    return localStorage.getItem('aw-recorrido') === 'visto';
  } catch {
    return true;
  }
}

// ------------------------------------------------------------------ configuración
// Todo lo que se personaliza vive aquí, fuera de los agentes: los datos de la
// oficina, el tema y el equipo. Se abre desde la barra de arriba, junto a
// Oficina/Texto, y ocupa el panel mientras está abierta. Se guarda en
// equipo/equipo.json y la oficina lo aplica en vivo (las sesiones que ya corren
// siguen como empezaron). Mientras editas la apariencia de alguien o eliges un
// tema, la oficina cambia al momento; si cierras sin guardar, vuelve a como estaba.

const SECCIONES_CONFIG = [
  ['oficina', () => mayuscula(v('oficina'))],
  ['tema', () => 'Tema'],
  ['equipo', () => mayuscula(v('equipo'))],
];
const mayuscula = (t) => t.charAt(0).toUpperCase() + t.slice(1);

async function cargarVistaEquipo() {
  const r = await fetch('/api/equipo', { credentials: 'same-origin' });
  const vista = await r.json().catch(() => ({}));
  if (r.status === 404) {
    pedirReinicio('El servidor que está corriendo es anterior a la configuración.');
    throw new Error('Reinicia la oficina para usar la configuración.');
  }
  if (!r.ok) throw new Error(vista.error ?? `Error ${r.status}`);
  return vista;
}

function editorDeAgente(vista, id) {
  let datos;
  if (id) {
    const a = vista.agentes.find((x) => x.id === id);
    if (!a) throw new Error('Ese agente no está en el archivo del equipo.');
    datos = structuredClone(a);
  } else {
    const area = vista.areas.find((x) => x.tipo === 'departamento') ?? vista.areas[0];
    datos = { nombre: '', rol: '', area: area?.id, descripcion: '', instrucciones: '', modelo: '', plantilla: 'escritura', carpetas_extra: [], apariencia: {}, encargan: vista.coordinadores.filter((c) => !c.todos).map((c) => c.id) };
  }
  return { id, vista, datos, cargando: false, guardando: false, confirmarRetiro: false };
}

/** Abre la configuración en una sección. En «equipo», `agenteId` abre su ficha (null: sumar uno nuevo). */
async function abrirConfiguracion(seccion = 'oficina', agenteId = undefined) {
  if (estado.config && !estado.config.cargando) {
    irASeccion(seccion, agenteId);
    return;
  }
  estado.config = { seccion, cargando: true };
  pedirRender(true);
  try {
    const vista = await cargarVistaEquipo();
    estado.config = { seccion, vista, cargando: false, probando: null, guardandoTema: false, miniaturas: new Map() };
    prepararSeccion(seccion, agenteId);
  } catch (e) {
    avisar(e.message, 'error');
    estado.config = null;
    estado.editor = null;
  }
  pedirRender(true);
}

function prepararSeccion(seccion, agenteId) {
  const cf = estado.config;
  cf.seccion = seccion;
  if (seccion === 'oficina') estado.editor = { id: 'oficina', vista: cf.vista, datos: { ...cf.vista.oficina, ejemplos: [...(cf.vista.oficina.ejemplos ?? []), '', '', ''].slice(0, 3) }, guardando: false };
  else if (seccion === 'equipo' && agenteId !== undefined) estado.editor = editorDeAgente(cf.vista, agenteId);
  else estado.editor = null;
}

/** Quita lo que se estaba probando en la ficha abierta (apariencia, selector de carpetas). */
function dejarFicha() {
  const ed = estado.editor;
  if (ed?.id && ed.id !== 'oficina') estado.oficina?.probarApariencia(ed.id, null);
  if (selector.clave === 'editor') cerrarSelector();
  estado.editor = null;
}

function irASeccion(seccion, agenteId) {
  if (!estado.config?.vista) return;
  dejarFicha();
  try {
    prepararSeccion(seccion, agenteId);
  } catch (e) {
    avisar(e.message, 'error');
    estado.editor = null;
  }
  pedirRender(true);
  requestAnimationFrame(() => $('#vista-config')?.scrollIntoView({ block: 'start' }));
}

function cerrarConfiguracion() {
  if (!estado.config) return;
  dejarFicha();
  if (estado.config.probando) {
    estado.oficina?.probarTema(null);
    aplicarVocabulario(estado.tema);
    ponerModo(estado.modo ?? 'peticion');
  }
  estado.config = null;
  pedirRender(true);
  requestAnimationFrame(() => $('#configuracion')?.focus());
}

/** Vuelve a leer el equipo después de guardar y deja la sección indicada. */
async function refrescarConfig(seccion) {
  const cf = estado.config;
  if (!cf) return;
  try {
    cf.vista = await cargarVistaEquipo();
    cf.miniaturas.clear();
  } catch (e) {
    avisar(e.message, 'error');
  }
  estado.editor = null;
  prepararSeccion(seccion);
  pedirRender(true);
}

// Atajos de antes: abrir una ficha (o los ajustes) lleva a la configuración.
function abrirEditor(id) {
  return id === 'oficina' ? abrirConfiguracion('oficina') : abrirConfiguracion('equipo', id);
}

/** Cancelar en una ficha vuelve a la lista del equipo; en los datos de la oficina, cierra. */
function cerrarEditor() {
  if (!estado.config) {
    dejarFicha();
    pedirRender(true);
    return;
  }
  if (estado.editor?.id === 'oficina') cerrarConfiguracion();
  else irASeccion('equipo');
}

async function guardarEditor() {
  const ed = estado.editor;
  if (!ed || ed.guardando) return;
  ed.guardando = true;
  pedirRender(true);
  const d = ed.datos;
  const ruta = ed.id === 'oficina' ? '/api/equipo/oficina' : '/api/equipo/agentes';
  const cuerpo =
    ed.id === 'oficina'
      ? { nombre: d.nombre, empresa: d.empresa, persona: d.persona, ejemplos: d.ejemplos, tema: estado.config?.vista.oficina.tema ?? d.tema, tope_usd: d.tope_usd, tope_tokens: d.tope_tokens }
      : { id: ed.id, nombre: d.nombre, rol: d.rol, area: d.area, descripcion: d.descripcion, instrucciones: d.instrucciones, modelo: d.modelo, plantilla: d.plantilla, carpetas_extra: d.carpetas_extra, apariencia: d.apariencia, encargan: ed.id ? undefined : d.encargan };
  const r = await intentar(enviar(ruta, cuerpo), ed.id === 'oficina' ? 'Datos guardados.' : ed.id ? `Ficha de ${d.nombre} guardada.` : `${d.nombre} se sumó ${v('a_la_oficina')}.`);
  if (!r) {
    ed.guardando = false;
    pedirRender(true);
    return;
  }
  if (ed.id !== 'oficina') estado.agenteSeleccionado = r.id;
  await refrescarConfig(ed.id === 'oficina' ? 'oficina' : 'equipo');
}

async function retirarDesdeEditor() {
  const ed = estado.editor;
  if (!ed?.id || ed.id === 'oficina') return;
  if (!ed.confirmarRetiro) {
    ed.confirmarRetiro = true;
    pedirRender(true);
    return;
  }
  const nombre = ed.datos.nombre;
  const r = await intentar(enviar(`/api/equipo/agentes/${encodeURIComponent(ed.id)}/retirar`), `${nombre} ya no está en ${v('la_oficina')}.`);
  if (!r) {
    ed.confirmarRetiro = false;
    pedirRender(true);
    return;
  }
  if (estado.agenteSeleccionado === ed.id) estado.agenteSeleccionado = null;
  await refrescarConfig('equipo');
}

// --- tema

function temaPorId(id) {
  return estado.config?.vista.temas?.find((t) => t.id === id)?.tema ?? null;
}

/** Muestra el tema en la oficina sin guardarlo; null vuelve al guardado. */
function probarTema(id) {
  const cf = estado.config;
  if (!cf) return;
  const actual = cf.vista.oficina.tema ?? 'oficina';
  cf.probando = id && id !== actual ? id : null;
  const t = cf.probando ? temaPorId(cf.probando) : null;
  estado.oficina?.probarTema(t);
  aplicarVocabulario(t ?? estado.tema);
  ponerModo(estado.modo ?? 'peticion');
  pedirRender(true);
}

async function guardarTema() {
  const cf = estado.config;
  if (!cf?.probando || cf.guardandoTema) return;
  cf.guardandoTema = true;
  pedirRender(true);
  const o = cf.vista.oficina;
  const nombre = cf.vista.temas.find((t) => t.id === cf.probando)?.nombre ?? cf.probando;
  const r = await intentar(enviar('/api/equipo/oficina', { nombre: o.nombre, empresa: o.empresa, persona: o.persona, ejemplos: o.ejemplos, tema: cf.probando }), `Tema «${nombre}» guardado.`);
  cf.guardandoTema = false;
  if (!r) {
    pedirRender(true);
    return;
  }
  cf.probando = null;
  await refrescarConfig('tema');
}

function miniaturaDe(t) {
  const cf = estado.config;
  let lienzo = cf.miniaturas.get(t.id);
  if (lienzo) return lienzo;
  lienzo = document.createElement('canvas');
  lienzo.className = 'tema-miniatura';
  lienzo.setAttribute('aria-hidden', 'true');
  const datos = estado.oficina?.datosEscena();
  if (datos) {
    try {
      dibujarMiniatura(lienzo, { ...datos, tema: t.tema, temaActual: cf.probando ? temaPorId(cf.probando) : datos.tema });
    } catch (e) {
      console.warn('No se pudo dibujar la miniatura del tema', t.id, e);
    }
  }
  cf.miniaturas.set(t.id, lienzo);
  return lienzo;
}

function seccionTema() {
  const cf = estado.config;
  const temas = cf.vista.temas ?? [];
  const actual = cf.vista.oficina.tema ?? 'oficina';
  const elegido = cf.probando ?? actual;
  const nombreElegido = temas.find((t) => t.id === elegido)?.nombre ?? elegido;
  return el(
    'div',
    { class: 'config-temas' },
    el('p', { class: 'campo-ayuda' }, 'Cada tema cambia el edificio, los muebles, los colores y cómo se llaman las cosas. No toca agentes, permisos ni peticiones. Elige uno para verlo en la oficina antes de guardarlo.'),
    el(
      'div',
      { class: 'temas-lista', role: 'radiogroup', 'aria-label': 'Tema' },
      temas.map((t) =>
        el(
          'label',
          { class: 'tema-tarjeta', dataset: { elegido: String(t.id === elegido) } },
          el('input', { type: 'radio', name: 'tema-config', value: t.id, checked: t.id === elegido ? true : null, onchange: () => probarTema(t.id) }),
          miniaturaDe(t),
          el('span', { class: 'tema-texto' }, el('span', { class: 'tema-nombre' }, el('strong', {}, t.nombre), t.id === actual ? el('span', { class: 'tema-en-uso' }, 'En uso') : null), el('span', { class: 'campo-ayuda' }, t.descripcion)),
        ),
      ),
    ),
    el(
      'div',
      { class: 'acciones config-pie' },
      el('button', { type: 'button', class: 'boton-principal', disabled: elegido === actual || cf.guardandoTema ? true : null, onclick: guardarTema }, cf.guardandoTema ? 'Guardando…' : elegido === actual ? 'Es el tema en uso' : `Usar «${nombreElegido}»`),
      elegido !== actual ? el('button', { type: 'button', class: 'boton', onclick: () => probarTema(null) }, 'Volver al tema en uso') : null,
    ),
  );
}

// --- equipo

function seccionEquipo() {
  if (estado.editor) return formularioAgente();
  const vista = estado.config.vista;
  const nombrePlantilla = (id) => vista.plantillas.find((p) => p.id === id)?.nombre ?? (id === 'personalizada' ? 'Permisos a mano' : 'Permisos de la oficina');
  const grupos = vista.areas.map((ar) => [ar, vista.agentes.filter((a) => a.area === ar.id)]).filter(([, lista]) => lista.length);
  return el(
    'div',
    { class: 'config-equipo' },
    el('div', { class: 'acciones primera' }, el('button', { type: 'button', class: 'boton-principal', onclick: () => irASeccion('equipo', null) }, `Sumar un ${v('agente')}`)),
    el('p', { class: 'campo-ayuda' }, `Se guarda en ${vista.archivo}. Los cambios se aplican al momento; quien está trabajando termina su sesión como empezó.`),
    grupos.map(([ar, lista]) =>
      el(
        'section',
        { class: 'grupo' },
        el('h2', {}, ar.nombre),
        el(
          'ul',
          { class: 'lista' },
          lista.map((a) =>
            el(
              'li',
              { class: 'config-agente' },
              el('span', { class: 'avatar-mini', style: { '--color-area': ar.color ?? '#7A869A' }, 'aria-hidden': 'true' }, a.nombre.slice(0, 1)),
              el('span', { class: 'config-agente-texto' }, el('strong', {}, a.nombre), el('span', { class: 'campo-ayuda' }, a.tipo === 'automata' ? `${a.rol || 'Autómata'}. No usa IA` : `${a.rol || 'Sin rol'}. ${nombrePlantilla(a.plantilla)}`)),
              el('button', { type: 'button', class: 'boton boton-chico', 'aria-label': `Editar a ${a.nombre}`, onclick: () => irASeccion('equipo', a.id) }, 'Editar'),
            ),
          ),
        ),
      ),
    ),
  );
}

function vistaConfiguracion() {
  const cf = estado.config;
  const cabeza = el(
    'div',
    { class: 'config-cabeza' },
    el('h2', { id: 'config-titulo' }, 'Configuración'),
    el('button', { type: 'button', class: 'mini', 'aria-label': 'Cerrar la configuración', title: 'Cerrar (Esc)', onclick: cerrarConfiguracion }, '×'),
  );
  if (cf.cargando) return el('div', { class: 'config' }, cabeza, el('p', { class: 'vacio' }, 'Abriendo la configuración…'));
  const secciones = el(
    'div',
    { class: 'subvistas config-secciones', role: 'group', 'aria-label': 'Qué configurar' },
    SECCIONES_CONFIG.map(([id, nombre]) => el('button', { type: 'button', 'aria-pressed': String(cf.seccion === id), onclick: () => cf.seccion !== id && irASeccion(id) }, nombre())),
  );
  const cuerpo = cf.seccion === 'oficina' ? formularioOficina() : cf.seccion === 'tema' ? seccionTema() : seccionEquipo();
  return el('div', { class: 'config', role: 'region', 'aria-labelledby': 'config-titulo' }, cabeza, secciones, cuerpo);
}

function formularioAgente() {
  const ed = estado.editor;
  if (ed.cargando) return el('div', { class: 'grupo' }, el('p', { class: 'vacio' }, 'Abriendo la ficha…'));
  if (ed.id === 'oficina') return formularioOficina();
  const { vista, datos: d } = ed;
  const automata = d.tipo === 'automata';
  const set = (k) => (e) => (d[k] = e.target.value);
  const ap = (d.apariencia ??= {});
  const probar = () => ed.id && estado.oficina?.probarApariencia(ed.id, { ...ap });
  const setAp = (k) => (e) => {
    if (e.target.value) ap[k] = e.target.value;
    else delete ap[k];
    probar();
  };
  const opcion = (valor, texto, actual) => el('option', { value: valor, selected: valor === (actual ?? '') ? true : null }, texto);
  const plantillas = [...vista.plantillas, ...(d.plantilla === 'personalizada' ? [{ id: 'personalizada', nombre: 'Personalizada', descripcion: 'Su lista de herramientas se hizo a mano en el archivo del equipo; desde aquí no se cambia.' }] : []), ...(d.plantilla === 'predeterminada' ? [{ id: 'predeterminada', nombre: 'Las de la oficina', descripcion: 'Usa las herramientas que el archivo del equipo da por defecto.' }] : [])];
  const color = (k, texto, porDefecto) =>
    el('label', { class: 'muestra' }, el('input', { type: 'color', value: ap[k] ?? porDefecto, oninput: (e) => ((ap[k] = e.target.value), probar()) }), el('span', {}, texto));

  return el(
    'form',
    {
      class: 'formulario editor-agente',
      onsubmit: (e) => {
        e.preventDefault();
        guardarEditor();
      },
    },
    el('button', { type: 'button', class: 'enlace volver', onclick: cerrarEditor }, `Volver a ${v('equipo')}`),
    el('h2', {}, ed.id ? `Ficha de ${estado.agentes.get(ed.id)?.nombre ?? d.nombre}` : `Sumar un ${v('agente')}`),
    el('p', { class: 'campo-ayuda' }, `Se guarda en ${vista.archivo} y ${v('la_oficina')} lo aplica al momento. Si está trabajando, termina su sesión como empezó.`),
    campo('Nombre', el('input', { type: 'text', value: d.nombre ?? '', maxlength: '40', required: true, oninput: set('nombre') })),
    campo('Rol', el('input', { type: 'text', value: d.rol ?? '', maxlength: '60', placeholder: 'Por ejemplo: Redactora', oninput: set('rol') })),
    campo('Área', el('select', { onchange: set('area'), disabled: d.coordinador ? true : null }, vista.areas.map((a) => opcion(a.id, a.nombre, d.area)))),
    campo('Qué hace', el('textarea', { rows: '2', maxlength: '400', oninput: set('descripcion') }, d.descripcion ?? ''), 'Una o dos frases. Quien reparte el trabajo lo usa para saber a quién encargarle qué.'),
    automata
      ? el('p', { class: 'campo-ayuda' }, 'Es un autómata: no usa IA, así que no tiene instrucciones, modelo ni permisos.')
      : [
          campo('Instrucciones', el('textarea', { rows: '5', maxlength: '6000', oninput: set('instrucciones') }, d.instrucciones ?? ''), 'Cómo trabaja: qué revisar, qué entregar, qué no hacer.'),
          vista.modelos
            ? campo('Modelo', el('select', { onchange: set('modelo') }, vista.modelos.map((m) => opcion(m, m ? m.charAt(0).toUpperCase() + m.slice(1) : `El predeterminado de ${vista.motor?.nombre ?? 'Claude Code'}`, d.modelo))))
            : campo('Modelo', el('input', { type: 'text', value: d.modelo ?? '', maxlength: '80', spellcheck: 'false', placeholder: vista.motor?.modelo ? `El de la oficina: ${vista.motor.modelo}` : `El predeterminado de ${vista.motor?.nombre ?? 'la IA'}`, oninput: set('modelo') }), `Vacío usa el de la oficina. Escribe el nombre exacto de un modelo de ${vista.motor?.nombre ?? 'tu IA'}.`),
          el(
            'fieldset',
            { class: 'plantillas' },
            el('legend', {}, 'Permisos'),
            plantillas.map((p) =>
              el(
                'label',
                { class: 'plantilla' },
                el('input', { type: 'radio', name: 'plantilla', value: p.id, checked: d.plantilla === p.id ? true : null, onchange: () => ((d.plantilla = p.id), pedirRender(true)) }),
                el('span', {}, el('strong', {}, p.nombre), el('span', { class: 'campo-ayuda' }, p.descripcion)),
              ),
            ),
          ),
          el(
            'fieldset',
            { class: 'carpetas-editor' },
            el('legend', {}, 'Carpetas adicionales'),
            d.carpetas_extra.length
              ? el(
                  'ul',
                  { class: 'lista' },
                  d.carpetas_extra.map((c, i) =>
                    el(
                      'li',
                      { class: 'carpeta-fila' },
                      el('span', { class: 'carpeta-ruta', title: c.ruta }, c.ruta),
                      el('label', { class: 'interruptor-chico' }, el('input', { type: 'checkbox', checked: c.escritura ? true : null, onchange: (e) => (c.escritura = e.target.checked) }), 'Puede escribir'),
                      el('button', { type: 'button', class: 'mini', 'aria-label': `Quitar ${c.ruta}`, onclick: () => (d.carpetas_extra.splice(i, 1), pedirRender(true)) }, '×'),
                    ),
                  ),
                )
              : el('p', { class: 'campo-ayuda' }, 'Solo su carpeta de trabajo. Agrega otras para que pueda leerlas (y, si marcas, escribir en ellas).'),
            el(
              'button',
              {
                type: 'button',
                class: 'boton boton-chico',
                onclick: () => {
                  selector.alElegir = (ruta) => {
                    const corta = ruta.replace(/^\/(Users|home)\/[^/]+/, '~');
                    if (!d.carpetas_extra.some((c) => c.ruta === corta)) d.carpetas_extra.push({ ruta: corta, escritura: false });
                    pedirRender(true);
                  };
                  abrirSelectorCarpetas('editor');
                },
              },
              'Agregar carpeta…',
            ),
          ),
        ],
    !ed.id && vista.coordinadores.some((c) => !c.todos)
      ? el(
          'fieldset',
          { class: 'plantillas' },
          el('legend', {}, 'Quién le encarga trabajo'),
          vista.coordinadores.map((c) =>
            el(
              'label',
              { class: 'plantilla' },
              el('input', { type: 'checkbox', checked: c.todos || d.encargan.includes(c.id) ? true : null, disabled: c.todos ? true : null, onchange: (e) => (d.encargan = e.target.checked ? [...d.encargan, c.id] : d.encargan.filter((x) => x !== c.id)) }),
              el('span', {}, c.nombre, c.todos ? el('span', { class: 'campo-ayuda' }, ' (reparte a todos)') : null),
            ),
          ),
        )
      : null,
    el(
      'fieldset',
      { class: 'apariencia' },
      el('legend', {}, ed.id ? 'Apariencia (mírala cambiar en la oficina)' : 'Apariencia'),
      el(
        'div',
        { class: 'apariencia-selects' },
        campo('Peinado', el('select', { onchange: setAp('peinado') }, opcion('', 'Al azar', ap.peinado), vista.peinados.map((x) => opcion(x, x.charAt(0).toUpperCase() + x.slice(1), ap.peinado)))),
        campo('Ropa', el('select', { onchange: setAp('prenda') }, opcion('', 'Al azar', ap.prenda), vista.prendas.map((x) => opcion(x, x === 'sueter' ? 'Suéter' : x.charAt(0).toUpperCase() + x.slice(1), ap.prenda)))),
        campo('Accesorio', el('select', { onchange: setAp('accesorio') }, opcion('', 'Al azar', ap.accesorio), vista.accesorios.map((x) => opcion(x, x === 'audifonos' ? 'Audífonos' : x.charAt(0).toUpperCase() + x.slice(1), ap.accesorio)))),
      ),
      el('div', { class: 'apariencia-colores' }, color('piel', 'Piel', '#E0AC83'), color('pelo', 'Pelo', '#2B2420'), color('ropa', 'Ropa', '#56657F'), color('pantalon', 'Pantalón', '#3A4250')),
    ),
    el(
      'div',
      { class: 'acciones' },
      el('button', { type: 'submit', class: 'boton-principal', disabled: ed.guardando ? true : null }, ed.guardando ? 'Guardando…' : ed.id ? 'Guardar cambios' : 'Sumar a la oficina'),
      el('button', { type: 'button', class: 'boton', onclick: cerrarEditor }, 'Cancelar'),
      ed.id && !d.coordinador ? el('button', { type: 'button', class: 'boton boton-peligro', onclick: retirarDesdeEditor }, ed.confirmarRetiro ? `Sí, retirar a ${d.nombre}` : `Retirar ${v('de_la_oficina')}`) : null,
    ),
    ed.confirmarRetiro ? el('p', { class: 'campo-ayuda' }, 'Sale del archivo del equipo y de la oficina. Sus entregas y archivos se quedan. Queda una copia del equipo anterior en equipo/versiones/.') : null,
  );
}

function formularioOficina() {
  const { vista, datos: d } = estado.editor;
  const set = (k) => (e) => (d[k] = e.target.value);
  return el(
    'form',
    {
      class: 'formulario',
      onsubmit: (e) => {
        e.preventDefault();
        guardarEditor();
      },
    },
    el('p', { class: 'campo-ayuda' }, `Cómo se llama ${v('la_oficina')}, quién la usa y los ejemplos que salen bajo la caja de ${v('peticiones')}. Se guarda en ${vista.archivo}.`),
    campo('Nombre', el('input', { type: 'text', value: d.nombre ?? '', maxlength: '60', required: true, oninput: set('nombre') })),
    campo('Empresa o proyecto', el('input', { type: 'text', value: d.empresa ?? '', maxlength: '60', oninput: set('empresa') }), 'Opcional. Sale debajo del nombre.'),
    campo('Tu nombre', el('input', { type: 'text', value: d.persona ?? '', maxlength: '40', placeholder: 'quien usa la oficina', oninput: set('persona') }), 'Así te llaman los agentes en sus preguntas y entregas.'),
    el(
      'fieldset',
      { class: 'campo campo-grupo' },
      el('legend', { class: 'campo-etiqueta' }, `Ejemplos de ${v('peticiones')}`),
      d.ejemplos.map((x, i) => el('input', { type: 'text', value: x, maxlength: '80', placeholder: `Ejemplo ${i + 1}`, 'aria-label': `Ejemplo ${i + 1}`, oninput: (e) => (d.ejemplos[i] = e.target.value) })),
      el('span', { class: 'campo-ayuda' }, `Hasta tres. Salen como botones bajo la caja de ${v('peticiones')}; los vacíos no se muestran.`),
    ),
    el(
      'fieldset',
      { class: 'campo campo-grupo' },
      el('legend', { class: 'campo-etiqueta' }, 'Tope de gasto diario con llave de API'),
      el('label', { class: 'tope-fila' }, el('span', {}, 'US$ por día'), el('input', { type: 'text', inputmode: 'decimal', value: String(d.tope_usd ?? ''), placeholder: 'Sin tope', oninput: set('tope_usd') })),
      el('label', { class: 'tope-fila' }, el('span', {}, 'Tokens por día'), el('input', { type: 'text', inputmode: 'numeric', value: d.tope_tokens === '' || d.tope_tokens == null ? '' : Number(d.tope_tokens).toLocaleString('es'), placeholder: 'Sin tope', oninput: set('tope_tokens') })),
      el('span', { class: 'campo-ayuda' }, 'Los tokens cuentan cuando la IA no informa el costo. Solo cuenta lo que se cobra a una llave de API, no tu plan de Claude o ChatGPT. Al llegar, lo que está trabajando termina y lo nuevo espera a mañana. Vacío: sin tope.'),
    ),
    el('div', { class: 'acciones config-pie' }, el('button', { type: 'submit', class: 'boton-principal', disabled: estado.editor.guardando ? true : null }, estado.editor.guardando ? 'Guardando…' : 'Guardar'), el('button', { type: 'button', class: 'boton', onclick: cerrarEditor }, 'Cerrar sin guardar')),
  );
}

// ------------------------------------------------------------------ agenda

const MODOS_FRECUENCIA = [
  ['minutos', 'Cada cierto número de minutos'],
  ['hora', 'Cada hora'],
  ['diario', 'Todos los días'],
  ['laborales', 'De lunes a viernes'],
  ['semana', 'Ciertos días de la semana'],
  ['mes', 'Una vez al mes'],
  ['cron', 'Avanzado (cron)'],
];
const DIAS = [
  [1, 'Lu'],
  [2, 'Ma'],
  [3, 'Mi'],
  [4, 'Ju'],
  [5, 'Vi'],
  [6, 'Sá'],
  [0, 'Do'],
];

function leerFrecuencia(expr) {
  const [mi, ho, di, me, se] = String(expr).split(' ');
  const n = (x) => /^\d+$/.test(x);
  const hora = (h, m) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  let m;
  if ((m = mi.match(/^\*\/(\d+)$/)) && ho === '*' && di === '*' && me === '*' && se === '*') return { modo: 'minutos', n: Number(m[1]) };
  if (n(mi) && ho === '*' && di === '*' && me === '*' && se === '*') return { modo: 'hora', minuto: Number(mi) };
  if (n(mi) && n(ho) && me === '*') {
    if (di === '*' && se === '*') return { modo: 'diario', hora: hora(ho, mi) };
    if (di === '*' && se === '1-5') return { modo: 'laborales', hora: hora(ho, mi) };
    if (di === '*' && /^[0-7](,[0-7])*$/.test(se)) return { modo: 'semana', hora: hora(ho, mi), dias: se.split(',').map((d) => Number(d) % 7) };
    if (n(di) && se === '*') return { modo: 'mes', hora: hora(ho, mi), dia: Number(di) };
  }
  return { modo: 'cron', cron: expr };
}

function escribirFrecuencia(f) {
  const [hh, mm] = String(f.hora ?? '09:00').split(':').map(Number);
  switch (f.modo) {
    case 'minutos':
      return `*/${Math.min(59, Math.max(1, Number(f.n) || 15))} * * * *`;
    case 'hora':
      return `${Math.min(59, Math.max(0, Number(f.minuto) || 0))} * * * *`;
    case 'diario':
      return `${mm} ${hh} * * *`;
    case 'laborales':
      return `${mm} ${hh} * * 1-5`;
    case 'semana':
      return `${mm} ${hh} * * ${(f.dias?.length ? f.dias : [1]).slice().sort().join(',')}`;
    case 'mes':
      return `${mm} ${hh} ${Math.min(28, Math.max(1, Number(f.dia) || 1))} * *`;
    default:
      return String(f.cron ?? '').trim();
  }
}

function nuevoBorrador(base = null) {
  if (base) {
    return { ...base, frecuencia: leerFrecuencia(base.horario) };
  }
  return { id: null, nombre: '', tipo: 'recordatorio', activa: true, frecuencia: { modo: 'laborales', hora: '09:00' }, texto: '', agente: estado.coordinador, prioridad: 'normal', url: '', contiene: '', comando: estado.comandos[0]?.id ?? '' };
}

function filaProgramacionCorta(p) {
  return el(
    'li',
    {},
    el(
      'button',
      { type: 'button', class: 'fila', style: { '--color-area': p.activa ? '#7A869A' : '#D5DCE4' }, onclick: () => abrirProgramacion(p.id) },
      el('span', { class: 'fila-titulo' }, p.nombre),
      el('span', { class: 'fila-meta' }, `${p.frecuencia}${p.activa ? `, próxima ${cuando(p.proxima)}` : ', en pausa'}`),
    ),
  );
}

function filaProgramacion(p) {
  const abierta = estado.progAbierta === p.id;
  const tipo = TIPOS_PROG[p.tipo];
  const ultima = p.ultima;
  const quien = p.tipo === 'peticion' ? nombreAgente(p.agente) : p.tipo === 'recordatorio' ? null : nombreAgente(p.agente);
  return el(
    'li',
    { class: 'programacion', dataset: { activa: String(p.activa), ok: ultima ? String(ultima.ok) : 'nada' } },
    el(
      'div',
      { class: 'prog-cabeza' },
      el(
        'button',
        { type: 'button', class: 'prog-titulo', 'aria-expanded': String(abierta), onclick: () => ((estado.progAbierta = abierta ? null : p.id), pedirRender()) },
        el('span', { class: 'fila-titulo' }, p.nombre),
        el('span', { class: 'fila-meta' }, [`${tipo.nombre} (${tipo.nota})`, quien].filter(Boolean).join(', ')),
        el('span', { class: 'fila-meta' }, p.activa ? `${p.frecuencia}. Próxima: ${cuando(p.proxima)}` : `${p.frecuencia}. En pausa`),
        ultima ? el('span', { class: 'prog-ultima' }, `${ultima.ok ? 'Bien' : 'Falló'}: ${ultima.resumen} (${hace(ultima.t)})`) : null,
      ),
      el(
        'label',
        { class: 'interruptor', title: p.activa ? 'Pausar' : 'Activar' },
        el('input', { type: 'checkbox', checked: p.activa, 'aria-label': `${p.activa ? 'Pausar' : 'Activar'} «${p.nombre}»`, onchange: (e) => intentar(enviar(`/api/programaciones/${p.id}`, { activa: e.target.checked }), e.target.checked ? 'Activada' : 'En pausa') }),
        el('span', { 'aria-hidden': 'true' }),
      ),
    ),
    abierta
      ? el(
          'div',
          { class: 'prog-detalle' },
          p.tipo === 'peticion' || p.tipo === 'recordatorio' ? el('p', { class: 'texto-corto' }, p.texto) : null,
          p.tipo === 'verificar' ? el('p', { class: 'texto-corto' }, p.url, p.contiene ? ` (debe contener «${p.contiene}»)` : '') : null,
          p.tipo === 'comando' ? el('p', { class: 'texto-corto' }, estado.comandos.find((c) => c.id === p.comando)?.linea ?? p.comando) : null,
          el(
            'div',
            { class: 'acciones' },
            el('button', { type: 'button', class: 'boton', disabled: p.corriendo ? true : null, onclick: () => ejecutarProgramacion(p.id) }, p.corriendo ? 'Ejecutando…' : 'Ejecutar ahora'),
            el('button', { type: 'button', class: 'boton', onclick: () => ((estado.formulario = nuevoBorrador(p)), pedirRender()) }, 'Editar'),
            estado.confirmarBorrado === p.id
              ? el('button', { type: 'button', class: 'boton boton-peligro', onclick: () => borrarProgramacion(p.id) }, 'Sí, eliminar')
              : el('button', { type: 'button', class: 'boton boton-peligro', onclick: () => ((estado.confirmarBorrado = p.id), pedirRender()) }, 'Eliminar'),
          ),
          p.historial?.length
            ? el(
                'ol',
                { class: 'registro' },
                p.historial.slice(0, 10).map((h) =>
                  el(
                    'li',
                    { dataset: { tipo: h.ok ? 'estado' : 'aviso' } },
                    el('time', {}, formatoHora.format(h.t)),
                    el('span', {}, `${h.ok ? 'Bien' : 'Falló'}: ${h.resumen}${h.manual ? ' (a mano)' : ''}`, h.salida ? el('pre', { class: 'salida' }, h.salida) : null, h.tarea ? el('button', { type: 'button', class: 'enlace', onclick: () => abrirTarea(h.tarea) }, ' Ver tarea') : null),
                  ),
                ),
              )
            : el('p', { class: 'vacio' }, 'Todavía no se ha ejecutado.'),
        )
      : null,
  );
}

function campo(etiqueta, control, ayuda = null) {
  return el('label', { class: 'campo' }, el('span', { class: 'campo-etiqueta' }, etiqueta), control, ayuda ? el('span', { class: 'campo-ayuda' }, ayuda) : null);
}

function formularioProgramacion() {
  const f = estado.formulario;
  const set = (k) => (e) => {
    f[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  };
  const setF = (k, rerender = false) => (e) => {
    f.frecuencia[k] = e.target.value;
    actualizarVistaPrevia();
    if (rerender) refrescarFormulario();
  };
  const fr = f.frecuencia;
  const camposFrecuencia = [];
  if (fr.modo === 'minutos') camposFrecuencia.push(campo('Cada cuántos minutos', el('input', { type: 'number', min: '1', max: '59', value: fr.n ?? 15, oninput: setF('n') })));
  if (fr.modo === 'hora') camposFrecuencia.push(campo('En el minuto', el('input', { type: 'number', min: '0', max: '59', value: fr.minuto ?? 0, oninput: setF('minuto') })));
  if (['diario', 'laborales', 'semana', 'mes'].includes(fr.modo)) camposFrecuencia.push(campo('A las', el('input', { type: 'time', value: fr.hora ?? '09:00', oninput: setF('hora') })));
  if (fr.modo === 'mes') camposFrecuencia.push(campo('Día del mes', el('input', { type: 'number', min: '1', max: '28', value: fr.dia ?? 1, oninput: setF('dia') })));
  if (fr.modo === 'semana') {
    camposFrecuencia.push(
      el(
        'fieldset',
        { class: 'dias' },
        el('legend', {}, 'Días'),
        DIAS.map(([n, nombre]) =>
          el(
            'label',
            {},
            el('input', {
              type: 'checkbox',
              checked: (fr.dias ?? []).includes(n),
              onchange: (e) => {
                const dias = new Set(fr.dias ?? []);
                if (e.target.checked) dias.add(n);
                else dias.delete(n);
                fr.dias = [...dias];
                actualizarVistaPrevia();
              },
            }),
            nombre,
          ),
        ),
      ),
    );
  }
  if (fr.modo === 'cron') camposFrecuencia.push(campo('Expresión cron', el('input', { type: 'text', value: fr.cron ?? '', placeholder: '0 9 * * 1-5', oninput: setF('cron') }), 'minuto hora día mes día-de-semana'));

  const especificos = [];
  if (f.tipo === 'peticion') {
    especificos.push(
      campo('Para', el('select', { onchange: set('agente') }, agentesIa().map((a) => el('option', { value: a.id, selected: a.id === f.agente ? true : null }, `${a.nombre}, ${rolCorto(a)}`)))),
      campo('Qué debe hacer', el('textarea', { rows: '3', maxlength: '20000', oninput: set('texto') }, f.texto ?? '')),
      campo('Prioridad', el('select', { onchange: set('prioridad') }, Object.entries(NOMBRE_PRIORIDAD).map(([v, n]) => el('option', { value: v, selected: v === f.prioridad ? true : null }, n)))),
    );
  } else if (f.tipo === 'recordatorio') {
    especificos.push(campo('Texto del recordatorio', el('textarea', { rows: '2', maxlength: '2000', oninput: set('texto') }, f.texto ?? '')));
  } else if (f.tipo === 'verificar') {
    especificos.push(
      campo('Dirección', el('input', { type: 'url', value: f.url ?? '', placeholder: 'https://…', oninput: set('url') })),
      campo('Debe contener (opcional)', el('input', { type: 'text', value: f.contiene ?? '', maxlength: '200', oninput: set('contiene') }), 'Si lo pones, se revisa que ese texto aparezca en la página.'),
    );
  } else {
    especificos.push(
      estado.comandos.length
        ? campo(
            'Comando',
            el('select', { onchange: (e) => ((f.comando = e.target.value), refrescarFormulario()) }, estado.comandos.map((c) => el('option', { value: c.id, selected: c.id === f.comando ? true : null }, c.nombre))),
            (() => {
              const c = estado.comandos.find((x) => x.id === f.comando);
              return c ? `${c.linea}  (en ${c.carpeta})` : '';
            })(),
          )
        : el('p', { class: 'vacio' }, 'No hay comandos en el catálogo.'),
      el('p', { class: 'campo-ayuda' }, 'Por seguridad, los comandos solo se agregan en el archivo del equipo (equipo/equipo.json), en la sección "comandos".'),
    );
  }

  return el(
    'form',
    {
      class: 'formulario',
      onsubmit: async (e) => {
        e.preventDefault();
        await guardarProgramacion();
      },
    },
    el('h2', {}, f.id ? 'Editar tarea programada' : 'Nueva tarea programada'),
    campo('Nombre', el('input', { type: 'text', value: f.nombre ?? '', maxlength: '120', required: true, oninput: set('nombre') })),
    campo(
      'Tipo',
      el(
        'select',
        { onchange: (e) => ((f.tipo = e.target.value), f.tipo === 'verificar' || f.tipo === 'comando' ? (f.agente = [...estado.agentes.values()].find((a) => a.tipo === 'automata')?.id) : (f.agente = estado.coordinador), refrescarFormulario()) },
        Object.entries(TIPOS_PROG).map(([v, t]) => el('option', { value: v, selected: v === f.tipo ? true : null }, `${t.nombre} (${t.nota})`)),
      ),
    ),
    especificos,
    campo('Cuándo', el('select', { onchange: (e) => ((fr.modo = e.target.value), refrescarFormulario()) }, MODOS_FRECUENCIA.map(([v, n]) => el('option', { value: v, selected: v === fr.modo ? true : null }, n)))),
    camposFrecuencia,
    el('p', { class: 'vista-previa', id: 'vista-previa' }),
    el('label', { class: 'casilla' }, el('input', { type: 'checkbox', checked: f.activa, onchange: set('activa') }), 'Activa'),
    el('div', { class: 'acciones' }, el('button', { type: 'submit', class: 'boton-principal' }, 'Guardar'), el('button', { type: 'button', class: 'boton', onclick: () => ((estado.formulario = null), pedirRender()) }, 'Cancelar')),
  );
}

function textoFrecuencia(f) {
  const h = f.hora ?? '09:00';
  switch (f.modo) {
    case 'minutos':
      return `Cada ${f.n ?? 15} minutos`;
    case 'hora':
      return `Cada hora, en el minuto ${f.minuto ?? 0}`;
    case 'diario':
      return `Todos los días a las ${h}`;
    case 'laborales':
      return `De lunes a viernes a las ${h}`;
    case 'semana':
      return (f.dias ?? []).length ? `${DIAS.filter(([n]) => f.dias.includes(n)).map(([, d]) => d).join(', ')} a las ${h}` : null;
    case 'mes':
      return `El día ${f.dia ?? 1} de cada mes a las ${h}`;
    default:
      return `Cron: ${f.cron || '(vacío)'}`;
  }
}

function actualizarVistaPrevia() {
  const nodo = $('#vista-previa');
  if (!nodo || !estado.formulario) return;
  const texto = textoFrecuencia(estado.formulario.frecuencia);
  nodo.textContent = texto ?? 'Marca al menos un día de la semana.';
  nodo.dataset.falta = String(!texto);
}

function refrescarFormulario() {
  $('#vista-agenda').replaceChildren(vistaAgenda());
  actualizarVistaPrevia();
}

function vistaAgenda() {
  if (estado.formulario) {
    const nodo = el('div', { class: 'detalle' }, formularioProgramacion());
    queueMicrotask(actualizarVistaPrevia);
    return nodo;
  }
  const lista = [...estado.programaciones.values()].sort((a, b) => Number(b.activa) - Number(a.activa) || (a.proxima ?? Infinity) - (b.proxima ?? Infinity));
  return el(
    'div',
    { class: 'grupo' },
    el('div', { class: 'agenda-cabeza' }, el('h2', {}, 'Tareas programadas'), el('button', { type: 'button', class: 'boton', onclick: () => ((estado.formulario = nuevoBorrador()), pedirRender()) }, 'Nueva')),
    el('p', { class: 'vacio' }, 'Recordatorios, revisión de webs y comandos no usan IA; los hace el autómata del equipo. Las peticiones programadas sí usan IA.'),
    lista.length ? el('ul', { class: 'lista programaciones' }, lista.map(filaProgramacion)) : el('p', { class: 'vacio' }, 'No hay tareas programadas.'),
  );
}

async function guardarProgramacion() {
  const f = estado.formulario;
  const cuerpo = { nombre: f.nombre, tipo: f.tipo, horario: escribirFrecuencia(f.frecuencia), activa: f.activa };
  if (f.tipo === 'peticion') Object.assign(cuerpo, { agente: f.agente, texto: f.texto, prioridad: f.prioridad });
  if (f.tipo === 'recordatorio') cuerpo.texto = f.texto;
  if (f.tipo === 'verificar') Object.assign(cuerpo, { url: f.url, contiene: f.contiene, agente: f.agente });
  if (f.tipo === 'comando') Object.assign(cuerpo, { comando: f.comando, agente: f.agente });
  const r = await intentar(enviar(f.id ? `/api/programaciones/${f.id}` : '/api/programaciones', cuerpo), f.id ? 'Cambios guardados' : 'Tarea programada creada');
  if (r) {
    estado.formulario = null;
    estado.progAbierta = r.id;
    pedirRender();
  }
}

function ejecutarProgramacion(id) {
  intentar(enviar(`/api/programaciones/${id}/ejecutar`), 'Ejecutando');
}

async function borrarProgramacion(id) {
  estado.confirmarBorrado = null;
  await intentar(enviar(`/api/programaciones/${id}/eliminar`), 'Tarea programada eliminada');
}

function abrirProgramacion(id) {
  estado.pestana = 'agenda';
  estado.formulario = null;
  estado.progAbierta = id;
  pedirRender();
}

// ------------------------------------------------------------------ actividad y modo texto

function informeDeHoy() {
  const medianoche = new Date().setHours(0, 0, 0, 0);
  const filas = [...estado.areas.values()].map((area) => {
    const agentes = [...estado.agentes.values()].filter((a) => a.area === area.id);
    const ids = new Set(agentes.map((a) => a.id));
    const tareas = [...estado.tareas.values()].filter((t) => ids.has(t.agente) && t.tipo !== 'cadena' && (t.terminada ?? Date.now()) >= medianoche);
    return {
      area,
      activos: agentes.filter((a) => a.estado === 'trabajando').length,
      total: agentes.length,
      hechas: tareas.filter((t) => t.estado === 'hecha' && t.tipo !== 'consolidacion').length,
      fallas: tareas.filter((t) => t.estado === 'fallida').length,
      trabajo: tareas.reduce((s, t) => s + tiempos(t).trabajo, 0),
      costo: tareas.reduce((s, t) => s + (t.costo_usd ?? 0), 0),
    };
  });
  const hayCosto = filas.some((f) => f.costo > 0);
  return el(
    'table',
    { class: 'informe' },
    el('caption', {}, 'Hoy, por área'),
    el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Área'), el('th', { scope: 'col' }, 'Activos'), el('th', { scope: 'col' }, 'Hechas'), el('th', { scope: 'col' }, 'Fallas'), el('th', { scope: 'col' }, 'Trabajo'), hayCosto ? el('th', { scope: 'col', title: 'Equivalente en la API; con tu plan no se cobra.' }, 'Uso (≈ US$)') : null)),
    el(
      'tbody',
      {},
      filas.map((f) => el('tr', {}, el('th', { scope: 'row', style: { '--color-area': f.area.color } }, f.area.nombre), el('td', {}, `${f.activos} de ${f.total}`), el('td', {}, String(f.hechas)), el('td', {}, String(f.fallas)), el('td', {}, f.trabajo ? duracion(f.trabajo) : '—'), hayCosto ? el('td', {}, f.costo ? `US$ ${f.costo.toFixed(2)}` : '—') : null)),
    ),
  );
}

// ------------------------------------------------------------------ actividad: en vivo, historial e informe

const TIPOS_HITO = new Set(['delegacion', 'pregunta', 'respuesta', 'devolucion', 'aviso', 'automatica']);
const esHito = (e) => TIPOS_HITO.has(e.tipo) || (e.tipo === 'estado' && /^(Entregada|Terminada|Aprobaste|De vuelta)/.test(e.texto));

/** Junta los pasos seguidos de un mismo agente en una misma tarea; los hitos van solos. */
// Junta los pasos seguidos de un mismo agente en una misma tarea; los hitos
// (recibida, repartida, pregunta, entrega, falla) quedan sueltos y resaltados.
function gruposActividad(entradas) {
  const grupos = [];
  for (const e of entradas) {
    const hito = esHito(e);
    const ultimo = grupos.at(-1);
    if (ultimo && !hito && !ultimo.hito && ultimo.tarea === e.tarea && ultimo.agente === e.agente) ultimo.pasos.push(e);
    else grupos.push({ hito, tarea: e.tarea, agente: e.agente, pasos: [e] });
  }
  return grupos.reverse();
}

function lineaActividad(e, extra = null, { sinAgente = false, sinFolio = false } = {}) {
  const tarea = e.tarea ? estado.tareas.get(e.tarea) : null;
  const cuerpo = [sinAgente ? null : el('span', { class: 'quien' }, nombreAgente(e.agente)), tarea && !sinFolio ? el('span', { class: 'folio' }, tarea.folio) : null, el('span', { class: 'registro-texto' }, textoLimpio(e.texto)), extra];
  return tarea ? el('button', { type: 'button', class: 'registro-fila', onclick: () => abrirTarea(tarea.id) }, cuerpo) : el('span', {}, cuerpo);
}

function listaActividad(grupos, opciones = {}) {
  return el(
    'ol',
    { class: 'registro' },
    grupos.map((g) => {
      const ultimo = g.pasos.at(-1);
      const hora = el('time', { datetime: new Date(ultimo.t).toISOString() }, formatoHora.format(ultimo.t));
      if (g.pasos.length === 1) return el('li', { dataset: { tipo: ultimo.tipo, hito: String(g.hito) } }, hora, lineaActividad(ultimo, null, opciones));
      const clave = `${g.tarea}:${g.pasos[0].t}`;
      const tarea = estado.tareas.get(g.tarea);
      return el(
        'li',
        { dataset: { tipo: 'herramienta' } },
        hora,
        desplegable(
          clave,
          { class: 'grupo-pasos' },
          el('summary', {}, opciones.sinAgente ? null : el('span', { class: 'quien' }, nombreAgente(ultimo.agente)), tarea && !opciones.sinFolio ? el('span', { class: 'folio' }, tarea.folio) : null, el('span', { class: 'registro-texto' }, textoLimpio(ultimo.texto)), el('span', { class: 'cuenta-pasos' }, `${g.pasos.length} pasos`)),
          el('ol', { class: 'registro pasos' }, [...g.pasos].reverse().map((p) => el('li', {}, el('time', {}, formatoHora.format(p.t)), el('span', {}, textoLimpio(p.texto))))),
        ),
      );
    }),
  );
}

const AGRUPAR = [
  ['peticion', 'Por petición'],
  ['agente', 'Por agente'],
  ['tiempo', 'Seguido'],
];
const VISIBLES_POR_SECCION = 4;

// Cada sección de la actividad: una petición con todo lo que pasó en ella, o
// un agente con todo lo que hizo. La más reciente va arriba.
function seccionesActividad(entradas, modo) {
  const mapa = new Map();
  for (const e of entradas) {
    const tarea = e.tarea ? estado.tareas.get(e.tarea) : null;
    const clave = modo === 'agente' ? `a:${e.agente}` : tarea ? `t:${raizDe(tarea).id}` : 'otros';
    if (!mapa.has(clave)) mapa.set(clave, { clave, entradas: [], raiz: modo === 'peticion' && tarea ? raizDe(tarea) : null, agente: modo === 'agente' ? e.agente : null });
    mapa.get(clave).entradas.push(e);
  }
  return [...mapa.values()].sort((a, b) => b.entradas.at(-1).t - a.entradas.at(-1).t);
}

function cabezaSeccion(s) {
  const ultima = s.entradas.at(-1).t;
  if (s.raiz) {
    const f = fase(s.raiz);
    return el(
      'button',
      { type: 'button', class: 'seccion-cabeza', title: 'Abrir la petición', onclick: () => abrirTarea(s.raiz.id) },
      el('span', { class: 'punto', style: { '--color-area': colorDe(s.raiz.agente) } }),
      el('span', { class: 'seccion-titulo' }, el('span', { class: 'folio' }, s.raiz.folio), s.raiz.titulo),
      el('span', { class: 'fila-meta' }, `${f.nombre}, ${hace(ultima)}`),
    );
  }
  if (s.agente) {
    const a = estado.agentes.get(s.agente);
    return el(
      'button',
      { type: 'button', class: 'seccion-cabeza', title: 'Ver la ficha del agente', onclick: () => seleccionarAgente(s.agente) },
      el('span', { class: 'punto', style: { '--color-area': colorDe(s.agente) } }),
      el('span', { class: 'seccion-titulo' }, nombreAgente(s.agente)),
      el('span', { class: 'fila-meta' }, `${a ? (a.estado === 'libre' ? 'Libre' : textoDetalle(a) ?? 'Trabajando') : ''}${a ? ', ' : ''}${hace(ultima)}`),
    );
  }
  return el('div', { class: 'seccion-cabeza' }, el('span', { class: 'punto' }), el('span', { class: 'seccion-titulo' }, 'Tareas programadas y avisos'), el('span', { class: 'fila-meta' }, hace(ultima)));
}

function vistaEnVivo() {
  const f = estado.filtroActividad;
  const entradas = estado.actividad.filter((e) => {
    // La respuesta final de un director ya se anuncia con la entrega de su tarea.
    if (e.texto === 'Terminada.' && estado.tareas.get(e.tarea)?.tipo === 'consolidacion') return false;
    if (f.area && estado.agentes.get(e.agente)?.area !== f.area) return false;
    return !f.hitos || esHito(e);
  });
  const filtros = [
    el('div', { class: 'subvistas', role: 'group', 'aria-label': 'Cómo agrupar' }, AGRUPAR.map(([clave, nombre]) => el('button', { type: 'button', 'aria-pressed': String(f.agrupar === clave), onclick: () => ((f.agrupar = clave), pedirRender()) }, nombre))),
    el(
      'div',
      { class: 'filtros' },
      el('select', { 'aria-label': 'Área', onchange: (e) => ((f.area = e.target.value), pedirRender()) }, el('option', { value: '' }, 'Todas las áreas'), [...estado.areas.values()].map((a) => el('option', { value: a.id, selected: a.id === f.area ? true : null }, a.nombre))),
      el('label', { class: 'casilla' }, el('input', { type: 'checkbox', checked: f.hitos, onchange: (e) => ((f.hitos = e.target.checked), pedirRender()) }), 'Solo lo importante'),
    ),
  ];
  if (!entradas.length) return [...filtros, el('p', { class: 'vacio' }, estado.actividad.length ? 'Nada con ese filtro.' : 'Aquí aparece cada paso que dan los agentes.')];
  if (f.agrupar === 'tiempo') return [...filtros, listaActividad(gruposActividad(entradas))];
  const opciones = f.agrupar === 'agente' ? { sinAgente: true } : { sinFolio: true };
  return [
    ...filtros,
    el(
      'ul',
      { class: 'lista' },
      seccionesActividad(entradas, f.agrupar).map((s) => {
        const grupos = gruposActividad(s.entradas);
        const abierta = estado.seccionesAbiertas.has(s.clave);
        const resto = grupos.length - VISIBLES_POR_SECCION;
        return el(
          'li',
          { class: 'seccion-actividad' },
          cabezaSeccion(s),
          listaActividad(abierta ? grupos : grupos.slice(0, VISIBLES_POR_SECCION), s.clave === 'otros' ? {} : opciones),
          resto > 0
            ? el('button', { type: 'button', class: 'enlace seccion-mas', onclick: () => ((abierta ? estado.seccionesAbiertas.delete(s.clave) : estado.seccionesAbiertas.add(s.clave)), pedirRender()) }, abierta ? 'Ver solo lo último' : `Ver ${resto} ${resto === 1 ? 'anterior' : 'anteriores'}`)
            : null,
        );
      }),
    ),
  ];
}

const ESTADO_CIERRE = (e) => (e.estado === 'hecha' ? (e.revision === 'ensayo' ? 'Ensayo' : e.revision === 'aprobada' ? 'Aprobada' : 'Por revisar') : e.estado === 'fallida' ? 'Falló' : 'Cancelada');

async function abrirDelHistorial(item) {
  if (item.archivada && !estado.tareas.has(item.id)) {
    try {
      const r = await fetch(`/api/historial/${encodeURIComponent(item.id)}`, { credentials: 'same-origin' });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'No se pudo abrir.');
      for (const t of await r.json()) estado.tareas.set(t.id, t);
    } catch (e) {
      return avisar(e.message, 'error');
    }
  }
  abrirTarea(item.id);
}

function listaHistorial() {
  const h = estado.historial;
  if (!h.cargado) return [el('p', { class: 'vacio' }, 'Cargando…')];
  if (!h.items.length) return [el('p', { class: 'vacio' }, h.q ? 'Ninguna petición cerrada coincide con la búsqueda.' : 'Todavía no hay peticiones cerradas.')];
  return [
    el('p', { class: 'vacio' }, `${h.total} ${h.total === 1 ? 'petición cerrada' : 'peticiones cerradas'}`),
    el(
      'ul',
      { class: 'lista' },
      h.items.map((e) =>
        el(
          'li',
          {},
          el(
            'button',
            { type: 'button', class: 'fila', dataset: { estado: e.estado }, style: { '--color-area': colorDe(e.agente) }, onclick: () => abrirDelHistorial(e) },
            el('span', { class: 'fila-titulo' }, el('span', { class: 'folio' }, e.folio), e.titulo),
            el('span', { class: 'fila-meta' }, `${ESTADO_CIERRE(e)} el ${formatoFecha.format(e.terminada)} a las ${formatoHora.format(e.terminada)}, ${nombreAgente(e.agente)}${e.ronda > 1 ? `, ${e.ronda} rondas` : ''}${e.archivada ? ', archivada' : ''}`),
          ),
        ),
      ),
    ),
    h.items.length < h.total ? el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'boton', onclick: () => ((h.pagina += 1), cargarHistorial(false)) }, 'Ver más')) : null,
  ];
}

async function cargarHistorial(reiniciar = true) {
  const h = estado.historial;
  if (reiniciar) h.pagina = 0;
  h.cargando = true;
  try {
    const r = await fetch(`/api/historial?q=${encodeURIComponent(h.q)}&pagina=${h.pagina}`, { credentials: 'same-origin' });
    const d = await r.json();
    h.items = reiniciar ? d.items : [...h.items, ...d.items];
    h.total = d.total;
  } catch {
    h.items = [];
    h.total = 0;
  }
  h.cargado = true;
  h.cargando = false;
  // Se actualiza solo la lista, para no perder el cursor del buscador.
  $('#historial-lista')?.replaceChildren(...listaHistorial().filter(Boolean));
}

let esperaBusqueda = null;
function vistaHistorial() {
  const h = estado.historial;
  if (!h.cargado && !h.cargando) cargarHistorial(true);
  return [
    el('label', { class: 'campo' }, el('span', { class: 'oculto' }, 'Buscar en el historial'), el('input', { type: 'search', placeholder: 'Buscar por folio, texto o agente', value: h.q, oninput: (e) => ((h.q = e.target.value), clearTimeout(esperaBusqueda), (esperaBusqueda = setTimeout(() => cargarHistorial(true), 250))) })),
    el('div', { id: 'historial-lista' }, listaHistorial()),
    el('p', { class: 'campo-ayuda' }, 'Lo cerrado hace más de 7 días pasa solo al archivo. Para archivar o eliminar una petición, ábrela y ve a Proceso.'),
  ];
}

function vistaActividad() {
  const vistas = [
    ['vivo', 'En vivo'],
    ['historial', 'Historial'],
    ['hoy', 'Hoy'],
  ];
  const v = estado.vistaActividad;
  return el(
    'div',
    { class: 'detalle' },
    el('div', { class: 'subvistas primera', role: 'group', 'aria-label': 'Qué ver' }, vistas.map(([clave, nombre]) => el('button', { type: 'button', 'aria-pressed': String(v === clave), onclick: () => ((estado.vistaActividad = clave), pedirRender()) }, nombre))),
    v === 'historial' ? vistaHistorial() : v === 'hoy' ? informeDeHoy() : vistaEnVivo(),
  );
}

function vistaTexto() {
  const secciones = [];
  for (const area of estado.areas.values()) {
    const agentes = [...estado.agentes.values()].filter((a) => a.area === area.id);
    secciones.push(
      el('h2', { style: { '--color-area': area.color } }, area.nombre),
      el(
        'table',
        {},
        el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Agente'), el('th', { scope: 'col' }, 'Estado'), el('th', { scope: 'col' }, 'Tarea actual'), el('th', { scope: 'col' }, 'En fila'))),
        el(
          'tbody',
          {},
          agentes.map((a) => {
            const t = a.tarea ? estado.tareas.get(a.tarea) : null;
            return el(
              'tr',
              {},
              el('td', {}, el('button', { type: 'button', class: 'enlace', onclick: () => seleccionarAgente(a.id) }, a.nombre), el('br'), el('span', { class: 'sutil' }, a.rol)),
              el('td', {}, a.estado === 'libre' ? 'Libre' : textoDetalle(a)),
              el('td', {}, t ? el('button', { type: 'button', class: 'enlace', onclick: () => abrirTarea(t.id) }, t.titulo) : '—'),
              el('td', {}, String(colaDe(a.id).length)),
            );
          }),
        ),
      ),
    );
  }
  return secciones;
}

// ------------------------------------------------------------------ acciones

async function abrirTarea(id) {
  estado.pestana = 'tablero';
  if (estado.tareaAbierta !== id) estado.subvista = 'respuesta';
  estado.tareaAbierta = id;
  estado.detalleCompleto = null;
  pedirRender();
  $('.panel-cuerpo').scrollTop = 0;
  if (estado.tareas.get(id)?.archivada) return; // las archivadas ya vienen completas
  try {
    const r = await fetch(`/api/tareas/${encodeURIComponent(id)}`, { credentials: 'same-origin' });
    if (r.ok && estado.tareaAbierta === id) {
      estado.detalleCompleto = await r.json();
      pedirRender();
    }
  } catch {}
}

function cerrarTarea() {
  estado.tareaAbierta = null;
  estado.detalleCompleto = null;
  pedirRender();
}

function seleccionarAgente(id) {
  if (estado.config && estado.editor?.id !== id) cerrarConfiguracion();
  estado.agenteSeleccionado = id;
  estado.pestana = 'agente';
  estado.oficina?.seleccionar(id);
  pedirRender();
}

function encargarA(id) {
  ponerModo('peticion');
  $('#peticion-agente').value = id;
  actualizarDestino();
  $('#peticion-texto').focus();
}

function mover(id, direccion) {
  intentar(enviar(`/api/tareas/${id}/mover`, { direccion }));
}

async function accionTarea(id, accion) {
  await intentar(enviar(`/api/tareas/${encodeURIComponent(id)}/${accion}`), accion === 'cancelar' ? 'Tarea cancelada' : 'Tarea de nuevo en la fila');
}

async function copiar(texto) {
  try {
    await navigator.clipboard.writeText(texto);
    avisar('Copiado');
  } catch {
    avisar('No se pudo copiar. Selecciona el texto y cópialo a mano.', 'error');
  }
}

// ------------------------------------------------------------------ caja de peticiones

function opcionesAgentes(select, { incluirCoordinador = true, vacio = null } = {}) {
  const previo = select.value;
  select.replaceChildren();
  if (vacio) select.append(el('option', { value: '' }, vacio));
  const coord = estado.agentes.get(estado.coordinador);
  if (coord && incluirCoordinador) select.append(el('option', { value: coord.id }, `${coord.nombre}, reparte entre todas las áreas`));
  for (const area of estado.areas.values()) {
    const grupo = el('optgroup', { label: area.nombre });
    for (const a of estado.agentes.values()) {
      if (a.area !== area.id || a.tipo === 'automata' || (incluirCoordinador && a.id === estado.coordinador)) continue;
      grupo.append(el('option', { value: a.id }, `${a.nombre}, ${rolCorto(a)}`));
    }
    if (grupo.children.length) select.append(grupo);
  }
  if (previo && [...select.options].some((o) => o.value === previo)) select.value = previo;
}

const AYUDA_MODO = {
  peticion: 'La recibe un agente; un director la reparte.',
  cadena: 'Trabajan por turnos sobre un mismo documento.',
  orden: 'Vale de inmediato para quien elijas.',
};

function ponerModo(modo) {
  estado.modo = modo;
  document.querySelectorAll('.modo').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.modo === modo)));
  const cadena = modo === 'cadena';
  const orden = modo === 'orden';
  $('#cadena').hidden = !cadena;
  $('#cadena-titulo').hidden = !cadena;
  $('#ordenes').hidden = !orden;
  $('#peticion-texto').hidden = orden;
  $('#peticion-pie').hidden = orden;
  $('#para').hidden = cadena;
  $('#por-linea').hidden = cadena;
  $('#ensayo-caja').hidden = modo !== 'peticion';
  $('#adjuntos-pedido').hidden = modo !== 'peticion';
  $('#modo-ayuda').textContent = AYUDA_MODO[modo] ?? '';
  $('#modo-ayuda').hidden = modo === 'peticion' || !AYUDA_MODO[modo];
  actualizarEjemplos();
  const ejemplo = estado.ejemplos?.[0] ? `. Por ejemplo: ${estado.ejemplos[0].charAt(0).toLowerCase()}${estado.ejemplos[0].slice(1)}` : '';
  $('#peticion-texto').placeholder = cadena ? `Qué deben lograr juntos${ejemplo}` : `Pídele algo ${v('a_la_oficina')}${ejemplo}`;
  actualizarBotonEnviar();
  dibujarParticipantes();
  if (orden) llenarAlcances();
}

function plegarCaja(plegada, recordar = true) {
  const caja = $('#peticion');
  caja.dataset.plegada = String(plegada);
  const b = $('#peticion-plegar');
  b.setAttribute('aria-expanded', String(!plegada));
  const rotulo = plegada ? 'Abrir la caja de pedidos' : 'Guardar la caja de pedidos';
  b.title = rotulo;
  b.setAttribute('aria-label', rotulo);
  $('#peticion-contenido').hidden = plegada;
  if (recordar) {
    try {
      localStorage.setItem('aw-caja-plegada', String(plegada));
    } catch {}
  }
}

function llenarAlcances() {
  const select = $('#orden-alcance');
  const previo = select.value;
  select.replaceChildren(
    el('option', { value: 'oficina:' }, 'Toda la oficina'),
    el('optgroup', { label: 'Un área' }, [...estado.areas.values()].map((a) => el('option', { value: `area:${a.id}` }, a.nombre))),
    el('optgroup', { label: 'Un agente' }, [...estado.agentes.values()].map((a) => el('option', { value: `agente:${a.id}` }, `${a.nombre}, ${rolCorto(a)}`))),
  );
  if ([...select.options].some((o) => o.value === previo)) select.value = previo;
}

function actualizarEjemplos() {
  $('#ejemplos').hidden = estado.modo !== 'peticion' || Boolean($('#peticion-texto').value.trim());
}

function ponerPrioridad(valor) {
  $('#peticion-prioridad').value = valor;
  document.querySelectorAll('#prioridades button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.prioridad === valor)));
}

function actualizarDestino() {
  $('#para-punto').style.setProperty('--color-area', colorDe($('#peticion-agente').value));
}

function actualizarBotonEnviar() {
  const boton = $('#peticion-enviar');
  if (estado.modo === 'cadena') {
    boton.textContent = 'Iniciar cadena';
    return;
  }
  const varias = $('#peticion-varias').checked;
  const ensayo = $('#peticion-ensayo').checked;
  const n = $('#peticion-texto').value.split('\n').filter((l) => l.trim()).length;
  boton.textContent = varias && n > 1 ? (ensayo ? `Ensayar ${n} tareas` : `Crear ${n} tareas`) : ensayo ? 'Ensayar' : v('enviar');
  $('#ensayo-caja').dataset.activo = ensayo ? 'si' : 'no';
}

function dibujarParticipantes() {
  const lista = $('#participantes');
  lista.replaceChildren(
    ...estado.participantes.map((id, i) =>
      el(
        'li',
        { style: { '--color-area': colorDe(id) } },
        el('span', {}, `${nombreAgente(id)}`),
        el('button', { type: 'button', class: 'mini', 'aria-label': `Mover a ${nombreAgente(id)} antes`, disabled: i === 0 ? true : null, onclick: () => moverParticipante(i, -1) }, '←'),
        el('button', { type: 'button', class: 'mini', 'aria-label': `Mover a ${nombreAgente(id)} después`, disabled: i === estado.participantes.length - 1 ? true : null, onclick: () => moverParticipante(i, 1) }, '→'),
        el('button', { type: 'button', class: 'mini', 'aria-label': `Quitar a ${nombreAgente(id)}`, onclick: () => (estado.participantes.splice(i, 1), dibujarParticipantes()) }, '×'),
      ),
    ),
  );
  const select = $('#cadena-agregar');
  opcionesAgentes(select, { incluirCoordinador: false, vacio: estado.participantes.length ? 'Agregar otro participante…' : 'Agregar participantes en orden…' });
  select.value = '';
}

function moverParticipante(i, d) {
  const p = estado.participantes;
  [p[i], p[i + d]] = [p[i + d], p[i]];
  dibujarParticipantes();
}

function instalarControles() {
  for (const p of PESTANAS) {
    $(`#pestana-${p}`).addEventListener('click', () => {
      estado.pestana = p;
      if (p === 'tablero') estado.tareaAbierta = null;
      pedirRender();
    });
  }
  $('.pestanas').addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const i = PESTANAS.indexOf(estado.pestana);
    estado.pestana = PESTANAS[(i + (e.key === 'ArrowRight' ? 1 : PESTANAS.length - 1)) % PESTANAS.length];
    pedirRender();
    requestAnimationFrame(() => $(`#pestana-${estado.pestana}`).focus());
  });

  document.querySelectorAll('.modo').forEach((b) =>
    b.addEventListener('click', () => {
      ponerModo(b.dataset.modo);
      if ($('#peticion').dataset.plegada === 'true') plegarCaja(false);
    }),
  );
  $('#cadena-agregar').addEventListener('change', (e) => {
    if (!e.target.value) return;
    if (estado.participantes.length >= 8) return avisar('Máximo 8 participantes.', 'error');
    estado.participantes.push(e.target.value);
    dibujarParticipantes();
  });
  $('#peticion-varias').addEventListener('change', actualizarBotonEnviar);
  $('#peticion-ensayo').addEventListener('change', actualizarBotonEnviar);
  document.querySelectorAll('#prioridades button').forEach((b) => b.addEventListener('click', () => ponerPrioridad(b.dataset.prioridad)));
  $('#prioridades').addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const orden = ['baja', 'normal', 'urgente'];
    const i = Math.min(2, Math.max(0, orden.indexOf($('#peticion-prioridad').value) + (e.key === 'ArrowRight' ? 1 : -1)));
    ponerPrioridad(orden[i]);
    document.querySelector(`#prioridades [data-prioridad="${orden[i]}"]`).focus();
  });
  $('#peticion-agente').addEventListener('change', actualizarDestino);
  $('#banda-reanudar').addEventListener('click', () => ordenar('reanudar'));
  $('#banda-gasto-tope').addEventListener('click', () => abrirConfiguracion('oficina'));
  document.querySelectorAll('.orden').forEach((b) =>
    b.addEventListener('click', () => {
      const [alcance, id] = $('#orden-alcance').value.split(':');
      // Detener interrumpe trabajo en curso: pide un segundo toque.
      if (b.dataset.orden === 'detener' && b.dataset.confirmar !== 'si') {
        b.dataset.confirmar = 'si';
        b.querySelector('span').textContent = 'Toca otra vez para confirmar.';
        setTimeout(() => {
          delete b.dataset.confirmar;
          b.querySelector('span').textContent = 'Se interrumpe lo que está en curso y vuelve a la fila.';
        }, 4000);
        return;
      }
      delete b.dataset.confirmar;
      if (b.dataset.orden === 'detener') b.querySelector('span').textContent = 'Se interrumpe lo que está en curso y vuelve a la fila.';
      ordenar(b.dataset.orden, alcance, id || null);
    }),
  );
  // Los ejemplos salen del archivo del equipo (oficina.ejemplos); un clic los copia a la caja.
  $('#ejemplos').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const caja = $('#peticion-texto');
    caja.value = b.textContent;
    caja.dispatchEvent(new Event('input'));
    caja.focus();
  });
  ponerModo('peticion');

  const form = $('#peticion');
  const texto = $('#peticion-texto');
  texto.addEventListener('input', () => {
    texto.style.height = 'auto';
    texto.style.height = `${Math.min(texto.scrollHeight, 160)}px`;
    actualizarBotonEnviar();
    actualizarEjemplos();
  });
  // Enter envía, como en un chat; Mayúsculas+Enter hace otra línea (para «Una por línea»).
  texto.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  aceptarSoltar(texto, 'pedido');
  dibujarAdjuntosPedido();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (estado.modo === 'orden') return;
    const adjuntos = estado.modo === 'peticion' ? listos('pedido') : [];
    if (subiendo('pedido')) return avisar('Espera a que terminen de subir los adjuntos.', 'error');
    const contenido = texto.value.trim() || (adjuntos.length ? 'Revisa lo que te adjunto.' : '');
    if (!contenido) return texto.focus();
    const prioridad = $('#peticion-prioridad').value;
    const boton = $('#peticion-enviar');
    boton.disabled = true;
    let r = null;
    if (estado.modo === 'cadena') {
      if (estado.participantes.length < 2) {
        boton.disabled = false;
        return avisar('Agrega al menos dos participantes, en el orden en que trabajan.', 'error');
      }
      r = await intentar(enviar('/api/cadenas', { titulo: $('#cadena-titulo').value, instrucciones: contenido, participantes: estado.participantes, prioridad }));
      if (r) {
        avisar(`${r.folio} recibida. Empieza ${nombreAgente(r.participantes[0])}.`);
        abrirTarea(r.id);
        estado.participantes = [];
        $('#cadena-titulo').value = '';
        dibujarParticipantes();
      }
    } else {
      const destino = $('#peticion-agente').value;
      const ensayo = $('#peticion-ensayo').checked;
      const lineas = contenido.split('\n').map((l) => l.trim()).filter(Boolean);
      if ($('#peticion-varias').checked && lineas.length > 1) {
        r = await intentar(enviar('/api/peticiones', { textos: lineas, agente: destino, prioridad, ensayo, adjuntos }), `${lineas.length} ${ensayo ? 'ensayos' : 'tareas'} en la fila de ${nombreAgente(destino)}`);
      } else {
        r = await intentar(enviar('/api/peticiones', { texto: contenido, agente: destino, prioridad, ensayo, adjuntos }));
        if (r) {
          avisar(`${nombreAgente(r.agente)} ya tiene tu ${ensayo ? 'ensayo' : 'pedido'}.`);
          abrirTarea(r.id);
        }
      }
    }
    if (r) {
      texto.value = '';
      texto.style.height = 'auto';
      if (estado.modo === 'peticion') limpiarAdjuntos('pedido');
      $('#peticion-varias').checked = false;
      ponerPrioridad('normal');
      actualizarBotonEnviar();
      actualizarEjemplos();
    }
    boton.disabled = false;
  });

  document.querySelectorAll('[data-camara]').forEach((b) =>
    b.addEventListener('click', () => {
      const o = estado.oficina;
      ({ 'girar-izq': () => o.girar(-1), 'girar-der': () => o.girar(1), acercar: () => o.acercar(1.2), alejar: () => o.acercar(1 / 1.2), encuadrar: () => o.encuadrar() })[b.dataset.camara]();
    }),
  );

  const cambiarVista = (v) => {
    estado.vista = v;
    $('#vista-oficina').setAttribute('aria-pressed', String(v === 'oficina'));
    $('#vista-texto').setAttribute('aria-pressed', String(v === 'texto'));
    $('#modo-texto').hidden = v !== 'texto';
    $('#lienzo').hidden = v === 'texto';
    $('.controles-camara').hidden = v === 'texto';
    pedirRender();
  };
  $('#configuracion').addEventListener('click', () => (estado.config ? cerrarConfiguracion() : abrirConfiguracion(estado.config?.seccion ?? 'oficina')));
  // Esc cierra la configuración (si no estás dentro de un selector o del recorrido).
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !estado.config || e.defaultPrevented) return;
    if (selector.clave || document.querySelector('#recorrido') || document.querySelector('dialog[open]')) return;
    cerrarConfiguracion();
  });
  $('#vista-oficina').addEventListener('click', () => cambiarVista('oficina'));
  $('#vista-texto').addEventListener('click', () => cambiarVista('texto'));

  setInterval(pedirRender, 15_000);
  // Relojes en vivo: solo cambia el texto, no se redibuja el panel.
  setInterval(() => {
    const ahora = Date.now();
    document.querySelectorAll('[data-reloj]').forEach((n) => (n.textContent = `${n.dataset.prefijo ?? ''}${duracion(ahora - Number(n.dataset.reloj))}`));
  }, 1000);
  $('.panel-cuerpo').addEventListener('focusout', () => {
    if (!renderAplazado) return;
    renderAplazado = false;
    setTimeout(pedirRender, 250); // deja que el clic en un botón termine antes de redibujar
  });
}

// ------------------------------------------------------------------ eventos en vivo

function conectar() {
  const fuente = new EventSource('/api/eventos');
  const conexion = $('#conexion');
  fuente.addEventListener('open', () => {
    conexion.textContent = 'Conectado';
    conexion.dataset.estado = 'ok';
  });
  fuente.addEventListener('error', () => {
    conexion.textContent = 'Reconectando…';
    conexion.dataset.estado = 'caido';
  });

  fuente.addEventListener('inicial', (e) => {
    const d = JSON.parse(e.data);
    estado.motor = d.motor;
    estado.motorNombre = d.motor_nombre ?? 'Claude Code';
    estado.coordinador = d.coordinador_por_defecto;
    estado.areas = new Map(d.areas.map((a) => [a.id, a]));
    estado.agentes = new Map(d.agentes.map((a) => [a.id, a]));
    estado.tareas = new Map(d.tareas.map((t) => [t.id, t]));
    estado.programaciones = new Map((d.programaciones ?? []).map((p) => [p.id, p]));
    estado.avisos = new Map((d.avisos ?? []).map((a) => [a.id, a]));
    estado.comandos = d.comandos ?? [];
    estado.pausas = d.pausas ?? estado.pausas;
    estado.gasto = d.gasto ?? null;
    actualizarBandaGasto();
    $('#banda-reinicio').hidden = true;
    if (d.reinicio) pedirReinicio();
    if (!estado.actividad.length) {
      estado.actividad = d.tareas
        .flatMap((t) => t.actividad.map((a) => ({ ...a, agente: t.agente, tarea: t.id })))
        .sort((a, b) => a.t - b.t)
        .slice(-150);
    }
    $('#titulo-oficina').textContent = d.oficina.nombre;
    $('#empresa').textContent = d.oficina.empresa;
    document.title = d.oficina.empresa ? `${d.oficina.nombre} · ${d.oficina.empresa}` : d.oficina.nombre;
    estado.ejemplos = d.oficina.ejemplos ?? [];
    $('#ejemplos').replaceChildren(...estado.ejemplos.map((x) => el('button', { type: 'button' }, x)));
    const motor = $('#motor');
    motor.hidden = false;
    motor.dataset.motor = d.motor;
    motor.textContent = d.motor === 'simulado' ? 'Modo simulado' : estado.motorNombre;
    motor.title = d.motor === 'simulado' ? 'Los agentes son de práctica: no usan IA.' : `Cada agente trabaja con ${estado.motorNombre} en este equipo.`;
    opcionesAgentes($('#peticion-agente'));
    actualizarDestino();
    dibujarParticipantes();
    estado.tema = d.tema ?? null;
    if (estado.config?.probando) estado.config.probando = null;
    if (estado.config) estado.config.miniaturas?.clear();
    aplicarVocabulario(d.tema);
    ponerModo(estado.modo ?? 'peticion');
    estado.oficina.cargar(d);
    const primeraCarga = !estado.listo;
    estado.listo = true;
    if (primeraCarga && !recorridoVisto()) setTimeout(abrirRecorrido, 600);
    actualizarBanda();
    pedirRender();
  });

  fuente.addEventListener('agente', (e) => {
    const a = JSON.parse(e.data);
    estado.agentes.set(a.id, a);
    estado.oficina.actualizarAgente(a);
    actualizarBanda();
    pedirRender();
  });

  fuente.addEventListener('tarea', (e) => {
    const t = JSON.parse(e.data);
    const previa = estado.tareas.get(t.id);
    estado.tareas.set(t.id, t);
    if (previa && previa.estado !== t.estado) {
      if (t.estado === 'pregunta') {
        avisar(`${nombreAgente(t.agente)} te hizo una pregunta.`);
        anunciar(`${nombreAgente(t.agente)} pregunta: ${t.pregunta?.texto ?? ''}`);
      }
      if (t.estado === 'fallida' && !String(t.error).startsWith('No se pudo hacer porque')) {
        anunciar(`Falló ${t.folio}, ${t.titulo}`);
        avisar(`Falló ${t.folio}. Está en «Necesitan tu atención».`, 'error');
      }
      if (t.estado === 'hecha' && !t.padre) {
        avisar(`${nombreAgente(t.agente)} te respondió: «${t.titulo}».`);
        anunciar(`${t.folio} entregada`);
      } else if (t.estado === 'hecha' && !['consolidacion'].includes(t.tipo)) anunciar(`${nombreAgente(t.agente)} terminó ${t.folio}`);
    }
    if (estado.detalleCompleto?.id === t.id) {
      const conocidas = estado.detalleCompleto.actividad;
      const ultima = conocidas[conocidas.length - 1]?.t ?? 0;
      estado.detalleCompleto = { ...estado.detalleCompleto, ...t, actividad: [...conocidas, ...t.actividad.filter((a) => a.t > ultima)] };
    }
    pedirRender();
  });

  fuente.addEventListener('actividad', (e) => {
    const { tarea, agente, entrada } = JSON.parse(e.data);
    if (/^(Creada\.|Sesión )/.test(entrada.texto)) return; // ruido: no dice nada del trabajo
    estado.actividad.push({ ...entrada, agente, tarea });
    if (estado.actividad.length > 200) estado.actividad.splice(0, estado.actividad.length - 200);
    if (entrada.tipo === 'delegacion') anunciar(`${nombreAgente(agente)}: ${entrada.texto}`);
    if (estado.pestana === 'actividad' && estado.vistaActividad === 'vivo') pedirRender();
  });

  fuente.addEventListener('traspaso', (e) => estado.oficina.traspaso(JSON.parse(e.data)));
  fuente.addEventListener('borradas', (e) => {
    const ids = new Set(JSON.parse(e.data).ids);
    for (const [id, t] of estado.tareas) if (ids.has(id) || ids.has(t.raiz)) estado.tareas.delete(id);
    estado.actividad = estado.actividad.filter((a) => !a.tarea || estado.tareas.has(a.tarea));
    if (estado.tareaAbierta && !estado.tareas.has(estado.tareaAbierta)) {
      estado.tareaAbierta = null;
      estado.detalleCompleto = null;
    }
    if (estado.historial.cargado) cargarHistorial(true);
    pedirRender();
  });
  fuente.addEventListener('reinicio', () => pedirReinicio());
  fuente.addEventListener('gasto', (e) => {
    estado.gasto = JSON.parse(e.data);
    actualizarBandaGasto();
    pedirRender();
  });
  fuente.addEventListener('pausas', (e) => {
    estado.pausas = JSON.parse(e.data);
    actualizarBanda();
    pedirRender();
  });

  fuente.addEventListener('programacion', (e) => {
    const p = JSON.parse(e.data);
    estado.programaciones.set(p.id, p);
    pedirRender();
  });
  fuente.addEventListener('programacion-borrada', (e) => {
    estado.programaciones.delete(JSON.parse(e.data).id);
    pedirRender();
  });
  fuente.addEventListener('aviso', (e) => {
    const a = JSON.parse(e.data);
    const nuevo = !estado.avisos.has(a.id) || (estado.avisos.get(a.id).veces !== a.veces && !a.atendido);
    estado.avisos.set(a.id, a);
    if (nuevo && !a.atendido) {
      const texto = a.tipo === 'alerta' ? `Alerta: ${a.titulo}. ${a.texto}` : `Recordatorio: ${a.texto}`;
      avisar(texto, a.tipo === 'alerta' ? 'error' : 'info');
      anunciar(texto);
    }
    pedirRender();
  });
}

// ------------------------------------------------------------------ arranque

function anchoPanel() {
  const r = $('#panel').getBoundingClientRect();
  return window.innerWidth > 900 ? r.width + 24 : 0;
}
function altoInferior() {
  const caja = $('#peticion').getBoundingClientRect().height;
  return window.innerWidth > 900 ? caja + 24 : window.innerHeight * 0.42 + caja + 24;
}

// Lo que muestra la pantalla de la plaza: datos reales del tablero.
function datosPlaza() {
  const raices = [...estado.tareas.values()].filter((t) => !t.archivada && esRaiz(t));
  const enMarcha = raices.filter((t) => !TERMINALES.has(t.estado)).length;
  const porRevisar = raices.filter((t) => t.estado === 'hecha' && t.revision === 'pendiente').length;
  const trabajando = [...estado.agentes.values()].filter((a) => a.estado === 'trabajando').length;
  return [
    { n: enMarcha, texto: 'en marcha', color: '#8FB5FF' },
    { n: porRevisar, texto: 'por revisar', color: porRevisar ? '#3DDC97' : '#6B7A90' },
    { n: trabajando, texto: 'trabajando', color: '#FFD49A' },
  ];
}

estado.oficina = new Oficina($('#lienzo'), {
  alSeleccionar: (id) => seleccionarAgente(id),
  margenDerecho: anchoPanel,
  margenInferior: altoInferior,
  datosPlaza,
});

// Día y noche. Sin elección guardada sigue la hora: de 19:00 a 7:00 es de noche.
function ambienteGuardado() {
  try {
    return localStorage.getItem('aw-ambiente');
  } catch {
    return null;
  }
}
function esDeNoche() {
  const elegido = ambienteGuardado();
  if (elegido === 'noche' || elegido === 'dia') return elegido === 'noche';
  const h = new Date().getHours();
  return h >= 19 || h < 7;
}
function aplicarAmbiente(inmediato = false) {
  const noche = esDeNoche();
  document.body.dataset.ambiente = noche ? 'noche' : 'dia';
  estado.oficina.ponerNoche(noche, inmediato);
  const b = $('#ambiente');
  b.setAttribute('aria-pressed', String(noche));
  const rotulo = noche ? 'Cambiar a modo día' : 'Cambiar a modo noche';
  b.title = rotulo;
  b.setAttribute('aria-label', rotulo);
}
$('#ayuda').addEventListener('click', abrirRecorrido);
$('#ambiente').addEventListener('click', () => {
  try {
    localStorage.setItem('aw-ambiente', esDeNoche() ? 'dia' : 'noche');
  } catch {}
  aplicarAmbiente();
});
aplicarAmbiente(true);
setInterval(() => ambienteGuardado() || aplicarAmbiente(), 60_000);
window.addEventListener('resize', () => estado.oficina.encuadrar());
instalarControles();
// La caja de pedidos cambia de alto (modo, texto, plegada): la oficina se
// vuelve a encuadrar en el espacio que queda y los avisos se apoyan encima.
// Ancho del panel: se arrastra su borde izquierdo (o flechas con el foco en él).
// Se recuerda entre visitas; doble clic vuelve al ancho de siempre.
{
  const tirador = $('#panel-tirador');
  const POR_DEFECTO = 392;
  const limites = () => [340, Math.max(340, Math.min(820, Math.round(window.innerWidth * 0.62)))];
  const poner = (ancho, guardar = true) => {
    const [min, max] = limites();
    const w = Math.round(Math.min(max, Math.max(min, ancho)));
    document.documentElement.style.setProperty('--panel-ancho-usuario', `${w}px`);
    tirador.setAttribute('aria-valuemin', String(min));
    tirador.setAttribute('aria-valuemax', String(max));
    tirador.setAttribute('aria-valuenow', String(w));
    if (guardar) {
      try {
        localStorage.setItem('aw-panel-ancho', String(w));
      } catch {}
    }
    estado.oficina?.reencuadrarSiIntacta();
    return w;
  };
  let inicial = POR_DEFECTO;
  try {
    inicial = Number(localStorage.getItem('aw-panel-ancho')) || POR_DEFECTO;
  } catch {}
  poner(inicial, false);
  let arrastre = null;
  tirador.addEventListener('pointerdown', (e) => {
    tirador.setPointerCapture(e.pointerId);
    arrastre = { x: e.clientX, ancho: $('#panel').getBoundingClientRect().width };
    tirador.dataset.arrastrando = 'si';
    document.body.dataset.arrastrandoPanel = 'si';
  });
  tirador.addEventListener('pointermove', (e) => {
    if (arrastre) poner(arrastre.ancho + (arrastre.x - e.clientX), false);
  });
  const soltar = () => {
    if (!arrastre) return;
    arrastre = null;
    delete tirador.dataset.arrastrando;
    delete document.body.dataset.arrastrandoPanel;
    poner($('#panel').getBoundingClientRect().width);
  };
  tirador.addEventListener('pointerup', soltar);
  tirador.addEventListener('pointercancel', soltar);
  tirador.addEventListener('dblclick', () => poner(POR_DEFECTO));
  tirador.addEventListener('keydown', (e) => {
    const ancho = $('#panel').getBoundingClientRect().width;
    if (e.key === 'ArrowLeft') poner(ancho + 32);
    else if (e.key === 'ArrowRight') poner(ancho - 32);
    else if (e.key === 'Home') poner(limites()[1]);
    else if (e.key === 'End') poner(limites()[0]);
    else return;
    e.preventDefault();
  });
  window.addEventListener('resize', () => poner($('#panel').getBoundingClientRect().width, false));
}

new ResizeObserver(() => {
  document.documentElement.style.setProperty('--alto-caja', `${Math.round($('#peticion').getBoundingClientRect().height)}px`);
  estado.oficina.reencuadrarSiIntacta(); // si moviste la cámara, se respeta
}).observe($('#peticion'));
$('#peticion-plegar').addEventListener('click', () => plegarCaja($('#peticion').dataset.plegada !== 'true'));
{
  let guardada = null;
  try {
    guardada = localStorage.getItem('aw-caja-plegada');
  } catch {}
  plegarCaja(guardada === null ? window.innerWidth <= 900 : guardada === 'true', false);
}
conectar();
