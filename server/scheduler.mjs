// Scheduled tasks. Four types:
//   request  → at the given time it leaves a request for an agent (uses AI)
//   reminder → a notice appears in the office (no AI)
//   verify   → the automaton checks that a website or service answers (no AI)
//   command  → the automaton runs a command from the configuration's catalog (no AI)
// Commands are only defined in the team file: from the browser one can
// pick one from the catalog, never write a new one.
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, readCron, next } from './cron.mjs';
import { UsageError, PRIORITIES } from './orchestrator.mjs';
import { fromLegacy } from './legacy.mjs';

export const TYPES = ['request', 'reminder', 'verify', 'command'];
const MAX_HISTORY = 20;
const MAX_NOTICES = 200;
const MAX_OUTPUT = 4000;

const id = () => randomUUID().replace(/-/g, '').slice(0, 10);

export class Scheduler extends EventEmitter {
  constructor({ config, orchestrator, dir, now = () => Date.now(), fetchImpl = globalThis.fetch, intervalMs = 15_000 }) {
    super();
    this.config = config;
    this.orch = orchestrator;
    this.file = path.join(dir, 'scheduler.json');
    this.dir = dir;
    this.now = now;
    this.fetch = fetchImpl;
    this.intervalMs = intervalMs;
    this.jobs = new Map();
    this.notices = [];
    this.seeds = new Set();
    this.commands = new Map(config.commands.map((c) => [c.id, c]));
    this._running = new Set();
    this._queue = Promise.resolve();
  }

  // ---------------------------------------------------------------- load and save

  async load() {
    await mkdir(this.dir, { recursive: true });
    let data = null;
    try {
      data = fromLegacy(JSON.parse(await readFile(this.file, 'utf8')));
    } catch (e) {
      if (e.code !== 'ENOENT') {
        await rename(this.file, `${this.file}.damaged-${Date.now()}`).catch(() => {});
        console.warn('[agenda] scheduler.json estaba dañado; se apartó y se empieza de nuevo.');
      }
    }
    for (const p of data?.jobs ?? []) this.jobs.set(p.id, p);
    this.notices = data?.notices ?? [];
    this.seeds = new Set(data?.seeds ?? []);

    // Example jobs from the configuration: added only once.
    for (const s of this.config.jobs) {
      if (!s.id || this.seeds.has(s.id)) continue;
      this.seeds.add(s.id);
      if (this.jobs.has(s.id)) continue;
      try {
        const p = this._validate(s);
        p.id = s.id;
        this.jobs.set(p.id, p);
      } catch (e) {
        console.warn(`[agenda] Se ignoró la programación "${s.id}" de la configuración: ${e.message}`);
      }
    }
    for (const p of this.jobs.values()) this._computeNext(p);
    this.saveSoon();
  }

  saveSoon() {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.save(), 300);
    this._timer.unref?.();
  }

  save() {
    clearTimeout(this._timer);
    const content = JSON.stringify({ version: 1, jobs: [...this.jobs.values()], notices: this.notices, seeds: [...this.seeds] });
    const temp = `${this.file}.tmp`;
    this._queue = this._queue
      .then(async () => {
        await writeFile(temp, content);
        await rename(temp, this.file);
      })
      .catch((e) => console.error('[agenda] no se pudo guardar:', e.message));
    return this._queue;
  }

  start() {
    this._clock = setInterval(() => this.check(), this.intervalMs);
    this._clock.unref?.();
    this.check();
  }

  async stop() {
    clearInterval(this._clock);
    await this.save();
  }

  /** Runs what was due. If the office was off, missed runs are not recovered. */
  check() {
    const now = this.now();
    for (const p of this.jobs.values()) {
      if (!p.active || !p.next || p.next > now || this._running.has(p.id)) continue;
      this._computeNext(p, now);
      // If its automaton is resting by order, it does not run this time.
      if (['verify', 'command'].includes(p.type) && this.orch.isPaused?.(p.agent)) continue;
      this.execute(p.id, { manual: false }).catch((e) => console.error('[agenda]', e));
    }
  }

  // ---------------------------------------------------------------- public API

  create(data) {
    const p = this._validate(data);
    this.jobs.set(p.id, p);
    this._computeNext(p);
    this._publish(p);
    return p;
  }

  update(idJob, changes) {
    const current = this._job(idJob);
    const p = this._validate({ ...current, ...changes, id: current.id });
    p.created = current.created;
    p.last = current.last;
    p.history = current.history;
    this.jobs.set(p.id, p);
    this._computeNext(p);
    this._publish(p);
    return p;
  }

  remove(idJob) {
    this._job(idJob);
    this.jobs.delete(idJob);
    this.saveSoon();
    this.emit('job-deleted', { id: idJob });
  }

  async execute(idJob, { manual = true } = {}) {
    const p = this._job(idJob);
    if (this._running.has(p.id)) throw new UsageError('Esa tarea programada ya se está ejecutando.');
    this._running.add(p.id);
    this._publish(p);
    const start = this.now();
    let r;
    try {
      r = await this._make(p);
    } catch (e) {
      r = { ok: false, summary: e.message };
    } finally {
      this._running.delete(p.id);
    }
    const input = { t: start, ok: r.ok, summary: r.summary, duration: this.now() - start, manual, ...(r.output ? { output: r.output } : {}), ...(r.task ? { task: r.task } : {}) };
    // It may have been deleted while it was running.
    if (!this.jobs.has(p.id)) return input;
    p.last = input;
    p.history = [input, ...(p.history ?? [])].slice(0, MAX_HISTORY);
    if (['verify', 'command'].includes(p.type)) this._alert(p, input);
    this._publish(p);
    return input;
  }

  handleNotice(idNotice) {
    const a = this.notices.find((x) => x.id === idNotice);
    if (!a) throw new UsageError('No existe ese aviso.', 404);
    a.handled = this.now();
    this.saveSoon();
    this.emit('notice', a);
    return a;
  }

  snapshot() {
    return {
      jobs: [...this.jobs.values()].map((p) => this.isPublic(p)),
      notices: this.notices.slice(-100),
      commands: [...this.commands.values()].map((c) => ({ id: c.id, name: c.name, description: c.description, line: c.command.join(' '), folder: c.folder })),
    };
  }

  isPublic(p) {
    return { ...p, frequency: describe(p.schedule), running: this._running.has(p.id) };
  }

  // ---------------------------------------------------------------- execution

  async _make(p) {
    if (p.type === 'request') {
      const t = this.orch.createRequest({ text: p.text, agent: p.agent, priority: p.priority, title: p.name, job: p.id });
      return { ok: true, summary: `Le dejó la tarea a ${this.orch.agentsById.get(t.agent).name}.`, task: t.id };
    }
    if (p.type === 'reminder') {
      this._noticeNew({ type: 'reminder', title: p.name, text: p.text, job: p.id });
      return { ok: true, summary: 'Se mostró el recordatorio.' };
    }
    if (p.type === 'verify') {
      let host = p.url;
      try {
        host = new URL(p.url).host;
      } catch {}
      return this.orch.automaticWork(p.agent, `Revisando ${host}`, () => this._verify(p));
    }
    const cmd = this.commands.get(p.command);
    if (!cmd) return { ok: false, summary: `El comando "${p.command}" ya no está en el catálogo.` };
    return this.orch.automaticWork(p.agent, `Ejecutando «${cmd.name}»`, () => this._command(cmd));
  }

  async _verify(p) {
    const start = Date.now();
    const limit = (p.max_seconds ?? 15) * 1000;
    try {
      const res = await this.fetch(p.url, { redirect: 'follow', signal: AbortSignal.timeout(limit), headers: { 'User-Agent': 'AgentWorkspace/0.2' } });
      const ms = Date.now() - start;
      if (res.status >= 400) {
        await res.body?.cancel?.().catch(() => {});
        return { ok: false, summary: `Respondió con error ${res.status} en ${ms} ms.` };
      }
      if (p.contains) {
        const text = await res.text();
        if (!text.includes(p.contains)) return { ok: false, summary: `Respondió ${res.status}, pero no aparece «${p.contains}».` };
      } else {
        await res.body?.cancel?.().catch(() => {});
      }
      return { ok: true, summary: `Respondió ${res.status} en ${ms} ms.` };
    } catch (e) {
      const reason = e?.name === 'TimeoutError' || e?.name === 'AbortError' ? `no respondió en ${limit / 1000} s` : e?.cause?.code ?? e?.message ?? String(e);
      return { ok: false, summary: `No respondió: ${reason}.` };
    }
  }

  _command(cmd) {
    return new Promise((resolve) => {
      let output = '';
      let finished = false;
      const end = (r) => {
        if (finished) return;
        finished = true;
        clearTimeout(limit);
        resolve({ ...r, output: output.trim().slice(-MAX_OUTPUT) || undefined });
      };
      const child = spawn(cmd.command[0], cmd.command.slice(1), { cwd: cmd.folder, shell: false, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
      const merge = (d) => {
        output = (output + d.toString()).slice(-MAX_OUTPUT * 2);
      };
      child.stdout.on('data', merge);
      child.stderr.on('data', merge);
      const limit = setTimeout(() => {
        child.kill('SIGTERM');
        setTimeout(() => child.kill('SIGKILL'), 5000).unref();
        end({ ok: false, summary: `Se pasó del tiempo máximo (${cmd.max_seconds} s).` });
      }, cmd.max_seconds * 1000);
      child.on('error', (e) => end({ ok: false, summary: e.code === 'ENOENT' ? `No se encontró el programa "${cmd.command[0]}".` : `No se pudo ejecutar: ${e.message}` }));
      child.on('close', (code) => end(code === 0 ? { ok: true, summary: 'Terminó bien.' } : { ok: false, summary: `Terminó con código ${code}.` }));
    });
  }

  // ---------------------------------------------------------------- notices

  _noticeNew({ type, title, text, job }) {
    const a = { id: id(), type, title, text, job, t: this.now(), handled: null, times: 1 };
    this.notices.push(a);
    if (this.notices.length > MAX_NOTICES) {
      const i = this.notices.findIndex((x) => x.handled);
      this.notices.splice(i >= 0 ? i : 0, 1);
    }
    this.saveSoon();
    this.emit('notice', a);
    return a;
  }

  /** One open alert per job: if it keeps failing it is updated; if it recovers, it closes on its own. */
  _alert(p, input) {
    const open = this.notices.find((a) => a.type === 'alert' && a.job === p.id && !a.handled);
    if (!input.ok) {
      if (open) {
        open.times += 1;
        open.text = input.summary;
        open.t = this.now();
        this.saveSoon();
        this.emit('notice', open);
      } else {
        this._noticeNew({ type: 'alert', title: p.name, text: input.summary, job: p.id });
      }
    } else if (open) {
      open.handled = this.now();
      open.text = `${open.text} Ya se resolvió: ${input.summary}`;
      this.saveSoon();
      this.emit('notice', open);
    }
  }

  // ---------------------------------------------------------------- validation

  _job(idJob) {
    const p = this.jobs.get(idJob);
    if (!p) throw new UsageError('No existe esa tarea programada.', 404);
    return p;
  }

  _computeNext(p, since = this.now()) {
    if (!p.active) {
      p.next = null;
      return;
    }
    const f = next(readCron(p.schedule), new Date(since));
    p.next = f ? f.getTime() : null;
  }

  _publish(p) {
    this.saveSoon();
    this.emit('job', this.isPublic(p));
  }

  _validate(d) {
    const text = (v, max) => String(v ?? '').trim().slice(0, max);
    const type = d.type;
    if (!TYPES.includes(type)) throw new UsageError('Elige un tipo: petición, recordatorio, revisar web o comando.');
    const name = text(d.name, 120);
    if (!name) throw new UsageError('Ponle un nombre a la tarea programada.');
    let schedule;
    try {
      schedule = readCron(d.schedule).expression;
    } catch (e) {
      throw new UsageError(`Horario inválido: ${e.message}`);
    }
    const p = {
      id: d.id ?? id(),
      name,
      type,
      schedule,
      active: d.active !== false,
      created: d.created ?? this.now(),
      last: d.last ?? null,
      history: d.history ?? [],
    };
    const agents = this.orch.agentsById;
    if (type === 'request') {
      p.text = text(d.text, 20000);
      if (!p.text) throw new UsageError('Escribe qué debe hacer el agente.');
      p.agent = d.agent || this.config.default_coordinator;
      if (agents.get(p.agent)?.type !== 'ai') throw new UsageError('Elige un agente con IA para la petición.');
      p.priority = PRIORITIES.includes(d.priority) ? d.priority : 'normal';
    } else if (type === 'reminder') {
      p.text = text(d.text, 2000);
      if (!p.text) throw new UsageError('Escribe el texto del recordatorio.');
    } else {
      p.agent = d.agent || this.config.default_automaton;
      if (agents.get(p.agent)?.type !== 'automaton') throw new UsageError('Las tareas sin IA las hace un autómata; agrega uno en la configuración.');
      if (type === 'verify') {
        let url;
        try {
          url = new URL(text(d.url, 2000));
        } catch {
          throw new UsageError('La dirección web no es válida.');
        }
        if (!['http:', 'https:'].includes(url.protocol)) throw new UsageError('La dirección debe empezar con http:// o https://');
        p.url = url.toString();
        p.contains = text(d.contains, 200) || null;
        p.max_seconds = Math.min(120, Math.max(2, Number(d.max_seconds) || 15));
      } else {
        if (!this.commands.has(d.command)) throw new UsageError('Elige un comando del catálogo (se definen en el archivo del equipo).');
        p.command = d.command;
      }
    }
    return p;
  }
}
