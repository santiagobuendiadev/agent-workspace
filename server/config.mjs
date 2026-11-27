// Loads and validates the team file (team/team.json; if it does not exist, the
// example team). Everything the rest of the server uses comes from here already
// normalized: paths expanded, delegation lists resolved and defaults applied.
import { access, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { apiTarget, PROVIDERS } from './engines/api.mjs';
import { ENGINES } from './engines/catalog.mjs';
import { fromLegacy } from './legacy.mjs';

export function expandPath(filePath) {
  if (typeof filePath !== 'string' || !filePath) return filePath;
  if (filePath === '~') return os.homedir();
  if (filePath.startsWith('~/')) return path.join(os.homedir(), filePath.slice(2));
  return path.resolve(filePath);
}

/** true if `filePath` is inside one of the `roots` (or is one of them). */
export function isInsideRoots(filePath, roots) {
  const target = path.resolve(filePath);
  return roots.some((root) => {
    const base = path.resolve(root);
    const rel = path.relative(base, target);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  });
}

const VALID_ID = /^[a-z0-9][a-z0-9-]{0,40}$/;

const EXAMPLES = ['Resume las notas de la reunión', 'Revisa la ortografía de un texto', 'Propón tres ideas para un post'];

/**
 * Which team file to use, in order: CONFIG, team/team.json (yours, outside git),
 * equipo/equipo.json (0.2, until it is moved), config/agentes.json (the older format)
 * and, if there is none, the example team.
 */
/** How each source of the team file is named on screen. */
export const SOURCE_NAMES = { env: 'variable CONFIG', team: 'tu equipo', 'old-format': 'formato anterior', example: 'equipo de ejemplo' };

export async function findTeamFile(projectRoot, env = {}) {
  if (env.CONFIG) return { path: path.resolve(env.CONFIG), source: 'env' };
  const candidates = [
    [path.join(projectRoot, 'team', 'team.json'), 'team'],
    [path.join(projectRoot, 'equipo', 'equipo.json'), 'team'],
    [path.join(projectRoot, 'config', 'agentes.json'), 'old-format'],
    [path.join(projectRoot, 'config', 'example-team.json'), 'example'],
  ];
  for (const [filePath, source] of candidates) {
    if (await access(filePath).then(() => true, () => false)) return { path: filePath, source };
  }
  throw new Error('No hay archivo de equipo: crea team/team.json o restaura config/example-team.json.');
}

export function normalizeConfig(raw, { projectRoot, relativeBase = projectRoot }) {
  const errors = [];
  const c = structuredClone(raw ?? {});

  c.office = { name: 'Agent Workspace', company: '', ...(c.office ?? {}) };
  // Who uses the office: this is how the agents address them («Ana's attachments», «ask Ana»).
  c.office.person = typeof c.office.person === 'string' && c.office.person.trim() ? c.office.person.trim().slice(0, 40) : 'quien usa la oficina';
  c.office.theme = typeof c.office.theme === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(c.office.theme) ? c.office.theme : 'office';
  // Example requests offered under the request box (up to 3).
  c.office.examples = (Array.isArray(c.office.examples) ? c.office.examples : EXAMPLES).filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 80)).slice(0, 3);
  c.server = { port: 4700, host: '127.0.0.1', ...(c.server ?? {}) };
  // One AI for the whole office (engine.type): Claude Code, Codex, Gemini, Antigravity or an API.
  const engineType = c.engine?.type ?? 'claude-code';
  if (!ENGINES[engineType]) errors.push(`engine.type desconocido: ${JSON.stringify(engineType)}. Usa ${Object.keys(ENGINES).join(', ')}.`);
  c.engine = {
    type: 'claude-code',
    binary: ENGINES[engineType]?.binary ?? 'claude',
    model: null,
    permission_mode: 'acceptEdits',
    max_turns: 40,
    max_minutes: 30,
    tools: ['Read', 'Bash(grep:*)', 'Bash(ls:*)', 'Bash(wc:*)', 'Write', 'Edit', 'WebSearch', 'WebFetch', 'Skill', 'ToolSearch'],
    ...(c.engine ?? {}),
  };
  // A team that moved from Claude to another AI may still carry "binary": "claude".
  if (c.engine.type !== 'claude-code' && ENGINES[c.engine.type] && c.engine.binary === 'claude') c.engine.binary = ENGINES[c.engine.type].binary;
  if (c.engine.type === 'api') {
    // The key never goes in the file: only the name of the environment variable that holds it.
    if (['api_key', 'apiKey', 'key', 'token'].some((k) => k in c.engine)) errors.push('No escribas la llave de la API en el archivo del equipo: ponla en una variable de entorno y escribe su nombre en engine.api_key_env.');
    if (c.engine.provider !== undefined && !PROVIDERS[c.engine.provider]) errors.push(`engine.provider desconocido: ${JSON.stringify(c.engine.provider)}. Usa ${Object.keys(PROVIDERS).join(', ')}, o escribe engine.url.`);
    if (c.engine.api_key_env != null && !/^[A-Z][A-Z0-9_]{1,63}$/.test(String(c.engine.api_key_env))) errors.push('engine.api_key_env es el nombre de una variable de entorno (por ejemplo OPENAI_API_KEY), no la llave.');
    const target = apiTarget(c.engine);
    if (!target.url) errors.push('Falta engine.provider (openai, openrouter, deepseek, ollama, lmstudio) o engine.url.');
    else if (!/^https?:$/.test(target.protocol)) errors.push(`engine.url no es una dirección web: ${target.url}`);
    // Over http the key would travel unencrypted: only allowed towards this same computer.
    else if (target.protocol === 'http:' && !target.local) errors.push('engine.url debe empezar con https:// (por http solo se permite un modelo en este computador, como Ollama o LM Studio).');
  }
  // Daily cap on what is billed to an API key (the plan does not count):
  // in dollars if the AI reports the cost; otherwise in tokens. 0 or null: no cap.
  const limit = c.daily_limit && typeof c.daily_limit === 'object' ? c.daily_limit : {};
  const cap = (v, fallback, name) => {
    if (v === undefined) return fallback;
    if (v === null || v === 0) return null;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
      errors.push(`daily_limit.${name} debe ser un número (0 o null para no tener tope).`);
      return fallback;
    }
    return v;
  };
  c.daily_limit = { usd: cap(limit.usd, 5, 'usd'), tokens: cap(limit.tokens, 1_000_000, 'tokens') };
  c.concurrency = { global: 3, ...(c.concurrency ?? {}) };
  c.allowed_roots = (c.allowed_roots?.length ? c.allowed_roots : ['~/Proyectos']).map(expandPath);
  c.workspace_root = expandPath(c.workspace_root ?? path.join(projectRoot, 'workspaces'));
  // The office's work folder is always allowed, even if the repository is not under ~/Proyectos.
  if (!isInsideRoots(c.workspace_root, c.allowed_roots)) c.allowed_roots.push(c.workspace_root);
  // Short name → folder on the Mac. Skills written for Claude in the app
  // call them $HOME/mnt/<name>; the prompt tells them which is which.
  c.known_folders = Object.fromEntries(
    Object.entries(c.known_folders && typeof c.known_folders === 'object' ? c.known_folders : {})
      .filter(([k, v]) => /^[\w.-]+$/.test(k) && typeof v === 'string')
      .map(([k, v]) => [k, expandPath(v)]),
  );

  const areas = Array.isArray(c.areas) ? c.areas : [];
  const idsArea = new Set();
  for (const a of areas) {
    if (!VALID_ID.test(a.id ?? '')) errors.push(`Área con id inválido: ${JSON.stringify(a.id)}`);
    if (idsArea.has(a.id)) errors.push(`Área repetida: ${a.id}`);
    idsArea.add(a.id);
    a.name ??= a.id;
    a.color ??= '#888888';
    a.type = ['department', 'leadership', 'operations'].includes(a.type) ? a.type : 'department';
  }

  const agents = Array.isArray(c.agents) ? c.agents : [];
  const agentIds = new Set();
  for (const ag of agents) {
    if (!VALID_ID.test(ag.id ?? '')) errors.push(`Agente con id inválido: ${JSON.stringify(ag.id)}`);
    if (agentIds.has(ag.id)) errors.push(`Agente repetido: ${ag.id}`);
    agentIds.add(ag.id);
    if (!idsArea.has(ag.area)) errors.push(`El agente ${ag.id} apunta a un área que no existe: ${ag.area}`);
    ag.name ??= ag.id;
    ag.role ??= '';
    ag.description ??= '';
    ag.skill ??= null;
    ag.type = ag.type === 'automaton' ? 'automaton' : 'ai';
    ag.coordinator = ag.type === 'ai' && Boolean(ag.coordinator);
    ag.folder = expandPath(ag.folder ?? path.join(c.workspace_root, ag.area));
    ag.instructions = typeof ag.instructions === 'string' ? ag.instructions.trim() : '';
    // Own model (for example "sonnet" or "opus" with Claude, or "gpt-5.1" with Codex); without it, engine.model or the engine's default.
    ag.model = typeof ag.model === 'string' && /^[\w.:/-]+$/.test(ag.model.trim()) ? ag.model.trim() : null;
    // Own turn limit (an audit needs more than a brief); without it, engine.max_turns.
    const turns = Number(ag.max_turns);
    ag.max_turns = Number.isInteger(turns) && turns >= 5 && turns <= 400 ? turns : null;
    // Own time limit (a long task takes longer than a summary); without it, engine.max_minutes.
    const minutes = Number(ag.max_minutes);
    ag.max_minutes = Number.isFinite(minutes) && minutes >= 5 && minutes <= 180 ? minutes : null;
    // The agent's manual in a file (for example, an agent definition from a
    // repository): it is read in every session, so changes to it arrive on their own.
    // A relative path is taken from the team file's folder (team/manuals/…).
    ag.definition = typeof ag.definition === 'string' && ag.definition.trim() ? ag.definition.trim() : null;
    if (ag.definition && !ag.definition.startsWith('~') && !path.isAbsolute(ag.definition)) ag.definition = path.resolve(relativeBase, ag.definition);
    // Browser: the session opens with --chrome (Claude in Chrome, the person's Chrome with their sign-ins).
    ag.browser = ag.browser === true;
    // Read-only checkers the agent may also run in a rehearsal.
    ag.rehearsal_allows = Array.isArray(ag.rehearsal_allows) ? ag.rehearsal_allows.filter((h) => typeof h === 'string' && h.trim()) : [];
    ag.appearance = normalizeAppearance(ag.appearance);
    // Extra folders: read-only unless they say { "path": "…", "write": true }.
    const extras = (Array.isArray(ag.extra_folders) ? ag.extra_folders : [])
      .map((x) => (typeof x === 'string' ? { path: x, write: false } : x && typeof x.path === 'string' ? { path: x.path, write: x.write === true } : null))
      .filter(Boolean)
      .map((x) => ({ ...x, path: expandPath(x.path) }));
    ag.extra_folders = extras.map((x) => x.path);
    ag.write_folders = extras.filter((x) => x.write).map((x) => x.path);
    // Free reading: without the fence that prevents reading outside its folders (only if it really needs it).
    ag.unrestricted_read = ag.unrestricted_read === true;
    for (const extra of ag.extra_folders) {
      if (!isInsideRoots(extra, c.allowed_roots)) errors.push(`La carpeta adicional de ${ag.id} (${extra}) está fuera de allowed_roots`);
    }
    if (ag.tools !== undefined && !(Array.isArray(ag.tools) && ag.tools.every((h) => typeof h === 'string'))) {
      errors.push(`Las herramientas de ${ag.id} deben ser una lista de nombres`);
    }
    if (!isInsideRoots(ag.folder, c.allowed_roots)) {
      errors.push(`La carpeta de ${ag.id} (${ag.folder}) está fuera de allowed_roots`);
    }
  }

  // Resolve whom each coordinator can delegate to.
  for (const ag of agents) {
    if (!ag.coordinator) {
      ag.delegates_to = [];
      continue;
    }
    const isAi = (id) => agents.find((x) => x.id === id)?.type === 'ai';
    if (ag.delegates_to === '*') {
      ag.delegates_to = agents.map((x) => x.id).filter((id) => id !== ag.id && isAi(id));
    } else {
      ag.delegates_to = (Array.isArray(ag.delegates_to) ? ag.delegates_to : []).filter((id) => {
        if (!agentIds.has(id)) errors.push(`${ag.id} delega a un agente que no existe: ${id}`);
        else if (!isAi(id)) errors.push(`${ag.id} no puede delegar a ${id}: es un autómata sin IA`);
        return agentIds.has(id) && id !== ag.id && isAi(id);
      });
    }
  }

  const defaultCoordinator = c.default_coordinator ?? agents.find((a) => a.coordinator)?.id ?? agents.find((a) => a.type === 'ai')?.id;
  if (!agentIds.has(defaultCoordinator) || agents.find((a) => a.id === defaultCoordinator)?.type !== 'ai') {
    errors.push('No hay ningún agente con IA que pueda recibir peticiones');
  }
  c.default_coordinator = defaultCoordinator;

  // Command catalog: only the ones listed here can be run.
  c.commands = (Array.isArray(c.commands) ? c.commands : []).map((cmd) => {
    if (!VALID_ID.test(cmd.id ?? '')) errors.push(`Comando con id inválido: ${JSON.stringify(cmd.id)}`);
    if (!Array.isArray(cmd.command) || !cmd.command.length || !cmd.command.every((x) => typeof x === 'string' && x.length)) {
      errors.push(`El comando ${cmd.id} debe ser una lista de textos, por ejemplo ["git", "status"]`);
    }
    const folder = expandPath(cmd.folder ?? c.workspace_root);
    if (!isInsideRoots(folder, c.allowed_roots)) errors.push(`La carpeta del comando ${cmd.id} está fuera de allowed_roots`);
    return {
      id: cmd.id,
      name: cmd.name ?? cmd.id,
      description: cmd.description ?? '',
      command: cmd.command,
      folder,
      max_seconds: Math.min(3600, Math.max(1, Number(cmd.max_seconds) || 60)),
    };
  });
  c.jobs = Array.isArray(c.jobs) ? c.jobs : [];
  c.history = { archive_days: 7, ...(c.history ?? {}) };
  c.history.archive_days = Math.max(0, Number(c.history.archive_days) || 0);
  c.default_automaton = agents.find((a) => a.type === 'automaton')?.id ?? null;

  delete c.publications; // automatic posts were retired: a scheduled Claude task does them
  if (errors.length) {
    const err = new Error(`La configuración tiene errores:\n - ${errors.join('\n - ')}`);
    err.errors = errors;
    throw err;
  }
  c.areas = areas;
  c.agents = agents;
  return c;
}

export async function loadConfig(file, options) {
  const text = await readFile(file, 'utf8');
  let raw;
  try {
    raw = fromLegacy(JSON.parse(text));
  } catch (e) {
    throw new Error(`No se pudo leer ${file}: ${e.message}`);
  }
  return normalizeConfig(raw, { relativeBase: path.dirname(path.resolve(file)), ...options });
}

// How each agent looks in the office. Anything invalid is ignored and the
// office picks a fixed value from the id.
const HEX = /^#[0-9a-f]{6}$/i;
export const HAIRSTYLES = ['short', 'quiff', 'bangs', 'curly', 'long', 'ponytail', 'bun'];
export const OUTFITS = ['blazer', 'sweater', 'shirt'];
export const ACCESSORIES = ['none', 'glasses', 'headphones', 'tie', 'badge', 'beard'];
function normalizeAppearance(a) {
  if (!a || typeof a !== 'object') return null;
  const r = {};
  for (const k of ['skin', 'hair', 'clothes', 'shirt', 'pants']) if (HEX.test(a[k] ?? '')) r[k] = a[k];
  if (HAIRSTYLES.includes(a.hairstyle)) r.hairstyle = a.hairstyle;
  if (OUTFITS.includes(a.outfit)) r.outfit = a.outfit;
  if (ACCESSORIES.includes(a.accessory)) r.accessory = a.accessory;
  return Object.keys(r).length ? r : null;
}
