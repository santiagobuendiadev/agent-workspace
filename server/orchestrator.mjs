// The heart of the office: keeps the tasks, decides who works on what,
// creates the subtasks when a coordinator dispatches work, calls the
// coordinator back when its team is done, moves a chain task's document
// from one agent to the next and puts the automatons to work.
//
// Events it emits (the server consumes them and sends them to the browser):
//   'task'      → task created or changed (summary)
//   'agent'     → an agent's state changed
//   'activity'  → { task, agent, entry } something an agent did
//   'handoff'   → { type: 'assignment' | 'delivery', from, to, task, title }
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { appendFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildPrompt, buildSystem, readDelegation, readReturn, readQuestion, splitQuestion, canDelegate } from './prompts.mjs';
import { FORBIDDEN_IN_REHEARSAL, saveRehearsal, rehearsalTools, measure } from './rehearsal.mjs';
import { foldersOfAttachments } from './attachments.mjs';
import { priorityName } from './labels.mjs';

/** true if `child` is `parent` or is inside it. */
function isInside(child, parent) {
  if (!child || !parent) return false;
  const r = path.relative(path.resolve(parent), path.resolve(child));
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
}
const isFolder = (filePath) => {
  try {
    return statSync(filePath).isDirectory();
  } catch {
    return false;
  }
};
const folderExists = (filePath) => stat(filePath).then((s) => s.isDirectory(), () => false);

const TERMINAL = new Set(['done', 'failed', 'cancelled']);
const MAX_ACTIVITY = 300;
const ACTIVITY_IN_SUMMARY = 30;
export const PRIORITIES = ['urgent', 'normal', 'low'];
const RANGE = { urgent: 0, normal: 1, low: 2 };
const MAX_PARTICIPANTS = 8;
// One question at a time (it is a conversation), up to three times per assignment.
export const MAX_QUESTIONS = 3;
const PAST = {
  Read: 'Leyó',
  Grep: 'Buscó',
  Glob: 'Buscó archivos',
  Write: 'Escribió',
  Edit: 'Editó',
  MultiEdit: 'Editó',
  NotebookEdit: 'Editó',
  WebSearch: 'Buscó en la web',
  WebFetch: 'Consultó',
  Skill: 'Cargó su skill',
  Bash: 'Ejecutó',
  TodoWrite: 'Actualizó su plan',
  Task: 'Lanzó un ayudante',
};
const EDIT = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const PRIOR_FAILURE_PREFIX = 'No se pudo hacer porque falló una tarea previa';

function idShort() {
  return randomUUID().replace(/-/g, '').slice(0, 12);
}

function titleFrom(text) {
  const line = String(text).trim().split('\n')[0].replace(/\s+/g, ' ');
  return line.length > 80 ? `${line.slice(0, 77)}…` : line;
}

function slug(text) {
  return (
    String(text)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'document'
  );
}

const readIfExists = (filePath) => readFile(filePath, 'utf8').catch(() => '');

export class Orchestrator extends EventEmitter {
  constructor({ config, store, engine, history = null, now = () => Date.now() }) {
    super();
    this.config = config;
    this.store = store;
    this.engine = engine;
    this.history = history;
    this.now = now;
    this.agentsById = new Map(config.agents.map((a) => [a.id, a]));
    this.areasById = new Map(config.areas.map((a) => [a.id, a]));
    this.agentStates = new Map(config.agents.map((a) => [a.id, { status: 'free', task: null, detail: null, since: now() }]));
    this.runs = new Map();
    this._automatonsQueues = new Map();
    // Rest orders in force; saved so they survive a restart.
    this.pauses = { office: false, areas: [], agents: [], ...(store.meta.pauses ?? {}) };
    store.meta.pauses = this.pauses;
    this._scheduled = false;
    this._stopped = false;
  }

  get tasks() {
    return this.store.tasks;
  }

  /** At start: whatever was left halfway goes back to the queue. */
  recover() {
    const old = [...this.tasks.values()].sort((a, b) => a.created - b.created);
    for (const t of old) {
      // Tasks saved by earlier versions: the new fields are filled in.
      t.round ??= 1;
      t.answers ??= [];
      t.changes ??= [];
      t.deliveries ??= [];
      t.files ??= [];
      t.work_ms ??= t.finished && t.started ? t.finished - t.started : 0;
      t.question ??= null;
      t.returns ??= [];
      if (!t.parent && t.status === 'done' && t.review === undefined) t.review = 'approved';
      t.review ??= null;
      if (!t.folio) {
        const parent = this.tasks.get(t.parent);
        if (!parent) t.folio = this._newFolio();
        else if (t.type === 'consolidation') t.folio = parent.folio;
        else t.folio = `${parent.folio}.${parent.children.filter((h) => this.tasks.get(h)?.type !== 'consolidation').indexOf(t.id) + 1}`;
      }
    }
    for (const t of this.tasks.values()) {
      t.priority ??= 'normal';
      t.order ??= t.created;
      if (t.status === 'in_progress') {
        t.status = 'pending';
        this._note(t, { type: 'notice', text: 'La oficina se reinició mientras se trabajaba; vuelve a la cola.' }, false);
      }
      if (!TERMINAL.has(t.status) && t.type !== 'chain' && !this.agentsById.has(t.agent)) {
        this._close(t, 'failed', { error: `El agente "${t.agent}" ya no existe en la configuración.` }, false);
      }
    }
    for (const a of this.config.agents) this._release(a.id);
    this.store.saveSoon();
    this.schedule();
  }

  // ---------------------------------------------------------------- public API

  // attachments: already validated (server/attachments.mjs, validateAttachments).
  createRequest({ text, agent, title, priority = 'normal', job = null, rehearsal = false, attachments = [] }) {
    const instructions = String(text ?? '').trim();
    if (!instructions) throw new UsageError('La petición está vacía.');
    if (instructions.length > 20000) throw new UsageError('La petición es demasiado larga (máximo 20.000 caracteres).');
    this._requireBudget();
    // «Carla, check…» goes straight to Carla: whoever coordinates does not need to read it and pass it on.
    const byName = !agent || agent === this.config.default_coordinator ? this._targetByName(instructions) : null;
    const target = byName || agent || this.config.default_coordinator;
    this._requireAiAgent(target);
    const t = this._createTask({
      type: 'request',
      title: title?.trim() ? String(title).trim().slice(0, 140) : titleFrom(instructions),
      instructions,
      agent: target,
      created_by: 'user',
      depth: 0,
      priority: this._priority(priority),
      job,
      rehearsal: Boolean(rehearsal),
    });
    if (attachments.length) {
      t.attachments = attachments;
      this._note(t, { type: 'status', text: `Adjuntaste ${attachments.map((a) => a.name).join(', ')}.` });
    }
    if (t.rehearsal) this._note(t, { type: 'status', text: 'Ensayo: trabajan de verdad, pero no producen, no publican y no cambian archivos.' });
    if (byName && byName !== this.config.default_coordinator) {
      this._note(t, { type: 'status', text: `Va directo a ${this.agentsById.get(byName).name}: la petición empieza con su nombre.` });
    }
    this.emit('handoff', { type: 'assignment', from: null, to: target, task: t.id, title: t.title });
    this.schedule();
    return t;
  }

  /** The AI agent whose name (full or first) opens the text, followed by a comma or a colon. */
  _targetByName(text) {
    const norm = (x) => String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const start = norm(text).match(/^([^,:\n]{2,40})\s*[,:]/)?.[1]?.trim();
    if (!start) return null;
    const candidates = new Map();
    for (const a of this.agentsById.values()) {
      if (a.type !== 'ai') continue;
      const full = norm(a.name);
      const first = full.split(/\s+/)[0];
      for (const n of new Set([full, first.length >= 3 && !first.endsWith('.') ? first : null])) {
        if (!n) continue;
        candidates.set(n, candidates.has(n) && candidates.get(n) !== a.id ? null : a.id);
      }
    }
    return candidates.get(start) ?? null;
  }

  /** Several tasks for the same agent at once (one per text). */
  createMany({ texts, agent, priority, rehearsal = false, attachments = [] }) {
    const list = (Array.isArray(texts) ? texts : []).map((x) => String(x ?? '').trim()).filter(Boolean);
    if (!list.length) throw new UsageError('No hay tareas para crear.');
    if (list.length > 30) throw new UsageError('Máximo 30 tareas de una vez.');
    return list.map((text) => this.createRequest({ text, agent, priority, rehearsal, attachments }));
  }

  /** Collaborative task: the participants work one after another on the same document. */
  async createChain({ title, instructions, participants, priority = 'normal' }) {
    this._requireBudget();
    const text = String(instructions ?? '').trim();
    if (!text) throw new UsageError('Escribe qué hay que hacer en la cadena.');
    const list = Array.isArray(participants) ? participants.map(String) : [];
    if (list.length < 2) throw new UsageError('Una cadena necesita al menos dos participantes.');
    if (list.length > MAX_PARTICIPANTS) throw new UsageError(`Máximo ${MAX_PARTICIPANTS} participantes.`);
    for (const id of list) this._requireAiAgent(id);
    const name = String(title ?? '').trim().slice(0, 140) || titleFrom(text);
    const prio = this._priority(priority);

    const id = idShort();
    const folder = path.join(this.config.workspace_root, 'collaborative', `${slug(name)}-${id}`);
    const document = path.join(folder, 'document.md');
    await mkdir(folder, { recursive: true });
    await writeFile(document, `# ${name}\n\n> ${text.replace(/\n/g, '\n> ')}\n`);

    const parent = this._createTask({
      id,
      type: 'chain',
      title: name,
      instructions: text,
      agent: list[0],
      created_by: 'user',
      depth: 0,
      priority: prio,
      participants: list,
      document,
    });
    this._createSteps(parent);
    this.schedule();
    return parent;
  }

  // ---------------------------------------------------------------- history

  _treeOf(root) {
    return [root, ...[...this.tasks.values()].filter((t) => t.root === root.id && t.id !== root.id).sort((a, b) => a.created - b.created)];
  }

  _fullyClosed(t) {
    return !t.parent && TERMINAL.has(t.status) && !(t.status === 'done' && t.review === 'pending');
  }

  /** Takes a closed request off the board and keeps it in the archive. */
  async archive(id) {
    const t = this._task(id);
    if (!this.history) throw new UsageError('El historial no está disponible.');
    if (t.parent) throw new UsageError('Se archiva la petición completa, no sus encargos.');
    if (!TERMINAL.has(t.status)) throw new UsageError('Solo se archivan peticiones cerradas.');
    if (t.status === 'done' && t.review === 'pending') throw new UsageError('Primero aprueba la entrega o pide cambios.');
    const tree = this._treeOf(t);
    const names = [...new Set(tree.map((x) => this.agentsById.get(x.agent)?.name ?? x.agent))].join(' ');
    await this.history.archive(tree, names);
    for (const x of tree) this.tasks.delete(x.id);
    this.store.saveSoon();
    this.emit('deleted', { ids: tree.map((x) => x.id), reason: 'file' });
    return tree.length;
  }

  /** Archives what has been closed longer than `days`. Returns how many requests it archived. */
  async archiveOld(days = this.config.history?.archive_days ?? 7) {
    if (!this.history || !days) return 0;
    const limit = this.now() - days * 86400_000;
    let n = 0;
    for (const t of [...this.tasks.values()]) {
      if (!this._fullyClosed(t) || (t.finished ?? 0) > limit) continue;
      await this.archive(t.id);
      n += 1;
    }
    return n;
  }

  /**
   * Takes all the closed and reviewed requests off the board at once.
   * With approvePending, it first approves the deliveries that were waiting for review.
   */
  async archiveClosed({ approvePending = false } = {}) {
    if (!this.history) throw new UsageError('El historial no está disponible.');
    let n = 0;
    for (const t of [...this.tasks.values()]) {
      if (t.parent || !this.tasks.has(t.id)) continue;
      if (approvePending && t.status === 'done' && t.review === 'pending') this.approve(t.id);
      if (!this._fullyClosed(t)) continue;
      await this.archive(t.id);
      n += 1;
    }
    return n;
  }

  // Full copy of each delivery: whoever follows in the chain receives the text
  // trimmed if it is very long, with this path to read it whole.
  _saveDelivery(t) {
    if (!this.config.workspace_root) return;
    const filePath = path.join(this.config.workspace_root, 'deliveries', `${t.folio}.md`);
    t.delivery_file = filePath;
    mkdir(path.dirname(filePath), { recursive: true })
      .then(() => writeFile(filePath, `# ${t.folio} ${t.title}\n\n${this.agentsById.get(t.agent)?.name ?? t.agent}\n\n${t.result}\n`))
      .catch(() => {});
  }

  // Attachments live in the request: its whole team sees them.
  _addAttachments(t, attachments) {
    if (!attachments?.length) return;
    const root = t.parent ? this.tasks.get(t.root) ?? t : t;
    const already = new Set((root.attachments ?? []).map((a) => a.path));
    root.attachments = [...(root.attachments ?? []), ...attachments.filter((a) => !already.has(a.path))].slice(-30);
    this._note(root, { type: 'status', text: `Adjuntaste ${attachments.map((a) => a.name).join(', ')}.` });
  }

  /** Sessions, turns, tokens, model and cost of one engine run (also if it failed). */
  _noteUsage(t, output) {
    if (!output) return;
    if (output.session) t.session = output.session;
    t.sessions = (t.sessions ?? 0) + 1;
    if (typeof output?.turns === 'number') t.turns = (t.turns ?? 0) + output.turns;
    if (output?.tokens) {
      t.tokens ??= { input: 0, output: 0, cache_read: 0, cache_created: 0 };
      for (const k of Object.keys(t.tokens)) t.tokens[k] += output.tokens[k] ?? 0;
    }
    if (output?.model) t.model = output.model;
    if (typeof output?.cost === 'number') t.cost_usd = (t.cost_usd ?? 0) + output.cost;
    this._addSpend(output);
    // What Claude Code denied it: kept in the history, to adjust permissions or spot a strange attempt.
    if (output?.denials?.length) {
      t.denials = [...(t.denials ?? []), ...output.denials].slice(-30);
      const list = output.denials.slice(0, 5).map((d) => `${d.tool}${d.detail ? ` (${d.detail})` : ''}`).join('; ');
      this._note(t, { type: 'notice', text: `${this.engine.label ?? 'El motor'} le negó ${output.denials.length === 1 ? 'una acción' : `${output.denials.length} acciones`}: ${list}${output.denials.length > 5 ? '…' : ''}` });
    }
  }

  /** Times, sessions, tokens and cost of a request and of each agent that worked on it. */
  metrics(id) {
    const t = this._task(id);
    const root = t.parent ? this.tasks.get(t.root) ?? t : t;
    return measure(root, this.tasks, this.agentsById, this.now());
  }

  _saveRehearsal(root) {
    // Wait a moment so the close finishes being recorded (consolidation, deliveries).
    setTimeout(() => {
      if (!this.tasks.has(root.id)) return;
      saveRehearsal({ folderBase: this.config.workspace_root, root, tasks: this.tasks, agentsById: this.agentsById, now: this.now() })
        .then(({ folder }) => {
          root.rehearsal_folder = folder;
          this._note(root, { type: 'status', text: `Medición guardada en ${folder}.` });
        })
        .catch((e) => this._note(root, { type: 'notice', text: `No se pudo guardar la medición del ensayo: ${e.message}` }));
    }, 50).unref?.();
  }

  /**
   * Permanently deletes every closed request on the board (reviewed or not).
   * Does not touch the files the agents wrote.
   */
  async deleteClosed() {
    let n = 0;
    for (const t of [...this.tasks.values()]) {
      if (t.parent || !this.tasks.has(t.id) || !TERMINAL.has(t.status)) continue;
      await this.remove(t.id);
      n += 1;
    }
    // Folios never start over: files, deliveries and rehearsals are named
    // after the folio, and repeating one would mix different pieces of work.
    this.store.saveSoon();
    return n;
  }

  /** Permanently deletes a closed request, on the board or in the archive. Does not touch the files the agents wrote. */
  async remove(id) {
    const t = this.tasks.get(id);
    if (!t) {
      if (this.history?.index.has(id)) {
        await this.history.remove(id);
        this.emit('deleted', { ids: [id], reason: 'deleted' });
        return 1;
      }
      throw new UsageError('No existe esa petición.', 404);
    }
    if (t.parent) throw new UsageError('Se elimina la petición completa, no sus encargos.');
    if (!TERMINAL.has(t.status)) throw new UsageError('Está en marcha: cancélala primero y luego elimínala.');
    const tree = this._treeOf(t);
    for (const x of tree) this.tasks.delete(x.id);
    this.store.saveSoon();
    this.emit('deleted', { ids: tree.map((x) => x.id), reason: 'deleted' });
    return tree.length;
  }

  /** Closed requests (from the board and the archive), newest first. */
  searchHistory({ q = '', page = 0, size = 30 } = {}) {
    const find = String(q).trim().toLowerCase();
    const alive = [...this.tasks.values()].filter((t) => !t.parent && TERMINAL.has(t.status)).map((t) => ({
      id: t.id,
      folio: t.folio,
      title: t.title,
      agent: t.agent,
      type: t.type,
      status: t.status,
      review: t.review ?? null,
      created: t.created,
      finished: t.finished,
      round: t.round ?? 1,
      archived: false,
      text: `${t.folio} ${t.title} ${t.instructions} ${this.agentsById.get(t.agent)?.name ?? ''}`.toLowerCase(),
    }));
    const archived = this.history ? [...this.history.index.values()].map((e) => ({ ...e, archived: true })) : [];
    const all = [...alive, ...archived].filter((e) => !find || find.split(/\s+/).every((word) => e.text.includes(word))).sort((a, b) => (b.finished ?? 0) - (a.finished ?? 0));
    const p = Math.max(0, Number(page) || 0);
    const n = Math.min(100, Math.max(1, Number(size) || 30));
    return { total: all.length, page: p, items: all.slice(p * n, p * n + n).map(({ text, month, ...e }) => e) };
  }

  async readArchived(id) {
    const tasks = await this.history?.read(id);
    if (!tasks) throw new UsageError('No existe esa petición en el archivo.', 404);
    return tasks.map((t) => ({ ...t, archived: true }));
  }

  isPaused(agentId) {
    const a = this.agentsById.get(agentId);
    return Boolean(a) && (this.pauses.office || this.pauses.areas.includes(a.area) || this.pauses.agents.includes(agentId));
  }

  /**
   * Orders to the office, an area or an agent:
   *   rest    → they finish what they are doing and start nothing new
   *   stop    → also interrupts what is in progress, which goes back to the queue
   *   resume  → they go back to work
   */
  sendOrder({ order, scope = 'office', id = null }) {
    if (!['rest', 'stop', 'resume'].includes(order)) throw new UsageError('Orden desconocida (usa rest, stop o resume).');
    let affected;
    if (scope === 'office') affected = this.config.agents;
    else if (scope === 'area') {
      if (!this.areasById.has(id)) throw new UsageError('No existe esa área.');
      affected = this.config.agents.filter((a) => a.area === id);
    } else if (scope === 'agent') {
      if (!this.agentsById.has(id)) throw new UsageError('No existe ese agente.');
      affected = [this.agentsById.get(id)];
    } else throw new UsageError('Alcance desconocido (usa office, area o agent).');

    const p = this.pauses;
    if (order === 'resume') {
      if (scope === 'office') Object.assign(p, { office: false, areas: [], agents: [] });
      else if (p.office) throw new UsageError('Toda la oficina está en descanso: reanúdala completa.');
      else if (scope === 'area') {
        p.areas = p.areas.filter((x) => x !== id);
        p.agents = p.agents.filter((x) => this.agentsById.get(x)?.area !== id);
      } else {
        if (p.areas.includes(this.agentsById.get(id).area)) throw new UsageError('Su área entera está en descanso: reanuda el área.');
        p.agents = p.agents.filter((x) => x !== id);
      }
    } else if (scope === 'office') p.office = true;
    else if (scope === 'area' && !p.areas.includes(id)) p.areas.push(id);
    else if (scope === 'agent' && !p.agents.includes(id)) p.agents.push(id);

    let stopped = 0;
    if (order === 'stop') {
      const ids = new Set(affected.map((a) => a.id));
      for (const [taskId, control] of this.runs) {
        const t = this.tasks.get(taskId);
        if (!t || !ids.has(t.agent)) continue;
        t.stopped = true;
        stopped += 1;
        control.abort();
      }
    }
    for (const a of affected) if (this.agentStates.get(a.id).status !== 'working') this._release(a.id);
    this.store.saveSoon();
    this.emit('pauses', this.pauses);
    this.schedule();
    return { pauses: this.pauses, stopped };
  }

  /** Changes a task that is still in the queue: title, instructions or owner. */
  edit(id, { title, instructions, agent } = {}) {
    const t = this._task(id);
    if (!['request', 'subtask'].includes(t.type)) throw new UsageError('Solo se editan peticiones y encargos.');
    if (t.status !== 'pending') throw new UsageError(t.status === 'in_progress' ? 'Está en curso: detén primero al agente y luego edítala.' : 'Solo se edita una tarea que está en la fila.');
    const changes = [];
    if (title !== undefined) {
      const updated = String(title).trim().slice(0, 140);
      if (!updated) throw new UsageError('El título no puede quedar vacío.');
      if (updated !== t.title) {
        t.title = updated;
        changes.push('el título');
      }
    }
    if (instructions !== undefined) {
      const added = String(instructions).trim();
      if (!added) throw new UsageError('Las instrucciones no pueden quedar vacías.');
      if (added.length > 20000) throw new UsageError('Las instrucciones son demasiado largas (máximo 20.000 caracteres).');
      if (added !== t.instructions) {
        t.instructions = added;
        changes.push('las instrucciones');
      }
    }
    if (agent !== undefined && agent !== t.agent) {
      this._requireAiAgent(agent);
      const before = t.agent;
      t.agent = agent;
      t.session = null; // the session belonged to the previous agent
      changes.push(`el responsable (de ${this.agentsById.get(before)?.name ?? before} a ${this.agentsById.get(agent).name})`);
      this.emit('handoff', { type: 'assignment', from: before, to: agent, task: t.id, title: t.title });
    }
    if (!changes.length) return t;
    this._note(t, { type: 'answer', text: `Editaste ${changes.join(', ')}.` });
    this.schedule();
    return t;
  }

  /** The user answers an agent's question; the task goes back to its place in the queue. */
  reply(id, text, attachments = []) {
    const t = this._task(id);
    if (t.status !== 'question') throw new UsageError('Esa tarea no tiene una pregunta pendiente.');
    const r = String(text ?? '').trim().slice(0, 5000) || (attachments.length ? 'Te lo adjunto.' : '');
    if (!r) throw new UsageError('Escribe la respuesta.');
    this._addAttachments(t, attachments);
    t.answers.push({ question: t.question.text, answer: r, t: this.now(), since: t.question.t, ...(attachments.length ? { attachments } : {}) });
    t.question = null;
    t.status = 'pending';
    this._note(t, { type: 'answer', text: `Respondiste: ${r}` });
    this.emit('handoff', { type: 'assignment', from: null, to: t.agent, task: t.id, title: t.title });
    if (this.agentStates.get(t.agent)?.status !== 'working') this._release(t.agent);
    this.schedule();
    return t;
  }

  approve(id) {
    const t = this._task(id);
    if (t.parent) throw new UsageError('Solo se aprueba la petición completa, no sus encargos.');
    if (t.status !== 'done' || t.review !== 'pending') throw new UsageError('Esa petición no tiene una entrega por revisar.');
    t.review = 'approved';
    t.approved = this.now();
    this._note(t, { type: 'status', text: 'Aprobaste la entrega.' });
    return t;
  }

  /** Returns a delivery with changes: opens another round with the same owner. */
  askChanges(id, text, attachments = []) {
    const t = this._task(id);
    if (t.parent) throw new UsageError('Pide los cambios sobre la petición completa.');
    if (t.status !== 'done') throw new UsageError('Solo se piden cambios sobre una entrega terminada.');
    const change = String(text ?? '').trim().slice(0, 5000) || (attachments.length ? 'Revisa lo que te adjunto.' : '');
    if (!change) throw new UsageError('Escribe qué hay que cambiar.');
    this._addAttachments(t, attachments);
    t.changes.push({ text: change, t: this.now(), round: t.round, ...(attachments.length ? { attachments } : {}) });
    t.round += 1;
    t.review = null;
    t.finished = null;
    this._note(t, { type: 'answer', text: `Pediste cambios (ronda ${t.round}): ${change}` });
    if (t.type === 'chain') {
      this._createSteps(t);
    } else {
      t.status = 'pending';
      this.emit('handoff', { type: 'assignment', from: null, to: t.agent, task: t.id, title: t.title });
      this._note(t, { type: 'status', text: 'De vuelta en la fila.' });
    }
    this.schedule();
    return t;
  }

  cancel(id) {
    const t = this._task(id);
    if (TERMINAL.has(t.status)) throw new UsageError('Esa tarea ya terminó.');
    this._cancelTree(t, 'Cancelada por ti.');
    this._checkParent(t.parent);
    this.schedule();
    return t;
  }

  retry(id) {
    const t = this._task(id);
    if (!['failed', 'cancelled'].includes(t.status)) throw new UsageError('Solo se pueden reintentar tareas fallidas o canceladas.');
    if (t.type === 'chain') throw new UsageError('Reintenta el paso que falló, no la cadena completa.');
    this._reopen(t, 'Se volvió a poner en la cola.');
    // Whatever failed only because it depended on this task also goes back to the queue.
    const pending = [t];
    while (pending.length) {
      const current = pending.pop();
      for (const other of this.tasks.values()) {
        if (other.status === 'failed' && other.depends_on?.includes(current.id) && String(other.error).startsWith(PRIOR_FAILURE_PREFIX)) {
          this._reopen(other, 'Vuelve a la cola porque se reintenta la tarea de la que depende.');
          pending.push(other);
        }
      }
    }
    let parent = this.tasks.get(t.parent);
    while (parent && TERMINAL.has(parent.status)) {
      parent.status = 'waiting';
      parent.finished = null;
      parent.error = null;
      this._note(parent, { type: 'status', text: 'Una subtarea se reintenta; vuelve a esperar.' });
      parent = this.tasks.get(parent.parent);
    }
    this.schedule();
    return t;
  }

  changePriority(id, priority) {
    const t = this._task(id);
    if (TERMINAL.has(t.status)) throw new UsageError('Esa tarea ya terminó.');
    t.priority = this._priority(priority);
    for (const hid of t.children ?? []) {
      const h = this.tasks.get(hid);
      if (h && !TERMINAL.has(h.status)) h.priority = t.priority;
    }
    this._note(t, { type: 'status', text: `Prioridad: ${priorityName(t.priority)}.` });
    this.schedule();
    return t;
  }

  /** Moves a task up or down in its agent's queue. */
  moveInQueue(id, direction) {
    const t = this._task(id);
    if (t.status !== 'pending') throw new UsageError('Solo se pueden mover tareas que están en la fila.');
    const row = this.queueOf(t.agent);
    const i = row.indexOf(t);
    const j = direction === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= row.length) return t;
    const neighbor = row[j];
    if (neighbor.priority !== t.priority) t.priority = neighbor.priority;
    [t.order, neighbor.order] = [neighbor.order, t.order];
    if (t.order === neighbor.order) t.order += direction === 'up' ? -1 : 1;
    this._note(t, { type: 'status', text: direction === 'up' ? 'Subió en la fila.' : 'Bajó en la fila.' });
    this._note(neighbor, { type: 'status', text: 'Cambió su lugar en la fila.' }, true);
    this.schedule();
    return t;
  }

  queueOf(agentId) {
    return [...this.tasks.values()].filter((t) => t.agent === agentId && t.status === 'pending').sort(compareQueueOrder);
  }

  /**
   * An automaton's work without AI (checking a website, running a command).
   * Each automaton does one thing at a time; it does not count towards the AI concurrency.
   */
  automaticWork(agentId, detail, fn) {
    const agent = this.agentsById.get(agentId);
    if (!agent || agent.type !== 'automaton') return Promise.reject(new Error(`"${agentId}" no es un autómata.`));
    const previous = this._automatonsQueues.get(agentId) ?? Promise.resolve();
    const current = previous
      .catch(() => {})
      .then(async () => {
        this._setAgent(agentId, { status: 'working', task: null, detail: `auto:${detail}` });
        this.emit('activity', { task: null, agent: agentId, input: { t: this.now(), type: 'automatic', text: detail } });
        try {
          return await fn();
        } finally {
          this._release(agentId);
        }
      });
    this._automatonsQueues.set(agentId, current);
    return current;
  }

  snapshot() {
    return {
      office: this.config.office,
      theme: this.config.theme ?? null,
      engine: this.engine.name,
      engine_name: this.engine.label ?? null,
      default_coordinator: this.config.default_coordinator,
      areas: this.config.areas,
      agents: this.config.agents.map((a) => this.publicAgent(a.id)),
      tasks: [...this.tasks.values()].map((t) => this.summary(t)),
      pauses: this.pauses,
      spend: this.spendStatus(),
    };
  }

  // ---------------------------------------------------------------- spending cap

  // What is billed to an API key (not to the Claude or ChatGPT plan) has a cap per
  // day: in dollars if the AI reports the cost and, otherwise, in tokens. When reached, whatever is
  // working finishes and anything new waits for the next day (or for the cap to be raised).
  _todaySpend() {
    const d = new Date(this.now());
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    let g = this.store.meta.spend;
    if (!g || g.day !== day) g = this.store.meta.spend = { day, usd: 0, tokens: 0 };
    return g;
  }

  _addSpend(output) {
    if (output?.billing !== 'api') return;
    const g = this._todaySpend();
    if (typeof output.cost === 'number') g.usd += output.cost;
    else g.tokens += (output.tokens?.input ?? 0) + (output.tokens?.output ?? 0);
    this.store.saveSoon();
    this.emit('spend', this.spendStatus());
  }

  spendStatus() {
    const g = this._todaySpend();
    const limit = { usd: this.config.daily_limit?.usd ?? null, tokens: this.config.daily_limit?.tokens ?? null };
    const fraction = Math.max(limit.usd ? g.usd / limit.usd : 0, limit.tokens ? g.tokens / limit.tokens : 0);
    return { day: g.day, usd: Math.round(g.usd * 100) / 100, tokens: g.tokens, limit, fraction: Math.round(fraction * 1000) / 1000, reached: fraction >= 1 };
  }

  _requireBudget() {
    const e = this.spendStatus();
    if (!e.reached) return;
    const amount = e.limit.usd && e.usd >= e.limit.usd ? `US$ ${e.usd.toFixed(2)} de US$ ${e.limit.usd}` : `${e.tokens.toLocaleString('es')} de ${e.limit.tokens.toLocaleString('es')} tokens`;
    throw new UsageError(`Se llegó al tope de gasto de hoy con tu llave de API (${amount}). Súbelo en Configuración → Oficina o espera a mañana.`);
  }

  // If the cap held work back, the queue is looked at again at midnight.
  _wakeTomorrow() {
    if (this._alarm) return;
    const d = new Date(this.now());
    const tomorrow = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 5).getTime();
    this._alarm = setTimeout(() => {
      this._alarm = null;
      this.emit('spend', this.spendStatus());
      this.schedule();
    }, Math.max(1000, tomorrow - this.now()));
    this._alarm.unref?.();
  }

  /**
   * Applies a team edited from the interface live: whatever changed in each agent
   * applies from its next session (the running ones go on as they started),
   * new ones become free and removed ones leave the office.
   */
  applyTeam(updated) {
    const ids = new Set(updated.agents.map((a) => a.id));
    for (const a of updated.agents) {
      const before = this.agentsById.get(a.id);
      if (before) {
        const sameSkill = before.skill === a.skill;
        const { skill_installed: installed, skill_dir: dir } = before;
        Object.assign(before, a);
        if (sameSkill) Object.assign(before, { skill_installed: installed, skill_dir: dir });
      } else {
        this.agentsById.set(a.id, a);
        this.agentStates.set(a.id, { status: 'free', task: null, detail: null, since: this.now() });
      }
    }
    for (const id of [...this.agentsById.keys()]) {
      if (ids.has(id)) continue;
      this.agentsById.delete(id);
      this.agentStates.delete(id);
    }
    this.config.agents = updated.agents.map((a) => this.agentsById.get(a.id));
    this.config.areas = updated.areas;
    this.areasById = new Map(updated.areas.map((a) => [a.id, a]));
    this.config.default_coordinator = updated.default_coordinator;
    this.config.office = updated.office;
    if (updated.daily_limit) this.config.daily_limit = updated.daily_limit;
    if (updated.theme) this.config.theme = updated.theme;
    this.emit('team', this.snapshot());
    this.schedule();
    this.schedule();
  }

  /** true if the agent has open work (queued, in progress, waiting or asking). */
  hasOpenWork(id) {
    return [...this.tasks.values()].some((t) => t.agent === id && !TERMINAL.has(t.status));
  }

  publicAgent(id) {
    const a = this.agentsById.get(id);
    return {
      id: a.id,
      name: a.name,
      role: a.role,
      area: a.area,
      type: a.type,
      skill: a.skill,
      skill_installed: a.skill_installed ?? null,
      read_only: Array.isArray(a.tools) && !a.tools.some((h) => EDIT.has(h)),
      extra_folders: a.extra_folders ?? [],
      appearance: a.appearance ?? null,
      model: a.model ?? this.config.engine?.model ?? null,
      description: a.description,
      coordinator: a.coordinator,
      delegates_to: a.delegates_to,
      folder: a.folder,
      paused: this.isPaused(id),
      ...this.agentStates.get(id),
    };
  }

  summary(t) {
    const { activity, ...rest } = t;
    return { ...rest, activity: activity.slice(-ACTIVITY_IN_SUMMARY), total_activity: activity.length };
  }

  async stop() {
    this._stopped = true;
    clearTimeout(this._alarm);
    for (const control of this.runs.values()) control.abort();
    await this.store.save();
  }

  // ---------------------------------------------------------------- scheduling

  schedule() {
    if (this._scheduled || this._stopped) return;
    this._scheduled = true;
    setImmediate(() => {
      this._scheduled = false;
      this._dispatch();
    });
  }

  _dispatch() {
    const pending = [...this.tasks.values()].filter((t) => t.status === 'pending').sort(compareQueueOrder);
    const capped = pending.length > 0 && this.spendStatus().reached;
    if (capped) this._wakeTomorrow();
    for (const t of pending) {
      if (this.runs.size >= this.config.concurrency.global) break;
      if (this.isPaused(t.agent)) continue;
      if (capped && this.agentsById.get(t.agent)?.type === 'ai') continue;
      if (!this.agentsById.has(t.agent)) {
        this._close(t, 'failed', { error: `El agente "${t.agent}" ya no existe en la configuración.` });
        this._checkParent(t.parent);
        continue;
      }
      const deps = (t.depends_on ?? []).map((id) => this.tasks.get(id));
      const failure = deps.find((d) => !d || ['failed', 'cancelled'].includes(d.status));
      if (failure) {
        this._close(t, 'failed', { error: `${PRIOR_FAILURE_PREFIX}: «${failure?.title ?? 'desconocida'}».` });
        this._checkParent(t.parent);
        continue;
      }
      if (deps.some((d) => d.status !== 'done')) continue;
      if (this.agentStates.get(t.agent).status === 'working') continue;
      this._execute(t);
    }
  }

  async _execute(t) {
    const realAgent = this.agentsById.get(t.agent);
    // In a rehearsal the agent works with its real data but only with read tools.
    const base = realAgent.tools ?? this.config.engine?.tools ?? [];
    // rehearsal_allows: read-only checkers that this agent may run in a rehearsal.
    const agent = t.rehearsal ? { ...realAgent, tools: [...new Set([...rehearsalTools(base), ...(realAgent.rehearsal_allows ?? []).filter((h) => base.includes(h))])] } : realAgent;
    const control = new AbortController();
    this.runs.set(t.id, control);
    t.status = 'in_progress';
    t.started = this.now();
    t.first_started ??= t.started;
    t.attempts = (t.attempts ?? 0) + 1;
    this._note(t, { type: 'status', text: t.attempts > 1 ? 'Retomó el trabajo.' : 'Empezó a trabajar.' });
    this._setAgent(agent.id, { status: 'working', task: t.id, detail: 'thinking' });

    let output;
    let beforeDocument = null;
    try {
      // Only the office's folders are created; a project folder that does not exist is an old
      // path (a repository that was moved) and is reported, instead of working in an empty folder.
      if (isInside(agent.folder, this.config.workspace_root)) await mkdir(agent.folder, { recursive: true });
      else if (!(await folderExists(agent.folder))) throw new Error(`No existe la carpeta de trabajo de ${agent.name} (${agent.folder}). ¿Se movió el proyecto? Corrígela en el archivo del equipo y reinicia la oficina.`);
      let document = null;
      if (t.type === 'step' && t.document) {
        beforeDocument = await readIfExists(t.document);
        document = { path: t.document, content: beforeDocument };
      }
      output = await this.engine.execute({
        agent,
        task: t,
        system: buildSystem({ config: this.config, agent, area: this.areasById.get(agent.area), task: t, agentsById: this.agentsById }),
        prompt: buildPrompt({ task: t, agentsById: this.agentsById, tasksById: this.tasks, document, person: this.config.office?.person }),
        cwd: agent.folder,
        ...this._foldersOf(t, agent),
        resumeSession: t.session ?? null,
        prior: (t.type === 'consolidation' ? t.results_from ?? [] : t.depends_on ?? [])
          .map((id) => this.tasks.get(id))
          .filter(Boolean)
          .map((p) => ({ title: p.title, agent: this.agentsById.get(p.agent)?.name ?? p.agent, status: p.status, files: this._filesOf(p), error: p.error })),
        signal: control.signal,
        onEvent: (ev) => this._onEventEngine(t, agent, ev),
        ...(t.rehearsal ? { readOnly: true, forbidden: FORBIDDEN_IN_REHEARSAL } : {}),
      });
    } catch (err) {
      this.runs.delete(t.id);
      t.work_ms = (t.work_ms ?? 0) + (this.now() - t.started);
      this._noteUsage(t, err?.usage);
      if (t.stopped) {
        // Stop order: nothing is lost; it goes back to its place in the queue and later resumes the session.
        delete t.stopped;
        if (err?.session) t.session = err.session;
        t.status = 'pending';
        this._note(t, { type: 'notice', text: 'Detenida por orden tuya. Vuelve a la fila.' });
      } else if (err?.name === 'AbortError' || control.signal.aborted) {
        if (!TERMINAL.has(t.status)) this._close(t, 'cancelled', { error: 'Cancelada.' });
      } else {
        this._close(t, 'failed', { error: err?.message ?? String(err) });
        this._checkParent(t.parent);
      }
      this._release(agent.id);
      this.schedule();
      return;
    }

    this.runs.delete(t.id);
    t.work_ms = (t.work_ms ?? 0) + (this.now() - t.started);
    if (TERMINAL.has(t.status)) {
      this._release(agent.id);
      this.schedule();
      return;
    }
    this._noteUsage(t, output);
    if (output?.billing) t.billing = output.billing;
    try {
      await this._onFinish(t, agent, output?.text ?? '', beforeDocument);
    } catch (err) {
      this._close(t, 'failed', { error: `No se pudo registrar el resultado: ${err.message}` });
      this._checkParent(t.parent);
    }
    this._release(agent.id);
    this.schedule();
  }

  async _onFinish(t, agent, text, beforeDocument) {
    const question = t.type !== 'consolidation' && t.answers.length < MAX_QUESTIONS ? readQuestion(text) : null;
    if (question) {
      t.status = 'question';
      t.question = { ...splitQuestion(question), t: this.now() };
      this._note(t, { type: 'question', text: `Preguntó: ${question}` });
      this.emit('handoff', { type: 'question', from: agent.id, to: null, task: t.id, title: t.title });
      return;
    }
    if (t.type === 'step') {
      // If the agent did not touch the shared document, its answer is appended as a contribution.
      const now = await readIfExists(t.document);
      if (now === beforeDocument) {
        await appendFile(t.document, `\n## Aporte de ${agent.name} (${agent.role})\n\n${text.trim()}\n`);
        this._note(t, { type: 'status', text: 'Agregó su aporte al documento.' });
      } else {
        this._note(t, { type: 'status', text: 'Editó el documento compartido.' });
      }
      this._close(t, 'done', { result: text });
      const next = t.participants?.[t.step];
      this.emit('handoff', next ? { type: 'assignment', from: agent.id, to: next, task: t.parent, title: t.title } : { type: 'delivery', from: agent.id, to: null, task: t.parent, title: t.title });
      await this._checkParent(t.parent);
      return;
    }

    if (canDelegate(agent, t)) {
      const { subtasks, text: plan, errors } = readDelegation(text, { agent, agentsById: this.agentsById });
      for (const e of errors) this._note(t, { type: 'notice', text: e }, false);
      if (subtasks.length) {
        t.plan = plan;
        t.status = 'waiting';
        const byKey = new Map();
        for (const s of subtasks) {
          const child = this._createTask({
            type: 'subtask',
            title: s.title,
            instructions: s.instructions,
            agent: s.agent,
            parent: t.id,
            root: t.root ?? t.id,
            created_by: agent.id,
            depth: (t.depth ?? 0) + 1,
            priority: t.priority,
            depends_on: s.depends_on.map((c) => byKey.get(c)).filter(Boolean),
          });
          byKey.set(s.key, child.id);
          t.children.push(child.id);
          this.emit('handoff', { type: 'assignment', from: agent.id, to: s.agent, task: child.id, title: child.title });
        }
        this._note(t, { type: 'delegation', text: `Repartió el trabajo en ${subtasks.length} ${subtasks.length === 1 ? 'encargo' : 'encargos'}: ${subtasks.map((x) => this.agentsById.get(x.agent).name).join(', ')}.` });
        return;
      }
    }

    if (t.type === 'consolidation') {
      const original = this.tasks.get(t.parent);
      // The director can return an assignment (only once) instead of consolidating.
      const returned = readReturn(text)
        .map((d) => ({ ...d, task: (t.results_from ?? []).map((id) => this.tasks.get(id)).find((h) => h?.folio === d.assignment) }))
        .filter((d) => d.task && d.task.type === 'subtask' && d.task.status === 'done' && !d.task.returns?.length);
      if (returned.length && original?.status === 'waiting') {
        for (const d of returned) {
          const h = d.task;
          h.returns.push({ reason: d.reason, t: this.now(), by: agent.id });
          h.status = 'pending';
          h.finished = null;
          this._note(h, { type: 'return', text: `${agent.name} lo devolvió: ${d.reason}` });
          this.emit('handoff', { type: 'assignment', from: agent.id, to: h.agent, task: h.id, title: h.title });
        }
        const list = returned.map((d) => `${d.task.folio} (${this.agentsById.get(d.task.agent)?.name ?? d.task.agent})`).join(', ');
        this._close(t, 'done', { result: `Revisó las entregas y devolvió ${returned.length === 1 ? 'un encargo' : `${returned.length} encargos`}: ${list}.` });
        this._note(original, { type: 'return', text: `${agent.name} devolvió ${list} antes de consolidar.` });
        return;
      }
      this._close(t, 'done', { result: text });
      if (original && original.status === 'waiting') {
        this._close(original, 'done', { result: text });
        this._deliver(original);
        this._checkParent(original.parent);
      }
      return;
    }

    this._close(t, 'done', { result: text });
    this._deliver(t);
    this._checkParent(t.parent);
  }

  /** When all of a task's children are done: consolidates (delegation) or closes (chain). */
  async _checkParent(parentId) {
    const parent = this.tasks.get(parentId);
    if (!parent || parent.status !== 'waiting') return;
    const children = parent.children.map((id) => this.tasks.get(id)).filter((h) => h && (h.round ?? 1) === (parent.round ?? 1));

    if (parent.type === 'chain') {
      if (!children.every((h) => TERMINAL.has(h.status))) return;
      if (children.every((h) => h.status === 'done')) {
        const final = await readIfExists(parent.document);
        if (parent.status !== 'waiting') return;
        this._close(parent, 'done', { result: `${final.slice(0, 20000)}${final.length > 20000 ? '\n[… el documento sigue en el archivo]' : ''}` });
      } else if (children.every((h) => h.status === 'cancelled')) {
        this._close(parent, 'cancelled', { error: 'Se cancelaron todos los pasos.' });
      } else {
        const first = children.find((h) => h.status !== 'done');
        const who = this.agentsById.get(first.agent)?.name ?? first.agent;
        this._close(parent, first.status === 'cancelled' ? 'cancelled' : 'failed', { error: `El paso ${first.step} (${who}) no se completó: ${first.error ?? first.status}` });
      }
      return;
    }

    const work = children.filter((h) => h.type !== 'consolidation');
    if (!work.every((h) => TERMINAL.has(h.status))) return;
    if (children.some((h) => h.type === 'consolidation' && !TERMINAL.has(h.status))) return;
    const failedConsolidation = children.find((h) => h.type === 'consolidation' && h.status === 'failed');
    if (failedConsolidation) {
      this._close(parent, 'failed', { error: `No se pudo consolidar: ${failedConsolidation.error ?? 'la sesión falló'}` });
      this._checkParent(parent.parent);
      return;
    }
    if (work.every((h) => h.status === 'cancelled')) {
      this._close(parent, 'cancelled', { error: 'Se cancelaron todos sus encargos.' });
      this._checkParent(parent.parent);
      return;
    }
    // A single finished assignment: summarizing it again adds nothing and costs
    // time (one more coordinator session). The delivery goes through as it is.
    const unique = work.length === 1 ? work[0] : null;
    if (unique && unique.status === 'done') {
      const who = this.agentsById.get(unique.agent)?.name ?? unique.agent;
      const alreadyConsolidated = (unique.children ?? []).length && this.agentsById.get(unique.agent)?.coordinator;
      this._note(parent, { type: 'status', text: alreadyConsolidated ? `Entrega directa: ${who} ya consolidó el trabajo de su equipo.` : `Entrega directa: el trabajo de ${who} pasa tal cual, sin otro resumen.` });
      parent.files = [...new Set([...(parent.files ?? []), ...(unique.files ?? [])])];
      this._close(parent, 'done', { result: unique.result });
      this._deliver(parent);
      this._checkParent(parent.parent);
      return;
    }
    const consolidation = this._createTask({
      type: 'consolidation',
      title: parent.title,
      instructions: parent.instructions,
      agent: parent.agent,
      parent: parent.id,
      root: parent.root ?? parent.id,
      created_by: parent.agent,
      depth: parent.depth ?? 0,
      priority: parent.priority,
      results_from: work.map((h) => h.id),
    });
    parent.children.push(consolidation.id);
    this._note(parent, { type: 'status', text: 'Su equipo terminó; toca consolidar.' });
    this.schedule();
  }

  _deliver(t) {
    const target = t.created_by && t.created_by !== 'user' ? t.created_by : null;
    this.emit('handoff', { type: 'delivery', from: t.agent, to: target, task: t.id, title: t.title });
  }

  _cancelTree(t, reason) {
    for (const id of t.children ?? []) {
      const h = this.tasks.get(id);
      if (h && !TERMINAL.has(h.status)) this._cancelTree(h, 'Se canceló la tarea de la que dependía.');
    }
    this.runs.get(t.id)?.abort();
    this._close(t, 'cancelled', { error: reason });
  }

  // ---------------------------------------------------------------- utilities

  _task(id) {
    const t = this.tasks.get(id);
    if (!t) throw new UsageError('No existe esa tarea.', 404);
    return t;
  }

  _requireAiAgent(id) {
    const a = this.agentsById.get(id);
    if (!a) throw new UsageError(`No existe el agente "${id}".`);
    if (a.type !== 'ai') throw new UsageError(`${a.name} es un autómata: solo hace tareas programadas sin IA.`);
  }

  _priority(p) {
    if (p === undefined || p === null || p === '') return 'normal';
    if (!PRIORITIES.includes(p)) throw new UsageError('Prioridad inválida (usa urgente, normal o baja).');
    return p;
  }

  /** Files touched by a task and its whole team. */
  /**
   * Folders opened to a session besides its own. It writes in the shared document
   * and in its folders marked for writing; everything else (extra folders, attachments,
   * deliveries and files of earlier assignments, its manual and its skill) is read-only.
   */
  _foldersOf(t, agent) {
    const root = t.parent ? this.tasks.get(t.root) : t;
    const write = [...(t.document ? [path.dirname(t.document)] : []), ...(agent.write_folders ?? [])];
    const prior = (t.type === 'consolidation' ? t.results_from ?? [] : t.depends_on ?? []).map((id) => this.tasks.get(id)).filter(Boolean);
    const read = [
      ...(agent.extra_folders ?? []).filter((c) => !write.includes(c)),
      ...foldersOfAttachments(root?.attachments ?? []),
      path.join(this.config.workspace_root, 'deliveries'),
      ...prior.flatMap((p) => this._filesOf(p)).map((r) => path.dirname(r)),
      // Whoever consolidates reviews what their team wrote: the files of their assignments, read-only.
      ...(t.children?.length || t.type === 'consolidation' ? this._filesOf(t.type === 'consolidation' && t.parent ? this.tasks.get(t.parent) ?? t : t).map((r) => path.dirname(r)) : []),
      ...(agent.definition ? [path.dirname(agent.definition.replace(/^~(?=$|\/)/, os.homedir()))] : []),
      ...(agent.skill_dir ? [agent.skill_dir] : []),
    ].filter((d) => !isInside(d, agent.folder) && !write.some((e) => isInside(d, e)));
    // Claude Code does not open the session if one of these folders does not exist: missing ones are left out.
    const unique = [...new Set(read)].filter(isFolder).filter((d, _, all) => !all.some((o) => o !== d && isInside(d, o)));
    return { extraDirs: [...new Set([...write.filter(isFolder), ...unique])], readDirs: unique };
  }

  _filesOf(t, seen = new Set()) {
    for (const r of t.files ?? []) seen.add(r);
    for (const id of t.children ?? []) {
      const h = this.tasks.get(id);
      if (h) this._filesOf(h, seen);
    }
    return [...seen];
  }

  _newFolio() {
    this.store.meta.folio += 1;
    return `P-${String(this.store.meta.folio).padStart(4, '0')}`;
  }

  _createSteps(parent) {
    const list = parent.participants;
    const round = parent.round ?? 1;
    parent.status = 'waiting';
    parent.started ??= this.now();
    let previous = null;
    let first = null;
    list.forEach((agentId, i) => {
      const step = this._createTask({
        type: 'step',
        title: `${parent.title} (paso ${i + 1} de ${list.length}${round > 1 ? `, ronda ${round}` : ''})`,
        instructions: parent.instructions,
        agent: agentId,
        parent: parent.id,
        root: parent.id,
        created_by: 'user',
        depth: 1,
        priority: parent.priority,
        depends_on: previous ? [previous.id] : [],
        step: i + 1,
        total: list.length,
        participants: list,
        document: parent.document,
      });
      parent.children.push(step.id);
      previous = step;
      first ??= step;
    });
    this._note(parent, { type: 'delegation', text: `${round > 1 ? `Ronda ${round}. ` : ''}Cadena de ${list.length} participantes: ${list.map((x) => this.agentsById.get(x).name).join(' → ')}.` });
    this.emit('handoff', { type: 'assignment', from: null, to: list[0], task: first.id, title: parent.title });
  }

  _reopen(t, reason) {
    t.status = 'pending';
    t.error = null;
    t.finished = null;
    this._note(t, { type: 'status', text: reason });
  }

  _createTask(data) {
    const now = this.now();
    const parent = data.parent ? this.tasks.get(data.parent) : null;
    let folio;
    if (!parent) folio = this._newFolio();
    else if (data.type === 'consolidation') folio = parent.folio;
    else folio = `${parent.folio}.${parent.children.filter((h) => this.tasks.get(h)?.type !== 'consolidation').length + 1}`;
    const t = {
      id: data.id ?? idShort(),
      folio,
      round: parent?.round ?? 1,
      question: null,
      answers: [],
      changes: [],
      deliveries: [],
      files: [],
      review: null,
      work_ms: 0,
      first_started: null,
      returns: [],
      type: data.type,
      title: data.title,
      instructions: data.instructions,
      agent: data.agent,
      status: 'pending',
      priority: data.priority ?? 'normal',
      order: now + (this._counter = ((this._counter ?? 0) + 1) % 1000) / 1000,
      parent: data.parent ?? null,
      root: data.root ?? null,
      children: [],
      depends_on: data.depends_on ?? [],
      results_from: data.results_from ?? undefined,
      participants: data.participants ?? undefined,
      document: data.document ?? undefined,
      step: data.step ?? undefined,
      total: data.total ?? undefined,
      job: data.job ?? undefined,
      rehearsal: Boolean(data.rehearsal ?? parent?.rehearsal) || undefined,
      created_by: data.created_by,
      depth: data.depth ?? 0,
      created: now,
      started: null,
      finished: null,
      result: null,
      error: null,
      activity: [],
    };
    if (!t.root) t.root = t.id;
    this.tasks.set(t.id, t);
    this._note(t, { type: 'status', text: 'Creada.' });
    return t;
  }

  _close(t, status, { result = null, error = null } = {}, emit = true) {
    t.status = status;
    t.finished = this.now();
    if (result !== null) t.result = result;
    if (status === 'done' && t.result && t.folio) this._saveDelivery(t);
    if (error !== null) t.error = error;
    if (status === 'done' && !t.parent) {
      // A rehearsal is not approved: it is measured.
      t.review = t.rehearsal ? 'rehearsal' : 'pending';
      t.deliveries.push({ round: t.round, result: t.result, t: t.finished });
    }
    if (!t.parent && t.rehearsal) this._saveRehearsal(t);
    const texts = { done: t.parent ? 'Terminada.' : t.rehearsal ? 'Ensayo terminado. La medición quedó en workspaces/ensayos.' : 'Entregada. Espera tu revisión.', failed: `Falló: ${error}`, cancelled: error ?? 'Cancelada.' };
    this._note(t, { type: status === 'done' ? 'status' : 'notice', text: texts[status] }, emit);
    if (this.agentStates.get(t.agent) && this.agentStates.get(t.agent).status !== 'working') this._release(t.agent);
  }

  _onEventEngine(t, agent, ev) {
    if (TERMINAL.has(t.status)) return;
    let detail = 'working';
    if (ev.type === 'thinking') detail = 'thinking';
    else if (ev.type === 'tool') detail = `tool:${ev.tool}|${ev.text ?? ''}`;
    else if (ev.type === 'text') detail = 'writing';
    this._setAgent(agent.id, { status: 'working', task: t.id, detail });
    if (ev.type === 'thinking') return;
    if (ev.type === 'tool') {
      t.tool_usage ??= {};
      t.tool_usage[ev.tool] = (t.tool_usage[ev.tool] ?? 0) + 1;
      if (ev.path && EDIT.has(ev.tool) && !t.files.includes(ev.path) && t.files.length < 50) t.files.push(ev.path);
      this._note(t, { type: 'tool', text: `${PAST[ev.tool] ?? `Usó ${ev.tool}`}${ev.text ? ` ${ev.text}` : ''}` });
      return;
    }
    this._note(t, { type: ev.type, text: String(ev.text ?? '').slice(0, 2000) });
  }

  _note(t, { type, text }, emit = true) {
    const input = { t: this.now(), type, text };
    t.activity.push(input);
    if (t.activity.length > MAX_ACTIVITY) t.activity.splice(0, t.activity.length - MAX_ACTIVITY);
    this.store.saveSoon();
    if (emit) {
      this.emit('activity', { task: t.id, agent: t.agent, input });
      this.emit('task', this.summary(t));
    }
  }

  /** Leaves the agent free, or "waiting" if it has dispatched work in progress. */
  _release(id) {
    if (!this.agentStates.has(id)) return;
    const waiting = [...this.tasks.values()].some((t) => t.agent === id && t.status === 'waiting' && t.type !== 'chain');
    const question = [...this.tasks.values()].some((t) => t.agent === id && t.status === 'question');
    this._setAgent(id, { status: this.isPaused(id) ? 'rest' : waiting ? 'waiting' : question ? 'query' : 'free', task: null, detail: null });
  }

  _setAgent(id, changes) {
    const current = this.agentStates.get(id);
    if (!current) return;
    const statusChange = changes.status !== current.status;
    const next = { ...current, ...changes, since: statusChange ? this.now() : current.since };
    if (next.status === current.status && next.task === current.task && next.detail === current.detail) return;
    this.agentStates.set(id, next);
    this.emit('agent', this.publicAgent(id));
  }
}

function compareQueueOrder(a, b) {
  return (RANGE[a.priority] ?? 1) - (RANGE[b.priority] ?? 1) || (a.order ?? a.created) - (b.order ?? b.created);
}

export class UsageError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.httpStatus = status;
  }
}
