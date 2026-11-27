// Interface: live connection with the server, panel (board, scheduler,
// agent, activity), request box (request or chain) and text mode.
// All content that comes from the agents is set with textContent: it is never
// interpreted as HTML.
import { Office, detailText, STATES as OFFICE_STATES } from './office/office.mjs';
import { drawThumbnail } from './office/thumbnail.mjs';

const $ = (sel) => document.querySelector(sel);

function el(label, attributes = {}, ...children) {
  const node = document.createElement(label);
  for (const [k, v] of Object.entries(attributes ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'style') for (const [p, val] of Object.entries(v)) node.style.setProperty(p, val);
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k === 'value') node.value = v;
    else if (k === 'checked') node.checked = Boolean(v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const h of children.flat(Infinity)) {
    if (h === null || h === undefined || h === false) continue;
    node.append(h instanceof Node ? h : document.createTextNode(String(h)));
  }
  return node;
}

// ------------------------------------------------------------------ state

const status = {
  ready: false,
  attachments: new Map(), // key (request, r:<id>, c:<id>) → [{ id, type, name, path?, view?, uploading? }]
  metrics: new Map(),
  office: null,
  engine: null,
  coordinator: null,
  areas: new Map(),
  agents: new Map(),
  tasks: new Map(),
  jobs: new Map(),
  notices: new Map(),
  commands: [],
  activity: [],
  tab: 'board',
  openTask: null,
  fullDetail: null,
  selectedAgent: null,
  view: 'office',
  mode: 'request',
  participants: [],
  form: null, // draft of a scheduled task being edited
  openJob: null,
  confirmDeleted: null,
  drafts: {},
  subview: 'answer',
  pauses: { office: false, areas: [], agents: [] },
  editing: null,
  activityView: 'live',
  activityFilter: { area: '', milestones: false, group: 'request' },
  openSections: new Set(),
  openGroups: new Set(), // what you expanded (details, steps, earlier answers): stays open when redrawing
  history: { q: '', items: [], total: 0, page: 0, loaded: false, loading: false },
  confirmDelete: null,
  config: null, // the open settings: { section, view, previewing, … }
  theme: null,
};

const TABS = ['board', 'scheduler', 'agent', 'activity'];
const TERMINAL = new Set(['done', 'failed', 'cancelled']);

// ------------------------------------------------------------------ texts and time

const hourFormat = new Intl.DateTimeFormat('es-CO', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dayFormat = new Intl.DateTimeFormat('es-CO', { weekday: 'short' });
const dateFormat = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short' });

function ago(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 45) return 'hace un momento';
  const m = Math.round(s / 60);
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  return dateFormat.format(ms);
}
function duration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${s % 60 ? `${s % 60} s` : ''}`.trim();
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}
function when(ms) {
  if (!ms) return '—';
  const f = new Date(ms);
  const today = new Date();
  const tomorrow = new Date();
  tomorrow.setDate(today.getDate() + 1);
  const hour = hourFormat.format(f);
  if (f.toDateString() === today.toDateString()) return `hoy ${hour}`;
  if (f.toDateString() === tomorrow.toDateString()) return `mañana ${hour}`;
  if (ms - Date.now() < 6 * 86400_000) return `${dayFormat.format(f).replace('.', '')} ${hour}`;
  return `${dateFormat.format(f)} ${hour}`;
}

const STATUS_NAME = { question: 'Espera tu respuesta', pending: 'En la fila', in_progress: 'Trabajando', waiting: 'Esperando a su equipo', done: 'Terminada', failed: 'Falló', cancelled: 'Cancelada' };
const TYPE_NAME = { request: 'Petición', subtask: 'Encargo', consolidation: 'Respuesta final', chain: 'Tarea en cadena', step: 'Paso de una cadena' };
const PRIORITY_NAME = { urgent: 'Urgente', normal: 'Normal', low: 'Baja' };
const JOB_TYPES = {
  request: { name: 'Petición a un agente', note: 'usa IA' },
  reminder: { name: 'Recordatorio', note: 'sin IA' },
  verify: { name: 'Revisar web o servicio', note: 'sin IA' },
  command: { name: 'Comando del catálogo', note: 'sin IA' },
};

const agentName = (id) => status.agents.get(id)?.name ?? id;
const colorOf = (agentId) => status.areas.get(status.agents.get(agentId)?.area)?.color ?? '#B8C4D1';
const aiAgents = () => [...status.agents.values()].filter((a) => a.type !== 'automaton');
const shortRole = (a) => `${a.role.charAt(0).toLowerCase()}${a.role.slice(1)}`;

// ------------------------------------------------------------------ on-screen notices

let noticeTimer = null;
function notify(text, type = 'info') {
  const a = $('#notice');
  a.textContent = text;
  a.dataset.type = type;
  a.dataset.visible = 'true';
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (a.dataset.visible = 'false'), type === 'error' ? 6500 : 3200);
}
function announce(text) {
  $('#announcements').textContent = text;
}

// ------------------------------------------------------------------ theme vocabulary
// What the theme calls things («misión» instead of «petición», «cuartel» instead of «oficina»).
const VOCABULARY_BASE = { office: 'office', the_office: 'la oficina', to_the_office: 'a la oficina', of_the_office: 'de la oficina', request: 'petición', requests: 'requests', new_request: 'Nueva petición', send: 'Enviar petición', assignment: 'assignment', assignments: 'assignments', delivery: 'delivery', agent: 'agent', agents: 'agents', director: 'director', team: 'team' };
let vocabulary = VOCABULARY_BASE;
function v(key) {
  return vocabulary[key] ?? VOCABULARY_BASE[key] ?? key;
}
function applyVocabulary(theme) {
  vocabulary = { ...VOCABULARY_BASE, ...(theme?.vocabulary ?? {}) };
  const title = $('.request-head h2');
  if (title) title.textContent = v('new_request');
  $('#request')?.setAttribute('aria-label', v('new_request'));
  const mode = document.querySelector('.mode[data-mode="request"]');
  if (mode) mode.textContent = v('request').charAt(0).toUpperCase() + v('request').slice(1);
  document.documentElement.dataset.theme = theme?.id ?? 'office';
}

// ------------------------------------------------------------------ API

async function send(filePath, body = {}) {
  const r = await fetch(filePath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' });
  const data = await r.json().catch(() => ({}));
  if (r.status === 404 && data.error === 'No existe.') {
    askRestart('El servidor que está corriendo es anterior a esta pantalla y no conoce esa acción.');
    throw new Error('El servidor necesita reiniciarse para hacer eso.');
  }
  if (!r.ok) throw new Error(data.error ?? `Error ${r.status}`);
  return data;
}
function askRestart(reason = 'El programa o la configuración cambiaron desde que arrancó el servidor.') {
  $('#restart-banner-text').textContent = `${reason} Para usar la versión nueva, corre «oficina reiniciar» en una terminal (espera a que terminen los que trabajan) y recarga esta página.`;
  $('#restart-banner').hidden = false;
}
async function attempt(promise, success) {
  try {
    const r = await promise;
    if (success) notify(success);
    return r;
  } catch (e) {
    notify(e.message, 'error');
    return null;
  }
}

// ------------------------------------------------------------------ render

let pendingRender = false;
let deferredRender = false;
let forcedRender = false;
function askRender(force = false) {
  // force: redraw even with the cursor in a field (when saving a form, for example).
  if (force) forcedRender = true;
  if (pendingRender) return;
  pendingRender = true;
  requestAnimationFrame(() => {
    pendingRender = false;
    const f = forcedRender;
    forcedRender = false;
    render(f);
  });
}

// Legend over the office: how many agents are in each state. Choosing one
// highlights those agents and dims the rest; choosing it again removes it.
function updateLegend() {
  const box = $('#states-legend');
  if (!box) return;
  box.hidden = status.view === 'text';
  const accounts = {};
  for (const a of status.agents.values()) accounts[a.status] = (accounts[a.status] ?? 0) + 1;
  const visible = Object.entries(OFFICE_STATES).filter(([k]) => accounts[k] || ['working', 'waiting', 'free'].includes(k));
  const highlighted = status.highlighted ?? null;
  if (highlighted && !accounts[highlighted]) {
    status.highlighted = null;
    status.office.highlight(null);
  }
  box.replaceChildren(
    ...visible.map(([key, e]) =>
      el(
        'button',
        {
          type: 'button',
          class: 'status-legend',
          dataset: { status: key },
          style: { '--color-estado': e.color },
          'aria-pressed': String(status.highlighted === key),
          disabled: !accounts[key],
          title: accounts[key] ? `Resaltar en la oficina a quienes están: ${e.name.toLowerCase()}` : `Nadie está: ${e.name.toLowerCase()}`,
          onclick: () => {
            status.highlighted = status.highlighted === key ? null : key;
            status.office.highlight(status.highlighted);
            updateLegend();
          },
        },
        el('i', { 'aria-hidden': 'true' }),
        el('b', {}, String(accounts[key] ?? 0)),
        el('span', {}, e.name),
      ),
    ),
  );
}

function render(force = false) {
  if (!status.ready) return;
  updateLegend();
  const inConfig = Boolean(status.config);
  $('.tabs').hidden = inConfig;
  $('#view-config').hidden = !inConfig;
  $('#settings').setAttribute('aria-pressed', String(inConfig));
  for (const p of TABS) {
    $(`#tab-${p}`).setAttribute('aria-selected', String(status.tab === p));
    $(`#view-${p}`).hidden = inConfig || status.tab !== p;
  }
  const noticesPending = [...status.notices.values()].filter((a) => !a.handled).length;
  const badge = $('#board-badge');
  badge.hidden = !noticesPending;
  badge.textContent = String(noticesPending);

  const body = $('.panel-body');
  const scroll = body.scrollTop;
  const active = document.activeElement;
  // While you type in the panel it is not redrawn, so what you have written is not lost.
  if (!force && active && body.contains(active) && active.matches('textarea, input:not([type="checkbox"])')) {
    deferredRender = true;
    return;
  }
  const inForm = false;
  if (inConfig) {
    $('#view-config').replaceChildren(settingsView());
    body.scrollTop = scroll;
    if (status.view === 'text') $('#mode-text').replaceChildren(...textView());
    return;
  }
  if (status.tab === 'board') $('#view-board').replaceChildren(status.openTask ? taskView() : boardView());
  if (status.tab === 'scheduler' && !inForm) $('#view-scheduler').replaceChildren(schedulerView());
  if (status.tab === 'agent') $('#view-agent').replaceChildren(agentView());
  if (status.tab === 'activity') $('#view-activity').replaceChildren(activityView());
  body.scrollTop = scroll;
  if (status.view === 'text') $('#mode-text').replaceChildren(...textView());
}

// ------------------------------------------------------------------ the process of a request

const STAGES = ['Recibida', 'Análisis', 'Ejecución', 'Consolidación', 'Entrega', 'Aprobada'];

function tree(t) {
  const output = [];
  const lower = (x) => {
    for (const id of x.children ?? []) {
      const h = status.tasks.get(id);
      if (h) {
        output.push(h);
        lower(h);
      }
    }
  };
  lower(t);
  return output;
}
const rootOf = (t) => status.tasks.get(t.root) ?? t;
const isRoot = (t) => !t.parent;
const thisRound = (root, list) => list.filter((h) => (h.round ?? 1) === (root.round ?? 1));

/** Where a request stands: process stage, short text and whether it needs something from you. */
function phase(t) {
  const children = thisRound(t, tree(t));
  const leads = children.length > 0 || (status.agents.get(t.agent)?.coordinator && t.type === 'request');
  const stages = t.type === 'chain' || !leads ? ['Recibida', 'Ejecución', 'Entrega', 'Aprobada'] : STAGES;
  let stage;
  let name;
  let key;
  if (t.status === 'cancelled') [stage, name, key] = [null, 'Cancelada', 'cancelled'];
  else if (t.status === 'failed') [stage, name, key] = [null, 'Falló', 'failed'];
  else if (t.status === 'done' && t.review === 'rehearsal') [stage, name, key] = ['Entrega', 'Ensayo terminado', 'approved'];
  else if (t.status === 'done') [stage, name, key] = t.review === 'approved' ? ['Aprobada', 'Aprobada', 'approved'] : ['Entrega', 'Entregada, por revisar', 'delivery'];
  else if (t.status === 'pending') [stage, name, key] = ['Recibida', (t.round ?? 1) > 1 ? 'Cambios en la fila' : 'En la fila', 'row'];
  else if (t.status === 'in_progress' || t.status === 'question') [stage, name, key] = leads && stages.includes('Análisis') ? ['Análisis', 'En análisis', 'analysis'] : ['Ejecución', 'En ejecución', 'run'];
  else if (children.some((h) => h.type === 'consolidation' && h.parent === t.id && !TERMINAL.has(h.status))) [stage, name, key] = ['Consolidación', 'Consolidando', 'consolidation'];
  else [stage, name, key] = ['Ejecución', 'En ejecución', 'run'];
  const questions = [t, ...children].filter((h) => h.status === 'question');
  if (questions.length && !TERMINAL.has(t.status)) [name, key] = ['Necesita tu respuesta', 'question'];
  const alive = [t, ...children];
  if (!TERMINAL.has(t.status) && !questions.length && !alive.some((h) => h.status === 'in_progress') && alive.some((h) => h.status === 'pending' && isOnBreak(h.agent))) [name, key] = ['En pausa por orden tuya', 'pause'];
  const leaves = children.filter((h) => h.type !== 'consolidation' && !thisRound(t, (h.children ?? []).map((id) => status.tasks.get(id)).filter(Boolean)).length);
  return {
    stages,
    stage,
    name,
    key,
    questions,
    leaves,
    done: leaves.filter((h) => h.status === 'done').length,
    failed: leaves.filter((h) => h.status === 'failed' || h.status === 'cancelled').length,
    active: [t, ...children].filter((h) => h.status === 'in_progress'),
  };
}

function times(t) {
  const now = Date.now();
  const end = t.finished ?? now;
  return {
    row: (t.first_started ?? (TERMINAL.has(t.status) ? end : now)) - t.created,
    work: (t.work_ms ?? 0) + (t.status === 'in_progress' && t.started ? now - t.started : 0),
    total: end - t.created,
  };
}

/** Text that counts the time live since `since` (ms). */
function clock(since, prefix = '') {
  return el('span', { class: 'clock', dataset: { clock: String(since), prefix } }, `${prefix}${duration(Date.now() - since)}`);
}

// ------------------------------------------------------------------ safe markdown (creates only text nodes)

function inline(text) {
  const parts = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push(m[0].startsWith('**') ? el('strong', {}, m[0].slice(2, -2)) : el('code', {}, m[0].slice(1, -1)));
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function md(text) {
  const root = el('div', { class: 'md' });
  const lines = String(text ?? '').split('\n');
  let list = null;
  let paragraph = [];
  const closeParagraph = () => {
    if (paragraph.length) root.append(el('p', {}, inline(paragraph.join(' '))));
    paragraph = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('```')) {
      closeParagraph();
      list = null;
      const code = [];
      for (i++; i < lines.length && !lines[i].startsWith('```'); i++) code.push(lines[i]);
      root.append(el('pre', { class: 'output' }, code.join('\n')));
      continue;
    }
    // table: rows starting with «|»; if the second one is «|---|», the first one is the header
    if (/^\s*\|.*\|\s*$/.test(l)) {
      closeParagraph();
      list = null;
      const rows = [];
      for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) rows.push(lines[i]);
      i--;
      const cells = (f) => f.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const separator = (f) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(f);
      const withHeader = rows.length > 1 && separator(rows[1]);
      const body = rows.filter((f, k) => !(withHeader && k <= 1)).map(cells);
      root.append(
        el(
          'table',
          {},
          withHeader ? el('thead', {}, el('tr', {}, cells(rows[0]).map((c) => el('th', {}, inline(c))))) : null,
          el('tbody', {}, body.map((row) => el('tr', {}, row.map((c) => el('td', {}, inline(c)))))),
        ),
      );
      continue;
    }
    const title = l.match(/^(#{1,4})\s+(.*)$/);
    const item = l.match(/^\s*(?:[-*]|\d+[.)])\s+(.*)$/);
    if (title) {
      closeParagraph();
      list = null;
      root.append(el(title[1].length <= 2 ? 'h4' : 'h5', {}, inline(title[2])));
    } else if (item) {
      closeParagraph();
      if (!list) {
        list = el(/^\s*\d/.test(l) ? 'ol' : 'ul');
        root.append(list);
      }
      list.append(el('li', {}, inline(item[1])));
    } else if (!l.trim()) {
      closeParagraph();
      list = null;
    } else if (l.startsWith('>')) {
      closeParagraph();
      list = null;
      root.append(el('blockquote', {}, inline(l.replace(/^>\s?/, ''))));
    } else {
      list = null;
      paragraph.push(l.trim());
    }
  }
  closeParagraph();
  return root;
}

// ------------------------------------------------------------------ board

const isOnBreak = (agentId) => {
  const a = status.agents.get(agentId);
  return Boolean(a) && (status.pauses.office || status.pauses.areas.includes(a.area) || status.pauses.agents.includes(agentId));
};

async function sendOrder(order, scope = 'office', id = null) {
  const r = await attempt(send('/api/orders', { order, scope, id }));
  if (!r) return;
  const who = scope === 'office' ? 'Toda la oficina' : scope === 'area' ? status.areas.get(id)?.name : agentName(id);
  if (order === 'resume') notify(`${who}: de vuelta al trabajo.`);
  else if (order === 'stop') notify(`${who}: en descanso. ${r.stopped ? `${r.stopped} ${r.stopped === 1 ? 'tarea volvió' : 'tareas volvieron'} a la fila.` : 'No había nada en curso.'}`);
  else notify(`${who}: a descansar cuando termine lo que tiene en curso.`);
}

function updateBanner() {
  const p = status.pauses;
  const parts = [...p.areas.map((id) => status.areas.get(id)?.name ?? id), ...p.agents.map(agentName)];
  const active = p.office || parts.length > 0;
  $('#banner').hidden = !active;
  document.body.dataset.pause = String(active);
  const running = [...status.agents.values()].filter((a) => a.status === 'working' && isOnBreak(a.id)).length;
  $('#banner-text').textContent = `${p.office ? 'Toda la oficina está en descanso' : `En descanso: ${parts.join(', ')}`}. ${running ? `${running} ${running === 1 ? 'agente termina' : 'agentes terminan'} lo que tenía en curso.` : 'Nada nuevo empieza hasta reanudar.'}`;
}

// Spending cap with an API key: notice from 80 % and brake at 100 %.
function spendText(g) {
  const usd = g.limit.usd ? g.usd / g.limit.usd : 0;
  const tok = g.limit.tokens ? g.tokens / g.limit.tokens : 0;
  return usd >= tok ? `US$ ${g.usd.toFixed(2)} de US$ ${g.limit.usd}` : `${g.tokens.toLocaleString('es')} de ${g.limit.tokens.toLocaleString('es')} tokens`;
}
function updateSpendBanner() {
  const g = status.spend;
  const view = Boolean(g && g.fraction >= 0.8);
  $('#spend-banner').hidden = !view;
  if (!view) return;
  $('#spend-banner').dataset.reached = String(g.reached);
  $('#spend-banner-text').textContent = g.reached
    ? `Se llegó al tope de gasto de hoy con tu llave de API (${spendText(g)}). Lo que está trabajando termina; lo nuevo espera hasta mañana.`
    : `Hoy van ${spendText(g)} del tope de gasto con tu llave de API.`;
}

const lowercase = (x) => `${x.charAt(0).toLowerCase()}${x.slice(1)}`;

function shortStatus(t) {
  if (t.status === 'in_progress') {
    const a = status.agents.get(t.agent);
    return a?.task === t.id ? detailText(a) ?? 'Trabajando' : 'Trabajando';
  }
  if (t.status === 'pending') {
    if (isOnBreak(t.agent)) return "Descansa por orden tuya";
    if (status.spend?.reached && status.agents.get(t.agent)?.type !== 'automaton') return 'Espera: se llegó al tope de gasto de hoy';
    const waiting = (t.depends_on ?? []).map((id) => status.tasks.get(id)).filter((d) => d && d.status !== 'done');
    if (waiting.length) return `Espera a ${waiting.map((d) => agentName(d.agent)).join(' y ')}`;
    const row = queueOf(t.agent);
    const busy = status.agents.get(t.agent)?.status === 'working';
    const workstation = row.findIndex((x) => x.id === t.id) + 1;
    return busy || workstation > 1 ? `En la fila, puesto ${workstation}` : 'Por empezar';
  }
  return { waiting: 'Esperando a su equipo', question: 'Espera tu respuesta', done: 'Terminada', failed: 'Falló', cancelled: 'Cancelada' }[t.status] ?? t.status;
}

function taskRow(t, { actions = null, withFolio = true } = {}) {
  const title = t.type === 'consolidation' ? `Respuesta final de ${agentName(t.agent)}` : t.title;
  const tm = times(t);
  const meta = el('span', { class: 'row-meta' }, t.type === 'chain' ? (t.participants ?? []).map(agentName).join(' → ') : agentName(t.agent), ', ', lowercase(shortStatus(t)));
  if (t.status === 'in_progress') meta.append(', ', clock(Date.now() - tm.work));
  else if (t.status === 'done' && tm.work) meta.append(`, ${duration(tm.work)}`);
  return el(
    'li',
    { class: actions ? 'row-with-actions' : null },
    el(
      'button',
      { type: 'button', class: 'row', dataset: { status: t.status, priority: t.priority ?? 'normal' }, style: { '--color-area': colorOf(t.agent) }, onclick: () => openTask(t.id) },
      el('span', { class: 'row-title' }, t.priority === 'urgent' && !TERMINAL.has(t.status) ? el('span', { class: 'urgent-mark' }, 'Urgente') : null, withFolio && t.type !== 'consolidation' ? el('span', { class: 'folio' }, t.folio) : null, title),
      meta,
    ),
    actions,
  );
}

function textBox(key, placeholder, label) {
  return el('textarea', {
    class: 'answer',
    rows: '2',
    maxlength: '5000',
    placeholder,
    'aria-label': label,
    oninput: (e) => (status.drafts[key] = e.target.value),
  }, status.drafts[key] ?? '');
}

async function replyQuestion(t, chosen = null) {
  const key = `r:${t.id}`;
  const text = (chosen ?? status.drafts[key] ?? '').trim();
  if (uploading(key)) return notify('Espera a que terminen de subir los adjuntos.', 'error');
  const attachments = ready(key);
  if (!text && !attachments.length) return notify('Escribe la respuesta.', 'error');
  if (await attempt(send(`/api/tasks/${t.id}/reply`, { text, attachments }), `${agentName(t.agent)} ya tiene tu respuesta`)) {
    delete status.drafts[key];
    cleanAttachments(key);
  }
}

async function askChanges(t) {
  const key = `c:${t.id}`;
  const text = (status.drafts[key] ?? '').trim();
  if (uploading(key)) return notify('Espera a que terminen de subir los adjuntos.', 'error');
  const attachments = ready(key);
  if (!text && !attachments.length) return notify('Escribe qué hay que cambiar.', 'error');
  if (await attempt(send(`/api/tasks/${t.id}/changes`, { text, attachments }), `${agentName(t.agent)} ya tiene tu mensaje`)) {
    delete status.drafts[key];
    cleanAttachments(key);
  }
}

function questionOptions(t) {
  const options = t.question?.options ?? [];
  if (!options.length) return null;
  return el('div', { class: 'options', role: 'group', 'aria-label': 'Respuestas posibles' }, options.map((o) => el('button', { type: 'button', class: 'option', onclick: () => replyQuestion(t, o) }, o)));
}

function questionCard(t) {
  const root = rootOf(t);
  return el(
    'li',
    { class: 'attention', dataset: { type: 'question' } },
    el('p', { class: 'attention-head' }, el('strong', {}, `${agentName(t.agent)} te pregunta`), ' ', el('button', { type: 'button', class: 'link', onclick: () => openTask(root.id) }, root.title)),
    el('div', { class: 'question-text' }, md(cleanText(t.question?.text ?? ''))),
    questionOptions(t),
    sendingBox(`r:${t.id}`, t.question?.options?.length ? 'U otra respuesta…' : 'Tu respuesta…', `Respuesta para ${agentName(t.agent)}`, () => replyQuestion(t)),
  );
}

// ------------------------------------------------------------ attachments
// Images and files are uploaded to the office; folders are chosen from your Mac.

const ACCEPTS = 'image/png,image/jpeg,image/gif,image/webp,application/pdf,text/plain,text/markdown,text/csv,application/json,.md,.csv,.json,.txt';

function attachmentsOf(key) {
  if (!status.attachments.has(key)) status.attachments.set(key, []);
  return status.attachments.get(key);
}
function ready(key) {
  return (status.attachments.get(key) ?? []).filter((a) => !a.uploading && a.path).map(({ type, path: filePath, name }) => ({ type, path: filePath, name }));
}
function uploading(key) {
  return (status.attachments.get(key) ?? []).some((a) => a.uploading);
}
function cleanAttachments(key) {
  for (const a of status.attachments.get(key) ?? []) if (a.view?.startsWith('blob:')) URL.revokeObjectURL(a.view);
  status.attachments.delete(key);
  notifyAttachmentsChange(key);
}
function notifyAttachmentsChange(key) {
  if (key === 'requested') return drawRequestedAttachments();
  // Redraws even while you type, and puts the cursor back where it was.
  const active = document.activeElement;
  const inBox = active?.dataset?.key;
  const [ini, end] = inBox ? [active.selectionStart, active.selectionEnd] : [0, 0];
  render(true);
  if (inBox) {
    const updated = document.querySelector(`textarea[data-key="${CSS.escape(inBox)}"]`);
    updated?.focus();
    updated?.setSelectionRange(ini, end);
  }
}

async function uploadFiles(key, files) {
  const list = attachmentsOf(key);
  for (const file of [...files]) {
    if (list.length >= 10) {
      notify('Máximo 10 adjuntos por mensaje.', 'error');
      break;
    }
    const type = file.type || ({ md: 'text/markdown', csv: 'text/csv', json: 'application/json', txt: 'text/plain' }[file.name.split('.').pop()?.toLowerCase()] ?? '');
    const a = { id: Math.random().toString(36).slice(2), type: type.startsWith('image/') ? 'image' : 'file', name: file.name || 'imagen pegada.png', uploading: true, view: type.startsWith('image/') ? URL.createObjectURL(file) : null };
    list.push(a);
    notifyAttachmentsChange(key);
    try {
      const r = await fetch('/api/attachments', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': type || 'application/octet-stream', 'X-Nombre': encodeURIComponent(a.name) }, body: file });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error ?? 'No se pudo subir.');
      Object.assign(a, { path: data.path, name: data.name, type: data.type, uploading: false });
    } catch (e) {
      list.splice(list.indexOf(a), 1);
      notify(`${a.name}: ${e.message}`, 'error');
    }
    notifyAttachmentsChange(key);
  }
}

function removeAttachment(key, id) {
  const list = attachmentsOf(key);
  const i = list.findIndex((a) => a.id === id);
  if (i >= 0) {
    if (list[i].view?.startsWith('blob:')) URL.revokeObjectURL(list[i].view);
    list.splice(i, 1);
  }
  notifyAttachmentsChange(key);
}

/** Chips for what was attached: thumbnail for an image, icon for a folder or file, and × to remove. */
function drawRequestedAttachments() {
  const row = $('#request-attachments');
  if (!row) return;
  row.replaceChildren(attachButton('requested'), attachmentsChips('requested') ?? el('span', { class: 'row-meta attachments-help' }, 'Adjunta imágenes, archivos o carpetas. Enter envía; Mayúsculas+Enter, otra línea.'));
}

function attachmentsChips(key) {
  const list = status.attachments.get(key) ?? [];
  if (!list.length) return null;
  return el(
    'ul',
    { class: 'attachments', 'aria-label': 'Adjuntos' },
    list.map((a) =>
      el(
        'li',
        { class: 'attachment', dataset: { type: a.type, uploading: a.uploading ? 'yes' : 'no' }, title: a.type === 'folder' ? cleanText(a.path) : a.name },
        a.view ? el('img', { src: a.view, alt: '' }) : el('span', { class: 'attachment-icon', 'aria-hidden': 'true' }, a.type === 'folder' ? '▤' : '▧'),
        el('span', { class: 'attachment-name' }, a.uploading ? `Subiendo ${a.name}…` : a.name),
        el('button', { type: 'button', class: 'attachment-remove', 'aria-label': `Quitar ${a.name}`, onclick: () => removeAttachment(key, a.id) }, '×'),
      ),
    ),
  );
}

let openMenu = null;
let anchorMenu = null;
/** The paperclip: a menu with «Imagen o archivo» and «Carpeta de tu Mac». */
function attachButton(key) {
  const input = el('input', { type: 'file', multiple: true, accept: ACCEPTS, hidden: true, onchange: (e) => (uploadFiles(key, e.target.files), (e.target.value = '')) });
  const open = openMenu === key;
  return el(
    'div',
    { class: 'attach' },
    input,
    el('button', { type: 'button', class: 'attach-button', 'aria-label': 'Adjuntar', title: 'Adjuntar una imagen, un archivo o una carpeta', 'aria-expanded': String(open), onclick: (e) => (e.stopPropagation(), (anchorMenu = e.currentTarget.getBoundingClientRect()), (openMenu = open ? null : key), notifyAttachmentsChange(key)) }, clipIcon()),
    open
      ? el(
          'div',
          // Fixed on the screen, over the paperclip: so the box it sits in does not clip it.
          { class: 'attach-menu', role: 'menu', style: anchorMenu ? { left: `${Math.round(anchorMenu.left)}px`, bottom: `${Math.round(window.innerHeight - anchorMenu.top + 6)}px` } : null },
          el('button', { type: 'button', role: 'menuitem', onclick: () => ((openMenu = null), input.click(), notifyAttachmentsChange(key)) }, 'Imagen o archivo…'),
          el('button', { type: 'button', role: 'menuitem', onclick: () => ((openMenu = null), notifyAttachmentsChange(key), openSelectorFolders(key)) }, 'Carpeta de tu Mac…'),
          el('p', { class: 'row-meta' }, 'También puedes pegar o arrastrar imágenes.'),
        )
      : null,
  );
}
document.addEventListener('click', (e) => {
  if (openMenu && !e.target.closest?.('.attach')) {
    const c = openMenu;
    openMenu = null;
    notifyAttachmentsChange(c);
  }
});

function clipIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  const filePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  filePath.setAttribute('d', 'M13.5 7.5l-5.6 5.6a1.6 1.6 0 0 1-2.3-2.3l6-6a2.8 2.8 0 0 1 4 4l-6.4 6.4a4 4 0 0 1-5.7-5.7l5.8-5.8');
  svg.append(filePath);
  return svg;
}

/** Pasting or dropping images in a text field attaches them. */
function acceptFlush(node, key) {
  node.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files ?? [])];
    if (!files.length) return;
    e.preventDefault();
    uploadFiles(key, files);
  });
  node.addEventListener('dragover', (e) => {
    if ([...(e.dataTransfer?.types ?? [])].includes('Files')) {
      e.preventDefault();
      node.closest('.send-box, .request')?.setAttribute('data-dropping', 'yes');
    }
  });
  node.addEventListener('dragleave', () => node.closest('.send-box, .request')?.removeAttribute('data-dropping'));
  node.addEventListener('drop', (e) => {
    node.closest('.send-box, .request')?.removeAttribute('data-dropping');
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    uploadFiles(key, e.dataTransfer.files);
  });
}

// Folder picker: browses your home folder (without hidden or system folders).
const selector = { key: null, data: null, loading: false, last: '' };
async function openSelectorFolders(key, filePath = selector.last) {
  selector.key = key;
  selector.loading = true;
  drawSelector();
  try {
    const r = await fetch(`/api/folders?path=${encodeURIComponent(filePath ?? '')}`, { credentials: 'same-origin' });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    selector.data = data;
    selector.last = data.path;
  } catch (e) {
    notify(e.message || 'No se pudo abrir esa carpeta.', 'error');
    if (!selector.data) selector.key = null;
  }
  selector.loading = false;
  drawSelector();
}
function closeSelector() {
  selector.key = null;
  selector.onChoose = null;
  drawSelector();
}
function drawSelector() {
  let layer = $('#selector-folders');
  if (!selector.key) {
    layer?.remove();
    return;
  }
  if (!layer) {
    layer = el('div', { id: 'selector-folders', class: 'dialog-layer', onclick: (e) => e.target === layer && closeSelector() });
    document.body.append(layer);
    layer.addEventListener('keydown', (e) => e.key === 'Escape' && closeSelector());
  }
  const d = selector.data;
  layer.replaceChildren(
    el(
      'div',
      { class: 'dialog selector', role: 'dialog', 'aria-modal': 'true', 'aria-label': selector.onChoose ? 'Elegir una carpeta' : 'Adjuntar una carpeta' },
      el('h2', {}, selector.onChoose ? 'Elegir una carpeta' : 'Adjuntar una carpeta'),
      el('p', { class: 'row-meta' }, selector.onChoose ? 'El agente podrá leerla. Solo carpetas dentro de tu carpeta personal.' : 'Los agentes de la petición podrán leerla. Solo carpetas dentro de tu carpeta personal.'),
      el('div', { class: 'selector-path' }, d?.parent ? el('button', { type: 'button', class: 'button small-button', onclick: () => openSelectorFolders(selector.key, d.parent) }, '← Subir') : null, el('strong', {}, d?.short ?? '~')),
      el(
        'ul',
        { class: 'selector-list', 'aria-busy': String(selector.loading) },
        d?.folders.length ? d.folders.map((c) => el('li', {}, el('button', { type: 'button', onclick: () => openSelectorFolders(selector.key, c.path) }, el('span', { 'aria-hidden': 'true' }, '▸ '), c.name))) : el('li', { class: 'row-meta' }, selector.loading ? 'Abriendo…' : 'Sin subcarpetas.'),
      ),
      el(
        'div',
        { class: 'actions' },
        el('button', { type: 'button', class: 'button', onclick: closeSelector }, 'Cancelar'),
        el(
          'button',
          {
            type: 'button',
            class: 'primary-button',
            disabled: !d?.parent,
            title: d?.parent ? '' : 'Elige una carpeta dentro de tu carpeta personal',
            onclick: () => {
              if (selector.onChoose) {
                const onChoose = selector.onChoose;
                selector.onChoose = null;
                closeSelector();
                onChoose(d.path);
                return;
              }
              const list = attachmentsOf(selector.key);
              if (!list.some((a) => a.path === d.path)) list.push({ id: Math.random().toString(36).slice(2), type: 'folder', path: d.path, name: d.path.split('/').pop() });
              const c = selector.key;
              closeSelector();
              notifyAttachmentsChange(c);
            },
          },
          `${selector.onChoose ? 'Elegir' : 'Adjuntar'} ${d?.short ?? ''}`,
        ),
      ),
    ),
  );
  layer.querySelector('.selector-list button, .actions .button')?.focus();
}

function sendIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  const filePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  filePath.setAttribute('d', 'M10 16V4M4.5 9.5 10 4l5.5 5.5');
  svg.append(filePath);
  return svg;
}

/** One-line box that grows: Enter sends, Shift+Enter adds a line break. */
function sendingBox(key, placeholder, label, onSend, extra = null) {
  const area = el('textarea', {
      class: 'send-box-text',
      dataset: { key },
      rows: '1',
      maxlength: '5000',
      placeholder,
      'aria-label': label,
      oninput: (e) => {
        status.drafts[key] = e.target.value;
        e.target.style.height = 'auto';
        e.target.style.height = `${Math.min(e.target.scrollHeight, 180)}px`;
      },
      onkeydown: (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          onSend();
        }
      },
    }, status.drafts[key] ?? '');
  acceptFlush(area, key);
  return el(
    'div',
    { class: 'send-box-frame' },
    attachmentsChips(key),
    el('div', { class: 'send-box' }, attachButton(key), area, el('button', { type: 'button', class: 'send-box-button', 'aria-label': 'Enviar', title: 'Enviar (Enter). Mayúsculas+Enter: otra línea', onclick: onSend }, sendIcon())),
    extra,
  );
}

function deliveryCard(t) {
  const f = phase(t);
  return el(
    'li',
    { class: 'attention', dataset: { type: 'delivery' } },
    el('p', { class: 'attention-head' }, el('strong', {}, 'Entrega por revisar'), ' ', el('span', { class: 'folio' }, t.folio)),
    el('p', {}, el('strong', {}, t.title)),
    el('p', { class: 'contribution-summary' }, shortSummary(t, 200)),
    el('p', { class: 'row-meta' }, `${agentName(t.agent)} la entregó ${ago(t.finished)}`, f.leaves.length ? `, ${f.done} de ${f.leaves.length} encargos terminados` : '', f.failed ? `, ${f.failed} sin completar` : ''),
    el('div', { class: 'actions' }, el('button', { type: 'button', class: 'primary-button', onclick: () => openTask(t.id) }, 'Revisar entrega'), el('button', { type: 'button', class: 'button', onclick: () => attempt(send(`/api/tasks/${t.id}/approve`), `${t.folio} aprobada`) }, 'Aprobar')),
  );
}

// With several deliveries waiting, one card each buries everything else:
// they are grouped into one, with a row per delivery.
let confirmAllApprove = 0;
function deliveriesGroup(deliveries) {
  const ask = Date.now() - confirmAllApprove < 4000;
  const approveAll = async () => {
    if (!ask) {
      confirmAllApprove = Date.now();
      askRender();
      setTimeout(askRender, 4100);
      return;
    }
    confirmAllApprove = 0;
    let n = 0;
    for (const t of deliveries) if (await attempt(send(`/api/tasks/${t.id}/approve`))) n++;
    if (n) notify(`${n} ${n === 1 ? 'entrega aprobada' : 'entregas aprobadas'}`);
  };
  return el(
    'li',
    { class: 'attention', dataset: { type: 'delivery' } },
    el('p', { class: 'attention-head' }, el('strong', {}, `${deliveries.length} entregas por revisar`)),
    el(
      'ul',
      { class: 'deliveries' },
      deliveries.map((t) =>
        el(
          'li',
          {},
          el('button', { type: 'button', class: 'delivery-row', title: 'Revisar esta entrega', onclick: () => openTask(t.id) }, el('span', { class: 'row-title' }, el('span', { class: 'folio' }, t.folio), t.title), el('span', { class: 'row-meta' }, `${agentName(t.agent)}, ${ago(t.finished)}`)),
          el('button', { type: 'button', class: 'button', 'aria-label': `Aprobar ${t.folio}`, onclick: () => attempt(send(`/api/tasks/${t.id}/approve`), `${t.folio} aprobada`) }, 'Aprobar'),
        ),
      ),
    ),
    el('div', { class: 'actions' }, el('button', { type: 'button', class: 'button', dataset: { confirm: ask ? 'yes' : 'no' }, onclick: approveAll }, ask ? `Confirma: aprobar las ${deliveries.length} sin abrirlas` : 'Aprobar todas')),
  );
}

function failureCard(t) {
  return el(
    'li',
    { class: 'attention', dataset: { type: 'failure' } },
    el('p', { class: 'attention-head' }, el('strong', {}, 'Falló'), ' ', el('span', { class: 'folio' }, t.folio), ` ${t.title}`),
    el('p', { class: 'row-meta' }, `${agentName(t.agent)}: ${String(t.error ?? '').split('\n')[0].slice(0, 180)}`),
    el('div', { class: 'actions' }, t.type !== 'chain' ? el('button', { type: 'button', class: 'button', onclick: () => taskAction(t.id, 'retry') }, 'Reintentar') : null, el('button', { type: 'button', class: 'button', onclick: () => openTask(t.id) }, 'Ver')),
  );
}

function noticeCard(a) {
  const job = status.jobs.get(a.job);
  return el(
    'li',
    { class: 'attention', dataset: { type: a.type } },
    el('p', { class: 'attention-head' }, el('strong', {}, a.type === 'alert' ? 'Alerta' : 'Recordatorio'), ` ${a.title}`),
    el('p', {}, a.text),
    el('p', { class: 'row-meta' }, `${ago(a.t)}${a.times > 1 ? `, ${a.times} veces seguidas` : ''}`),
    el(
      'div',
      { class: 'actions' },
      job && a.type === 'alert' ? el('button', { type: 'button', class: 'button', onclick: () => executeJob(job.id) }, 'Revisar de nuevo') : null,
      el('button', { type: 'button', class: 'button', onclick: () => attempt(send(`/api/notices/${a.id}/handle`)) }, a.type === 'alert' ? 'Entendido' : 'Listo'),
    ),
  );
}

function stagesBar(f) {
  const current = f.stages.indexOf(f.stage);
  return el(
    'ol',
    { class: 'stages', 'aria-label': 'Etapas de la petición' },
    f.stages.map((name, i) => el('li', { dataset: { status: f.stage === 'Aprobada' || i < current ? 'done' : i === current ? 'current' : 'missing' }, 'aria-current': i === current ? 'step' : null }, name)),
  );
}

function requestCard(t) {
  const f = phase(t);
  const now = f.active.map((x) => `${agentName(x.agent)} (${lowercase(shortStatus(x))})`).join(', ');
  return el(
    'li',
    {},
    el(
      'button',
      { type: 'button', class: 'request-card', dataset: { phase: f.key }, style: { '--color-area': colorOf(t.agent) }, onclick: () => openTask(t.id) },
      el('span', { class: 'row-title' }, t.priority === 'urgent' ? el('span', { class: 'urgent-mark' }, 'Urgente') : null, el('span', { class: 'folio' }, t.folio), t.title),
      el('span', { class: 'request-line' }, el('span', { class: 'chip', dataset: { phase: f.key } }, f.name), t.rehearsal ? el('span', { class: 'chip', dataset: { rehearsal: 'yes' } }, 'Ensayo') : null, (t.round ?? 1) > 1 ? el('span', { class: 'chip' }, `Ronda ${t.round}`) : null, el('span', { class: 'row-meta' }, clock(t.created))),
      f.leaves.length
        ? el('span', { class: 'progress', role: 'img', 'aria-label': `${f.done} de ${f.leaves.length} encargos terminados` }, f.leaves.map((h) => el('i', { dataset: { status: h.status }, title: `${agentName(h.agent)}: ${shortStatus(h)}` })), el('span', { class: 'row-meta' }, `${f.done} de ${f.leaves.length}`))
        : null,
      el('span', { class: 'row-meta' }, now ? `Ahora: ${now}` : t.status === 'pending' ? `${agentName(t.agent)}: ${lowercase(shortStatus(t))}` : f.key === 'question' ? `${f.questions.map((d) => agentName(d.agent)).join(', ')} espera tu respuesta` : 'Encargos en la fila de cada agente'),
    ),
  );
}

function boardView() {
  const all = [...status.tasks.values()].filter((t) => !t.archived);
  const roots = all.filter(isRoot);
  const questions = all.filter((t) => t.status === 'question').sort((a, b) => (a.question?.t ?? 0) - (b.question?.t ?? 0));
  const deliveries = roots.filter((t) => t.status === 'done' && t.review === 'pending').sort((a, b) => a.finished - b.finished);
  const failures = all.filter((t) => t.status === 'failed' && !String(t.error).startsWith('No se pudo hacer porque') && (isRoot(t) ? Date.now() - t.finished < 86400_000 : !TERMINAL.has(rootOf(t).status)));
  const notices = [...status.notices.values()].filter((a) => !a.handled).sort((a, b) => (a.type === 'alert' ? 0 : 1) - (b.type === 'alert' ? 0 : 1) || b.t - a.t);
  const attention = questions.length + deliveries.length + failures.length + notices.length;
  const running = roots.filter((t) => !TERMINAL.has(t.status)).sort((a, b) => ({ urgent: 0, normal: 1, low: 2 })[a.priority] - ({ urgent: 0, normal: 1, low: 2 })[b.priority] || a.created - b.created);
  const closed = roots.filter((t) => TERMINAL.has(t.status) && !(t.status === 'done' && t.review === 'pending')).sort((a, b) => b.finished - a.finished);

  const node = el('div');
  if (attention) {
    node.append(
      el('section', { class: 'group', 'aria-label': 'Necesitan tu atención' }, el('h2', {}, el('span', {}, 'Necesitan tu atención'), el('span', { class: 'account' }, String(attention))), el('ul', { class: 'list' }, questions.map(questionCard), deliveries.length > 2 ? deliveriesGroup(deliveries) : deliveries.map(deliveryCard), failures.map(failureCard), notices.map(noticeCard))),
    );
  }
  node.append(
    el(
      'section',
      { class: 'group', 'aria-label': 'En marcha' },
      el('h2', {}, el('span', {}, 'En marcha'), el('span', { class: 'account' }, String(running.length))),
      running.length
        ? el('ul', { class: 'list' }, running.map(requestCard))
        : el('p', { class: 'empty' }, roots.length ? `No hay ${v('requests')} en curso.` : `Escribe abajo lo que necesitas. ${agentName(status.coordinator)} lo recibe, lo reparte y aquí sigues cada etapa hasta que lo apruebes.`),
    ),
  );
  if (closed.length) {
    node.append(
      el(
        'section',
        { class: 'group', 'aria-label': 'Cerradas' },
        el('h2', {}, el('span', {}, 'Cerradas hace poco'), el('span', { class: 'account' }, String(closed.length))),
        el(
          'ul',
          { class: 'list' },
          closed.slice(0, 5).map((t) =>
            el(
              'li',
              {},
              el(
                'button',
                { type: 'button', class: 'row', dataset: { status: t.status }, style: { '--color-area': colorOf(t.agent) }, onclick: () => openTask(t.id) },
                el('span', { class: 'row-title' }, el('span', { class: 'folio' }, t.folio), t.title),
                el('span', { class: 'row-meta' }, `${t.rehearsal && t.status !== 'done' ? 'Ensayo: ' : ''}${phase(t).name} ${ago(t.finished)}, ${duration(times(t).total)} en total${(t.round ?? 1) > 1 ? `, ${t.round} rondas` : ''}`),
              ),
            ),
          ),
        ),
        el(
          'div',
          { class: 'actions' },
          el('button', { type: 'button', class: 'button', title: 'Las saca del tablero; quedan en Actividad, Historial', onclick: () => attempt(send('/api/archive-closed'), closed.length === 1 ? '1 petición archivada.' : `${closed.length} peticiones archivadas.`) }, 'Archivar las cerradas'),
          el('button', { type: 'button', class: 'button', onclick: () => ((status.tab = 'activity'), (status.activityView = 'history'), (status.history.loaded = false), askRender()) }, 'Ver todo el historial'),
        ),
      ),
    );
  }
  return node;
}

function log(entries, { withAgent = false } = {}) {
  return el(
    'ol',
    { class: 'log' },
    entries.map((e) => {
      const task = withAgent && e.task ? status.tasks.get(e.task) : null;
      const text = cleanText(e.text);
      return el(
        'li',
        { dataset: { type: e.type } },
        el('time', { datetime: new Date(e.t).toISOString() }, hourFormat.format(e.t)),
        withAgent
          ? el(task ? 'button' : 'span', task ? { type: 'button', class: 'log-row', onclick: () => openTask(task.id) } : {}, el('span', { class: 'who' }, agentName(e.agent)), task ? el('span', { class: 'folio' }, task.folio) : null, el('span', { class: 'log-text' }, text))
          : el('span', {}, text),
      );
    }),
  );
}

function prioritySelector(value, onChange, label = 'Prioridad') {
  return el('label', { class: 'inline-field' }, el('span', {}, label), el('select', { onchange: (e) => onChange(e.target.value) }, Object.entries(PRIORITY_NAME).map(([v, n]) => el('option', { value: v, selected: v === value ? true : null }, n))));
}

function assignmentsTree(t) {
  const children = (t.children ?? []).map((id) => status.tasks.get(id)).filter(Boolean);
  if (!children.length) return null;
  return el(
    'ul',
    { class: 'list tree' },
    children.map((h) => {
      const row = taskRow(h);
      const sub = assignmentsTree(h);
      if (sub) row.append(sub);
      return row;
    }),
  );
}

// ------------------------------------------------------------------ detail of a request or assignment

const cleanText = (x) => String(x ?? '').replace(/\/(?:Users|home)\/[^/\s]+\//g, '~/').replace(/\/root\//g, '~/');

/** Splits a delivery into Summary, Deliverables, Pending and the rest. */
function sections(text) {
  const output = { rest: [] };
  let current = null;
  let lines = [];
  const close = () => {
    const body = lines.join('\n').trim();
    if (current && ['summary', 'deliverables', 'pending'].includes(current.key)) output[current.key] = body;
    else if (body) output.rest.push(`${current ? `## ${current.title}\n` : ''}${body}`);
    lines = [];
  };
  for (const l of cleanText(text).split('\n')) {
    const m = l.match(/^#{1,3}\s+(.+?)\s*:?\s*$/);
    if (m) {
      close();
      current = { title: m[1], key: m[1].toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '') };
    } else lines.push(l);
  }
  close();
  output.rest = output.rest.join('\n\n');
  return output;
}

/**
 * A delivery is a conversation: the agent's message on top and the detail
 * (the technical part) after «## Detalle». Deliveries in the earlier format
 * (Resumen, Entregables, Pendientes) read the same: the summary is the message.
 */
function splitDelivery(text) {
  const clean = cleanText(text ?? '').trim();
  const cut = clean.match(/^#{1,3}\s*Detalle\s*:?\s*$/im);
  if (cut) return { message: clean.slice(0, cut.index).trim(), detail: clean.slice(cut.index + cut[0].length).trim() || null };
  const s = sections(clean);
  if (s.summary !== undefined) {
    const withoutPending = !s.pending || /^[-*\s]*(ninguno|ninguna|nada)\.?$/i.test(s.pending);
    const detail = [s.rest, s.deliverables ? `### Entregables\n${s.deliverables}` : '', withoutPending ? '' : `### Pendientes\n${s.pending}`].filter(Boolean).join('\n\n');
    return { message: s.summary, detail: detail || null };
  }
  return { message: clean, detail: null };
}

function shortSummary(t, long = 220) {
  const text = splitDelivery(t.result ?? '').message.replace(/[#*`>|]/g, '').replace(/\s+/g, ' ').trim();
  return text.length > long ? `${text.slice(0, long - 1)}…` : text;
}

/**
 * A <details> that remembers whether you opened it. The view is redrawn with every
 * change in the office; without this, what you expanded closed by itself after a few seconds.
 */
function collapsible(key, attributes, ...children) {
  if (!key) return el('details', attributes, ...children);
  return el('details', { ...attributes, open: status.openGroups.has(key) ? true : null, ontoggle: (ev) => (ev.target.open ? status.openGroups.add(key) : status.openGroups.delete(key)) }, ...children);
}

/**
 * The full answer in a wide window, to read calmly what is narrow in the
 * panel (tables, paths, long lists). It lives outside the panel, so
 * it does not close or move when the office redraws.
 */
function openRead({ title, text, files = [] }) {
  const { message, detail } = splitDelivery(text);
  let box = document.getElementById('read');
  if (!box) {
    box = el('dialog', { id: 'read', class: 'read', 'aria-labelledby': 'read-title' });
    box.addEventListener('click', (ev) => ev.target === box && box.close());
    document.body.append(box);
  }
  box.replaceChildren(
    el(
      'div',
      { class: 'read-head' },
      el('h2', { id: 'read-title' }, title),
      el('button', { type: 'button', class: 'button small-button', onclick: (ev) => copyText(text, ev.currentTarget) }, 'Copiar'),
      el('button', { type: 'button', class: 'mini', 'aria-label': 'Cerrar', title: 'Cerrar (Esc)', onclick: () => box.close() }, '×'),
    ),
    el(
      'div',
      { class: 'read-body' },
      el('div', { class: 'read-message' }, md(message || 'Terminé.')),
      detail ? el('div', { class: 'read-detail' }, md(detail)) : null,
      files.length ? [el('h3', { class: 'delivery-title' }, files.length === 1 ? 'Archivo' : `Archivos (${files.length})`), filesList(files)] : null,
    ),
  );
  box.showModal();
  box.querySelector('.read-body').scrollTop = 0;
}

async function copyText(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    if (button) {
      const before = button.textContent;
      button.textContent = 'Copiado';
      setTimeout(() => (button.textContent = before), 1500);
    }
  } catch {
    notify('No se pudo copiar: el navegador no dio permiso.', 'error');
  }
}

/**
 * The agent's message and, collapsed, the detail with its files. `key` keeps the
 * detail open between redraws; `title` is the reading window's.
 */
function deliveryBlock(text, files = [], key = null, title = 'Respuesta completa') {
  const { message, detail } = splitDelivery(text);
  const hasDetail = detail || files.length;
  return [
    el('div', { class: 'msg-body' }, md(message || 'Terminé.')),
    hasDetail
      ? collapsible(
          key && `detalle:${key}`,
          { class: 'delivery-detail' },
          el('summary', {}, files.length ? `Ver el detalle y ${files.length === 1 ? 'el archivo' : `los ${files.length} archivos`}` : 'Ver el detalle'),
          el('button', { type: 'button', class: 'link read-large', onclick: () => openRead({ title, text, files }) }, 'Leer en grande'),
          detail ? el('div', { class: 'delivery-detail-body' }, md(detail)) : null,
          files.length ? [el('h4', { class: 'delivery-title' }, files.length === 1 ? 'Archivo' : `Archivos (${files.length})`), filesList(files)] : null,
        )
      : null,
  ];
}

function filesList(files) {
  return el(
    'ul',
    { class: 'files' },
    files.map((filePath) => {
      const short = cleanText(filePath);
      const cut = short.lastIndexOf('/');
      return el('li', {}, el('span', {}, el('strong', {}, short.slice(cut + 1)), el('span', { class: 'file-folder' }, short.slice(0, cut + 1))), el('button', { type: 'button', class: 'mini', title: 'Copiar la ruta', 'aria-label': `Copiar la ruta de ${short.slice(cut + 1)}`, onclick: () => copy(filePath) }, '⧉'));
    }),
  );
}

function attachmentsOfMessage(attachments) {
  if (!attachments?.length) return null;
  return el(
    'ul',
    { class: 'attachments attachments-msg' },
    attachments.map((a) =>
      el(
        'li',
        { class: 'attachment', dataset: { type: a.type }, title: cleanText(a.path) },
        a.type === 'image' ? el('a', { href: `/api/attachments/view?path=${encodeURIComponent(a.path)}`, target: '_blank', rel: 'noopener' }, el('img', { src: `/api/attachments/view?ruta=${encodeURIComponent(a.path)}`, alt: a.name, loading: 'lazy' })) : el('span', { class: 'attachment-icon', 'aria-hidden': 'true' }, a.type === 'folder' ? '▤' : '▧'),
        el('span', { class: 'attachment-name' }, a.type === 'folder' ? cleanText(a.path) : a.name),
      ),
    ),
  );
}

function message({ from, label, text, t, attachments }) {
  const yours = !from;
  return el(
    'div',
    { class: 'msg', dataset: { from: yours ? 'you' : 'agent' }, style: yours ? null : { '--color-area': colorOf(from) } },
    el('p', { class: 'msg-head' }, yours ? null : el('span', { class: 'avatar-mini', 'aria-hidden': 'true' }, agentName(from).slice(0, 1)), el('strong', {}, label), el('time', {}, hourFormat.format(t))),
    el('div', { class: 'msg-body' }, md(cleanText(text))),
    attachmentsOfMessage(attachments),
  );
}

/** What happened with a task, in order: request, questions, changes and deliveries. */
function thread(t) {
  const ev = [];
  const author = t.created_by === 'user' ? null : t.created_by;
  // What was attached later (in answers or changes) shows in its message; the rest, in the request.
  const after = new Set([...(t.answers ?? []), ...(t.changes ?? []), ...(t.parent ? [] : tree(t).flatMap((d) => (d.id === t.id ? [] : d.answers ?? [])))].flatMap((x) => (x.attachments ?? []).map((a) => a.path)));
  ev.push({ t: t.created, type: 'msg', from: author, text: t.instructions, label: author ? `${agentName(author)}, al encargarlo` : t.job ? 'Tarea programada' : 'Tú', attachments: (t.attachments ?? []).filter((a) => !after.has(a.path)) });
  for (const r of t.answers ?? []) {
    ev.push({ t: r.since ?? r.t - 1, type: 'msg', from: t.agent, text: r.question, label: agentName(t.agent) });
    ev.push({ t: r.t, type: 'msg', from: null, text: r.answer, label: 'Tú', attachments: r.attachments });
  }
  for (const c of t.changes ?? []) ev.push({ t: c.t, type: 'msg', from: null, text: c.text, label: 'Tú', attachments: c.attachments });
  // The request shows the whole conversation: also what the team members asked you.
  if (!t.parent) {
    for (const d of tree(t)) {
      if (d.id === t.id) continue;
      for (const r of d.answers ?? []) {
        ev.push({ t: r.since ?? r.t - 1, type: 'msg', from: d.agent, text: r.question, label: agentName(d.agent) });
        ev.push({ t: r.t, type: 'msg', from: null, text: r.answer, label: 'Tú', attachments: r.attachments });
      }
    }
  }
  for (const d of t.returns ?? []) ev.push({ t: d.t, type: 'msg', from: d.by, text: d.reason, label: `${agentName(d.by)} lo devolvió para corregir` });
  for (const a of t.activity ?? []) {
    if (a.type === 'delegation') ev.push({ t: a.t, type: 'note', text: t.type === 'chain' ? a.text : `${agentName(t.agent)} ${lowercase(a.text)}` });
    if (a.type === 'return' && !t.returns?.some((d) => d.t === a.t)) ev.push({ t: a.t, type: 'note', text: a.text });
  }
  if (!t.parent) {
    const deliveries = t.deliveries ?? [];
    deliveries.forEach((e, i) => ev.push({ t: e.t, type: 'delivery', round: e.round, result: e.result, current: i === deliveries.length - 1 && t.status === 'done', many: deliveries.length > 1 || (t.round ?? 1) > 1 }));
  } else if (t.status === 'done' && t.result) {
    ev.push({ t: t.finished, type: 'delivery', result: t.result, current: true });
  }
  if (t.approved) ev.push({ t: t.approved, type: 'note', text: 'Aprobaste la entrega.' });
  return ev.sort((a, b) => a.t - b.t);
}

function statusCard(t, f) {
  if (TERMINAL.has(t.status) || t.status === 'question') return null;
  const lines = [];
  if (f) {
    if (f.leaves.length) lines.push(`${f.done} de ${f.leaves.length} encargos terminados.`);
    for (const x of f.active) lines.push(`${agentName(x.agent)}: ${lowercase(shortStatus(x))}.`);
    if (!f.active.length && t.status === 'pending') lines.push(`${agentName(t.agent)}: ${lowercase(shortStatus(t))}.`);
    if (f.questions.length) lines.push('Hay una pregunta esperando tu respuesta.');
  } else lines.push(`${agentName(t.agent)}: ${lowercase(shortStatus(t))}.`);
  return el('section', { class: 'current-status' }, el('p', { class: 'msg-head' }, el('strong', {}, f ? f.name : STATUS_NAME[t.status] ?? t.status), el('span', { class: 'row-meta' }, 'lleva ', clock(t.created))), lines.map((l) => el('p', {}, l)));
}

function whoDidWhat(t, f) {
  if (!f?.leaves.length) return null;
  return [
    el('h3', {}, TERMINAL.has(t.status) ? 'Quién hizo qué' : 'Quién hace qué'),
    el(
      'ul',
      { class: 'list aportes' },
      f.leaves.map((h) =>
        el(
          'li',
          { style: { '--color-area': colorOf(h.agent) } },
          el('button', { type: 'button', class: 'contribution', dataset: { status: h.status }, onclick: () => openTask(h.id) }, el('span', { class: 'contribution-head' }, el('strong', {}, agentName(h.agent)), h.status === 'done' ? el('span', { class: 'row-meta' }, duration(times(h).work)) : null), el('span', { class: 'contribution-title' }, h.title), h.status !== 'done' && !h.error ? el('span', { class: 'contribution-summary', dataset: { live: String(h.status === 'in_progress') } }, shortStatus(h)) : null, h.status === 'done' && h.result ? el('span', { class: 'contribution-summary' }, shortSummary(h, 180)) : null, h.error ? el('span', { class: 'contribution-summary failure-note' }, String(h.error).split('\n')[0]) : null),
        ),
      ),
    ),
  ];
}

function agentBubble(agent, label, hour, body, extra = {}) {
  return el(
    'div',
    { class: 'msg', dataset: { from: 'agent', ...(extra.dataset ?? {}) }, style: { '--color-area': colorOf(agent) } },
    el('p', { class: 'msg-head' }, el('span', { class: 'avatar-mini', 'aria-hidden': 'true' }, agentName(agent).slice(0, 1)), el('strong', {}, label), hour ? el('time', {}, hourFormat.format(hour)) : null),
    body,
  );
}

/** The questions waiting for your answer in this request (from anyone on the team). */
function openQuestions(t, f) {
  const list = [];
  if (t.status === 'question') list.push(t);
  for (const d of f?.questions ?? []) if (d.id !== t.id) list.push(d);
  return list;
}

// A single box at the foot of the conversation: if someone asked you, you answer;
// if they already delivered, you write to the owner (changes or what comes next).
function composer(t, f, open) {
  if (t.archived) return el('p', { class: 'thread-note' }, 'Esta petición está en el archivo: solo lectura.');
  const root = isRoot(t);
  if (open.length) {
    const p = open[0];
    return el(
      'div',
      { class: 'composer' },
      el('p', { class: 'composer-for' }, `Respóndele a ${agentName(p.agent)}`, open.length > 1 ? el('span', { class: 'row-meta' }, ` · ${open.length - 1} ${open.length === 2 ? 'pregunta más' : 'preguntas más'} después`) : null),
      sendingBox(`r:${p.id}`, p.question?.options?.length ? 'O escribe otra respuesta…' : 'Escribe tu respuesta…', `Respuesta para ${agentName(p.agent)}`, () => replyQuestion(p)),
    );
  }
  if (!(root && t.status === 'done')) return null;
  const pending = t.review === 'pending';
  return el(
    'div',
    { class: 'composer' },
    el(
      'div',
      { class: 'composer-actions' },
      pending ? el('button', { type: 'button', class: 'primary-button small-button', onclick: () => attempt(send(`/api/tasks/${t.id}/approve`), 'Listo, quedó aprobada') }, 'Me sirve, aprobar') : el('span', { class: 'row-meta' }, t.review === 'rehearsal' ? 'Ensayo: no hace falta aprobarlo.' : 'Aprobada.'),
      el('button', { type: 'button', class: 'button small-button', onclick: () => copy(splitDelivery(t.result).message) }, 'Copiar'),
    ),
    sendingBox(`c:${t.id}`, `Escríbele a ${agentName(t.agent)}: pide un cambio o sigue la conversación…`, `Mensaje para ${agentName(t.agent)}`, () => askChanges(t)),
  );
}

function answerView(t, f) {
  const root = isRoot(t);
  // Only the files of the current round: those from earlier rounds were already replaced.
  const files = [...new Set([...(root && (t.round ?? 1) > 1 ? [] : t.files ?? []), ...thisRound(t, tree(t)).flatMap((h) => h.files ?? [])])];
  const open = openQuestions(t, f);
  return [
    el(
      'div',
      { class: 'conversation' },
      thread(t).map((e) => {
        if (e.type === 'msg') return message(e);
        if (e.type === 'note') return el('p', { class: 'thread-note' }, `${hourFormat.format(e.t)}  ${e.text}`);
        const label = `${agentName(t.agent)}${e.many ? `, ronda ${e.round}` : ''}`;
        const key = `${t.id}:${e.round ?? 1}:${e.t}`;
        const title = `${t.folio} · respuesta de ${label}`;
        if (!e.current) return collapsible(`vieja:${key}`, { class: 'old-delivery' }, el('summary', {}, `Respuesta anterior de ${label} (${hourFormat.format(e.t)})`), el('div', { class: 'msg', dataset: { from: 'agent' } }, deliveryBlock(e.result, [], `vieja:${key}`, title)));
        return agentBubble(t.agent, label, e.t, [
          root && f?.failed ? el('p', { class: 'failure-note' }, `Ojo: ${f.failed} ${f.failed === 1 ? 'parte no se completó' : 'partes no se completaron'}.`) : null,
          t.type === 'chain' ? el('div', { class: 'msg-body' }, md(cleanText(e.result))) : deliveryBlock(e.result, files, key, title),
        ]);
      }),
      // What you are being asked now, as one more message, with the possible answers to tap.
      open.map((p) =>
        agentBubble(p.agent, agentName(p.agent), p.question?.t, [el('div', { class: 'msg-body' }, md(cleanText(p.question?.text ?? ''))), questionOptions(p)], { dataset: { question: 'yes' } }),
      ),
      t.error && ['failed', 'cancelled'].includes(t.status)
        ? el('section', { class: 'attention', dataset: { type: 'failure' } }, el('p', { class: 'attention-head' }, el('strong', {}, t.status === 'failed' ? 'No se pudo terminar' : 'Cancelada')), el('p', {}, cleanText(t.error)), t.type !== 'chain' && !t.archived ? el('div', { class: 'actions' }, el('button', { type: 'button', class: 'button', onclick: () => taskAction(t.id, 'retry') }, 'Reintentar')) : null)
        : null,
      open.length ? null : statusCard(t, f),
    ),
    whoDidWhat(t, f),
    composer(t, f, open),
  ];
}

// A request's metrics: the server computes them over the whole tree of assignments.
async function loadMetrics(t) {
  const previous = status.metrics.get(t.id);
  if (previous?.loading) return;
  status.metrics.set(t.id, { ...(previous ?? {}), loading: true });
  try {
    const r = await fetch(`/api/tasks/${encodeURIComponent(t.id)}/metrics`, { credentials: 'same-origin' });
    if (!r.ok) throw new Error();
    status.metrics.set(t.id, { data: await r.json(), finished: t.finished, loaded: Date.now() });
  } catch {
    status.metrics.set(t.id, { ...(previous ?? {}), loading: false, loaded: Date.now() });
  }
  askRender();
}

const sec = (s) => duration((s ?? 0) * 1000);
const thousands = (n) => Number(n ?? 0).toLocaleString('es-CO');
const shortModel = (m) => (m ? String(m).replace(/^claude-/, '').replace(/-\d{8}$/, '') : '—');

function metricsView(t) {
  const terminal = TERMINAL.has(t.status);
  const saved = status.metrics.get(t.id);
  const old = !saved?.data || saved.finished !== t.finished || (!terminal && Date.now() - (saved.loaded ?? 0) > 5000);
  if (old && !t.archived) loadMetrics(t);
  const m = saved?.data;
  if (!m || !m.sessions) return null;
  const tools = (h) =>
    Object.entries(h)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k, v]) => `${k} ${v}`)
      .join(', ') || '—';
  return [
    el('h3', {}, el('span', {}, t.rehearsal ? 'Medición del ensayo' : 'Medición'), terminal ? null : el('span', { class: 'account' }, 'en curso')),
    el(
      'dl',
      { class: 'metrics' },
      el('div', { title: 'Sesiones de quien coordina y de los directores que repartieron el trabajo' }, el('dt', {}, 'Repartir'), el('dd', {}, sec(m.dispatch_sec))),
      el('div', { title: 'Trabajo de los especialistas, sumado' }, el('dt', {}, 'Especialistas'), el('dd', {}, sec(m.specialists_sec))),
      el('div', { title: 'Sesiones que unieron las entregas' }, el('dt', {}, 'Consolidar'), el('dd', {}, sec(m.consolidation_sec))),
      el('div', { title: 'Lo que esperaron a que respondieras sus preguntas' }, el('dt', {}, 'Tu respuesta'), el('dd', {}, sec(m.answer_wait_sec))),
    ),
    el(
      'p',
      { class: 'row-meta metrics-volume' },
      `${m.assignments} ${m.assignments === 1 ? 'encargo' : 'encargos'}, ${m.sessions} ${m.sessions === 1 ? 'sesión' : 'sesiones'}, ${m.turns} turnos. ${thousands(m.tokens.output)} tokens escritos y ${thousands(m.tokens.input + m.tokens.cache_read + m.tokens.cache_created)} leídos. ≈ US$ ${m.cost_usd.toFixed(2)} (no se cobra con tu plan). ${m.questions} ${m.questions === 1 ? 'pregunta' : 'preguntas'}, ${m.returns} ${m.returns === 1 ? 'devolución' : 'devoluciones'}. Fila, arranques y traspasos: ${sec(m.others_sec)}.`,
    ),
    el(
      'table',
      { class: 'report metrics-agents' },
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Agente'), el('th', { scope: 'col' }, 'Modelo'), el('th', { scope: 'col' }, 'Trabajo'), el('th', { scope: 'col' }, 'Turnos'), el('th', { scope: 'col', title: 'Tokens que escribió el modelo' }, 'Tokens'))),
      el(
        'tbody',
        {},
        m.agents.map((a) =>
          el('tr', { title: `Lo que más usó: ${tools(a.tools)}` }, el('th', { scope: 'row', style: { '--color-area': colorOf(a.agent) } }, a.name), el('td', {}, shortModel(a.model)), el('td', {}, sec(a.work_sec)), el('td', {}, String(a.turns)), el('td', {}, thousands(a.tokens_out))),
        ),
      ),
    ),
    t.rehearsal_folder ? el('p', { class: 'row-meta' }, `Entregas y medición: ${cleanText(t.rehearsal_folder)}. Todos los ensayos, en workspaces/ensayos/metrics.csv.`) : null,
  ];
}

function processView(t, f) {
  const terminal = TERMINAL.has(t.status);
  const root = isRoot(t);
  const deps = (t.depends_on ?? []).map((id) => status.tasks.get(id)).filter(Boolean);
  const row = t.status === 'pending' ? queueOf(t.agent) : [];
  const place = row.findIndex((x) => x.id === t.id);
  const tm = times(t);
  return [
    f?.stage ? stagesBar(f) : null,
    el(
      'dl',
      { class: 'metrics' },
      el('div', {}, el('dt', {}, 'En fila'), el('dd', {}, t.first_started || terminal ? duration(tm.row) : clock(t.created))),
      el('div', {}, el('dt', {}, root && (t.children ?? []).length ? 'Trabajo propio' : 'Trabajo'), el('dd', {}, t.status === 'in_progress' ? clock(Date.now() - tm.work) : duration(tm.work))),
      el('div', {}, el('dt', {}, 'Total'), el('dd', {}, terminal ? duration(tm.total) : clock(t.created))),
      el(
        'div',
        { title: status.engine !== 'claude-code' && status.engine !== 'simulated' ? (t.billing === 'api' ? 'Se cobró a tu llave de la API, si el servicio informa el costo.' : 'Esta IA no informa el costo: cuenta contra tu plan o tu llave.') : t.billing === 'api' ? 'Se cobró a la API key de Claude Code.' : 'Lo que costaría en la API. Con tu plan de claude.ai no se cobra: cuenta contra los límites del plan.' },
        el('dt', {}, t.billing === 'api' ? 'Costo (API)' : 'Uso del plan'),
        el('dd', {}, typeof t.cost_usd === 'number' && t.cost_usd > 0 ? (t.billing === 'api' ? `US$ ${t.cost_usd.toFixed(2)}` : `≈ US$ ${t.cost_usd.toFixed(2)}`) : '—'),
      ),
    ),
    root && t.type !== 'chain' ? metricsView(t) : null,
    (t.children ?? []).length ? [el('h3', {}, t.type === 'chain' ? 'Pasos' : 'Encargos'), assignmentsTree(t)] : null,
    t.plan ? [el('h3', {}, 'Cómo lo repartió'), el('div', { class: 'delivery' }, md(cleanText(t.plan)))] : null,
    el('h3', {}, 'Datos'),
    el(
      'dl',
      { class: 'data' },
      t.type === 'chain'
        ? [el('dt', {}, 'Participan'), el('dd', {}, (t.participants ?? []).map(agentName).join(' → '))]
        : [el('dt', {}, 'Responsable'), el('dd', {}, el('button', { type: 'button', class: 'link', onclick: () => selectAgent(t.agent) }, `${agentName(t.agent)}, ${status.agents.get(t.agent)?.role ?? ''}`))],
      el('dt', {}, 'Recibida'),
      el('dd', {}, `${hourFormat.format(t.created)}, ${ago(t.created)}`),
      place >= 0 ? [el('dt', {}, 'Fila'), el('dd', {}, shortStatus(t))] : null,
      t.document ? [el('dt', {}, 'Documento'), el('dd', {}, cleanText(t.document))] : null,
      deps.length ? [el('dt', {}, 'Depende de'), el('dd', {}, deps.map((d, i) => [i ? ', ' : '', el('button', { type: 'button', class: 'link', onclick: () => openTask(d.id) }, `${d.folio} ${d.title}`)]))] : null,
    ),
    el(
      'div',
      { class: 'actions' },
      !terminal ? prioritySelector(t.priority, (v) => attempt(send(`/api/tasks/${t.id}/priority`, { priority: v }), 'Prioridad cambiada')) : null,
      place > 0 ? el('button', { type: 'button', class: 'button', onclick: () => move(t.id, 'up') }, 'Subir en la fila') : null,
      place >= 0 && place < row.length - 1 ? el('button', { type: 'button', class: 'button', onclick: () => move(t.id, 'down') }, 'Bajar en la fila') : null,
      t.status === 'pending' && ['request', 'subtask'].includes(t.type) ? el('button', { type: 'button', class: 'button', onclick: () => ((status.editing = { id: t.id, title: t.title, instructions: t.instructions, agent: t.agent }), askRender()) }, 'Editar') : null,
      !terminal ? el('button', { type: 'button', class: 'button danger-button', onclick: () => taskAction(t.id, 'cancel') }, root ? 'Cancelar petición' : 'Cancelar encargo') : null,
      ['failed', 'cancelled'].includes(t.status) && t.type !== 'chain' && !t.archived ? el('button', { type: 'button', class: 'button', onclick: () => taskAction(t.id, 'retry') }, 'Reintentar') : null,
      root && terminal && !t.archived && !(t.status === 'done' && t.review === 'pending') ? el('button', { type: 'button', class: 'button', title: 'La saca del tablero y la guarda en el historial', onclick: () => attempt(send(`/api/tasks/${t.id}/archive`), `${t.folio} archivada. Está en Actividad, Historial.`) }, 'Archivar') : null,
      root && terminal
        ? status.confirmDelete === t.id
          ? el('button', { type: 'button', class: 'button danger-button', onclick: () => ((status.confirmDelete = null), attempt(send(`/api/tasks/${t.id}/remove`), `${t.folio} eliminada`)) }, 'Sí, eliminar para siempre')
          : el('button', { type: 'button', class: 'button danger-button', onclick: () => ((status.confirmDelete = t.id), askRender()) }, 'Eliminar')
        : null,
    ),
    root && terminal && status.confirmDelete === t.id ? el('p', { class: 'empty' }, 'Se borra la petición con sus encargos y su registro. Los archivos que escribieron los agentes no se tocan.') : null,
    root && !terminal ? el('p', { class: 'empty' }, 'Para eliminarla, primero cancélala.') : null,
    t.status === 'in_progress' ? el('p', { class: 'empty' }, 'Para editarla, primero detén al agente desde su ficha: la tarea vuelve a la fila y ahí se puede cambiar.') : null,
    status.editing?.id === t.id && t.status === 'pending' ? editingForm(t) : null,
  ];
}

function editingForm(t) {
  const e = status.editing;
  return el(
    'form',
    {
      class: 'form review',
      onsubmit: async (ev) => {
        ev.preventDefault();
        if (await attempt(send(`/api/tasks/${t.id}/edit`, { title: e.title, instructions: e.instructions, agent: e.agent }), `${t.folio} actualizada`)) {
          status.editing = null;
          askRender();
        }
      },
    },
    field('Título', el('input', { type: 'text', maxlength: '140', value: e.title, oninput: (ev) => (e.title = ev.target.value) })),
    field('Instrucciones', el('textarea', { rows: '5', maxlength: '20000', oninput: (ev) => (e.instructions = ev.target.value) }, e.instructions)),
    field('Responsable', el('select', { onchange: (ev) => (e.agent = ev.target.value) }, aiAgents().map((a) => el('option', { value: a.id, selected: a.id === e.agent ? true : null }, `${a.name}, ${shortRole(a)}`)))),
    el('div', { class: 'actions' }, el('button', { type: 'submit', class: 'primary-button' }, 'Guardar cambios'), el('button', { type: 'button', class: 'button', onclick: () => ((status.editing = null), askRender()) }, 'Descartar')),
  );
}

const NOISE = /^(Creada\.|Sesión )/;

function taskView() {
  const summary = status.tasks.get(status.openTask);
  if (!summary) {
    status.openTask = null;
    return boardView();
  }
  const t = status.fullDetail?.id === summary.id ? { ...status.fullDetail, ...summary, activity: status.fullDetail.activity } : summary;
  const root = isRoot(t);
  const f = root ? phase(t) : null;
  const parent = t.parent ? status.tasks.get(t.parent) : null;
  const terminal = TERMINAL.has(t.status);
  const views = [
    ['answer', root ? 'Respuesta' : 'Resultado'],
    ['process', 'Proceso'],
    ['log', 'Paso a paso'],
  ];
  const steps = (t.activity ?? []).filter((a) => !NOISE.test(a.text));
  return el(
    'article',
    { class: 'detail' },
    el('button', { type: 'button', class: 'link', onclick: () => (parent ? openTask(rootOf(t).id) : closeTask()) }, parent ? `Volver a ${rootOf(t).folio}` : 'Volver al tablero'),
    el('p', { class: 'onto-title' }, el('span', { class: 'folio' }, t.folio), t.type === 'consolidation' ? `Respuesta final de ${agentName(t.agent)}` : `${TYPE_NAME[t.type] ?? t.type} para ${t.type === 'chain' ? (t.participants ?? []).map(agentName).join(' → ') : agentName(t.agent)}`),
    el('h2', {}, t.title),
    el(
      'p',
      { class: 'chips' },
      el('span', { class: 'chip', dataset: f ? { phase: f.key } : { status: t.status } }, f ? f.name : STATUS_NAME[t.status] ?? t.status),
      t.priority !== 'normal' && !terminal ? el('span', { class: 'chip', dataset: { priority: t.priority } }, PRIORITY_NAME[t.priority]) : null,
      (t.round ?? 1) > 1 ? el('span', { class: 'chip' }, `Ronda ${t.round}`) : null,
      t.rehearsal ? el('span', { class: 'chip', dataset: { rehearsal: 'yes' }, title: 'Trabajan de verdad pero no producen, no publican ni cambian archivos' }, 'Ensayo') : null,
      t.returns?.length ? el('span', { class: 'chip', dataset: { phase: 'question' } }, terminal ? 'Corregido tras devolución' : 'Devuelto para corregir') : null,
    ),
    el('div', { class: 'subviews', role: 'group', 'aria-label': 'Qué ver' }, views.map(([key, name]) => el('button', { type: 'button', 'aria-pressed': String(status.subview === key), onclick: () => ((status.subview = key), askRender()) }, name))),
    status.subview === 'process' ? processView(t, f) : status.subview === 'log' ? (steps.length ? log([...steps].reverse()) : el('p', { class: 'empty' }, 'Todavía no hay pasos.')) : answerView(t, f),
  );
}

// ------------------------------------------------------------------ agent

function queueOf(agentId) {
  const range = { urgent: 0, normal: 1, low: 2 };
  return [...status.tasks.values()].filter((t) => t.agent === agentId && t.status === 'pending').sort((a, b) => range[a.priority] - range[b.priority] || a.order - b.order);
}

const AGENT_STATUS = { free: 'Libre', working: 'Trabajando', waiting: 'Esperando a su equipo', query: 'Esperando tu respuesta', rest: 'En descanso por orden tuya' };

function agentView() {
  const a = status.agents.get(status.selectedAgent);
  if (!a)
    return el(
      'div',
      { class: 'group' },
      el('h2', {}, 'Elige un agente'),
      el('p', { class: 'empty' }, 'Haz clic en alguien de la oficina para ver qué está haciendo, su fila de tareas y para encargarle algo directamente.'),
      el('p', { class: 'field-help' }, `Para sumar, editar o retirar ${v('agents')}, abre Configuración en la barra de arriba.`),
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'button', onclick: () => openSettings('team') }, `Configurar ${v('team')}`)),
    );
  const area = status.areas.get(a.area);
  const current = a.task ? status.tasks.get(a.task) : null;
  const row = queueOf(a.id);
  const theirs = [...status.tasks.values()].filter((t) => t.agent === a.id && !t.archived);
  const questions = theirs.filter((t) => t.status === 'question');
  const waiting = theirs.filter((t) => t.status === 'waiting' && t.type !== 'chain');
  const done = theirs.filter((t) => TERMINAL.has(t.status)).sort((x, y) => y.finished - x.finished);
  const midnight = new Date().setHours(0, 0, 0, 0);
  const today = done.filter((t) => t.status === 'done' && t.finished >= midnight);
  const todayWork = theirs.filter((t) => (t.finished ?? Date.now()) >= midnight).reduce((s, t) => s + times(t).work, 0);
  const automaton = a.type === 'automaton';
  const scheduled = automaton ? [...status.jobs.values()].filter((p) => p.agent === a.id) : [];
  const place = status.office?.placeOf(a.id);
  const phrase = a.status === 'working' ? detailText(a) ?? 'Trabajando' : a.status === 'free' && place ? `Libre, ${place}` : AGENT_STATUS[a.status] ?? a.status;

  return el(
    'article',
    { class: 'detail' },
    el('div', { class: 'profile-head' }, el('div', { class: 'avatar', style: { '--color-area': area?.color ?? '#888' }, 'aria-hidden': 'true' }, a.name.slice(0, 1)), el('div', {}, el('h2', {}, a.name), el('p', {}, `${a.role}, ${area?.name ?? a.area}`))),
    el('p', {}, el('span', { class: 'chip', dataset: { status: a.status } }, phrase, ', ', clock(a.since))),
    !automaton
      ? el(
          'dl',
          { class: 'metrics' },
          el('div', {}, el('dt', {}, 'En fila'), el('dd', {}, String(row.length))),
          el('div', {}, el('dt', {}, 'Terminadas hoy'), el('dd', {}, String(today.length))),
          el('div', {}, el('dt', {}, 'Trabajo hoy'), el('dd', {}, duration(todayWork))),
          el('div', {}, el('dt', {}, 'Promedio'), el('dd', {}, today.length ? duration(today.reduce((s, t) => s + (t.work_ms ?? 0), 0) / today.length) : '—')),
        )
      : null,
    el(
      'div',
      { class: 'actions' },
      isOnBreak(a.id)
        ? el('button', { type: 'button', class: 'button', onclick: () => (status.pauses.office ? sendOrder('resume') : status.pauses.areas.includes(a.area) ? sendOrder('resume', 'area', a.area) : sendOrder('resume', 'agent', a.id)) }, status.pauses.office ? 'Reanudar la oficina' : status.pauses.areas.includes(a.area) ? `Reanudar ${area?.name}` : `Reanudar a ${a.name}`)
        : el('button', { type: 'button', class: 'button', onclick: () => sendOrder('rest', 'agent', a.id) }, 'Mandar a descansar'),
      a.status === 'working' && !automaton ? el('button', { type: 'button', class: 'button danger-button', onclick: () => sendOrder('stop', 'agent', a.id) }, 'Detener lo que hace') : null,
      el('button', { type: 'button', class: 'button', onclick: () => openEditor(a.id) }, 'Editar ficha'),
    ),
    current ? [el('h3', {}, 'Ahora'), el('ul', { class: 'list' }, taskRow(current))] : null,
    questions.length ? [el('h3', {}, 'Espera tu respuesta'), el('ul', { class: 'list' }, questions.map(questionCard))] : null,
    waiting.length ? [el('h3', {}, 'Repartió y espera a su equipo'), el('ul', { class: 'list' }, waiting.map((t) => taskRow(t)))] : null,
    automaton
      ? [el('h3', {}, 'Tareas programadas que hace'), scheduled.length ? el('ul', { class: 'list' }, scheduled.map((p) => shortJobRow(p))) : el('p', { class: 'empty' }, 'Ninguna todavía. Créalas en la pestaña Agenda.')]
      : [
          el('h3', {}, 'Su fila'),
          row.length
            ? el(
                'ol',
                { class: 'list' },
                row.map((t, i) =>
                  taskRow(t, {
                    actions: el(
                      'span',
                      { class: 'mini-actions' },
                      el('button', { type: 'button', class: 'mini', 'aria-label': `Subir «${t.title}»`, title: 'Subir', disabled: i === 0 ? true : null, onclick: () => move(t.id, 'up') }, '↑'),
                      el('button', { type: 'button', class: 'mini', 'aria-label': `Bajar «${t.title}»`, title: 'Bajar', disabled: i === row.length - 1 ? true : null, onclick: () => move(t.id, 'down') }, '↓'),
                    ),
                  }),
                ),
              )
            : el('p', { class: 'empty' }, 'No tiene nada esperando.'),
          el('div', { class: 'actions' }, el('button', { type: 'button', class: 'button', onclick: () => assignTo(a.id) }, `Encargarle algo a ${a.name}`)),
          el('h3', {}, 'Lo último que cerró'),
          done.length ? el('ul', { class: 'list' }, done.slice(0, 8).map((t) => taskRow(t))) : el('p', { class: 'empty' }, 'Todavía nada.'),
        ],
    el('h3', {}, 'Ficha'),
    a.description ? el('p', { class: 'subtle' }, a.description) : null,
    el('dl', { class: 'data' }, automaton ? [el('dt', {}, 'Tipo'), el('dd', {}, 'Autómata, no usa IA')] : null, a.skill ? [el('dt', {}, 'Skill'), el('dd', {}, a.skill, a.skill_installed === false ? el('span', { class: 'failure-note' }, ' No está instalada en este equipo: trabaja solo con su rol e instrucciones.') : null)] : null, !automaton ? [el('dt', {}, 'Modelo'), el('dd', {}, a.model ? a.model.charAt(0).toUpperCase() + a.model.slice(1) : `El predeterminado de ${status.engineName ?? 'Claude Code'}`)] : null, a.read_only ? [el('dt', {}, 'Permisos'), el('dd', {}, 'Solo lectura: no cambia archivos')] : null, a.extra_folders?.length ? [el('dt', {}, 'También lee'), el('dd', {}, a.extra_folders.join(', '))] : null, a.coordinator ? [el('dt', {}, 'Reparte a'), el('dd', {}, a.delegates_to.map(agentName).join(', '))] : null, !automaton ? [el('dt', {}, 'Carpeta'), el('dd', {}, a.folder)] : null),
  );
}

// ------------------------------------------------------------------ welcome tour
// The first time (and when you press «?»): five steps that point at each part of the screen.

const TOUR_STEPS = [
  { where: '#canvas', title: () => `Esta es tu ${v('office')}`, text: () => `Cada persona es un ${v('agent')}. Quien trabaja muestra una tarjeta con lo que hace; quien está libre, solo su nombre. Haz clic en alguien para ver su ficha.${status.engine === 'simulated' ? ' Ahora están en modo simulado: practican sin usar IA.' : ''}` },
  { where: '#request', title: 'Pídele algo', text: () => `Escribe lo que necesitas y pulsa Enter. ${agentName(status.coordinator)} lo reparte con los menos pasos posibles. Puedes adjuntar imágenes o carpetas, y con «Ensayo» lo prueban sin cambiar nada.` },
  { where: '#tab-board', title: 'Sigue el trabajo', text: () => 'En el Tablero ves todo lo que pediste: quién lo tiene, en qué paso va y si alguien te pregunta algo. Lo que necesita tu respuesta queda arriba.' },
  { where: '#panel', title: 'La respuesta llega aquí', text: () => 'Cuando terminan, te responden ahí mismo, como en una conversación. Apruebas o pides cambios en el mismo lugar.' },
  { where: '#settings', title: 'Configuración', text: () => `Aquí cambias el nombre ${v('of_the_office')}, el tema y ${v('team')}: sumas, editas o retiras ${v('agents')} con su rol, permisos, carpetas y cómo se ven. Los cambios se aplican al momento.` },
];
const tour = { step: null };

function openTour() {
  tour.step = 0;
  tour.focus = document.activeElement;
  drawTour();
}
function closeTour() {
  tour.step = null;
  try {
    localStorage.setItem('aw-tour', 'seen');
  } catch {}
  $('#tour')?.remove();
  tour.focus?.focus?.();
}
function drawTour() {
  let layer = $('#tour');
  if (tour.step === null) return layer?.remove();
  const step = TOUR_STEPS[tour.step];
  const last = tour.step === TOUR_STEPS.length - 1;
  const target = $(step.where);
  const r = target?.getBoundingClientRect();
  if (!layer) {
    layer = el('div', { id: 'tour', class: 'tour' });
    layer.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeTour();
      if (e.key === 'ArrowRight') nextStep(1);
      if (e.key === 'ArrowLeft') nextStep(-1);
    });
    document.body.append(layer);
  }
  const margin = 6;
  const focus = r ? { left: r.left - margin, top: r.top - margin, width: r.width + 2 * margin, height: r.height + 2 * margin } : null;
  // The card goes on the side of the highlighted element with the most room.
  const width = 340;
  let pos = { left: (innerWidth - width) / 2, top: innerHeight / 2 - 100 };
  if (focus) {
    const workspaces = { down: innerHeight - (focus.top + focus.height), up: focus.top, left: focus.left, right: innerWidth - (focus.left + focus.width) };
    const fits = { down: 260, up: 260, right: width + 28, left: width + 28 };
    const side = ['down', 'up', 'right', 'left'].find((l) => workspaces[l] >= fits[l]) ?? Object.entries(workspaces).sort((a, b) => b[1] - a[1])[0][0];
    if (side === 'down') pos = { left: focus.left + focus.width / 2 - width / 2, top: focus.top + focus.height + 14 };
    else if (side === 'up') pos = { left: focus.left + focus.width / 2 - width / 2, bottom: innerHeight - focus.top + 14 };
    else if (side === 'left') pos = { left: focus.left - width - 14, top: focus.top + 24 };
    else pos = { left: focus.left + focus.width + 14, top: focus.top + 24 };
    if (focus.width > innerWidth * 0.5 && focus.height > innerHeight * 0.5) pos = { left: focus.left + 32, top: focus.top + 80 };
    pos.left = Math.max(12, Math.min(innerWidth - width - 12, pos.left));
    if (pos.top !== undefined) pos.top = Math.max(12, Math.min(innerHeight - 260, pos.top));
  }
  layer.replaceChildren(
    focus ? el('div', { class: 'tour-focus', style: { left: `${focus.left}px`, top: `${focus.top}px`, width: `${focus.width}px`, height: `${focus.height}px` } }) : el('div', { class: 'tour-veil' }),
    el(
      'div',
      { class: 'tour-card', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'tour-title', style: { left: `${pos.left}px`, ...(pos.bottom !== undefined ? { bottom: `${pos.bottom}px` } : { top: `${pos.top}px` }), width: `${width}px` } },
      el('p', { class: 'tour-step' }, `${tour.step + 1} de ${TOUR_STEPS.length}`),
      el('h2', { id: 'tour-title' }, typeof step.title === 'function' ? step.title() : step.title),
      el('p', {}, step.text()),
      el(
        'div',
        { class: 'actions' },
        el('button', { type: 'button', class: 'button', onclick: closeTour }, last ? 'Cerrar' : 'Saltar'),
        tour.step > 0 ? el('button', { type: 'button', class: 'button', onclick: () => nextStep(-1) }, 'Atrás') : null,
        el('button', { type: 'button', class: 'primary-button', id: 'tour-next', onclick: () => (last ? closeTour() : nextStep(1)) }, last ? 'Empezar' : 'Siguiente'),
      ),
    ),
  );
  $('#tour-next')?.focus();
}
function nextStep(delta) {
  const n = tour.step + delta;
  if (n < 0) return;
  if (n >= TOUR_STEPS.length) return closeTour();
  tour.step = n;
  drawTour();
}
window.addEventListener('resize', () => tour.step !== null && drawTour());
function seenTour() {
  try {
    return localStorage.getItem('aw-tour') === 'seen';
  } catch {
    return true;
  }
}

// ------------------------------------------------------------------ settings
// Everything that is customized lives here, apart from the agents: the
// office's details, the theme and the team. It opens from the top bar, next to
// Oficina/Texto, and takes the panel while it is open. It is saved in
// team/team.json and the office applies it live (sessions already running
// go on as they started). While you edit someone's appearance or choose a
// theme, the office changes at once; if you close without saving, it goes back to how it was.

const SECTIONS_CONFIG = [
  ['office', () => uppercase(v('office'))],
  ['theme', () => 'Tema'],
  ['team', () => uppercase(v('team'))],
];
const uppercase = (t) => t.charAt(0).toUpperCase() + t.slice(1);

async function loadTeamView() {
  const r = await fetch('/api/team', { credentials: 'same-origin' });
  const view = await r.json().catch(() => ({}));
  if (r.status === 404) {
    askRestart('El servidor que está corriendo es anterior a la configuración.');
    throw new Error('Reinicia la oficina para usar la configuración.');
  }
  if (!r.ok) throw new Error(view.error ?? `Error ${r.status}`);
  return view;
}

function editorOfAgent(view, id) {
  let data;
  if (id) {
    const a = view.agents.find((x) => x.id === id);
    if (!a) throw new Error('Ese agente no está en el archivo del equipo.');
    data = structuredClone(a);
  } else {
    const area = view.areas.find((x) => x.type === 'department') ?? view.areas[0];
    data = { name: '', role: '', area: area?.id, description: '', instructions: '', model: '', template: 'write', extra_folders: [], appearance: {}, assigners: view.coordinators.filter((c) => !c.all).map((c) => c.id) };
  }
  return { id, view, data, loading: false, saving: false, confirmRemoval: false };
}

/** Opens the settings in a section. In «team», `agentId` opens their profile (null: add a new one). */
async function openSettings(section = 'office', agentId = undefined) {
  if (status.config && !status.config.loading) {
    goToSection(section, agentId);
    return;
  }
  status.config = { section, loading: true };
  askRender(true);
  try {
    const view = await loadTeamView();
    status.config = { section, view, loading: false, previewing: null, themeSaving: false, thumbnails: new Map() };
    prepareSection(section, agentId);
  } catch (e) {
    notify(e.message, 'error');
    status.config = null;
    status.editor = null;
  }
  askRender(true);
}

function prepareSection(section, agentId) {
  const cf = status.config;
  cf.section = section;
  if (section === 'office') status.editor = { id: 'office', view: cf.view, data: { ...cf.view.office, examples: [...(cf.view.office.examples ?? []), '', '', ''].slice(0, 3) }, saving: false };
  else if (section === 'team' && agentId !== undefined) status.editor = editorOfAgent(cf.view, agentId);
  else status.editor = null;
}

/** Removes what was being previewed in the open profile (appearance, folder picker). */
function leaveProfile() {
  const ed = status.editor;
  if (ed?.id && ed.id !== 'office') status.office?.previewAppearance(ed.id, null);
  if (selector.key === 'editor') closeSelector();
  status.editor = null;
}

function goToSection(section, agentId) {
  if (!status.config?.view) return;
  leaveProfile();
  try {
    prepareSection(section, agentId);
  } catch (e) {
    notify(e.message, 'error');
    status.editor = null;
  }
  askRender(true);
  requestAnimationFrame(() => $('#view-config')?.scrollIntoView({ block: 'start' }));
}

function closeSettings() {
  if (!status.config) return;
  leaveProfile();
  if (status.config.previewing) {
    status.office?.previewTheme(null);
    applyVocabulary(status.theme);
    setMode(status.mode ?? 'request');
  }
  status.config = null;
  askRender(true);
  requestAnimationFrame(() => $('#settings')?.focus());
}

/** Reads the team again after saving and leaves the given section. */
async function refreshConfig(section) {
  const cf = status.config;
  if (!cf) return;
  try {
    cf.view = await loadTeamView();
    cf.thumbnails.clear();
  } catch (e) {
    notify(e.message, 'error');
  }
  status.editor = null;
  prepareSection(section);
  askRender(true);
}

// Old shortcuts: opening a profile (or the settings) leads to the settings.
function openEditor(id) {
  return id === 'office' ? openSettings('office') : openSettings('team', id);
}

/** Cancel in a profile goes back to the team list; in the office details, it closes. */
function closeEditor() {
  if (!status.config) {
    leaveProfile();
    askRender(true);
    return;
  }
  if (status.editor?.id === 'office') closeSettings();
  else goToSection('team');
}

async function saveEditor() {
  const ed = status.editor;
  if (!ed || ed.saving) return;
  ed.saving = true;
  askRender(true);
  const d = ed.data;
  const filePath = ed.id === 'office' ? '/api/team/office' : '/api/team/agents';
  const body =
    ed.id === 'office'
      ? { name: d.name, company: d.company, person: d.person, examples: d.examples, theme: status.config?.view.office.theme ?? d.theme, cap_usd: d.cap_usd, cap_tokens: d.cap_tokens }
      : { id: ed.id, name: d.name, role: d.role, area: d.area, description: d.description, instructions: d.instructions, model: d.model, template: d.template, extra_folders: d.extra_folders, appearance: d.appearance, assigners: ed.id ? undefined : d.assigners };
  const r = await attempt(send(filePath, body), ed.id === 'office' ? 'Datos guardados.' : ed.id ? `Ficha de ${d.name} guardada.` : `${d.name} se sumó ${v('to_the_office')}.`);
  if (!r) {
    ed.saving = false;
    askRender(true);
    return;
  }
  if (ed.id !== 'office') status.selectedAgent = r.id;
  await refreshConfig(ed.id === 'office' ? 'office' : 'team');
}

async function retireFromEditor() {
  const ed = status.editor;
  if (!ed?.id || ed.id === 'office') return;
  if (!ed.confirmRemoval) {
    ed.confirmRemoval = true;
    askRender(true);
    return;
  }
  const name = ed.data.name;
  const r = await attempt(send(`/api/team/agents/${encodeURIComponent(ed.id)}/retire`), `${name} ya no está en ${v('the_office')}.`);
  if (!r) {
    ed.confirmRemoval = false;
    askRender(true);
    return;
  }
  if (status.selectedAgent === ed.id) status.selectedAgent = null;
  await refreshConfig('team');
}

// --- theme

function themeById(id) {
  return status.config?.view.themes?.find((t) => t.id === id)?.theme ?? null;
}

/** Shows the theme in the office without saving it; null goes back to the saved one. */
function previewTheme(id) {
  const cf = status.config;
  if (!cf) return;
  const current = cf.view.office.theme ?? 'office';
  cf.previewing = id && id !== current ? id : null;
  const t = cf.previewing ? themeById(cf.previewing) : null;
  status.office?.previewTheme(t);
  applyVocabulary(t ?? status.theme);
  setMode(status.mode ?? 'request');
  askRender(true);
}

async function saveTheme() {
  const cf = status.config;
  if (!cf?.previewing || cf.themeSaving) return;
  cf.themeSaving = true;
  askRender(true);
  const o = cf.view.office;
  const name = cf.view.themes.find((t) => t.id === cf.previewing)?.name ?? cf.previewing;
  const r = await attempt(send('/api/team/office', { name: o.name, company: o.company, person: o.person, examples: o.examples, theme: cf.previewing }), `Tema «${name}» guardado.`);
  cf.themeSaving = false;
  if (!r) {
    askRender(true);
    return;
  }
  cf.previewing = null;
  await refreshConfig('theme');
}

function thumbnailOf(t) {
  const cf = status.config;
  let canvas = cf.thumbnails.get(t.id);
  if (canvas) return canvas;
  canvas = document.createElement('canvas');
  canvas.className = 'theme-thumbnail';
  canvas.setAttribute('aria-hidden', 'true');
  const data = status.office?.sceneData();
  if (data) {
    try {
      drawThumbnail(canvas, { ...data, theme: t.theme, currentTheme: cf.previewing ? themeById(cf.previewing) : data.theme });
    } catch (e) {
      console.warn('No se pudo dibujar la miniatura del tema', t.id, e);
    }
  }
  cf.thumbnails.set(t.id, canvas);
  return canvas;
}

function themeSection() {
  const cf = status.config;
  const themes = cf.view.themes ?? [];
  const current = cf.view.office.theme ?? 'office';
  const chosen = cf.previewing ?? current;
  const chosenName = themes.find((t) => t.id === chosen)?.name ?? chosen;
  return el(
    'div',
    { class: 'config-themes' },
    el('p', { class: 'field-help' }, 'Cada tema cambia el edificio, los muebles, los colores y cómo se llaman las cosas. No toca agentes, permisos ni peticiones. Elige uno para verlo en la oficina antes de guardarlo.'),
    el(
      'div',
      { class: 'themes-list', role: 'radiogroup', 'aria-label': 'Tema' },
      themes.map((t) =>
        el(
          'label',
          { class: 'theme-card', dataset: { chosen: String(t.id === chosen) } },
          el('input', { type: 'radius', name: 'theme-config', value: t.id, checked: t.id === chosen ? true : null, onchange: () => previewTheme(t.id) }),
          thumbnailOf(t),
          el('span', { class: 'theme-text' }, el('span', { class: 'theme-name' }, el('strong', {}, t.name), t.id === current ? el('span', { class: 'theme-in-use' }, 'En uso') : null), el('span', { class: 'field-help' }, t.description)),
        ),
      ),
    ),
    el(
      'div',
      { class: 'actions config-footer' },
      el('button', { type: 'button', class: 'primary-button', disabled: chosen === current || cf.themeSaving ? true : null, onclick: saveTheme }, cf.themeSaving ? 'Guardando…' : chosen === current ? 'Es el tema en uso' : `Usar «${chosenName}»`),
      chosen !== current ? el('button', { type: 'button', class: 'button', onclick: () => previewTheme(null) }, 'Volver al tema en uso') : null,
    ),
  );
}

// --- team

function teamSection() {
  if (status.editor) return agentForm();
  const view = status.config.view;
  const templateName = (id) => view.templates.find((p) => p.id === id)?.name ?? (id === 'custom' ? 'Permisos a mano' : 'Permisos de la oficina');
  const groups = view.areas.map((ar) => [ar, view.agents.filter((a) => a.area === ar.id)]).filter(([, list]) => list.length);
  return el(
    'div',
    { class: 'config-team' },
    el('div', { class: 'actions first' }, el('button', { type: 'button', class: 'primary-button', onclick: () => goToSection('team', null) }, `Sumar un ${v('agent')}`)),
    el('p', { class: 'field-help' }, `Se guarda en ${view.file}. Los cambios se aplican al momento; quien está trabajando termina su sesión como empezó.`),
    groups.map(([ar, list]) =>
      el(
        'section',
        { class: 'group' },
        el('h2', {}, ar.name),
        el(
          'ul',
          { class: 'list' },
          list.map((a) =>
            el(
              'li',
              { class: 'config-agent' },
              el('span', { class: 'avatar-mini', style: { '--color-area': ar.color ?? '#7A869A' }, 'aria-hidden': 'true' }, a.name.slice(0, 1)),
              el('span', { class: 'config-agent-text' }, el('strong', {}, a.name), el('span', { class: 'field-help' }, a.type === 'automaton' ? `${a.role || 'Autómata'}. No usa IA` : `${a.role || 'Sin rol'}. ${templateName(a.template)}`)),
              el('button', { type: 'button', class: 'button small-button', 'aria-label': `Editar a ${a.name}`, onclick: () => goToSection('team', a.id) }, 'Editar'),
            ),
          ),
        ),
      ),
    ),
  );
}

function settingsView() {
  const cf = status.config;
  const head = el(
    'div',
    { class: 'config-head' },
    el('h2', { id: 'config-title' }, 'Configuración'),
    el('button', { type: 'button', class: 'mini', 'aria-label': 'Cerrar la configuración', title: 'Cerrar (Esc)', onclick: closeSettings }, '×'),
  );
  if (cf.loading) return el('div', { class: 'config' }, head, el('p', { class: 'empty' }, 'Abriendo la configuración…'));
  const sections = el(
    'div',
    { class: 'subviews config-sections', role: 'group', 'aria-label': 'Qué configurar' },
    SECTIONS_CONFIG.map(([id, name]) => el('button', { type: 'button', 'aria-pressed': String(cf.section === id), onclick: () => cf.section !== id && goToSection(id) }, name())),
  );
  const body = cf.section === 'office' ? officeForm() : cf.section === 'theme' ? themeSection() : teamSection();
  return el('div', { class: 'config', role: 'region', 'aria-labelledby': 'config-title' }, head, sections, body);
}

function agentForm() {
  const ed = status.editor;
  if (ed.loading) return el('div', { class: 'group' }, el('p', { class: 'empty' }, 'Abriendo la ficha…'));
  if (ed.id === 'office') return officeForm();
  const { view, data: d } = ed;
  const automaton = d.type === 'automaton';
  const set = (k) => (e) => (d[k] = e.target.value);
  const ap = (d.appearance ??= {});
  const preview = () => ed.id && status.office?.previewAppearance(ed.id, { ...ap });
  const setAp = (k) => (e) => {
    if (e.target.value) ap[k] = e.target.value;
    else delete ap[k];
    preview();
  };
  const option = (value, text, current) => el('option', { value: value, selected: value === (current ?? '') ? true : null }, text);
  const templates = [...view.templates, ...(d.template === 'custom' ? [{ id: 'custom', name: 'Personalizada', description: 'Su lista de herramientas se hizo a mano en el archivo del equipo; desde aquí no se cambia.' }] : []), ...(d.template === 'default' ? [{ id: 'default', name: 'Las de la oficina', description: 'Usa las herramientas que el archivo del equipo da por defecto.' }] : [])];
  const color = (k, text, fallback) =>
    el('label', { class: 'sample' }, el('input', { type: 'color', value: ap[k] ?? fallback, oninput: (e) => ((ap[k] = e.target.value), preview()) }), el('span', {}, text));

  return el(
    'form',
    {
      class: 'form editor-agent',
      onsubmit: (e) => {
        e.preventDefault();
        saveEditor();
      },
    },
    el('button', { type: 'button', class: 'link back', onclick: closeEditor }, `Volver a ${v('team')}`),
    el('h2', {}, ed.id ? `Ficha de ${status.agents.get(ed.id)?.name ?? d.name}` : `Sumar un ${v('agent')}`),
    el('p', { class: 'field-help' }, `Se guarda en ${view.file} y ${v('the_office')} lo aplica al momento. Si está trabajando, termina su sesión como empezó.`),
    field('Nombre', el('input', { type: 'text', value: d.name ?? '', maxlength: '40', required: true, oninput: set('name') })),
    field('Rol', el('input', { type: 'text', value: d.role ?? '', maxlength: '60', placeholder: 'Por ejemplo: Redactora', oninput: set('role') })),
    field('Área', el('select', { onchange: set('area'), disabled: d.coordinator ? true : null }, view.areas.map((a) => option(a.id, a.name, d.area)))),
    field('Qué hace', el('textarea', { rows: '2', maxlength: '400', oninput: set('description') }, d.description ?? ''), 'Una o dos frases. Quien reparte el trabajo lo usa para saber a quién encargarle qué.'),
    automaton
      ? el('p', { class: 'field-help' }, 'Es un autómata: no usa IA, así que no tiene instrucciones, modelo ni permisos.')
      : [
          field('Instrucciones', el('textarea', { rows: '5', maxlength: '6000', oninput: set('instructions') }, d.instructions ?? ''), 'Cómo trabaja: qué revisar, qué entregar, qué no hacer.'),
          view.models
            ? field('Modelo', el('select', { onchange: set('model') }, view.models.map((m) => option(m, m ? m.charAt(0).toUpperCase() + m.slice(1) : `El predeterminado de ${view.engine?.name ?? 'Claude Code'}`, d.model))))
            : field('Modelo', el('input', { type: 'text', value: d.model ?? '', maxlength: '80', spellcheck: 'false', placeholder: view.engine?.model ? `El de la oficina: ${view.engine.model}` : `El predeterminado de ${view.engine?.name ?? 'la IA'}`, oninput: set('model') }), `Vacío usa el de la oficina. Escribe el nombre exacto de un modelo de ${view.engine?.name ?? 'tu IA'}.`),
          el(
            'fieldset',
            { class: 'templates' },
            el('legend', {}, 'Permisos'),
            templates.map((p) =>
              el(
                'label',
                { class: 'template' },
                el('input', { type: 'radius', name: 'template', value: p.id, checked: d.template === p.id ? true : null, onchange: () => ((d.template = p.id), askRender(true)) }),
                el('span', {}, el('strong', {}, p.name), el('span', { class: 'field-help' }, p.description)),
              ),
            ),
          ),
          el(
            'fieldset',
            { class: 'folders-editor' },
            el('legend', {}, 'Carpetas adicionales'),
            d.extra_folders.length
              ? el(
                  'ul',
                  { class: 'list' },
                  d.extra_folders.map((c, i) =>
                    el(
                      'li',
                      { class: 'folder-row' },
                      el('span', { class: 'folder-path', title: c.path }, c.path),
                      el('label', { class: 'small-switch' }, el('input', { type: 'checkbox', checked: c.write ? true : null, onchange: (e) => (c.write = e.target.checked) }), 'Puede escribir'),
                      el('button', { type: 'button', class: 'mini', 'aria-label': `Quitar ${c.path}`, onclick: () => (d.extra_folders.splice(i, 1), askRender(true)) }, '×'),
                    ),
                  ),
                )
              : el('p', { class: 'field-help' }, 'Solo su carpeta de trabajo. Agrega otras para que pueda leerlas (y, si marcas, escribir en ellas).'),
            el(
              'button',
              {
                type: 'button',
                class: 'button small-button',
                onclick: () => {
                  selector.onChoose = (filePath) => {
                    const short = filePath.replace(/^\/(Users|home)\/[^/]+/, '~');
                    if (!d.extra_folders.some((c) => c.path === short)) d.extra_folders.push({ path: short, write: false });
                    askRender(true);
                  };
                  openSelectorFolders('editor');
                },
              },
              'Agregar carpeta…',
            ),
          ),
        ],
    !ed.id && view.coordinators.some((c) => !c.all)
      ? el(
          'fieldset',
          { class: 'templates' },
          el('legend', {}, 'Quién le encarga trabajo'),
          view.coordinators.map((c) =>
            el(
              'label',
              { class: 'template' },
              el('input', { type: 'checkbox', checked: c.all || d.assigners.includes(c.id) ? true : null, disabled: c.all ? true : null, onchange: (e) => (d.assigners = e.target.checked ? [...d.assigners, c.id] : d.assigners.filter((x) => x !== c.id)) }),
              el('span', {}, c.name, c.all ? el('span', { class: 'field-help' }, ' (reparte a todos)') : null),
            ),
          ),
        )
      : null,
    el(
      'fieldset',
      { class: 'appearance' },
      el('legend', {}, ed.id ? 'Apariencia (mírala cambiar en la oficina)' : 'Apariencia'),
      el(
        'div',
        { class: 'appearance-selects' },
        field('Peinado', el('select', { onchange: setAp('hairstyle') }, option('', 'Al azar', ap.hairstyle), view.hairstyles.map((x) => option(x, x.charAt(0).toUpperCase() + x.slice(1), ap.hairstyle)))),
        field('Ropa', el('select', { onchange: setAp('outfit') }, option('', 'Al azar', ap.outfit), view.outfits.map((x) => option(x, x === 'sweater' ? 'Suéter' : x.charAt(0).toUpperCase() + x.slice(1), ap.outfit)))),
        field('Accesorio', el('select', { onchange: setAp('accessory') }, option('', 'Al azar', ap.accessory), view.accessories.map((x) => option(x, x === 'headphones' ? 'Audífonos' : x.charAt(0).toUpperCase() + x.slice(1), ap.accessory)))),
      ),
      el('div', { class: 'appearance-colors' }, color('skin', 'Piel', '#E0AC83'), color('hair', 'Pelo', '#2B2420'), color('clothes', 'Ropa', '#56657F'), color('pants', 'Pantalón', '#3A4250')),
    ),
    el(
      'div',
      { class: 'actions' },
      el('button', { type: 'submit', class: 'primary-button', disabled: ed.saving ? true : null }, ed.saving ? 'Guardando…' : ed.id ? 'Guardar cambios' : 'Sumar a la oficina'),
      el('button', { type: 'button', class: 'button', onclick: closeEditor }, 'Cancelar'),
      ed.id && !d.coordinator ? el('button', { type: 'button', class: 'button danger-button', onclick: retireFromEditor }, ed.confirmRemoval ? `Sí, retirar a ${d.name}` : `Retirar ${v('of_the_office')}`) : null,
    ),
    ed.confirmRemoval ? el('p', { class: 'field-help' }, 'Sale del archivo del equipo y de la oficina. Sus entregas y archivos se quedan. Queda una copia del equipo anterior en team/versions/.') : null,
  );
}

function officeForm() {
  const { view, data: d } = status.editor;
  const set = (k) => (e) => (d[k] = e.target.value);
  return el(
    'form',
    {
      class: 'form',
      onsubmit: (e) => {
        e.preventDefault();
        saveEditor();
      },
    },
    el('p', { class: 'field-help' }, `Cómo se llama ${v('the_office')}, quién la usa y los ejemplos que salen bajo la caja de ${v('requests')}. Se guarda en ${view.file}.`),
    field('Nombre', el('input', { type: 'text', value: d.name ?? '', maxlength: '60', required: true, oninput: set('name') })),
    field('Empresa o proyecto', el('input', { type: 'text', value: d.company ?? '', maxlength: '60', oninput: set('company') }), 'Opcional. Sale debajo del nombre.'),
    field('Tu nombre', el('input', { type: 'text', value: d.person ?? '', maxlength: '40', placeholder: 'quien usa la oficina', oninput: set('person') }), 'Así te llaman los agentes en sus preguntas y entregas.'),
    el(
      'fieldset',
      { class: 'field field-group' },
      el('legend', { class: 'field-label' }, `Ejemplos de ${v('requests')}`),
      d.examples.map((x, i) => el('input', { type: 'text', value: x, maxlength: '80', placeholder: `Ejemplo ${i + 1}`, 'aria-label': `Ejemplo ${i + 1}`, oninput: (e) => (d.examples[i] = e.target.value) })),
      el('span', { class: 'field-help' }, `Hasta tres. Salen como botones bajo la caja de ${v('requests')}; los vacíos no se muestran.`),
    ),
    el(
      'fieldset',
      { class: 'field field-group' },
      el('legend', { class: 'field-label' }, 'Tope de gasto diario con llave de API'),
      el('label', { class: 'cap-row' }, el('span', {}, 'US$ por día'), el('input', { type: 'text', inputmode: 'decimal', value: String(d.cap_usd ?? ''), placeholder: 'Sin tope', oninput: set('cap_usd') })),
      el('label', { class: 'cap-row' }, el('span', {}, 'Tokens por día'), el('input', { type: 'text', inputmode: 'numeric', value: d.cap_tokens === '' || d.cap_tokens == null ? '' : Number(d.cap_tokens).toLocaleString('es'), placeholder: 'Sin tope', oninput: set('cap_tokens') })),
      el('span', { class: 'field-help' }, 'Los tokens cuentan cuando la IA no informa el costo. Solo cuenta lo que se cobra a una llave de API, no tu plan de Claude o ChatGPT. Al llegar, lo que está trabajando termina y lo nuevo espera a mañana. Vacío: sin tope.'),
    ),
    el('div', { class: 'actions config-footer' }, el('button', { type: 'submit', class: 'primary-button', disabled: status.editor.saving ? true : null }, status.editor.saving ? 'Guardando…' : 'Guardar'), el('button', { type: 'button', class: 'button', onclick: closeEditor }, 'Cerrar sin guardar')),
  );
}

// ------------------------------------------------------------------ scheduler

const FREQUENCY_MODES = [
  ['minutes', 'Cada cierto número de minutos'],
  ['hour', 'Cada hora'],
  ['daily', 'Todos los días'],
  ['weekdays', 'De lunes a viernes'],
  ['week', 'Ciertos días de la semana'],
  ['month', 'Una vez al mes'],
  ['cron', 'Avanzado (cron)'],
];
const DAYS = [
  [1, 'Lu'],
  [2, 'Ma'],
  [3, 'Mi'],
  [4, 'Ju'],
  [5, 'Vi'],
  [6, 'Sá'],
  [0, 'Do'],
];

function readFrequency(expr) {
  const [minuteField, hourField, dayField, monthField, weekdayField] = String(expr).split(' ');
  const n = (x) => /^\d+$/.test(x);
  const hour = (h, m) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  let m;
  if ((m = minuteField.match(/^\*\/(\d+)$/)) && hourField === '*' && dayField === '*' && monthField === '*' && weekdayField === '*') return { mode: 'minutes', n: Number(m[1]) };
  if (n(minuteField) && hourField === '*' && dayField === '*' && monthField === '*' && weekdayField === '*') return { mode: 'hour', minute: Number(minuteField) };
  if (n(minuteField) && n(hourField) && monthField === '*') {
    if (dayField === '*' && weekdayField === '*') return { mode: 'daily', hour: hour(hourField, minuteField) };
    if (dayField === '*' && weekdayField === '1-5') return { mode: 'weekdays', hour: hour(hourField, minuteField) };
    if (dayField === '*' && /^[0-7](,[0-7])*$/.test(weekdayField)) return { mode: 'week', hour: hour(hourField, minuteField), days: weekdayField.split(',').map((d) => Number(d) % 7) };
    if (n(dayField) && weekdayField === '*') return { mode: 'month', hour: hour(hourField, minuteField), day: Number(dayField) };
  }
  return { mode: 'cron', cron: expr };
}

function writeFrequency(f) {
  const [hh, mm] = String(f.hour ?? '09:00').split(':').map(Number);
  switch (f.mode) {
    case 'minutes':
      return `*/${Math.min(59, Math.max(1, Number(f.n) || 15))} * * * *`;
    case 'hour':
      return `${Math.min(59, Math.max(0, Number(f.minute) || 0))} * * * *`;
    case 'daily':
      return `${mm} ${hh} * * *`;
    case 'weekdays':
      return `${mm} ${hh} * * 1-5`;
    case 'week':
      return `${mm} ${hh} * * ${(f.days?.length ? f.days : [1]).slice().sort().join(',')}`;
    case 'month':
      return `${mm} ${hh} ${Math.min(28, Math.max(1, Number(f.day) || 1))} * *`;
    default:
      return String(f.cron ?? '').trim();
  }
}

function draftNew(base = null) {
  if (base) {
    return { ...base, frequency: readFrequency(base.schedule) };
  }
  return { id: null, name: '', type: 'reminder', active: true, frequency: { mode: 'weekdays', hour: '09:00' }, text: '', agent: status.coordinator, priority: 'normal', url: '', contains: '', command: status.commands[0]?.id ?? '' };
}

function shortJobRow(p) {
  return el(
    'li',
    {},
    el(
      'button',
      { type: 'button', class: 'row', style: { '--color-area': p.active ? '#7A869A' : '#D5DCE4' }, onclick: () => openJob(p.id) },
      el('span', { class: 'row-title' }, p.name),
      el('span', { class: 'row-meta' }, `${p.frequency}${p.active ? `, próxima ${when(p.next)}` : ', en pausa'}`),
    ),
  );
}

function jobRow(p) {
  const open = status.openJob === p.id;
  const type = JOB_TYPES[p.type];
  const last = p.last;
  const who = p.type === 'request' ? agentName(p.agent) : p.type === 'reminder' ? null : agentName(p.agent);
  return el(
    'li',
    { class: 'job', dataset: { active: String(p.active), ok: last ? String(last.ok) : 'none' } },
    el(
      'div',
      { class: 'job-head' },
      el(
        'button',
        { type: 'button', class: 'job-title', 'aria-expanded': String(open), onclick: () => ((status.openJob = open ? null : p.id), askRender()) },
        el('span', { class: 'row-title' }, p.name),
        el('span', { class: 'row-meta' }, [`${type.name} (${type.note})`, who].filter(Boolean).join(', ')),
        el('span', { class: 'row-meta' }, p.active ? `${p.frequency}. Próxima: ${when(p.next)}` : `${p.frequency}. En pausa`),
        last ? el('span', { class: 'job-last' }, `${last.ok ? 'Bien' : 'Falló'}: ${last.summary} (${ago(last.t)})`) : null,
      ),
      el(
        'label',
        { class: 'switch', title: p.active ? 'Pausar' : 'Activar' },
        el('input', { type: 'checkbox', checked: p.active, 'aria-label': `${p.active ? 'Pausar' : 'Activar'} «${p.name}»`, onchange: (e) => attempt(send(`/api/jobs/${p.id}`, { active: e.target.checked }), e.target.checked ? 'Activada' : 'En pausa') }),
        el('span', { 'aria-hidden': 'true' }),
      ),
    ),
    open
      ? el(
          'div',
          { class: 'job-detail' },
          p.type === 'request' || p.type === 'reminder' ? el('p', { class: 'short-text' }, p.text) : null,
          p.type === 'verify' ? el('p', { class: 'short-text' }, p.url, p.contains ? ` (debe contener «${p.contains}»)` : '') : null,
          p.type === 'command' ? el('p', { class: 'short-text' }, status.commands.find((c) => c.id === p.command)?.line ?? p.command) : null,
          el(
            'div',
            { class: 'actions' },
            el('button', { type: 'button', class: 'button', disabled: p.running ? true : null, onclick: () => executeJob(p.id) }, p.running ? 'Ejecutando…' : 'Ejecutar ahora'),
            el('button', { type: 'button', class: 'button', onclick: () => ((status.form = draftNew(p)), askRender()) }, 'Editar'),
            status.confirmDeleted === p.id
              ? el('button', { type: 'button', class: 'button danger-button', onclick: () => deleteJob(p.id) }, 'Sí, eliminar')
              : el('button', { type: 'button', class: 'button danger-button', onclick: () => ((status.confirmDeleted = p.id), askRender()) }, 'Eliminar'),
          ),
          p.history?.length
            ? el(
                'ol',
                { class: 'log' },
                p.history.slice(0, 10).map((h) =>
                  el(
                    'li',
                    { dataset: { type: h.ok ? 'status' : 'notice' } },
                    el('time', {}, hourFormat.format(h.t)),
                    el('span', {}, `${h.ok ? 'Bien' : 'Falló'}: ${h.summary}${h.manual ? ' (a mano)' : ''}`, h.output ? el('pre', { class: 'output' }, h.output) : null, h.task ? el('button', { type: 'button', class: 'link', onclick: () => openTask(h.task) }, ' Ver tarea') : null),
                  ),
                ),
              )
            : el('p', { class: 'empty' }, 'Todavía no se ha ejecutado.'),
        )
      : null,
  );
}

function field(label, control, help = null) {
  return el('label', { class: 'field' }, el('span', { class: 'field-label' }, label), control, help ? el('span', { class: 'field-help' }, help) : null);
}

function jobForm() {
  const f = status.form;
  const set = (k) => (e) => {
    f[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  };
  const setF = (k, rerender = false) => (e) => {
    f.frequency[k] = e.target.value;
    updatePreviousView();
    if (rerender) refreshForm();
  };
  const fr = f.frequency;
  const frequencyFields = [];
  if (fr.mode === 'minutes') frequencyFields.push(field('Cada cuántos minutos', el('input', { type: 'number', min: '1', max: '59', value: fr.n ?? 15, oninput: setF('n') })));
  if (fr.mode === 'hour') frequencyFields.push(field('En el minuto', el('input', { type: 'number', min: '0', max: '59', value: fr.minute ?? 0, oninput: setF('minute') })));
  if (['daily', 'weekdays', 'week', 'month'].includes(fr.mode)) frequencyFields.push(field('A las', el('input', { type: 'time', value: fr.hour ?? '09:00', oninput: setF('hour') })));
  if (fr.mode === 'month') frequencyFields.push(field('Día del mes', el('input', { type: 'number', min: '1', max: '28', value: fr.day ?? 1, oninput: setF('day') })));
  if (fr.mode === 'week') {
    frequencyFields.push(
      el(
        'fieldset',
        { class: 'days' },
        el('legend', {}, 'Días'),
        DAYS.map(([n, name]) =>
          el(
            'label',
            {},
            el('input', {
              type: 'checkbox',
              checked: (fr.days ?? []).includes(n),
              onchange: (e) => {
                const days = new Set(fr.days ?? []);
                if (e.target.checked) days.add(n);
                else days.delete(n);
                fr.days = [...days];
                updatePreviousView();
              },
            }),
            name,
          ),
        ),
      ),
    );
  }
  if (fr.mode === 'cron') frequencyFields.push(field('Expresión cron', el('input', { type: 'text', value: fr.cron ?? '', placeholder: '0 9 * * 1-5', oninput: setF('cron') }), 'minuto hora día mes día-de-semana'));

  const specific = [];
  if (f.type === 'request') {
    specific.push(
      field('Para', el('select', { onchange: set('agent') }, aiAgents().map((a) => el('option', { value: a.id, selected: a.id === f.agent ? true : null }, `${a.name}, ${shortRole(a)}`)))),
      field('Qué debe hacer', el('textarea', { rows: '3', maxlength: '20000', oninput: set('text') }, f.text ?? '')),
      field('Prioridad', el('select', { onchange: set('priority') }, Object.entries(PRIORITY_NAME).map(([v, n]) => el('option', { value: v, selected: v === f.priority ? true : null }, n)))),
    );
  } else if (f.type === 'reminder') {
    specific.push(field('Texto del recordatorio', el('textarea', { rows: '2', maxlength: '2000', oninput: set('text') }, f.text ?? '')));
  } else if (f.type === 'verify') {
    specific.push(
      field('Dirección', el('input', { type: 'url', value: f.url ?? '', placeholder: 'https://…', oninput: set('url') })),
      field('Debe contener (opcional)', el('input', { type: 'text', value: f.contains ?? '', maxlength: '200', oninput: set('contains') }), 'Si lo pones, se revisa que ese texto aparezca en la página.'),
    );
  } else {
    specific.push(
      status.commands.length
        ? field(
            'Comando',
            el('select', { onchange: (e) => ((f.command = e.target.value), refreshForm()) }, status.commands.map((c) => el('option', { value: c.id, selected: c.id === f.command ? true : null }, c.name))),
            (() => {
              const c = status.commands.find((x) => x.id === f.command);
              return c ? `${c.line}  (en ${c.folder})` : '';
            })(),
          )
        : el('p', { class: 'empty' }, 'No hay comandos en el catálogo.'),
      el('p', { class: 'field-help' }, 'Por seguridad, los comandos solo se agregan en el archivo del equipo (team/team.json), en la sección "comandos".'),
    );
  }

  return el(
    'form',
    {
      class: 'form',
      onsubmit: async (e) => {
        e.preventDefault();
        await saveJob();
      },
    },
    el('h2', {}, f.id ? 'Editar tarea programada' : 'Nueva tarea programada'),
    field('Nombre', el('input', { type: 'text', value: f.name ?? '', maxlength: '120', required: true, oninput: set('name') })),
    field(
      'Tipo',
      el(
        'select',
        { onchange: (e) => ((f.type = e.target.value), f.type === 'verify' || f.type === 'command' ? (f.agent = [...status.agents.values()].find((a) => a.type === 'automaton')?.id) : (f.agent = status.coordinator), refreshForm()) },
        Object.entries(JOB_TYPES).map(([v, t]) => el('option', { value: v, selected: v === f.type ? true : null }, `${t.name} (${t.note})`)),
      ),
    ),
    specific,
    field('Cuándo', el('select', { onchange: (e) => ((fr.mode = e.target.value), refreshForm()) }, FREQUENCY_MODES.map(([v, n]) => el('option', { value: v, selected: v === fr.mode ? true : null }, n)))),
    frequencyFields,
    el('p', { class: 'preview', id: 'preview' }),
    el('label', { class: 'checkbox' }, el('input', { type: 'checkbox', checked: f.active, onchange: set('active') }), 'Activa'),
    el('div', { class: 'actions' }, el('button', { type: 'submit', class: 'primary-button' }, 'Guardar'), el('button', { type: 'button', class: 'button', onclick: () => ((status.form = null), askRender()) }, 'Cancelar')),
  );
}

function frequencyText(f) {
  const h = f.hour ?? '09:00';
  switch (f.mode) {
    case 'minutes':
      return `Cada ${f.n ?? 15} minutos`;
    case 'hour':
      return `Cada hora, en el minuto ${f.minute ?? 0}`;
    case 'daily':
      return `Todos los días a las ${h}`;
    case 'weekdays':
      return `De lunes a viernes a las ${h}`;
    case 'week':
      return (f.days ?? []).length ? `${DAYS.filter(([n]) => f.days.includes(n)).map(([, d]) => d).join(', ')} a las ${h}` : null;
    case 'month':
      return `El día ${f.day ?? 1} de cada mes a las ${h}`;
    default:
      return `Cron: ${f.cron || '(vacío)'}`;
  }
}

function updatePreviousView() {
  const node = $('#preview');
  if (!node || !status.form) return;
  const text = frequencyText(status.form.frequency);
  node.textContent = text ?? 'Marca al menos un día de la semana.';
  node.dataset.missing = String(!text);
}

function refreshForm() {
  $('#view-scheduler').replaceChildren(schedulerView());
  updatePreviousView();
}

function schedulerView() {
  if (status.form) {
    const node = el('div', { class: 'detail' }, jobForm());
    queueMicrotask(updatePreviousView);
    return node;
  }
  const list = [...status.jobs.values()].sort((a, b) => Number(b.active) - Number(a.active) || (a.next ?? Infinity) - (b.next ?? Infinity));
  return el(
    'div',
    { class: 'group' },
    el('div', { class: 'scheduler-head' }, el('h2', {}, 'Tareas programadas'), el('button', { type: 'button', class: 'button', onclick: () => ((status.form = draftNew()), askRender()) }, 'Nueva')),
    el('p', { class: 'empty' }, 'Recordatorios, revisión de webs y comandos no usan IA; los hace el autómata del equipo. Las peticiones programadas sí usan IA.'),
    list.length ? el('ul', { class: 'list jobs' }, list.map(jobRow)) : el('p', { class: 'empty' }, 'No hay tareas programadas.'),
  );
}

async function saveJob() {
  const f = status.form;
  const body = { name: f.name, type: f.type, schedule: writeFrequency(f.frequency), active: f.active };
  if (f.type === 'request') Object.assign(body, { agent: f.agent, text: f.text, priority: f.priority });
  if (f.type === 'reminder') body.text = f.text;
  if (f.type === 'verify') Object.assign(body, { url: f.url, contains: f.contains, agent: f.agent });
  if (f.type === 'command') Object.assign(body, { command: f.command, agent: f.agent });
  const r = await attempt(send(f.id ? `/api/jobs/${f.id}` : '/api/jobs', body), f.id ? 'Cambios guardados' : 'Tarea programada creada');
  if (r) {
    status.form = null;
    status.openJob = r.id;
    askRender();
  }
}

function executeJob(id) {
  attempt(send(`/api/jobs/${id}/execute`), 'Ejecutando');
}

async function deleteJob(id) {
  status.confirmDeleted = null;
  await attempt(send(`/api/jobs/${id}/remove`), 'Tarea programada eliminada');
}

function openJob(id) {
  status.tab = 'scheduler';
  status.form = null;
  status.openJob = id;
  askRender();
}

// ------------------------------------------------------------------ activity and text mode

function todayReport() {
  const midnight = new Date().setHours(0, 0, 0, 0);
  const rows = [...status.areas.values()].map((area) => {
    const agents = [...status.agents.values()].filter((a) => a.area === area.id);
    const ids = new Set(agents.map((a) => a.id));
    const tasks = [...status.tasks.values()].filter((t) => ids.has(t.agent) && t.type !== 'chain' && (t.finished ?? Date.now()) >= midnight);
    return {
      area,
      active: agents.filter((a) => a.status === 'working').length,
      total: agents.length,
      done: tasks.filter((t) => t.status === 'done' && t.type !== 'consolidation').length,
      failures: tasks.filter((t) => t.status === 'failed').length,
      work: tasks.reduce((s, t) => s + times(t).work, 0),
      cost: tasks.reduce((s, t) => s + (t.cost_usd ?? 0), 0),
    };
  });
  const hasCost = rows.some((f) => f.cost > 0);
  return el(
    'table',
    { class: 'report' },
    el('caption', {}, 'Hoy, por área'),
    el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Área'), el('th', { scope: 'col' }, 'Activos'), el('th', { scope: 'col' }, 'Hechas'), el('th', { scope: 'col' }, 'Fallas'), el('th', { scope: 'col' }, 'Trabajo'), hasCost ? el('th', { scope: 'col', title: 'Equivalente en la API; con tu plan no se cobra.' }, 'Uso (≈ US$)') : null)),
    el(
      'tbody',
      {},
      rows.map((f) => el('tr', {}, el('th', { scope: 'row', style: { '--color-area': f.area.color } }, f.area.name), el('td', {}, `${f.active} de ${f.total}`), el('td', {}, String(f.done)), el('td', {}, String(f.failures)), el('td', {}, f.work ? duration(f.work) : '—'), hasCost ? el('td', {}, f.cost ? `US$ ${f.cost.toFixed(2)}` : '—') : null)),
    ),
  );
}

// ------------------------------------------------------------------ activity: live, history and report

const MILESTONE_TYPES = new Set(['delegation', 'question', 'answer', 'return', 'notice', 'automatic']);
const isMilestone = (e) => MILESTONE_TYPES.has(e.type) || (e.type === 'status' && /^(Entregada|Terminada|Aprobaste|De vuelta)/.test(e.text));

/** Groups consecutive steps of the same agent on the same task; milestones stay on their own. */
// Groups consecutive steps of the same agent on the same task; the milestones
// (received, dispatched, question, delivery, failure) stay apart and highlighted.
function activityGroups(entries) {
  const groups = [];
  for (const e of entries) {
    const milestone = isMilestone(e);
    const last = groups.at(-1);
    if (last && !milestone && !last.milestone && last.task === e.task && last.agent === e.agent) last.steps.push(e);
    else groups.push({ milestone, task: e.task, agent: e.agent, steps: [e] });
  }
  return groups.reverse();
}

function activityLine(e, extra = null, { withoutAgent = false, withoutFolio = false } = {}) {
  const task = e.task ? status.tasks.get(e.task) : null;
  const body = [withoutAgent ? null : el('span', { class: 'who' }, agentName(e.agent)), task && !withoutFolio ? el('span', { class: 'folio' }, task.folio) : null, el('span', { class: 'log-text' }, cleanText(e.text)), extra];
  return task ? el('button', { type: 'button', class: 'log-row', onclick: () => openTask(task.id) }, body) : el('span', {}, body);
}

function activityList(groups, options = {}) {
  return el(
    'ol',
    { class: 'log' },
    groups.map((g) => {
      const last = g.steps.at(-1);
      const hour = el('time', { datetime: new Date(last.t).toISOString() }, hourFormat.format(last.t));
      if (g.steps.length === 1) return el('li', { dataset: { type: last.type, milestone: String(g.milestone) } }, hour, activityLine(last, null, options));
      const key = `${g.task}:${g.steps[0].t}`;
      const task = status.tasks.get(g.task);
      return el(
        'li',
        { dataset: { type: 'tool' } },
        hour,
        collapsible(
          key,
          { class: 'group-steps' },
          el('summary', {}, options.withoutAgent ? null : el('span', { class: 'who' }, agentName(last.agent)), task && !options.withoutFolio ? el('span', { class: 'folio' }, task.folio) : null, el('span', { class: 'log-text' }, cleanText(last.text)), el('span', { class: 'account-steps' }, `${g.steps.length} pasos`)),
          el('ol', { class: 'log steps' }, [...g.steps].reverse().map((p) => el('li', {}, el('time', {}, hourFormat.format(p.t)), el('span', {}, cleanText(p.text))))),
        ),
      );
    }),
  );
}

const GROUP = [
  ['request', 'Por petición'],
  ['agent', 'Por agente'],
  ['time', 'Seguido'],
];
const VISIBLE_PER_SECTION = 4;

// Each section of the activity: a request with everything that happened in it, or
// an agent with everything it did. The most recent one goes on top.
function activitySections(entries, mode) {
  const map = new Map();
  for (const e of entries) {
    const task = e.task ? status.tasks.get(e.task) : null;
    const key = mode === 'agent' ? `a:${e.agent}` : task ? `t:${rootOf(task).id}` : 'others';
    if (!map.has(key)) map.set(key, { key, entries: [], root: mode === 'request' && task ? rootOf(task) : null, agent: mode === 'agent' ? e.agent : null });
    map.get(key).entries.push(e);
  }
  return [...map.values()].sort((a, b) => b.entries.at(-1).t - a.entries.at(-1).t);
}

function sectionHead(s) {
  const last = s.entries.at(-1).t;
  if (s.root) {
    const f = phase(s.root);
    return el(
      'button',
      { type: 'button', class: 'section-head', title: 'Abrir la petición', onclick: () => openTask(s.root.id) },
      el('span', { class: 'point', style: { '--color-area': colorOf(s.root.agent) } }),
      el('span', { class: 'section-title' }, el('span', { class: 'folio' }, s.root.folio), s.root.title),
      el('span', { class: 'row-meta' }, `${f.name}, ${ago(last)}`),
    );
  }
  if (s.agent) {
    const a = status.agents.get(s.agent);
    return el(
      'button',
      { type: 'button', class: 'section-head', title: 'Ver la ficha del agente', onclick: () => selectAgent(s.agent) },
      el('span', { class: 'point', style: { '--color-area': colorOf(s.agent) } }),
      el('span', { class: 'section-title' }, agentName(s.agent)),
      el('span', { class: 'row-meta' }, `${a ? (a.status === 'free' ? 'Libre' : detailText(a) ?? 'Trabajando') : ''}${a ? ', ' : ''}${ago(last)}`),
    );
  }
  return el('div', { class: 'section-head' }, el('span', { class: 'point' }), el('span', { class: 'section-title' }, 'Tareas programadas y avisos'), el('span', { class: 'row-meta' }, ago(last)));
}

function liveView() {
  const f = status.activityFilter;
  const entries = status.activity.filter((e) => {
    // A director's final answer is already announced with its task's delivery.
    if (e.text === 'Terminada.' && status.tasks.get(e.task)?.type === 'consolidation') return false;
    if (f.area && status.agents.get(e.agent)?.area !== f.area) return false;
    return !f.milestones || isMilestone(e);
  });
  const filters = [
    el('div', { class: 'subviews', role: 'group', 'aria-label': 'Cómo agrupar' }, GROUP.map(([key, name]) => el('button', { type: 'button', 'aria-pressed': String(f.group === key), onclick: () => ((f.group = key), askRender()) }, name))),
    el(
      'div',
      { class: 'filters' },
      el('select', { 'aria-label': 'Área', onchange: (e) => ((f.area = e.target.value), askRender()) }, el('option', { value: '' }, 'Todas las áreas'), [...status.areas.values()].map((a) => el('option', { value: a.id, selected: a.id === f.area ? true : null }, a.name))),
      el('label', { class: 'checkbox' }, el('input', { type: 'checkbox', checked: f.milestones, onchange: (e) => ((f.milestones = e.target.checked), askRender()) }), 'Solo lo importante'),
    ),
  ];
  if (!entries.length) return [...filters, el('p', { class: 'empty' }, status.activity.length ? 'Nada con ese filtro.' : 'Aquí aparece cada paso que dan los agentes.')];
  if (f.group === 'time') return [...filters, activityList(activityGroups(entries))];
  const options = f.group === 'agent' ? { withoutAgent: true } : { withoutFolio: true };
  return [
    ...filters,
    el(
      'ul',
      { class: 'list' },
      activitySections(entries, f.group).map((s) => {
        const groups = activityGroups(s.entries);
        const open = status.openSections.has(s.key);
        const rest = groups.length - VISIBLE_PER_SECTION;
        return el(
          'li',
          { class: 'section-activity' },
          sectionHead(s),
          activityList(open ? groups : groups.slice(0, VISIBLE_PER_SECTION), s.key === 'others' ? {} : options),
          rest > 0
            ? el('button', { type: 'button', class: 'link section-more', onclick: () => ((open ? status.openSections.delete(s.key) : status.openSections.add(s.key)), askRender()) }, open ? 'Ver solo lo último' : `Ver ${rest} ${rest === 1 ? 'anterior' : 'anteriores'}`)
            : null,
        );
      }),
    ),
  ];
}

const CLOSING_STATUS = (e) => (e.status === 'done' ? (e.review === 'rehearsal' ? 'Ensayo' : e.review === 'approved' ? 'Aprobada' : 'Por revisar') : e.status === 'failed' ? 'Falló' : 'Cancelada');

async function openFromHistory(item) {
  if (item.archived && !status.tasks.has(item.id)) {
    try {
      const r = await fetch(`/api/history/${encodeURIComponent(item.id)}`, { credentials: 'same-origin' });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'No se pudo abrir.');
      for (const t of await r.json()) status.tasks.set(t.id, t);
    } catch (e) {
      return notify(e.message, 'error');
    }
  }
  openTask(item.id);
}

function historyList() {
  const h = status.history;
  if (!h.loaded) return [el('p', { class: 'empty' }, 'Cargando…')];
  if (!h.items.length) return [el('p', { class: 'empty' }, h.q ? 'Ninguna petición cerrada coincide con la búsqueda.' : 'Todavía no hay peticiones cerradas.')];
  return [
    el('p', { class: 'empty' }, `${h.total} ${h.total === 1 ? 'petición cerrada' : 'peticiones cerradas'}`),
    el(
      'ul',
      { class: 'list' },
      h.items.map((e) =>
        el(
          'li',
          {},
          el(
            'button',
            { type: 'button', class: 'row', dataset: { status: e.status }, style: { '--color-area': colorOf(e.agent) }, onclick: () => openFromHistory(e) },
            el('span', { class: 'row-title' }, el('span', { class: 'folio' }, e.folio), e.title),
            el('span', { class: 'row-meta' }, `${CLOSING_STATUS(e)} el ${dateFormat.format(e.finished)} a las ${hourFormat.format(e.finished)}, ${agentName(e.agent)}${e.round > 1 ? `, ${e.round} rondas` : ''}${e.archived ? ', archivada' : ''}`),
          ),
        ),
      ),
    ),
    h.items.length < h.total ? el('div', { class: 'actions' }, el('button', { type: 'button', class: 'button', onclick: () => ((h.page += 1), loadHistory(false)) }, 'Ver más')) : null,
  ];
}

async function loadHistory(restart = true) {
  const h = status.history;
  if (restart) h.page = 0;
  h.loading = true;
  try {
    const r = await fetch(`/api/history?q=${encodeURIComponent(h.q)}&page=${h.page}`, { credentials: 'same-origin' });
    const d = await r.json();
    h.items = restart ? d.items : [...h.items, ...d.items];
    h.total = d.total;
  } catch {
    h.items = [];
    h.total = 0;
  }
  h.loaded = true;
  h.loading = false;
  // Only the list is updated, so the search box keeps its cursor.
  $('#history-list')?.replaceChildren(...historyList().filter(Boolean));
}

let searchWaiting = null;
function historyView() {
  const h = status.history;
  if (!h.loaded && !h.loading) loadHistory(true);
  return [
    el('label', { class: 'field' }, el('span', { class: 'hidden' }, 'Buscar en el historial'), el('input', { type: 'search', placeholder: 'Buscar por folio, texto o agente', value: h.q, oninput: (e) => ((h.q = e.target.value), clearTimeout(searchWaiting), (searchWaiting = setTimeout(() => loadHistory(true), 250))) })),
    el('div', { id: 'history-list' }, historyList()),
    el('p', { class: 'field-help' }, 'Lo cerrado hace más de 7 días pasa solo al archivo. Para archivar o eliminar una petición, ábrela y ve a Proceso.'),
  ];
}

function activityView() {
  const views = [
    ['live', 'En vivo'],
    ['history', 'Historial'],
    ['today', 'Hoy'],
  ];
  const v = status.activityView;
  return el(
    'div',
    { class: 'detail' },
    el('div', { class: 'subviews first', role: 'group', 'aria-label': 'Qué ver' }, views.map(([key, name]) => el('button', { type: 'button', 'aria-pressed': String(v === key), onclick: () => ((status.activityView = key), askRender()) }, name))),
    v === 'history' ? historyView() : v === 'today' ? todayReport() : liveView(),
  );
}

function textView() {
  const sections = [];
  for (const area of status.areas.values()) {
    const agents = [...status.agents.values()].filter((a) => a.area === area.id);
    sections.push(
      el('h2', { style: { '--color-area': area.color } }, area.name),
      el(
        'table',
        {},
        el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Agente'), el('th', { scope: 'col' }, 'Estado'), el('th', { scope: 'col' }, 'Tarea actual'), el('th', { scope: 'col' }, 'En fila'))),
        el(
          'tbody',
          {},
          agents.map((a) => {
            const t = a.task ? status.tasks.get(a.task) : null;
            return el(
              'tr',
              {},
              el('td', {}, el('button', { type: 'button', class: 'link', onclick: () => selectAgent(a.id) }, a.name), el('br'), el('span', { class: 'subtle' }, a.role)),
              el('td', {}, a.status === 'free' ? 'Libre' : detailText(a)),
              el('td', {}, t ? el('button', { type: 'button', class: 'link', onclick: () => openTask(t.id) }, t.title) : '—'),
              el('td', {}, String(queueOf(a.id).length)),
            );
          }),
        ),
      ),
    );
  }
  return sections;
}

// ------------------------------------------------------------------ actions

async function openTask(id) {
  status.tab = 'board';
  if (status.openTask !== id) status.subview = 'answer';
  status.openTask = id;
  status.fullDetail = null;
  askRender();
  $('.panel-body').scrollTop = 0;
  if (status.tasks.get(id)?.archived) return; // archived ones already come complete
  try {
    const r = await fetch(`/api/tasks/${encodeURIComponent(id)}`, { credentials: 'same-origin' });
    if (r.ok && status.openTask === id) {
      status.fullDetail = await r.json();
      askRender();
    }
  } catch {}
}

function closeTask() {
  status.openTask = null;
  status.fullDetail = null;
  askRender();
}

function selectAgent(id) {
  if (status.config && status.editor?.id !== id) closeSettings();
  status.selectedAgent = id;
  status.tab = 'agent';
  status.office?.select(id);
  askRender();
}

function assignTo(id) {
  setMode('request');
  $('#request-agent').value = id;
  updateTarget();
  $('#request-text').focus();
}

function move(id, leadership) {
  attempt(send(`/api/tasks/${id}/move`, { leadership }));
}

async function taskAction(id, action) {
  await attempt(send(`/api/tasks/${encodeURIComponent(id)}/${action}`), action === 'cancel' ? 'Tarea cancelada' : 'Tarea de nuevo en la fila');
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    notify('Copiado');
  } catch {
    notify('No se pudo copiar. Selecciona el texto y cópialo a mano.', 'error');
  }
}

// ------------------------------------------------------------------ request box

function agentsOptions(select, { includeCoordinator = true, empty = null } = {}) {
  const before = select.value;
  select.replaceChildren();
  if (empty) select.append(el('option', { value: '' }, empty));
  const coord = status.agents.get(status.coordinator);
  if (coord && includeCoordinator) select.append(el('option', { value: coord.id }, `${coord.name}, reparte entre todas las áreas`));
  for (const area of status.areas.values()) {
    const group = el('optgroup', { label: area.name });
    for (const a of status.agents.values()) {
      if (a.area !== area.id || a.type === 'automaton' || (includeCoordinator && a.id === status.coordinator)) continue;
      group.append(el('option', { value: a.id }, `${a.name}, ${shortRole(a)}`));
    }
    if (group.children.length) select.append(group);
  }
  if (before && [...select.options].some((o) => o.value === before)) select.value = before;
}

const MODE_HELP = {
  request: 'La recibe un agente; un director la reparte.',
  chain: 'Trabajan por turnos sobre un mismo documento.',
  order: 'Vale de inmediato para quien elijas.',
};

function setMode(mode) {
  status.mode = mode;
  document.querySelectorAll('.mode').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  const chain = mode === 'chain';
  const order = mode === 'order';
  $('#chain').hidden = !chain;
  $('#chain-title').hidden = !chain;
  $('#orders').hidden = !order;
  $('#request-text').hidden = order;
  $('#request-footer').hidden = order;
  $('#request-for').hidden = chain;
  $('#per-line').hidden = chain;
  $('#rehearsal-box').hidden = mode !== 'request';
  $('#request-attachments').hidden = mode !== 'request';
  $('#mode-help').textContent = MODE_HELP[mode] ?? '';
  $('#mode-help').hidden = mode === 'request' || !MODE_HELP[mode];
  updateExamples();
  const example = status.examples?.[0] ? `. Por ejemplo: ${status.examples[0].charAt(0).toLowerCase()}${status.examples[0].slice(1)}` : '';
  $('#request-text').placeholder = chain ? `Qué deben lograr juntos${example}` : `Pídele algo ${v('to_the_office')}${example}`;
  updateSendButton();
  drawParticipants();
  if (order) fillScopes();
}

function collapseBox(collapsed, remember = true) {
  const box = $('#request');
  box.dataset.collapsed = String(collapsed);
  const b = $('#request-collapse');
  b.setAttribute('aria-expanded', String(!collapsed));
  const sign = collapsed ? 'Abrir la caja de pedidos' : 'Guardar la caja de pedidos';
  b.title = sign;
  b.setAttribute('aria-label', sign);
  $('#request-content').hidden = collapsed;
  if (remember) {
    try {
      localStorage.setItem('aw-box-collapsed', String(collapsed));
    } catch {}
  }
}

function fillScopes() {
  const select = $('#order-scope');
  const before = select.value;
  select.replaceChildren(
    el('option', { value: 'oficina:' }, 'Toda la oficina'),
    el('optgroup', { label: 'Un área' }, [...status.areas.values()].map((a) => el('option', { value: `area:${a.id}` }, a.name))),
    el('optgroup', { label: 'Un agente' }, [...status.agents.values()].map((a) => el('option', { value: `agente:${a.id}` }, `${a.name}, ${shortRole(a)}`))),
  );
  if ([...select.options].some((o) => o.value === before)) select.value = before;
}

function updateExamples() {
  $('#examples').hidden = status.mode !== 'request' || Boolean($('#request-text').value.trim());
}

function setPriority(value) {
  $('#request-priority').value = value;
  document.querySelectorAll('#priorities button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.priority === value)));
}

function updateTarget() {
  $('#for-point').style.setProperty('--color-area', colorOf($('#request-agent').value));
}

function updateSendButton() {
  const button = $('#request-send');
  if (status.mode === 'chain') {
    button.textContent = 'Iniciar cadena';
    return;
  }
  const many = $('#request-many').checked;
  const rehearsal = $('#request-rehearsal').checked;
  const n = $('#request-text').value.split('\n').filter((l) => l.trim()).length;
  button.textContent = many && n > 1 ? (rehearsal ? `Ensayar ${n} tareas` : `Crear ${n} tareas`) : rehearsal ? 'Ensayar' : v('send');
  $('#rehearsal-box').dataset.active = rehearsal ? 'yes' : 'no';
}

function drawParticipants() {
  const list = $('#participants');
  list.replaceChildren(
    ...status.participants.map((id, i) =>
      el(
        'li',
        { style: { '--color-area': colorOf(id) } },
        el('span', {}, `${agentName(id)}`),
        el('button', { type: 'button', class: 'mini', 'aria-label': `Mover a ${agentName(id)} antes`, disabled: i === 0 ? true : null, onclick: () => moveParticipant(i, -1) }, '←'),
        el('button', { type: 'button', class: 'mini', 'aria-label': `Mover a ${agentName(id)} después`, disabled: i === status.participants.length - 1 ? true : null, onclick: () => moveParticipant(i, 1) }, '→'),
        el('button', { type: 'button', class: 'mini', 'aria-label': `Quitar a ${agentName(id)}`, onclick: () => (status.participants.splice(i, 1), drawParticipants()) }, '×'),
      ),
    ),
  );
  const select = $('#chain-add');
  agentsOptions(select, { includeCoordinator: false, empty: status.participants.length ? 'Agregar otro participante…' : 'Agregar participantes en orden…' });
  select.value = '';
}

function moveParticipant(i, d) {
  const p = status.participants;
  [p[i], p[i + d]] = [p[i + d], p[i]];
  drawParticipants();
}

function installControls() {
  for (const p of TABS) {
    $(`#tab-${p}`).addEventListener('click', () => {
      status.tab = p;
      if (p === 'board') status.openTask = null;
      askRender();
    });
  }
  $('.tabs').addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const i = TABS.indexOf(status.tab);
    status.tab = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
    askRender();
    requestAnimationFrame(() => $(`#tab-${status.tab}`).focus());
  });

  document.querySelectorAll('.mode').forEach((b) =>
    b.addEventListener('click', () => {
      setMode(b.dataset.mode);
      if ($('#request').dataset.collapsed === 'true') collapseBox(false);
    }),
  );
  $('#chain-add').addEventListener('change', (e) => {
    if (!e.target.value) return;
    if (status.participants.length >= 8) return notify('Máximo 8 participantes.', 'error');
    status.participants.push(e.target.value);
    drawParticipants();
  });
  $('#request-many').addEventListener('change', updateSendButton);
  $('#request-rehearsal').addEventListener('change', updateSendButton);
  document.querySelectorAll('#priorities button').forEach((b) => b.addEventListener('click', () => setPriority(b.dataset.priority)));
  $('#priorities').addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const order = ['low', 'normal', 'urgent'];
    const i = Math.min(2, Math.max(0, order.indexOf($('#request-priority').value) + (e.key === 'ArrowRight' ? 1 : -1)));
    setPriority(order[i]);
    document.querySelector(`#priorities [data-priority="${order[i]}"]`).focus();
  });
  $('#request-agent').addEventListener('change', updateTarget);
  $('#banner-resume').addEventListener('click', () => sendOrder('resume'));
  $('#spend-banner-cap').addEventListener('click', () => openSettings('office'));
  document.querySelectorAll('.order').forEach((b) =>
    b.addEventListener('click', () => {
      const [scope, id] = $('#order-scope').value.split(':');
      // Stop interrupts work in progress: it asks for a second tap.
      if (b.dataset.order === 'stop' && b.dataset.confirm !== 'yes') {
        b.dataset.confirm = 'yes';
        b.querySelector('span').textContent = 'Toca otra vez para confirmar.';
        setTimeout(() => {
          delete b.dataset.confirm;
          b.querySelector('span').textContent = 'Se interrumpe lo que está en curso y vuelve a la fila.';
        }, 4000);
        return;
      }
      delete b.dataset.confirm;
      if (b.dataset.order === 'stop') b.querySelector('span').textContent = 'Se interrumpe lo que está en curso y vuelve a la fila.';
      sendOrder(b.dataset.order, scope, id || null);
    }),
  );
  // The examples come from the team file (office.examples); a click copies them into the box.
  $('#examples').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const box = $('#request-text');
    box.value = b.textContent;
    box.dispatchEvent(new Event('input'));
    box.focus();
  });
  setMode('request');

  const form = $('#request');
  const text = $('#request-text');
  text.addEventListener('input', () => {
    text.style.height = 'auto';
    text.style.height = `${Math.min(text.scrollHeight, 160)}px`;
    updateSendButton();
    updateExamples();
  });
  // Enter sends, like in a chat; Shift+Enter adds another line (for «Una por línea»).
  text.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  acceptFlush(text, 'requested');
  drawRequestedAttachments();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (status.mode === 'order') return;
    const attachments = status.mode === 'request' ? ready('requested') : [];
    if (uploading('requested')) return notify('Espera a que terminen de subir los adjuntos.', 'error');
    const content = text.value.trim() || (attachments.length ? 'Revisa lo que te adjunto.' : '');
    if (!content) return text.focus();
    const priority = $('#request-priority').value;
    const button = $('#request-send');
    button.disabled = true;
    let r = null;
    if (status.mode === 'chain') {
      if (status.participants.length < 2) {
        button.disabled = false;
        return notify('Agrega al menos dos participantes, en el orden en que trabajan.', 'error');
      }
      r = await attempt(send('/api/chains', { title: $('#chain-title').value, instructions: content, participants: status.participants, priority }));
      if (r) {
        notify(`${r.folio} recibida. Empieza ${agentName(r.participants[0])}.`);
        openTask(r.id);
        status.participants = [];
        $('#chain-title').value = '';
        drawParticipants();
      }
    } else {
      const target = $('#request-agent').value;
      const rehearsal = $('#request-rehearsal').checked;
      const lines = content.split('\n').map((l) => l.trim()).filter(Boolean);
      if ($('#request-many').checked && lines.length > 1) {
        r = await attempt(send('/api/requests', { texts: lines, agent: target, priority, rehearsal, attachments }), `${lines.length} ${rehearsal ? 'ensayos' : 'tareas'} en la fila de ${agentName(target)}`);
      } else {
        r = await attempt(send('/api/requests', { text: content, agent: target, priority, rehearsal, attachments }));
        if (r) {
          notify(`${agentName(r.agent)} ya tiene tu ${rehearsal ? 'ensayo' : 'pedido'}.`);
          openTask(r.id);
        }
      }
    }
    if (r) {
      text.value = '';
      text.style.height = 'auto';
      if (status.mode === 'request') cleanAttachments('requested');
      $('#request-many').checked = false;
      setPriority('normal');
      updateSendButton();
      updateExamples();
    }
    button.disabled = false;
  });

  document.querySelectorAll('[data-camera]').forEach((b) =>
    b.addEventListener('click', () => {
      const o = status.office;
      ({ 'rotate-left': () => o.rotate(-1), 'rotate-right': () => o.rotate(1), 'zoom-in': () => o.zoom(1.2), 'zoom-out': () => o.zoom(1 / 1.2), frame: () => o.frame() })[b.dataset.camera]();
    }),
  );

  const changeView = (v) => {
    status.view = v;
    $('#view-office').setAttribute('aria-pressed', String(v === 'office'));
    $('#view-text').setAttribute('aria-pressed', String(v === 'text'));
    $('#mode-text').hidden = v !== 'text';
    $('#canvas').hidden = v === 'text';
    $('.camera-controls').hidden = v === 'text';
    askRender();
  };
  $('#settings').addEventListener('click', () => (status.config ? closeSettings() : openSettings(status.config?.section ?? 'office')));
  // Esc closes the settings (unless you are inside a picker or the tour).
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !status.config || e.defaultPrevented) return;
    if (selector.key || document.querySelector('#tour') || document.querySelector('dialog[open]')) return;
    closeSettings();
  });
  $('#view-office').addEventListener('click', () => changeView('office'));
  $('#view-text').addEventListener('click', () => changeView('text'));

  setInterval(askRender, 15_000);
  // Live clocks: only the text changes, the panel is not redrawn.
  setInterval(() => {
    const now = Date.now();
    document.querySelectorAll('[data-clock]').forEach((n) => (n.textContent = `${n.dataset.prefix ?? ''}${duration(now - Number(n.dataset.clock))}`));
  }, 1000);
  $('.panel-body').addEventListener('focusout', () => {
    if (!deferredRender) return;
    deferredRender = false;
    setTimeout(askRender, 250); // let the click on a button finish before redrawing
  });
}

// ------------------------------------------------------------------ live events

function connect() {
  const source = new EventSource('/api/events');
  const connection = $('#connection');
  source.addEventListener('open', () => {
    connection.textContent = 'Conectado';
    connection.dataset.status = 'ok';
  });
  source.addEventListener('error', () => {
    connection.textContent = 'Reconectando…';
    connection.dataset.status = 'down';
  });

  source.addEventListener('initial', (e) => {
    const d = JSON.parse(e.data);
    status.engine = d.engine;
    status.engineName = d.engine_name ?? 'Claude Code';
    status.coordinator = d.default_coordinator;
    status.areas = new Map(d.areas.map((a) => [a.id, a]));
    status.agents = new Map(d.agents.map((a) => [a.id, a]));
    status.tasks = new Map(d.tasks.map((t) => [t.id, t]));
    status.jobs = new Map((d.jobs ?? []).map((p) => [p.id, p]));
    status.notices = new Map((d.notices ?? []).map((a) => [a.id, a]));
    status.commands = d.commands ?? [];
    status.pauses = d.pauses ?? status.pauses;
    status.spend = d.spend ?? null;
    updateSpendBanner();
    $('#restart-banner').hidden = true;
    if (d.restart) askRestart();
    if (!status.activity.length) {
      status.activity = d.tasks
        .flatMap((t) => t.activity.map((a) => ({ ...a, agent: t.agent, task: t.id })))
        .sort((a, b) => a.t - b.t)
        .slice(-150);
    }
    $('#office-title').textContent = d.office.name;
    $('#company').textContent = d.office.company;
    document.title = d.office.company ? `${d.office.name} · ${d.office.company}` : d.office.name;
    status.examples = d.office.examples ?? [];
    $('#examples').replaceChildren(...status.examples.map((x) => el('button', { type: 'button' }, x)));
    const engine = $('#engine');
    engine.hidden = false;
    engine.dataset.engine = d.engine;
    engine.textContent = d.engine === 'simulated' ? 'Modo simulado' : status.engineName;
    engine.title = d.engine === 'simulated' ? 'Los agentes son de práctica: no usan IA.' : `Cada agente trabaja con ${status.engineName} en este equipo.`;
    agentsOptions($('#request-agent'));
    updateTarget();
    drawParticipants();
    status.theme = d.theme ?? null;
    if (status.config?.previewing) status.config.previewing = null;
    if (status.config) status.config.thumbnails?.clear();
    applyVocabulary(d.theme);
    setMode(status.mode ?? 'request');
    status.office.load(d);
    const firstLoad = !status.ready;
    status.ready = true;
    if (firstLoad && !seenTour()) setTimeout(openTour, 600);
    updateBanner();
    askRender();
  });

  source.addEventListener('agent', (e) => {
    const a = JSON.parse(e.data);
    status.agents.set(a.id, a);
    status.office.updateAgent(a);
    updateBanner();
    askRender();
  });

  source.addEventListener('task', (e) => {
    const t = JSON.parse(e.data);
    const previous = status.tasks.get(t.id);
    status.tasks.set(t.id, t);
    if (previous && previous.status !== t.status) {
      if (t.status === 'question') {
        notify(`${agentName(t.agent)} te hizo una pregunta.`);
        announce(`${agentName(t.agent)} pregunta: ${t.question?.text ?? ''}`);
      }
      if (t.status === 'failed' && !String(t.error).startsWith('No se pudo hacer porque')) {
        announce(`Falló ${t.folio}, ${t.title}`);
        notify(`Falló ${t.folio}. Está en «Necesitan tu atención».`, 'error');
      }
      if (t.status === 'done' && !t.parent) {
        notify(`${agentName(t.agent)} te respondió: «${t.title}».`);
        announce(`${t.folio} entregada`);
      } else if (t.status === 'done' && !['consolidation'].includes(t.type)) announce(`${agentName(t.agent)} terminó ${t.folio}`);
    }
    if (status.fullDetail?.id === t.id) {
      const known = status.fullDetail.activity;
      const last = known[known.length - 1]?.t ?? 0;
      status.fullDetail = { ...status.fullDetail, ...t, activity: [...known, ...t.activity.filter((a) => a.t > last)] };
    }
    askRender();
  });

  source.addEventListener('activity', (e) => {
    const { task, agent, input } = JSON.parse(e.data);
    if (/^(Creada\.|Sesión )/.test(input.text)) return; // noise: says nothing about the work
    status.activity.push({ ...input, agent, task });
    if (status.activity.length > 200) status.activity.splice(0, status.activity.length - 200);
    if (input.type === 'delegation') announce(`${agentName(agent)}: ${input.text}`);
    if (status.tab === 'activity' && status.activityView === 'live') askRender();
  });

  source.addEventListener('handoff', (e) => status.office.handoff(JSON.parse(e.data)));
  source.addEventListener('deleted', (e) => {
    const ids = new Set(JSON.parse(e.data).ids);
    for (const [id, t] of status.tasks) if (ids.has(id) || ids.has(t.root)) status.tasks.delete(id);
    status.activity = status.activity.filter((a) => !a.task || status.tasks.has(a.task));
    if (status.openTask && !status.tasks.has(status.openTask)) {
      status.openTask = null;
      status.fullDetail = null;
    }
    if (status.history.loaded) loadHistory(true);
    askRender();
  });
  source.addEventListener('restart', () => askRestart());
  source.addEventListener('spend', (e) => {
    status.spend = JSON.parse(e.data);
    updateSpendBanner();
    askRender();
  });
  source.addEventListener('pauses', (e) => {
    status.pauses = JSON.parse(e.data);
    updateBanner();
    askRender();
  });

  source.addEventListener('job', (e) => {
    const p = JSON.parse(e.data);
    status.jobs.set(p.id, p);
    askRender();
  });
  source.addEventListener('job-deleted', (e) => {
    status.jobs.delete(JSON.parse(e.data).id);
    askRender();
  });
  source.addEventListener('notice', (e) => {
    const a = JSON.parse(e.data);
    const updated = !status.notices.has(a.id) || (status.notices.get(a.id).times !== a.times && !a.handled);
    status.notices.set(a.id, a);
    if (updated && !a.handled) {
      const text = a.type === 'alert' ? `Alerta: ${a.title}. ${a.text}` : `Recordatorio: ${a.text}`;
      notify(text, a.type === 'alert' ? 'error' : 'info');
      announce(text);
    }
    askRender();
  });
}

// ------------------------------------------------------------------ start

function widthPanel() {
  const r = $('#panel').getBoundingClientRect();
  return window.innerWidth > 900 ? r.width + 24 : 0;
}
function lowerHeight() {
  const box = $('#request').getBoundingClientRect().height;
  return window.innerWidth > 900 ? box + 24 : window.innerHeight * 0.42 + box + 24;
}

// What the plaza screen shows: real data from the board.
function plazaData() {
  const roots = [...status.tasks.values()].filter((t) => !t.archived && isRoot(t));
  const running = roots.filter((t) => !TERMINAL.has(t.status)).length;
  const toReview = roots.filter((t) => t.status === 'done' && t.review === 'pending').length;
  const working = [...status.agents.values()].filter((a) => a.status === 'working').length;
  return [
    { n: running, text: 'en marcha', color: '#8FB5FF' },
    { n: toReview, text: 'por revisar', color: toReview ? '#3DDC97' : '#6B7A90' },
    { n: working, text: 'trabajando', color: '#FFD49A' },
  ];
}

status.office = new Office($('#canvas'), {
  onSelect: (id) => selectAgent(id),
  rightMargin: widthPanel,
  lowerMargin: lowerHeight,
  plazaData,
});

// Day and night. With no saved choice it follows the clock: from 19:00 to 7:00 it is night.
function savedAmbience() {
  try {
    return localStorage.getItem('aw-ambience');
  } catch {
    return null;
  }
}
function isNight() {
  const chosen = savedAmbience();
  if (chosen === 'night' || chosen === 'day') return chosen === 'night';
  const h = new Date().getHours();
  return h >= 19 || h < 7;
}
function applyAmbience(immediate = false) {
  const night = isNight();
  document.body.dataset.ambience = night ? 'night' : 'day';
  status.office.setNight(night, immediate);
  const b = $('#ambience');
  b.setAttribute('aria-pressed', String(night));
  const sign = night ? 'Cambiar a modo día' : 'Cambiar a modo noche';
  b.title = sign;
  b.setAttribute('aria-label', sign);
}
$('#help').addEventListener('click', openTour);
$('#ambience').addEventListener('click', () => {
  try {
    localStorage.setItem('aw-ambience', isNight() ? 'day' : 'night');
  } catch {}
  applyAmbience();
});
applyAmbience(true);
setInterval(() => savedAmbience() || applyAmbience(), 60_000);
window.addEventListener('resize', () => status.office.frame());
installControls();
// The request box changes height (mode, text, collapsed): the office is
// reframed in the space left and the notices rest on top of it.
// Panel width: drag its left edge (or arrows with the focus on it).
// It is remembered between visits; a double click goes back to the usual width.
{
  const grip = $('#panel-grip');
  const DEFAULTS = 392;
  const limits = () => [340, Math.max(340, Math.min(820, Math.round(window.innerWidth * 0.62)))];
  const set = (width, save = true) => {
    const [min, max] = limits();
    const w = Math.round(Math.min(max, Math.max(min, width)));
    document.documentElement.style.setProperty('--panel-width-user', `${w}px`);
    grip.setAttribute('aria-valuemin', String(min));
    grip.setAttribute('aria-valuemax', String(max));
    grip.setAttribute('aria-valuenow', String(w));
    if (save) {
      try {
        localStorage.setItem('aw-panel-width', String(w));
      } catch {}
    }
    status.office?.reframeIfIntact();
    return w;
  };
  let initial = DEFAULTS;
  try {
    initial = Number(localStorage.getItem('aw-panel-width')) || DEFAULTS;
  } catch {}
  set(initial, false);
  let drag = null;
  grip.addEventListener('pointerdown', (e) => {
    grip.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, width: $('#panel').getBoundingClientRect().width };
    grip.dataset.dragging = 'yes';
    document.body.dataset.draggingPanel = 'yes';
  });
  grip.addEventListener('pointermove', (e) => {
    if (drag) set(drag.width + (drag.x - e.clientX), false);
  });
  const flush = () => {
    if (!drag) return;
    drag = null;
    delete grip.dataset.dragging;
    delete document.body.dataset.draggingPanel;
    set($('#panel').getBoundingClientRect().width);
  };
  grip.addEventListener('pointerup', flush);
  grip.addEventListener('pointercancel', flush);
  grip.addEventListener('dblclick', () => set(DEFAULTS));
  grip.addEventListener('keydown', (e) => {
    const width = $('#panel').getBoundingClientRect().width;
    if (e.key === 'ArrowLeft') set(width + 32);
    else if (e.key === 'ArrowRight') set(width - 32);
    else if (e.key === 'Home') set(limits()[1]);
    else if (e.key === 'End') set(limits()[0]);
    else return;
    e.preventDefault();
  });
  window.addEventListener('resize', () => set($('#panel').getBoundingClientRect().width, false));
}

new ResizeObserver(() => {
  document.documentElement.style.setProperty('--box-height', `${Math.round($('#request').getBoundingClientRect().height)}px`);
  status.office.reframeIfIntact(); // if you moved the camera, it is respected
}).observe($('#request'));
$('#request-collapse').addEventListener('click', () => collapseBox($('#request').dataset.collapsed !== 'true'));
{
  let saved = null;
  try {
    saved = localStorage.getItem('aw-box-collapsed');
  } catch {}
  collapseBox(saved === null ? window.innerWidth <= 900 : saved === 'true', false);
}
connect();
