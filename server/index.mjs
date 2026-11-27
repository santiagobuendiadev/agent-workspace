#!/usr/bin/env node
// Agent Workspace start.
//   node server/index.mjs              → agents with the team's AI (engine.type)
//   node server/index.mjs --simulated  → practice agents (no AI used)
//
// Optional variables: PORT, DATA_DIR (state folder), CONFIG (team
// file), SIM_SPEED (speed of the simulated mode). The 0.2 names
// (PUERTO, DATOS, SIM_VELOCIDAD…) still work.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Scheduler } from './scheduler.mjs';
import { Store } from './store.mjs';
import { loadConfig, findTeamFile, SOURCE_NAMES } from './config.mjs';
import { TeamEditor } from './team.mjs';
import { loadTheme } from './themes.mjs';
import { History } from './history.mjs';
import { createHttpServer } from './http.mjs';
import { createEngine, engineDisplayName } from './engines/catalog.mjs';
import { enforceRequirements } from './requirements.mjs';
import { createSimulatedEngine } from './engines/simulated.mjs';
import { Orchestrator } from './orchestrator.mjs';
import { RehearsalInbox } from './rehearsal-inbox.mjs';
import { canDelegate } from './prompts.mjs';
import { check, reportText } from './preflight.mjs';
import { fromLegacy } from './legacy.mjs';
import { normalizeArgs, withEnvAliases } from './compat.mjs';
import { describeMigration, migrateLegacy, officeRunning } from './migrate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The team's simulated-mode script (team/simulation.json), if any. */
async function readScript(filePath) {
  try {
    return fromLegacy(JSON.parse(await readFile(filePath, 'utf8')));
  } catch (e) {
    if (e.code !== 'ENOENT') console.log(`  [simulación] No se pudo leer ${filePath}: ${e.message}. Se usa el reparto general.`);
    return null;
  }
}

export async function accessToken(dir) {
  const file = path.join(dir, 'access.token');
  try {
    const t = (await readFile(file, 'utf8')).trim();
    if (/^[a-f0-9]{48}$/.test(t)) return { token: t, isNew: false };
  } catch {}
  const t = randomBytes(24).toString('hex');
  await writeFile(file, `${t}\n`, { mode: 0o600 });
  return { token: t, isNew: true };
}

/** Opens the link in the browser (only the first time and if someone is at the terminal). */
function openBrowser(link) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [link]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', link]] : ['xdg-open', [link]];
  try {
    spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {}
}

// What a 0.2 installation leaves behind: any of these means there is something to move.
const LEGACY_MARKS = ['equipo', 'datos', 'espacios', 'team/equipo.json', 'data/estado.json', 'data/historial', 'workspaces/entregas', 'workspaces/adjuntos', 'workspaces/ensayos', 'workspaces/colaborativas'];

/** First start after updating from 0.2: move folders and fields to the new names (never while another office runs here). */
async function migrateOnStart(env) {
  if (env.CONFIG || !LEGACY_MARKS.some((m) => existsSync(path.join(ROOT, m)))) return;
  let port = Number(env.PORT) || 0;
  if (!port) {
    try {
      const { path: file } = await findTeamFile(ROOT, env);
      port = (await loadConfig(file, { projectRoot: ROOT })).server.port;
    } catch {
      port = 4700;
    }
  }
  // Starting now would create empty data/ and workspaces/ folders next to the old ones.
  if (await officeRunning(ROOT, port)) throw new Error('Hay otra oficina abierta desde esta carpeta. Usa esa, o apágala con «oficina detener» y vuelve a abrirla: al arrancar, tus carpetas pasan a los nombres nuevos.');
  const report = await migrateLegacy({ root: ROOT, data: env.DATA_DIR ? path.resolve(env.DATA_DIR) : null });
  for (const line of describeMigration(report)) console.log(`  ${line}`);
}

export async function start({ args = process.argv.slice(2), env = process.env } = {}) {
  args = normalizeArgs(args);
  env = withEnvAliases(env);
  await migrateOnStart(env);
  const { path: configPath, source } = await findTeamFile(ROOT, env);
  // Without its own team, the office starts in practice mode: it uses no AI until you build your team (or ask for --real).
  const withoutTeam = source === 'example' && !args.includes('--real');
  const simulated = args.includes('--simulated') || env.ENGINE === 'simulated' || withoutTeam;
  const config = await loadConfig(configPath, { projectRoot: ROOT });
  config.team_file = configPath;
  // The theme decides how the office looks and talks; never permissions or process.
  config.theme = await loadTheme(path.join(ROOT, 'themes'), config.office.theme);
  const port = Number(env.PORT ?? config.server.port);
  const host = config.server.host;
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    throw new Error('Por seguridad, esta versión solo escucha en la máquina local (server.host = "127.0.0.1").');
  }

  const report = await check(config, { withEngine: !simulated || args.includes('--check'), withTools: args.includes('--check') && !simulated });
  if (args.includes('--check')) {
    console.log(`\n  Revisión de ${config.office.name}\n\n${reportText(report)}\n`);
    return { report };
  }

  const data = path.resolve(env.DATA_DIR ?? path.join(ROOT, 'data'));
  await mkdir(data, { recursive: true });
  if (config.workspace_root) await mkdir(config.workspace_root, { recursive: true });
  const store = new Store(data);
  await store.load();
  const { token, isNew: firstTime } = await accessToken(data);

  const engine = simulated
    ? createSimulatedEngine({ speed: Number(env.SIM_SPEED ?? 1), canDelegate, folderBase: config.workspace_root, agents: config.agents, script: await readScript(path.join(path.dirname(configPath), 'simulation.json')) })
    : createEngine(config.engine, { root: ROOT, data });
  const history = new History(data);
  await history.load();
  const orchestrator = new Orchestrator({ config, store, engine, history });
  orchestrator.recover();
  // Whatever has been closed longer than history.archive_days goes to the archive: at start and every 6 hours.
  const archiveOld = () => orchestrator.archiveOld().then((n) => n && console.log(`  [historial] ${n} ${n === 1 ? 'petición archivada' : 'peticiones archivadas'}.`)).catch((e) => console.error('[historial]', e.message));
  await archiveOld();
  // --clear-board: permanently deletes everything closed on the board (the tests), without archiving it.
  if (args.includes('--clear-board')) {
    const n = await orchestrator.deleteClosed();
    console.log(`  [tablero] Limpio: ${n} ${n === 1 ? 'petición borrada' : 'peticiones borradas'}. Los archivos de los agentes siguen en su lugar.`);
  }
  setInterval(archiveOld, 6 * 3600_000).unref();
  const scheduler = new Scheduler({ config, orchestrator, dir: data });
  await scheduler.load();
  scheduler.start();

  // Rehearsals that arrive as files in data/pending-rehearsals/ (always read-only).
  const inbox = new RehearsalInbox({ data, orchestrator, onNotice: (text) => console.log(`  [ensayos] ${text}`) });
  await inbox.start();

  // The agent editor writes to team/team.json and applies it live.
  const editor = new TeamEditor({ root: ROOT, path: configPath, onSave: async (updated) => {
    // Changing the theme is also applied live: the scene and the words change on every screen.
    updated.theme = updated.office.theme === config.theme?.id ? config.theme : await loadTheme(path.join(ROOT, 'themes'), updated.office.theme);
    for (const a of updated.agents) {
      const before = config.agents.find((x) => x.id === a.id);
      if (before && before.skill === a.skill) Object.assign(a, { skill_installed: before.skill_installed, skill_dir: before.skill_dir });
    }
    orchestrator.applyTeam(updated);
  } });
  const server = createHttpServer({ orchestrator, scheduler, editor, token, webRoot: path.join(ROOT, 'web'), port, name: config.office.name, watch: [path.join(ROOT, 'server'), configPath, path.join(ROOT, 'themes', config.office.theme)] });
  await new Promise((resolve, reject) => {
    server.once('error', (e) =>
      reject(e.code === 'EADDRINUSE' ? new Error(`El puerto ${port} ya está en uso. ¿La oficina ya está abierta en otra terminal? Si quieres otra, arráncala con PORT=${port + 1} npm start.`) : e),
    );
    server.listen(port, host, resolve);
  });

  const link = `http://127.0.0.1:${port}/?access=${token}`;
  console.log(`\n  ${config.office.name}${config.office.company ? ` · ${config.office.company}` : ''}`);
  console.log(`  Motor: ${simulated ? 'simulado (no usa IA)' : `${engineDisplayName(config.engine)}${config.engine.binary && config.engine.type !== 'api' ? ` (${config.engine.binary})` : ''}`}`);
  console.log(`  ${config.agents.length} agentes en ${config.areas.length} áreas, ${scheduler.jobs.size} tareas programadas`);
  console.log(`  Equipo: ${path.relative(ROOT, configPath)} (${SOURCE_NAMES[source] ?? source}) · Tema: ${config.theme.name}`);
  if (source === 'old-format') console.log('  Mueve config/agentes.json a team/team.json: así queda fuera de git y separado del código.');
  if (!simulated && report.notices.length) {
    console.log(`\n  Antes de trabajar con ${engineDisplayName(config.engine)} hay ${report.notices.length} ${report.notices.length === 1 ? 'aviso' : 'avisos'}:`);
    for (const a of report.notices.slice(0, 8)) console.log(`   - ${a}`);
    console.log('  Detalle completo: node server/index.mjs --check');
  }
  if (withoutTeam) {
    console.log('\n  Arrancó en modo simulado porque todavía no tienes equipo: los agentes de ejemplo no usan IA.');
    console.log('  Cuando quieras el tuyo: «npm run configurar» elige contigo la IA, la instala si falta y arma tu equipo.');
  }
  console.log(`\n  Abre la oficina: ${link}\n`);
  if (firstTime && process.stdout.isTTY && !env.NO_OPEN) openBrowser(link);

  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    console.log('\n  Cerrando la oficina…');
    server.closeEvents();
    server.close();
    inbox.stop();
    await scheduler.stop();
    await orchestrator.stop();
    process.exit(0);
  };
  process.on('SIGINT', close);
  process.on('SIGTERM', close);

  return { server, orchestrator, scheduler, link, token, close };
}

// The first time, with someone at the terminal: offer setup before opening.
async function offerSetup(rawArgs = process.argv.slice(2), rawEnv = process.env) {
  const args = normalizeArgs(rawArgs);
  const env = withEnvAliases(rawEnv);
  if (!process.stdin.isTTY || !process.stdout.isTTY || env.NO_OPEN || env.ENGINE === 'simulated') return;
  if (args.some((a) => ['--simulated', '--real', '--check'].includes(a))) return;
  const { source } = await findTeamFile(ROOT, env);
  if (source !== 'example') return;
  const { setup, terminalQuestions } = await import('../scripts/setup.mjs');
  const { ask, close } = terminalQuestions(false);
  try {
    console.log('\n  Hola. Todavía no tienes tu equipo de agentes.');
    console.log('   1. Configurarlo ahora: elijo contigo la IA, la instalo si falta y armo tu equipo (unos minutos)');
    console.log('   2. Ver primero la oficina de práctica, sin usar IA');
    if ((await ask('Elige 1 o 2', '1')).trim() !== '2') {
      console.log('');
      await setup({ ask, fromStart: true });
    }
  } finally {
    close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  enforceRequirements();
  offerSetup().then(() => start()).catch((err) => {
    console.error(`\n  No se pudo arrancar la oficina:\n  ${err.message}\n`);
    process.exit(1);
  });
}
