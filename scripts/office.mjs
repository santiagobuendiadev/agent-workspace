#!/usr/bin/env node
// office: one command to open, restart and shut down the office, from any folder.
// (Also installed as «oficina», with the Spanish subcommands: reiniciar, detener, estado…)
//
//   office              opens it (starts it in the background if needed) and opens the browser
//   office restart      restarts without cutting anyone off: waits for those working to finish
//   office stop         shuts it down (if someone is working, waits; with --now, shuts it down anyway)
//   office status       whether it is open and who is working
//   office log          the last lines the office wrote
//   office simulated    the practice office, without using AI
//   office setup        chooses the AI (installs it if missing) and builds or changes your team
//   office install      makes the «office» command available in any terminal
//   office update       pulls the new version, runs the tests (if they fail, goes back) and restarts
//   office uninstall    removes the «office» command (your team and your data are not touched)
import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, openSync, readFileSync } from 'node:fs';
import { appendFile, chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, findTeamFile } from '../server/config.mjs';
import { enforceRequirements } from '../server/requirements.mjs';
import { COMMAND_ALIASES, normalizeArgs, withEnvAliases } from '../server/compat.mjs';
import { fromLegacy } from '../server/legacy.mjs';
import { dataDir, dataFile, describeMigration, migrateLegacy } from '../server/migrate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV = withEnvAliases(process.env);
// The data folder is looked up each time: right after updating from 0.2 it is still
// datos/ (with an office running from it), and the first start moves it to data/.
const DATA = () => dataDir(ROOT, ENV);
const PID = () => dataFile(DATA(), 'office.pid');
const LOG = () => dataFile(DATA(), 'office.log');
// If this command put the office to rest to restart it, it resumes it when it is back (and only then).
const RESUME = () => dataFile(DATA(), 'office.resume');
// The command is installed under both names.
const COMMAND_NAMES = ['office', 'oficina'];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t = '') => console.log(t ? `  ${t}` : '');

async function port() {
  if (ENV.PORT) return Number(ENV.PORT);
  try {
    const { path: filePath } = await findTeamFile(ROOT, ENV);
    return (await loadConfig(filePath, { projectRoot: ROOT })).server.port;
  } catch {
    return 4700;
  }
}
const token = () => {
  try {
    return readFileSync(dataFile(DATA(), 'access.token'), 'utf8').trim();
  } catch {
    return null;
  }
};
const live = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** The office process: the one in the .pid file or, if you opened it by hand, the one listening on the port. */
function pidOf(p) {
  const saved = Number(existsSync(PID()) ? readFileSync(PID(), 'utf8') : NaN);
  if (saved && live(saved)) return saved;
  const r = spawnSync('lsof', ['-ti', `tcp:${p}`, '-sTCP:LISTEN'], { encoding: 'utf8' });
  const pid = Number((r.stdout ?? '').trim().split('\n')[0]);
  return pid || null;
}

// An office from 0.2 (still running while you update) answers on its old routes, with its old fields.
const LEGACY_ROUTES = { '/api/status': '/api/estado', '/api/orders': '/api/ordenes' };
const LEGACY_ORDERS = { rest: 'descansar', stop: 'detener', resume: 'reanudar' };
const LEGACY_SCOPES = { office: 'oficina', area: 'area', agent: 'agente' };
const toLegacyOrder = (b) => b && { orden: LEGACY_ORDERS[b.order] ?? b.order, alcance: LEGACY_SCOPES[b.scope] ?? b.scope, id: b.id ?? null };

async function api(p, filePath, { method = 'GET', body } = {}) {
  const t = token();
  if (!t) return null;
  const call = (route, payload) =>
    fetch(`http://127.0.0.1:${p}${route}`, {
      method,
      // Both cookie names: the current one and the one a 0.2 office expects.
      headers: { cookie: `aw_access=${t}; aw_acceso=${t}`, ...(payload ? { 'content-type': 'application/json', origin: `http://127.0.0.1:${p}` } : {}) },
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(3000),
    });
  try {
    const r = await call(filePath, body);
    if (r.status === 404 && LEGACY_ROUTES[filePath]) {
      const old = await call(LEGACY_ROUTES[filePath], toLegacyOrder(body));
      return old.ok ? fromLegacy(await old.json()) : null;
    }
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}
const open = async (p) => Boolean(await api(p, '/api/status'));
const working = (status) => (status?.tasks ?? []).filter((t) => t.status === 'in_progress').map((t) => `${(status.agents ?? []).find((a) => a.id === t.agent)?.name ?? t.agent} (${t.folio})`);
const link = (p) => `http://127.0.0.1:${p}/?access=${token()}`;

function openBrowser(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  try {
    spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {}
}

async function launch(p, { simulated = false } = {}) {
  // Updating from 0.2: the office is stopped at this point, so its folders can take the new names.
  if (!ENV.CONFIG) {
    const report = await migrateLegacy({ root: ROOT, data: ENV.DATA_DIR ? path.resolve(ENV.DATA_DIR) : null }).catch((e) => {
      say(`No se pudieron pasar tus carpetas a los nombres nuevos: ${e.message}`);
      return null;
    });
    for (const line of report ? describeMigration(report) : []) say(line);
  }
  await mkdir(DATA(), { recursive: true });
  await appendFile(LOG(), `\n--- ${new Date().toLocaleString('es')} · arranque${simulated ? ' simulado' : ''}\n`);
  const output = openSync(LOG(), 'a');
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.mjs'), ...(simulated ? ['--simulated'] : [])], { cwd: ROOT, detached: true, stdio: ['ignore', output, output], env: { ...ENV, NO_OPEN: '1' } });
  child.unref();
  await writeFile(PID(), String(child.pid));
  for (let i = 0; i < 60; i++) {
    await wait(500);
    if (await open(p)) {
      if (existsSync(RESUME())) {
        await api(p, '/api/orders', { method: 'POST', body: { order: 'resume', scope: 'office' } });
        await rm(RESUME(), { force: true });
      }
      return true;
    }
    if (!live(child.pid)) break;
  }
  await rm(PID(), { force: true });
  say('No arrancó. Lo último del registro:');
  console.log(last(15));
  say('Prueba «npm run doctor» para ver qué falta.');
  return false;
}

async function shutdown(p, { already = false } = {}) {
  const pid = pidOf(p);
  if (!pid) return true;
  if (!already && !(await waitFinish(p))) return false;
  process.kill(pid, 'SIGTERM');
  for (let i = 0; i < 40 && live(pid); i++) await wait(250);
  if (live(pid)) process.kill(pid, 'SIGKILL');
  await rm(PID(), { force: true });
  return true;
}

/** Asks the office not to start anything new and waits for those working to finish. */
async function waitFinish(p) {
  let status = await api(p, '/api/status');
  if (!working(status).length) return true;
  await api(p, '/api/orders', { method: 'POST', body: { order: 'rest', scope: 'office' } });
  await writeFile(RESUME(), String(Date.now()));
  say(`Trabajando: ${working(status).join(', ')}.`);
  say('Nadie empieza nada nuevo; espero a que terminen (Ctrl+C para dejarlo así).');
  while (working(status).length) {
    await wait(10000);
    status = await api(p, '/api/status');
    if (!status) return true;
  }
  say('Terminaron.');
  return true;
}

function last(n) {
  try {
    return readFileSync(LOG(), 'utf8').trimEnd().split('\n').slice(-n).join('\n');
  } catch {
    return '  (sin registro todavía)';
  }
}

/** Puts an «office» command in a folder on the PATH (or in ~/.local/bin, adding it to zsh's PATH). */
async function install() {
  const inPath = (process.env.PATH ?? '').split(path.delimiter);
  const candidates = [path.join(os.homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  const writable = (d) => {
    try {
      accessSync(d, constants.W_OK);
      return true;
    } catch {
      return false;
    }
  };
  let dir = candidates.find((d) => inPath.includes(d) && writable(d));
  let noticePath = null;
  if (!dir) {
    dir = candidates[0];
    await mkdir(dir, { recursive: true });
    const rc = path.join(os.homedir(), process.env.SHELL?.endsWith('bash') ? '.bashrc' : '.zshrc');
    const line = 'export PATH="$HOME/.local/bin:$PATH"  # comando oficina (Agent Workspace)';
    const current = await readFile(rc, 'utf8').catch(() => '');
    if (!current.includes('.local/bin')) await appendFile(rc, `\n${line}\n`);
    noticePath = rc;
  }
  const script = `#!/bin/sh\n# Agent Workspace: ${ROOT}\nNODE="$(command -v node || echo '${process.execPath}')"\nexec "$NODE" '${path.join(ROOT, 'scripts', 'office.mjs')}' "$@"\n`;
  for (const name of COMMAND_NAMES) {
    await writeFile(path.join(dir, name), script);
    await chmod(path.join(dir, name), 0o755);
  }
  say(`Listo: los comandos «office» y «oficina» (son el mismo) quedaron en ${dir}.`);
  if (noticePath) say(`Agregué ~/.local/bin al PATH en ${noticePath}: abre una terminal nueva para usarlo.`);
  say('Desde cualquier carpeta: «oficina» la abre, «oficina reiniciar» la reinicia sin cortar a nadie.');
}

/** Where the «office» and «oficina» commands of this copy are. */
function installedCommands(root = ROOT) {
  const found = [];
  for (const d of [path.join(os.homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']) {
    for (const name of COMMAND_NAMES) {
      const filePath = path.join(d, name);
      try {
        if (readFileSync(filePath, 'utf8').includes(`# Agent Workspace: ${root}`)) found.push(filePath);
      } catch {}
    }
  }
  return found;
}

async function uninstall() {
  const files = installedCommands();
  if (!files.length) {
    say('El comando «oficina» de esta copia no está instalado.');
    return 0;
  }
  if (await open(await port())) say('La oficina sigue abierta: apágala con «oficina detener» antes de borrar la carpeta.');
  for (const f of files) await rm(f);
  say(`Listo: quité ${files.length === 1 ? 'el comando' : 'los comandos'} ${files.join(', ')}.`);
  say(`Tu equipo y tus datos siguen en ${ROOT} (team/, data/ y workspaces/). Para borrar todo, borra esa carpeta; guarda antes lo que quieras conservar.`);
  return 0;
}

/**
 * Pulls the new version from the repository it was copied from: only if the code has no
 * changes of yours and it fast-forwards. Runs the tests; if they fail, goes back to the
 * previous version. Your team, your data and your workspaces are not in git and are not touched.
 */
export async function update({ root = ROOT, runTests = () => spawnSync(process.execPath, [path.join(root, 'scripts', 'run-tests.mjs')], { cwd: root, stdio: 'ignore' }).status === 0, onFinish = null, talk = say } = {}) {
  const git = (...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  if (!existsSync(path.join(root, '.git'))) {
    talk('Esta copia no está en git: descarga la versión nueva del repositorio y copia ahí tus carpetas team/, data/ y workspaces/.');
    return 1;
  }
  if (git('--version').status !== 0) {
    talk('No encontré git. Instálalo (en Mac: xcode-select --install) y vuelve a intentarlo.');
    return 1;
  }
  if (!git('remote').stdout.trim()) {
    talk('Este repositorio no tiene de dónde actualizarse (no tiene remoto).');
    return 1;
  }
  const changes = git('status', '--porcelain', '--untracked-files=no').stdout.trim();
  if (changes) {
    talk('Hay cambios tuyos en el código de la oficina; no actualizo para no pisarlos:');
    for (const l of changes.split('\n').slice(0, 8)) talk(`  ${l.trim()}`);
    talk('Guárdalos con «git stash» (o descártalos) y vuelve a correr «oficina actualizar».');
    return 1;
  }
  const before = git('rev-parse', 'HEAD').stdout.trim();
  talk('Buscando la versión nueva…');
  const pull = git('pull', '--ff-only', '--quiet');
  if (pull.status !== 0) {
    talk(`No se pudo bajar: ${(pull.stderr || pull.stdout).trim().split('\n').slice(-2).join(' ')}`);
    return 1;
  }
  const after = git('rev-parse', 'HEAD').stdout.trim();
  if (after === before) {
    talk('Ya tienes la última versión.');
    return 0;
  }
  const news = git('log', '--format=%s', `${before}..${after}`).stdout.trim().split('\n').filter(Boolean);
  talk(`Llegaron ${news.length} ${news.length === 1 ? 'cambio' : 'cambios'}:`);
  for (const n of news.slice(0, 10)) talk(`  - ${n}`);
  talk('Corriendo las pruebas con la versión nueva…');
  if (!runTests()) {
    git('reset', '--hard', '--quiet', before);
    talk('Las pruebas fallaron con la versión nueva: volví a la que tenías. Tu oficina sigue igual. Avisa del error en el repositorio.');
    return 1;
  }
  let version = '';
  try {
    version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  } catch {}
  talk(`Actualizada${version ? ` a la versión ${version}` : ''}. Lo nuevo está en CHANGELOG.md.`);
  return onFinish ? onFinish() : 0;
}

async function main([given = 'open', ...rawRest]) {
  // Spanish names keep working: «oficina reiniciar» is «office restart».
  const order = COMMAND_ALIASES[given] ?? given;
  const rest = normalizeArgs(rawRest);
  const p = await port();
  const already = rest.includes('--now');
  say();
  switch (order) {
    case 'open':
    case 'simulated': {
      if (await open(p)) say('La oficina ya está abierta.');
      else {
        say(order === 'simulated' ? 'Abriendo la oficina de práctica…' : 'Abriendo la oficina…');
        if (!(await launch(p, { simulated: order === 'simulated' }))) return 1;
      }
      say(`Enlace: ${link(p)}`);
      openBrowser(link(p));
      if (order === 'open' && (await findTeamFile(ROOT, ENV).catch(() => ({}))).source === 'example') say('Es la oficina de práctica: para la tuya, corre «oficina configurar».');
      break;
    }
    case 'setup': {
      const { setup, terminalQuestions } = await import('./setup.mjs');
      const automatic = !process.stdin.isTTY;
      const { ask, close } = terminalQuestions(automatic);
      try {
        await setup({ ask, automatic });
      } finally {
        close();
      }
      break;
    }
    case 'restart': {
      if (!(await open(p))) say('No estaba abierta; la abro.');
      else {
        say('Reiniciando…');
        if (!(await shutdown(p, { already }))) return 1;
      }
      if (!(await launch(p))) return 1;
      say(`Lista, con los últimos cambios. Recarga la página o abre: ${link(p)}`);
      break;
    }
    case 'stop':
    case 'shutdown': {
      if (!(await open(p)) && !pidOf(p)) {
        say('No estaba abierta.');
        break;
      }
      if (!(await shutdown(p, { already }))) return 1;
      say('La oficina quedó apagada. Lo que estaba en la fila sigue ahí para la próxima vez.');
      break;
    }
    case 'status': {
      const e = await api(p, '/api/status');
      if (!e) {
        say('Apagada. Ábrela con «oficina».');
        break;
      }
      const t = working(e);
      say(`Abierta en ${link(p)}`);
      say(t.length ? `Trabajando: ${t.join(', ')}.` : 'Nadie trabaja ahora.');
      if (e.restart) say('Hay cambios sin aplicar: «oficina reiniciar».');
      break;
    }
    case 'log':
      console.log(last(40));
      break;
    case 'link':
      say(token() ? link(p) : 'Todavía no hay enlace: abre la oficina una vez con «oficina».');
      break;
    case 'install':
      await install();
      break;
    case 'uninstall':
      return uninstall();
    case 'update': {
      const r = await update({
        onFinish: async () => {
          if (!(await open(p))) {
            say('Ábrela con «oficina».');
            return 0;
          }
          say('Reiniciando para usar la versión nueva (espera a que terminen los que trabajan)…');
          if (!(await shutdown(p, { already }))) return 1;
          if (!(await launch(p))) return 1;
          say(`Lista. Recarga la página o abre: ${link(p)}`);
          return 0;
        },
      });
      if (r) return r;
      break;
    }
    default:
      say('Uso: office [open | setup | restart | stop | status | log | link | simulated | update | install | uninstall]');
      say('     En español también: oficina [abrir | configurar | reiniciar | detener | estado | registro | enlace | simulado | actualizar | instalar | desinstalar]');
      say('     restart y stop esperan a que terminen los agentes; con --now (o --ya) no esperan.');
      return 1;
  }
  say();
  return 0;
}

/** Runs a subcommand; scripts/oficina.mjs (the 0.2 name) calls this too. */
export const run = main;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  enforceRequirements();
  main(process.argv.slice(2)).then((c) => (process.exitCode = c), (e) => {
    console.error(`\n  ${e.message}\n`);
    process.exitCode = 1;
  });
}
