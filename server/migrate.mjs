// Moves an installation made before 0.3.0 to the current names, once, at start.
//
// Up to 0.2 the folders, files and field names were Spanish (equipo/, datos/,
// espacios/, estado.json, "agentes", "en_curso"…). On start the office renames
// what it finds, converts the team file and the saved state to the English
// fields, and keeps a copy of the old team file. It never overwrites: if the
// new name already exists, the old one is left where it is and reported.
import { existsSync, readFileSync } from 'node:fs';
import net from 'node:net';
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { withEnvAliases } from './compat.mjs';
import { fromLegacy, renameLegacyFiles, renameLegacyPathsDeep } from './legacy.mjs';

const ROOT_MOVES = [
  ['equipo', 'team'],
  ['espacios', 'workspaces'],
];
const TEAM_MOVES = [
  ['equipo.json', 'team.json'],
  ['manuales', 'manuals'],
  ['herramientas', 'tools'],
  ['versiones', 'versions'],
  ['pruebas', 'tests'],
  ['privado.txt', 'private.txt'],
  ['simulacion.json', 'simulation.json'],
];
const DATA_MOVES = [
  ['estado.json', 'state.json'],
  ['agenda.json', 'scheduler.json'],
  ['acceso.token', 'access.token'],
  ['historial', 'history'],
  ['ensayos-pendientes', 'pending-rehearsals'],
  ['oficina.pid', 'office.pid'],
  ['oficina.log', 'office.log'],
  ['oficina.reanudar', 'office.resume'],
];
const WORKSPACE_MOVES = [
  ['entregas', 'deliveries'],
  ['adjuntos', 'attachments'],
  ['ensayos', 'rehearsals'],
  ['colaborativas', 'collaborative'],
];

/**
 * The data folder: DATA_DIR if set; otherwise data/, or the old datos/ while it has
 * not been moved yet (so the «oficina» command finds a running 0.2 office).
 */
export function dataDir(root, env = process.env) {
  const e = withEnvAliases(env);
  if (e.DATA_DIR) return path.resolve(e.DATA_DIR);
  const now = path.join(root, 'data');
  const before = path.join(root, 'datos');
  return !existsSync(now) && existsSync(before) ? before : now;
}

/** A file inside the data folder, under its old name while it has not been moved. */
export function dataFile(dir, name) {
  const now = path.join(dir, name);
  const before = DATA_MOVES.find(([, n]) => n === name)?.[0];
  return before && !existsSync(now) && existsSync(path.join(dir, before)) ? path.join(dir, before) : now;
}

const expand = (p, base) => (p === '~' ? os.homedir() : p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : path.resolve(base, p));
const isInside = (p, base) => {
  const rel = path.relative(base, p);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};
const withTilde = (p) => [p, p.startsWith(`${os.homedir()}/`) ? `~${p.slice(os.homedir().length)}` : null].filter(Boolean);

/** Paths under a workspace folder outside the project: …/entregas/ → …/deliveries/, and so on. */
function renameOutside(value, bases) {
  if (!bases.length) return value;
  if (typeof value === 'string') {
    let out = value;
    for (const b of bases) for (const [from, to] of WORKSPACE_MOVES) out = out.split(`${b}/${from}/`).join(`${b}/${to}/`);
    return renameLegacyFiles(out);
  }
  if (Array.isArray(value)) return value.map((v) => renameOutside(v, bases));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, renameOutside(v, bases)]));
  return value;
}

const RELATIVE_MOVES = [['manuales/', 'manuals/'], ['herramientas/', 'tools/']];
const relativeDefinition = (a) => {
  if (!a || typeof a.definition !== 'string') return a;
  const hit = RELATIVE_MOVES.find(([from]) => a.definition.startsWith(from) || a.definition.startsWith(`./${from}`));
  return hit ? { ...a, definition: a.definition.replace(hit[0], hit[1]) } : a;
};

const exists = (p) => stat(p).then(() => true, () => false);

async function move(dir, from, to, report) {
  const a = path.join(dir, from);
  const b = path.join(dir, to);
  if (!(await exists(a))) return false;
  if (await exists(b)) {
    report.kept.push(`${a} (ya existe ${to})`);
    return false;
  }
  await rename(a, b);
  report.moved.push(`${path.relative(report.root, a) || a} → ${to}`);
  return true;
}

async function subfolders(dir) {
  return (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name));
}

/** Text files of the team folder (not its old versions), where paths may be written. */
async function textFiles(dir, depth = 0) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && depth < 3 && e.name !== 'versions' && !e.name.startsWith('.')) out.push(...(await textFiles(p, depth + 1)));
    else if (e.isFile() && /\.(md|txt|mjs|cjs|js|sh|py)$/.test(e.name)) out.push(p);
  }
  return out;
}

async function rewriteJson(file, fn) {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return false;
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return false;
  }
  const next = `${JSON.stringify(fn(data), null, 2)}\n`;
  if (next === `${JSON.stringify(data, null, 2)}\n`) return false;
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, next);
  await rename(temp, file);
  return true;
}

/**
 * Renames and converts what a 0.2 installation left under `root` (and in `data`,
 * when it is the default data folder). Safe to call on every start: once moved,
 * there is nothing left to do. Returns what it did.
 */
export async function migrateLegacy({ root, data = null, workspaceRoot = null } = {}) {
  const report = { root, moved: [], converted: [], kept: [] };
  const roots = withTilde(root);
  // A workspace folder outside the project keeps its place; only its inner folders change name.
  let outside = [];
  const convert = (value) => renameOutside(renameLegacyPathsDeep(fromLegacy(value), roots), outside);

  for (const [from, to] of ROOT_MOVES) await move(root, from, to, report);
  if (!data || path.resolve(data) === path.join(root, 'data')) await move(root, 'datos', 'data', report);
  const dataPath = data ?? path.join(root, 'data');

  // team/
  const team = path.join(root, 'team');
  for (const [from, to] of TEAM_MOVES) await move(team, from, to, report);
  const teamFile = path.join(team, 'team.json');
  if (await exists(teamFile)) {
    const before = await readFile(teamFile, 'utf8');
    if (await rewriteJson(teamFile, convert)) {
      await mkdir(path.join(team, 'versions'), { recursive: true });
      await writeFile(path.join(team, 'versions', `team-before-0.3-${Date.now()}.json`), before);
      report.converted.push('team/team.json');
    }
    // A manual written as a path relative to the team folder (manuales/x.md) moved with it.
    if (await rewriteJson(teamFile, (t) => ({ ...t, agents: Array.isArray(t.agents) ? t.agents.map(relativeDefinition) : t.agents }))) report.converted.push('team/team.json: manuales/ → manuals/');
    const work = (await readFile(teamFile, 'utf8').then(JSON.parse).catch(() => ({}))).workspace_root;
    if (typeof work === 'string' && !workspaceRoot) workspaceRoot = expand(work, path.dirname(path.dirname(teamFile)));
  }
  if (workspaceRoot && !isInside(workspaceRoot, root)) outside = withTilde(workspaceRoot);
  if (await rewriteJson(path.join(team, 'simulation.json'), (v) => fromLegacy(v))) report.converted.push('team/simulation.json');
  // Manuals, notes and own tools name paths in their text (…/equipo/herramientas/x.mjs → …/team/tools/x.mjs).
  for (const file of await textFiles(team)) {
    const text = await readFile(file, 'utf8');
    const next = renameLegacyFiles(renameLegacyPathsDeep(text, roots));
    if (next !== text) {
      await writeFile(file, next);
      report.converted.push(path.relative(root, file));
    }
  }

  // data/
  for (const [from, to] of DATA_MOVES) await move(dataPath, from, to, report);
  for (const f of ['state.json', 'scheduler.json']) if (await rewriteJson(path.join(dataPath, f), convert)) report.converted.push(f);
  const history = path.join(dataPath, 'history');
  await move(history, 'indice.json', 'index.json', report);
  if (await rewriteJson(path.join(history, 'index.json'), convert)) report.converted.push('history/index.json');
  for (const f of (await readdir(history).catch(() => [])).filter((n) => n.endsWith('.jsonl'))) {
    const file = path.join(history, f);
    const text = await readFile(file, 'utf8');
    const lines = text.split('\n').map((l) => {
      if (!l.trim()) return l;
      try {
        return JSON.stringify(convert(JSON.parse(l)));
      } catch {
        return l;
      }
    });
    const next = lines.join('\n');
    if (next !== text) {
      await writeFile(`${file}.tmp`, next);
      await rename(`${file}.tmp`, file);
      report.converted.push(`history/${f}`);
    }
  }
  await move(path.join(dataPath, 'pending-rehearsals'), 'tomados', 'taken', report);

  await migrateWorkspaces(workspaceRoot ?? path.join(root, 'workspaces'), report);
  return report;
}

/** Inside the workspace folder: deliveries, attachments and rehearsals, with their files. */
export async function migrateWorkspaces(work, report = { root: work, moved: [], converted: [], kept: [] }) {
  for (const [from, to] of WORKSPACE_MOVES) await move(work, from, to, report);
  const rehearsals = path.join(work, 'rehearsals');
  if (await move(rehearsals, 'mediciones.csv', 'metrics.csv', report)) {
    const file = path.join(rehearsals, 'metrics.csv');
    const [head, ...rest] = (await readFile(file, 'utf8')).split('\n');
    const columns = Object.keys(fromLegacy(Object.fromEntries(head.split(',').map((c) => [c, 0]))));
    await writeFile(file, [columns.join(','), ...rest].join('\n'));
  }
  for (const dir of await subfolders(rehearsals)) {
    await move(dir, 'medicion.md', 'metrics.md', report);
    await move(dir, 'medicion.json', 'metrics.json', report);
  }
  for (const dir of await subfolders(path.join(work, 'collaborative'))) await move(dir, 'documento.md', 'document.md', report);
  return report;
}

/**
 * True when an office is already running from this folder (a 0.2 one keeps its pid
 * in datos/oficina.pid) or something answers on `port`: then nothing is moved.
 */
export async function officeRunning(root, port) {
  for (const f of [path.join(root, 'datos', 'oficina.pid'), path.join(root, 'data', 'office.pid')]) {
    const pid = Number(existsSync(f) ? readFileSync(f, 'utf8') : NaN);
    if (pid && pid !== process.pid) {
      try {
        process.kill(pid, 0);
        return true;
      } catch {}
    }
  }
  if (!port) return false;
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port }, () => {
      s.destroy();
      resolve(true);
    });
    s.on('error', () => resolve(false));
    s.setTimeout(500, () => {
      s.destroy();
      resolve(false);
    });
  });
}

/** One line per change, for the office log. */
export function describeMigration(report) {
  const lines = [];
  if (report.moved.length || report.converted.length) {
    lines.push('Se pasaron los nombres de la versión anterior a los nuevos (en inglés):');
    for (const m of report.moved) lines.push(`  - ${m}`);
    for (const c of report.converted) lines.push(`  - ${c}: campos convertidos`);
    if (report.converted.includes('team/team.json')) lines.push('  La copia del equipo anterior quedó en team/versions/.');
  }
  for (const k of report.kept) lines.push(`Aviso: no se movió ${k}. Revísalo a mano.`);
  return lines;
}

