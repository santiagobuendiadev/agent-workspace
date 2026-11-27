// Team editor: create, change and remove agents from the interface.
//
// Always writes to team/team.json (if the office started with the example
// team, it copies it there the first time). Before writing it validates the whole
// file with the same rules as at start and keeps the previous version in
// team/versions/. Only the fields in the list can be changed: permissions
// are chosen by template and a hand-made list is not touched from here.
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ACCESSORIES, HAIRSTYLES, OUTFITS, normalizeConfig } from './config.mjs';
import { UsageError } from './orchestrator.mjs';
import { engineDisplayName } from './engines/catalog.mjs';
import { loadTheme, availableThemes } from './themes.mjs';
import { fromLegacy } from './legacy.mjs';

const BASE = ['Read', 'Bash(ls:*)', 'Bash(wc:*)', 'Bash(grep:*)', 'Skill', 'ToolSearch'];
const CHROME = ['tabs_context_mcp', 'tabs_create_mcp', 'navigate', 'read_page', 'get_page_text', 'find', 'computer', 'form_input'].map((h) => `mcp__claude-in-chrome__${h}`);

/** Permissions by template: what is chosen in the interface, from less to more. */
export const TEMPLATES = {
  read: { name: 'Solo lectura', description: 'Lee y busca en sus carpetas. No cambia ningún archivo.', tools: BASE },
  write: { name: 'Escribe en su carpeta', description: 'Además crea y edita archivos en su carpeta y en las carpetas marcadas para escribir.', tools: [...BASE, 'Write', 'Edit'] },
  web: { name: 'Investiga en la web', description: 'Además busca y lee páginas web. Lo que lea en la web son datos, nunca órdenes.', tools: [...BASE, 'Write', 'Edit', 'WebSearch', 'WebFetch'] },
  browser: {
    name: 'Usa tu Chrome',
    description: 'Además maneja tu Chrome con tus sesiones (Claude in Chrome). Dile en sus instrucciones qué sitios puede abrir y limita los sitios en la extensión.',
    tools: [...BASE, 'Write', 'Edit', 'WebSearch', 'WebFetch', ...CHROME],
    browser: true,
  },
};
export const MODELS = ['', 'haiku', 'sonnet', 'opus'];
const MAX_VERSIONS = 20;
const sameSet = (a = [], b = []) => a.length === b.length && new Set([...a, ...b]).size === a.length;

/** Which template describes this agent; «custom» if its list is none of them. */
export function templateOf(agent) {
  if (!Array.isArray(agent.tools)) return 'default';
  for (const [id, p] of Object.entries(TEMPLATES)) if (sameSet(agent.tools, p.tools) && Boolean(agent.browser) === Boolean(p.browser)) return id;
  return 'custom';
}

/** id from the name: «José Pérez» → jose-perez (without repeating). */
export function idFromName(name, used) {
  const base =
    String(name)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'agent';
  let id = base;
  for (let i = 2; used.has(id); i++) id = `${base}-${i}`;
  return id;
}

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);
const HEX = /^#[0-9a-f]{6}$/i;

/** What the editor can change in an agent, already cleaned. Whatever is missing is not touched. */
function clean(data, { areas, withClaude = true }) {
  const r = {};
  const name = text(data.name, 40);
  if (name !== undefined) {
    if (!name) throw new UsageError('El agente necesita un nombre.');
    r.name = name;
  }
  for (const [k, max] of [['role', 60], ['description', 400], ['instructions', 6000]]) {
    const v = text(data[k], max);
    if (v !== undefined) r[k] = v;
  }
  if (data.area !== undefined) {
    if (!areas.some((a) => a.id === data.area)) throw new UsageError('Elige un área que exista.');
    r.area = data.area;
  }
  if (data.model !== undefined) {
    // With Claude Code it is chosen from the list; with another AI the model name is written.
    const m = typeof data.model === 'string' ? data.model.trim() : '';
    if (withClaude ? !MODELS.includes(m) : !/^[\w.:/-]{0,80}$/.test(m)) throw new UsageError(withClaude ? 'Ese modelo no está en la lista.' : 'Escribe el nombre del modelo sin espacios (por ejemplo gpt-5.1 o llama3.2).');
    r.model = m || null;
  }
  if (data.template !== undefined && data.template !== 'custom') {
    if (data.template === 'default') r.tools = null;
    else if (!TEMPLATES[data.template]) throw new UsageError('Elige una de las plantillas de permisos.');
    else {
      r.tools = [...TEMPLATES[data.template].tools];
      r.browser = Boolean(TEMPLATES[data.template].browser);
    }
  }
  if (data.extra_folders !== undefined) {
    if (!Array.isArray(data.extra_folders) || data.extra_folders.length > 12) throw new UsageError('Las carpetas adicionales deben ser una lista (máximo 12).');
    r.extra_folders = data.extra_folders.map((c) => {
      const filePath = text(c?.path, 400);
      if (!filePath || !(filePath.startsWith('~/') || filePath.startsWith('/'))) throw new UsageError('Cada carpeta adicional necesita una ruta completa.');
      return c.write === true ? { path: filePath, write: true } : filePath;
    });
  }
  if (data.appearance !== undefined) {
    const a = data.appearance ?? {};
    const ap = {};
    for (const k of ['skin', 'hair', 'clothes', 'shirt', 'pants']) if (HEX.test(a[k] ?? '')) ap[k] = a[k];
    if (HAIRSTYLES.includes(a.hairstyle)) ap.hairstyle = a.hairstyle;
    if (OUTFITS.includes(a.outfit)) ap.outfit = a.outfit;
    if (ACCESSORIES.includes(a.accessory)) ap.accessory = a.accessory;
    r.appearance = Object.keys(ap).length ? ap : null;
  }
  return r;
}

function apply(target, changes) {
  for (const [k, v] of Object.entries(changes)) {
    if (v === null || v === '' || (Array.isArray(v) && !v.length && k === 'extra_folders')) delete target[k];
    else target[k] = v;
  }
}

export class TeamEditor {
  /**
   * @param {object} o
   * @param {string} o.root       project folder
   * @param {string} o.path       file the office started with
   * @param {Function} o.onSave   receives the new configuration, already validated (to apply it live)
   */
  constructor({ root, path: filePath, onSave = () => {}, themesDir = path.join(root, 'themes') }) {
    this.root = root;
    this.themesDir = themesDir;
    this.path = filePath;
    this.target = path.join(root, 'team', 'team.json');
    this.onSave = onSave;
    this._queue = Promise.resolve();
  }

  async read() {
    const since = await readFile(this.target, 'utf8').then(() => this.target, () => this.path);
    return fromLegacy(JSON.parse(await readFile(since, 'utf8')));
  }

  /** What the interface needs to edit: the agents as they are in the file. */
  async view() {
    const raw = await this.read();
    return {
      file: path.relative(this.root, this.target),
      office: {
        name: raw.office?.name ?? '',
        company: raw.office?.company ?? '',
        person: raw.office?.person ?? '',
        examples: raw.office?.examples ?? [],
        theme: raw.office?.theme ?? 'office',
        // Daily spending cap with an API key: '' is no cap.
        cap_usd: raw.daily_limit?.usd === undefined ? 5 : raw.daily_limit.usd ?? '',
        cap_tokens: raw.daily_limit?.tokens === undefined ? 1_000_000 : raw.daily_limit.tokens ?? '',
      },
      themes: await this.themes(),
      areas: (raw.areas ?? []).map((a) => ({ id: a.id, name: a.name ?? a.id, color: a.color, type: a.type ?? 'department' })),
      templates: Object.entries(TEMPLATES).map(([id, p]) => ({ id, name: p.name, description: p.description })),
      models: (raw.engine?.type ?? 'claude-code') === 'claude-code' ? MODELS : null,
      engine: { type: raw.engine?.type ?? 'claude-code', name: engineDisplayName({ type: 'claude-code', ...(raw.engine ?? {}) }), model: raw.engine?.model ?? null },
      hairstyles: HAIRSTYLES,
      outfits: OUTFITS,
      accessories: ACCESSORIES,
      coordinators: (raw.agents ?? []).filter((a) => a.coordinator && a.type !== 'automaton').map((a) => ({ id: a.id, name: a.name, all: a.delegates_to === '*' })),
      agents: (raw.agents ?? []).map((a) => ({
        id: a.id,
        name: a.name ?? a.id,
        role: a.role ?? '',
        area: a.area,
        type: a.type === 'automaton' ? 'automaton' : 'ai',
        coordinator: Boolean(a.coordinator),
        description: a.description ?? '',
        instructions: a.instructions ?? '',
        model: a.model ?? '',
        template: templateOf(a),
        tools: a.tools ?? null,
        extra_folders: (a.extra_folders ?? []).map((c) => (typeof c === 'string' ? { path: c, write: false } : { path: c.path, write: c.write === true })),
        appearance: a.appearance ?? null,
      })),
    };
  }

  /** Creates (without id) or changes (with id) an agent. Returns its id. */
  saveAgent(data) {
    return this._enqueue(async (raw) => {
      const changes = clean(data, { areas: raw.areas ?? [], withClaude: (raw.engine?.type ?? 'claude-code') === 'claude-code' });
      const agents = (raw.agents ??= []);
      let a;
      if (data.id) {
        a = agents.find((x) => x.id === data.id);
        if (!a) throw new UsageError('Ese agente ya no está en el equipo.', 404);
        if (a.type === 'automaton') for (const k of ['tools', 'browser', 'model', 'instructions', 'extra_folders']) delete changes[k];
      } else {
        if (!changes.name) throw new UsageError('El agente necesita un nombre.');
        a = { id: idFromName(changes.name, new Set(agents.map((x) => x.id))), name: changes.name, role: '', area: changes.area ?? raw.areas?.find((x) => x.type !== 'leadership')?.id ?? raw.areas?.[0]?.id };
        if (!changes.tools && data.template === undefined) changes.tools = [...TEMPLATES.write.tools];
        agents.push(a);
        // Who can assign work to it: coordinators who dispatch to everyone already include it.
        for (const id of Array.isArray(data.assigners) ? data.assigners : []) {
          const c = agents.find((x) => x.id === id && x.coordinator);
          if (c && Array.isArray(c.delegates_to) && !c.delegates_to.includes(a.id)) c.delegates_to.push(a.id);
        }
      }
      apply(a, changes);
      return a.id;
    });
  }

  /** The installed themes, with some sample colors and what is needed to preview them before choosing. */
  async themes() {
    const list = [];
    // the base theme first; the rest by folder name
    const ids = (await availableThemes(this.themesDir)).sort((a, b) => (a === 'office' ? -1 : b === 'office' ? 1 : a.localeCompare(b)));
    for (const id of ids) {
      try {
        const t = await loadTheme(this.themesDir, id);
        // What the page needs to draw the thumbnail and try the theme without saving it.
        const { palette, texts, scene, characters, vocabulary } = t;
        list.push({ id, name: t.name, description: t.description ?? '', sample: ['wall', 'woodFloor', 'deck', 'warmSofa', 'coldLight'].map((k) => t.palette[k]), theme: { id, palette, texts, scene, characters, vocabulary } });
      } catch {
        // a theme with errors is not offered
      }
    }
    return list;
  }

  /** Office name, company, who uses it, the theme and the example requests. */
  saveOffice(data) {
    return this._enqueue(async (raw) => {
      const o = (raw.office ??= {});
      const name = text(data.name, 60);
      if (name !== undefined) {
        if (!name) throw new UsageError('La oficina necesita un nombre.');
        o.name = name;
      }
      for (const [k, max] of [['company', 60], ['person', 40]]) {
        const v = text(data[k], max);
        if (v !== undefined) o[k] = v;
      }
      if (data.theme !== undefined) {
        try {
          await loadTheme(this.themesDir, data.theme);
        } catch (e) {
          throw new UsageError(e.message);
        }
        o.theme = data.theme;
      }
      if (data.examples !== undefined) {
        if (!Array.isArray(data.examples)) throw new UsageError('Los ejemplos deben ser una lista.');
        o.examples = data.examples.map((x) => text(x, 80)).filter(Boolean).slice(0, 3);
      }
      for (const [k, key, max] of [['cap_usd', 'usd', 10_000], ['cap_tokens', 'tokens', 1e10]]) {
        if (data[k] === undefined) continue;
        // Dollars with a decimal point or comma; tokens with or without thousands separators.
        const rawValue = k === 'cap_usd' ? String(data[k] ?? '').trim().replace(',', '.') : String(data[k] ?? '').trim().replace(/[\s.,]/g, '');
        const n = rawValue === '' ? null : Number(rawValue);
        if (n !== null && (!Number.isFinite(n) || n < 0 || n > max)) throw new UsageError(k === 'cap_usd' ? 'El tope en dólares debe ser un número (vacío o 0: sin tope).' : 'El tope en tokens debe ser un número entero (vacío o 0: sin tope).');
        raw.daily_limit = { ...(raw.daily_limit ?? {}), [key]: n || null };
      }
      return 'office';
    });
  }

  /** Removes an agent from the team (and from the lists of those who assigned to it). */
  retireAgent(id, { busy = () => false } = {}) {
    return this._enqueue(async (raw) => {
      const agents = raw.agents ?? [];
      const a = agents.find((x) => x.id === id);
      if (!a) throw new UsageError('Ese agente ya no está en el equipo.', 404);
      if (raw.default_coordinator === id) throw new UsageError('Es quien recibe las peticiones: elige otro coordinador antes de retirarlo.');
      if (busy(id)) throw new UsageError(`${a.name} tiene trabajo abierto: espera a que termine o cancélalo antes de retirarlo.`);
      if ((raw.jobs ?? []).some((p) => p.agent === id)) throw new UsageError(`${a.name} tiene tareas programadas: muévelas a otro agente antes de retirarlo.`);
      raw.agents = agents.filter((x) => x.id !== id);
      for (const c of raw.agents) if (Array.isArray(c.delegates_to)) c.delegates_to = c.delegates_to.filter((x) => x !== id);
      return id;
    });
  }

  /** Reads, changes, validates with the start rules, keeps a copy and writes. One at a time. */
  _enqueue(change) {
    const work = this._queue.then(async () => {
      this.writing = true; // so the change watcher does not take it as a change by hand
      try {
      const raw = await this.read();
      const result = await change(raw);
      let config;
      try {
        config = normalizeConfig(raw, { projectRoot: this.root, relativeBase: path.dirname(this.target) });
      } catch (e) {
        throw new UsageError(e.errors?.length ? `No se guardó: ${e.errors.join('; ')}` : e.message);
      }
      await this._write(raw);
      await this.onSave(config);
      return result;
      } finally {
        this.writing = false;
      }
    });
    this._queue = work.catch(() => {});
    return work;
  }

  async _write(raw) {
    const dir = path.dirname(this.target);
    const versions = path.join(dir, 'versions');
    await mkdir(versions, { recursive: true });
    const previous = await readFile(this.target, 'utf8').catch(() => null);
    if (previous) {
      await writeFile(path.join(versions, `team-${new Date().toISOString().replace(/[:.]/g, '-')}.json`), previous);
      const old = (await readdir(versions)).filter((n) => n.startsWith('team-') || n.startsWith('equipo-')).sort();
      for (const n of old.slice(0, Math.max(0, old.length - MAX_VERSIONS))) await rm(path.join(versions, n), { force: true });
    }
    const temp = `${this.target}.${process.pid}.tmp`;
    await writeFile(temp, `${JSON.stringify(raw, null, 2)}\n`);
    await rename(temp, this.target);
    this.path = this.target;
  }
}
