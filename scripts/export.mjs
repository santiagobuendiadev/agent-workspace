#!/usr/bin/env node
// npm run export -- <folder>: builds a clean public copy of the project.
//
// Copies only what belongs to the project (never team/, data/ or workspaces/), looks
// for secrets and private data (tokens, keys, paths on your computer and the names
// of your team), runs the tests in the copy and, if all is well, makes the
// first commit. Uploads nothing: you do that after reviewing it.
import { spawnSync } from 'node:child_process';
import { copyFile, cp, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeArgs } from '../server/compat.mjs';
import { fromLegacy } from '../server/legacy.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PUBLIC_FILES = ['server', 'web', 'themes', 'scripts', 'docs', 'tests', 'config/example-team.json', 'README.md', 'README.es.md', 'LICENSE', 'SECURITY.md', 'CONTRIBUTING.md', 'CHANGELOG.md', 'package.json', '.gitignore'];
const NEVER = /(^|\/)(team|data|workspaces|equipo|datos|espacios|node_modules|_to_delete|\.git)(\/|$)|\.DS_Store$|\.log$/;
const TEXT = /\.(mjs|js|json|md|html|css|svg|yml|yaml|txt)$|^(LICENSE|\.gitignore)$/;

// What must never leave, wherever it is.
const PATTERNS = [
  [/sk-ant-[a-z0-9]{3,}-[\w-]{10,}/i, 'un token de Anthropic'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'una llave privada'],
  [/\b(ghp|gho|github_pat)_[A-Za-z0-9_]{20,}/, 'un token de GitHub'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'una llave de AWS'],
  [/\/(Users|home)\/(?!ana\b|alice\b|usuario\b)[a-z][\w.-]+\//, 'una ruta de un computador'],
];

/** Private words: the names of your team and your office, and whatever you put in team/private.txt. */
export async function privateWords(root = ROOT) {
  const words = new Set();
  const read = (...p) => readFile(path.join(root, ...p), 'utf8');
  const team = await read('team', 'team.json').catch(() => read('equipo', 'equipo.json')).then((t) => fromLegacy(JSON.parse(t)), () => null);
  if (team) {
    for (const a of team.agents ?? []) if (a.name && a.name.length > 3) words.add(a.name);
    for (const k of ['name', 'company', 'person']) {
      const v = team.office?.[k];
      if (v && v.length > 3 && v !== 'Agent Workspace') words.add(v);
    }
  }
  const extra = await read('team', 'private.txt').catch(() => read('equipo', 'privado.txt')).catch(() => '');
  for (const l of extra.split('\n').map((x) => x.trim())) if (l && !l.startsWith('#')) words.add(l);
  return [...words];
}

async function* walk(dir, base = dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const filePath = path.join(dir, e.name);
    const rel = path.relative(base, filePath).split(path.sep).join('/');
    if (NEVER.test(rel)) continue;
    if (e.isDirectory()) yield* walk(filePath, base);
    else yield rel;
  }
}

/** Looks in the copy for what should not be there. Returns [{ file, line, what }]. */
export async function checkCopy(target, words = []) {
  const findings = [];
  const exp = words.map((p) => [new RegExp(`(^|[^\\p{L}])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'iu'), `«${p}» (de tu equipo)`]);
  for await (const rel of walk(target)) {
    if (/(^|\/)(team|data|workspaces|equipo|datos|espacios)\//.test(rel)) findings.push({ file: rel, line: 0, what: 'una carpeta privada' });
    if (!TEXT.test(path.basename(rel)) && !TEXT.test(rel)) continue;
    const lines = (await readFile(path.join(target, rel), 'utf8')).split('\n');
    lines.forEach((l, i) => {
      // Authorship is public on purpose: the copyright line in LICENSE and the author in package.json.
      const authorship = (rel === 'LICENSE' && /^Copyright \(c\)/.test(l)) || (rel === 'package.json' && /^\s*"author":/.test(l));
      for (const [re, what] of [...PATTERNS, ...(authorship ? [] : exp)]) if (re.test(l)) findings.push({ file: rel, line: i + 1, what });
    });
  }
  return findings;
}

/** «Name <email>» → { name, email }, to sign the commit of the public copy. */
export function readAuthor(text) {
  const m = /^\s*([^<>]+?)\s*<([^<>\s@]+@[^<>\s@]+\.[^<>\s@]+)>\s*$/.exec(String(text ?? ''));
  if (!m) throw new Error('El autor va así: --author "Tu Nombre <correo@example.com>"');
  return { name: m[1], email: m[2] };
}

export async function exportCopy(target, { root = ROOT, withTests = true, withGit = true, author = null, onto = false, message = null, log = console.log } = {}) {
  target = path.resolve(target.replace(/^~(?=\/|$)/, os.homedir()));
  if (path.relative(root, target) === '' || !path.relative(root, target).startsWith('..')) throw new Error('La copia debe ir fuera de la carpeta del proyecto.');
  const git = (...a) => spawnSync('git', a, { cwd: target, encoding: 'utf8' });
  if (onto) {
    // New version over the copy already published: its files are replaced and one more
    // commit is added, so whoever cloned it can keep updating with «office update».
    if (!(await stat(path.join(target, '.git')).catch(() => null))) throw new Error(`${target} no es la copia publicada (no tiene .git). Sin --onto se crea una nueva.`);
    if (git('status', '--porcelain').stdout.trim()) throw new Error(`${target} tiene cambios sin guardar. Súbelos o descártalos antes de exportar encima.`);
    for (const f of git('ls-files', '-z').stdout.split('\0').filter(Boolean)) await rm(path.join(target, f), { force: true });
  } else {
    const existing = await readdir(target).catch(() => null);
    if (existing?.length) throw new Error(`${target} ya tiene archivos. Elige una carpeta nueva o vacía, o usa --onto para poner la versión nueva encima de la que publicaste.`);
  }
  await mkdir(target, { recursive: true });
  for (const p of PUBLIC_FILES) {
    const source = path.join(root, p);
    if (!(await stat(source).catch(() => null))) continue;
    await cp(source, path.join(target, p), { recursive: true, filter: (o) => !NEVER.test(path.relative(root, o).split(path.sep).join('/')) });
  }
  // GitHub's automatic tests: the template lives in scripts/ci/ and is installed in the copy.
  if (await stat(path.join(root, 'scripts', 'ci', 'tests.yml')).catch(() => null)) {
    await mkdir(path.join(target, '.github', 'workflows'), { recursive: true });
    await copyFile(path.join(root, 'scripts', 'ci', 'tests.yml'), path.join(target, '.github', 'workflows', 'tests.yml'));
  }
  log(`  Copia en ${target}`);

  const findings = await checkCopy(target, await privateWords(root));
  if (findings.length) {
    const e = new Error(`Encontré ${findings.length} ${findings.length === 1 ? 'cosa que no debe publicarse' : 'cosas que no deben publicarse'}:\n${findings.slice(0, 30).map((h) => `   - ${h.file}${h.line ? `:${h.line}` : ''}: ${h.what}`).join('\n')}\n  Arréglalas en el proyecto y vuelve a exportar a una carpeta nueva.`);
    e.findings = findings;
    throw e;
  }
  log('  Revisión: sin secretos, rutas personales ni nombres de tu equipo.');

  if (withTests) {
    const r = spawnSync(process.execPath, ['scripts/run-tests.mjs'], { cwd: target, encoding: 'utf8' });
    const summary = /# pass (\d+)[\s\S]*# fail (\d+)/.exec(r.stdout ?? '');
    if (r.status !== 0) throw new Error(`Las pruebas fallan en la copia:\n${(r.stdout ?? '').split('\n').filter((l) => /^not ok/.test(l)).join('\n')}`);
    log(`  Pruebas en la copia: ${summary?.[1] ?? '?'} pasan.`);
  }

  if (onto) {
    git('add', '-A');
    if (!git('status', '--porcelain').stdout.trim()) {
      log('  No hay cambios desde lo que publicaste.');
      return target;
    }
    const version = JSON.parse(await readFile(path.join(target, 'package.json'), 'utf8')).version;
    const changes = git('status', '--porcelain').stdout.trim().split('\n').length;
    const c = git('commit', '-q', '-m', message ?? `Agent Workspace ${version}`);
    if (c.status !== 0) throw new Error(`No se pudo hacer el commit: ${(c.stderr || c.stdout).trim().split('\n')[0]}`);
    log(`  Commit con ${changes} ${changes === 1 ? 'archivo cambiado' : 'archivos cambiados'}, a nombre de ${git('log', '-1', '--format=%an <%ae>').stdout.trim()}.`);
    return target;
  }

  if (withGit) {
    if (git('--version').status !== 0) log('  Git no está instalado: la copia quedó lista, sin commit.');
    else {
      git('init', '-b', 'main');
      // The public copy signs with the account it is published under, not with git's global identity
      // (which may be the work one): it is saved only in this copy.
      if (author) {
        git('config', 'user.name', author.name);
        git('config', 'user.email', author.email);
      }
      git('add', '-A');
      const version = JSON.parse(await readFile(path.join(target, 'package.json'), 'utf8')).version;
      const c = git('commit', '-m', `Agent Workspace ${version}`);
      const signature = git('log', '-1', '--format=%an <%ae>').stdout.trim();
      log(c.status === 0 ? `  Primer commit hecho en la rama main, a nombre de ${signature}.` : `  No se pudo hacer el commit (${(c.stderr || c.stdout).trim().split('\n')[0]}). Vuelve a exportar con --author "Tu Nombre <correo>".`);
      if (c.status === 0 && !author) log('  Ese nombre y correo quedan públicos en el historial. Si no son los de la cuenta donde publicas, exporta de nuevo con --author "Tu Nombre <correo>".');
    }
  }
  return target;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = normalizeArgs(process.argv.slice(2));
  const iAuthor = args.indexOf('--author');
  const iMessage = args.indexOf('--message');
  const values = new Set([iAuthor, iMessage].filter((i) => i >= 0).map((i) => i + 1));
  const target = args.find((a, i) => !a.startsWith('--') && !values.has(i));
  const onto = args.includes('--onto');
  if (!target) {
    console.log('\n  Uso: npm run export -- <carpeta nueva> [--author "Tu Nombre <correo>"]   (por ejemplo ~/agent-workspace-publico)');
    console.log('       npm run export -- <copia publicada> --onto [--message "Qué cambió"]   (versión nueva encima)');
    console.log('       (Los nombres de antes siguen valiendo: npm run exportar, --autor, --sobre, --mensaje.)\n');
    process.exit(1);
  }
  let author = null;
  try {
    author = iAuthor >= 0 ? readAuthor(args[iAuthor + 1]) : null;
  } catch (e) {
    console.error(`\n  ${e.message}\n`);
    process.exit(1);
  }
  console.log('');
  exportCopy(target, { withTests: !args.includes('--no-tests'), withGit: !args.includes('--no-git'), author, onto, message: iMessage >= 0 ? args[iMessage + 1] : null })
    .then((d) => {
      if (onto) {
        console.log(`\n  Listo. Revisa ${d} y súbelo: en GitHub Desktop, «Push origin» (con la cuenta donde publicaste), o en la terminal: cd ${d} && git push\n`);
        return;
      }
      console.log(`\n  Listo. Revisa ${d} y, cuando quieras publicarla, entra con la cuenta donde la publicas y:`);
      console.log(`   - Con GitHub Desktop: File → Add local repository → ${d} → Publish repository (desmarca «Keep this code private»).`);
      console.log(`   - Con la terminal: cd ${d} && gh repo create agent-workspace --public --source=. --remote=origin --push\n`);
    })
    .catch((e) => {
      console.error(`\n  No se exportó: ${e.message}\n`);
      process.exit(1);
    });
}
