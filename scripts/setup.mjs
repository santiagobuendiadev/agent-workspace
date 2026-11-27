#!/usr/bin/env node
// npm run setup: gets the office ready in one step, asking as little as possible.
//
//   1. Finds which AI is on this computer and lets you choose one for the office.
//   2. If it is not installed, installs it (with your permission, showing the command).
//   3. If you have not signed in with your account, opens its sign-in.
//   4. Builds your team (or, if you already have one, only changes its AI, with a copy).
//   5. Puts the «office» command in your terminal, checks everything and opens the office.
//
// Never asks for or stores keys: if an AI needs one, it says where to get it and how
// to define it in your terminal. Everything it installs or opens, it asks first.
import { spawn } from 'node:child_process';
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { PROVIDERS } from '../server/engines/api.mjs';
import { detectEngines, ENGINES, detectionText } from '../server/engines/catalog.mjs';
import { enforceRequirements } from '../server/requirements.mjs';
import { diagnose } from './doctor.mjs';
import { createTeam, engineOf, TYPES } from './init.mjs';
import { normalizeArgs } from '../server/compat.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODEL_LOCAL = 'llama3.2';

/** Runs a command in view (install, sign in): the person sees and answers whatever it asks. */
export function runVisible([binary, ...args], { env = process.env } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(binary, args, { stdio: 'inherit', env });
    } catch {
      return resolve(false);
    }
    // Ctrl+C closes the program that was opened (agy, for example), not this assistant.
    const ignore = () => {};
    process.on('SIGINT', ignore);
    const end = (ok) => {
      process.off('SIGINT', ignore);
      resolve(ok);
    };
    child.on('error', () => end(false));
    child.on('close', (code, abortSignal) => end(code === 0 || abortSignal === 'SIGINT'));
  });
}

const exists = (r) => stat(r).then(() => true, () => false);
const commandText = (cmd) => (cmd[0] === 'bash' && cmd[1] === '-c' ? cmd[2] : cmd.join(' '));

/**
 * The assistant. Everything that touches the outside world comes in as a function, so it can be tested:
 * ask(text, fallback), run(command), detect(), say(line).
 */
export async function setup({ root = ROOT, ask, run = runVisible, detect = detectEngines, say = (t = '') => console.log(t ? `  ${t}` : ''), env = process.env, diagnosis = diagnose, fromStart = false, automatic = false } = {}) {
  // With no one to answer (--yes or no terminal) nothing is installed or opened: it only says how.
  const confirm = async (text, fallback = true) => {
    if (automatic) {
      say(`${text} → no, sin preguntar no instalo ni abro nada.`);
      return false;
    }
    const r = (await ask(`${text} (${fallback ? 'S/n' : 's/N'})`, '')).trim().toLowerCase();
    return r === '' ? fallback : /^(s|si|sí|y|yes)$/.test(r);
  };
  const teamPath = path.join(root, 'team', 'team.json');
  const currentTeam = (await exists(teamPath)) ? JSON.parse(await readFile(teamPath, 'utf8')) : null;
  const result = { engine: null, installed: false, account: null, team: null, changes: [] };

  // 1. Which AI there is and which one to use.
  say('Paso 1 de 4 · La IA de tu oficina');
  say('Busco qué IA tienes en este computador…');
  let list = await detect({ env });
  say();
  for (const l of detectionText(list, currentTeam?.engine?.type ?? null)) say(l.trim());
  const types = list.map((m) => m.type);
  const suggested = currentTeam?.engine?.type ?? (list.find((m) => m.installed && m.type !== 'api') ?? list.find((m) => m.installed))?.type ?? 'claude-code';
  say();
  say('¿Con cuál trabaja la oficina? Una para todos los agentes; la cambias cuando quieras corriendo esto otra vez.');
  list.forEach((m, i) => say(`  ${i + 1}. ${m.name}${m.type === 'claude-code' ? ' (la que más permite y mejor cuida los permisos)' : ' [en prueba]'}${m.installed ? '' : m.type === 'api' ? ' · Ollama, LM Studio o un servicio con llave' : ' · hay que instalarla'}`));
  // Before going on with another AI, it says what changes in the permissions and that it is in trial.
  let type = suggested;
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = (await ask(`Elige de 1 a ${list.length}`, String(types.indexOf(suggested) + 1))).trim();
    type = types[Number(r) - 1] ?? (ENGINES[r] ? r : suggested);
    const chosen = ENGINES[type];
    if (!chosen.permissions) break;
    say();
    say(`Antes de seguir con ${chosen.name}:`);
    say(`- ${chosen.permissions}`);
    if (chosen.experimental) say('- Está en prueba en esta oficina: haz un ensayo antes de encargarle trabajo real.');
    if (automatic || (await confirm(`¿Sigues con ${chosen.name}?`))) break;
    say('Elige otra:');
  }
  const info = ENGINES[type];
  result.engine = type;
  const row = () => list.find((m) => m.type === type);
  let choice = { engine: type };

  // 2 and 3. Install it and sign in.
  say();
  say(`Paso 2 de 4 · ${info.name}: instalar y entrar`);
  if (type === 'api') {
    choice = await prepareApi({ list, ask, confirm, run, say, env, detect });
    result.installed = Boolean(choice.ready);
    delete choice.ready;
  } else {
    if (!row().installed && info.installCommand) {
      say(`${info.name} no está instalada. Para instalarla se corre:`);
      say(`  ${commandText(info.installCommand)}`);
      if (await confirm('¿La instalo ahora?')) {
        const ok = await run(info.installCommand, { env: env });
        list = await detect({ env });
        if (!ok || !row().installed) {
          say(`No quedó instalada.${info.alternative ? ` Prueba con «${info.alternative}»` : ' Prueba a mano'} o mira ${info.site}.`);
          if (ok) say('Si se instaló pero no la encuentro, abre una terminal nueva y corre esto otra vez.');
        }
      }
    }
    result.installed = Boolean(row().installed);
    if (result.installed) {
      say(`✓ ${info.name} ${row().version}`);
      let account = row().account;
      if (info.key && account?.status === 'no') {
        say(`Necesita una llave: sácala en ${info.key.where} y agrégala a tu terminal (por ejemplo al final de ~/.zshrc):`);
        say(`  export ${info.key.variable}=tu-llave`);
        say('La oficina no guarda llaves: la lee de tu terminal al trabajar.');
      } else if (info.signInCommand && account?.status !== 'plan' && account?.status !== 'api') {
        say(account?.status === 'no' ? 'Todavía no has entrado con tu cuenta.' : 'No sé si ya entraste con tu cuenta.');
        if (await confirm(`¿Abro el inicio de sesión de ${info.name}? (${commandText(info.signInCommand)})`, account?.status === 'no')) {
          if (info.signInNote) say(info.signInNote);
          await run(info.signInCommand, { env: env });
          list = await detect({ env });
          account = row().account;
        }
      }
      result.account = account?.status ?? null;
      if (account) say(`Cuenta: ${account.text}.`);
    }
  }

  // 4. The team: a new one, or the usual one with another AI.
  say();
  say('Paso 3 de 4 · Tu equipo');
  if (!currentTeam) {
    const name = await ask('Nombre de la oficina', 'Mi oficina');
    const person = await ask('Tu nombre (así te llamarán los agentes)', os.userInfo().username);
    say('Tipos de equipo:');
    Object.values(TYPES).forEach((t, i) => say(`  ${i + 1}. ${t.name}: ${t.description}`));
    const rt = await ask('Elige 1, 2 o 3', '2');
    const teamType = Object.keys(TYPES)[Number(rt) - 1] ?? (TYPES[rt] ? rt : 'content');
    const project = teamType === 'software' ? await ask('Carpeta de tu proyecto (por ejemplo ~/codigo/mi-app)') : null;
    result.team = await createTeam({ root, type: teamType, name, person, project, ...choice });
    say(`✓ Equipo ${TYPES[teamType].name.toLowerCase()} en ${path.relative(root, result.team)}. Lo editas en la oficina, en Configuración → Equipo.`);
  } else {
    const updated = engineOf(currentTeam.engine ?? {}, choice);
    const key = (m = {}) => [m.type ?? 'claude-code', m.provider ?? '', m.type === 'api' ? m.model ?? '' : ''].join('|');
    if (key(currentTeam.engine) !== key(updated)) {
      await mkdir(path.join(root, 'team', 'versions'), { recursive: true });
      await copyFile(teamPath, path.join(root, 'team', 'versions', `team-before-setup-${Date.now()}.json`));
      await writeFile(teamPath, `${JSON.stringify({ ...currentTeam, engine: updated }, null, 2)}\n`);
      result.changes.push('engine');
      say(`✓ Tu equipo sigue igual; ahora trabaja con ${info.name} (copia del anterior en team/versions/).`);
    } else say('✓ Ya tienes equipo; no lo toco.');
    result.team = teamPath;
  }

  // 5. The «office» command, the check and opening it.
  say();
  say('Paso 4 de 4 · Revisar y abrir');
  const installed = await run(['sh', '-c', 'command -v oficina >/dev/null 2>&1'], { env: env });
  if (!installed && (await confirm('¿Dejo el comando «oficina» en tu terminal, para abrirla desde cualquier carpeta?'))) {
    await run([process.execPath, path.join(root, 'scripts', 'office.mjs'), 'install'], { env: env });
  }
  const review = await diagnosis({ root, env });
  const failures = review.filter((x) => x.status === 'failure');
  if (failures.length) {
    say(`Queda ${failures.length === 1 ? 'una cosa' : `${failures.length} cosas`} por arreglar:`);
    for (const f of failures) say(`  ✗ ${f.title}${f.detail ? `: ${f.detail}` : ''}`);
    say('La oficina abre igual; los agentes trabajan cuando esté resuelto. Revisa de nuevo con «npm run doctor».');
  } else say('✓ Todo listo.');
  result.failures = failures.length;
  // If the AI changed and the office was already open, it has to restart; «restart» waits
  // for those working to finish and, if it was not open, opens it.
  if (!fromStart) {
    const order = result.changes.length ? 'restart' : 'open';
    if (await confirm(order === 'restart' ? '¿Abro la oficina ahora? Si ya estaba abierta, la reinicio para usar la nueva IA, cuando terminen los que trabajan' : '¿Abro la oficina ahora?')) {
      await run([process.execPath, path.join(root, 'scripts', 'office.mjs'), order], { env: env });
      result.open = order;
    }
  }
  return result;
}

// An API: a model on this computer (Ollama, LM Studio) or a service with a key.
async function prepareApi({ list, ask, confirm, run, say, env, detect }) {
  const api = list.find((m) => m.type === 'api');
  const ids = Object.keys(PROVIDERS);
  const found = api.apis.find((a) => a.local && a.models.length) ?? api.apis[0];
  say('Proveedores:');
  ids.forEach((id, i) => say(`  ${i + 1}. ${PROVIDERS[id].name}${PROVIDERS[id].local ? ' (en este computador, gratis)' : ` (llave en ${PROVIDERS[id].api_key_env})`}`));
  const rp = (await ask(`Elige de 1 a ${ids.length}`, String(ids.indexOf(found?.provider ?? 'ollama') + 1))).trim();
  const provider = ids[Number(rp) - 1] ?? (PROVIDERS[rp] ? rp : 'ollama');
  const p = PROVIDERS[provider];
  const open = api.apis.find((a) => a.provider === provider);
  let models = open?.models ?? [];
  let ready = false;
  if (p.local && !open) {
    say(`${p.name} no responde en este computador.`);
    say(provider === 'ollama' ? 'Instálalo desde https://ollama.com y ábrelo; luego corre esto otra vez.' : 'Instálalo desde https://lmstudio.ai, carga un modelo y abre su servidor local; luego corre esto otra vez.');
  } else if (provider === 'ollama' && !models.length) {
    say(`Ollama está abierto pero no tiene modelos. Para bajar uno se corre: ollama pull ${MODEL_LOCAL}`);
    if (await confirm(`¿Bajo ${MODEL_LOCAL} ahora? (unos 2 GB)`)) {
      await run(['ollama', 'pull', MODEL_LOCAL], { env: env });
      models = (await detect({ env })).find((m) => m.type === 'api').apis.find((a) => a.provider === 'ollama')?.models ?? [];
    }
  } else if (!p.local && !env[p.api_key_env]) {
    say(`Necesita tu llave de ${p.name}. Agrégala a tu terminal (por ejemplo al final de ~/.zshrc) y abre una terminal nueva:`);
    say(`  export ${p.api_key_env}=tu-llave`);
    say('La oficina no guarda llaves: la lee de tu terminal al trabajar.');
  }
  if (models.length) say(`Modelos disponibles: ${models.slice(0, 6).join(', ')}`);
  const model = (await ask('Modelo', models[0] ?? (provider === 'ollama' ? MODEL_LOCAL : ''))).trim();
  ready = Boolean(model) && (p.local ? models.includes(model) || models.some((m) => m.startsWith(`${model}:`)) : Boolean(env[p.api_key_env]));
  return { engine: 'api', provider, model: model || MODEL_LOCAL, ready };
}

/** Questions in the terminal; without a terminal (or with --yes), each question takes what is in brackets. */
export function terminalQuestions(automatic = !process.stdin.isTTY) {
  const rl = automatic ? null : createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (text, fallback = '') => (rl ? (await rl.question(`  ${text}${fallback ? ` [${fallback}]` : ''}: `)).trim() || fallback : fallback);
  return { ask, close: () => rl?.close() };
}

async function main(rawArgs = process.argv.slice(2)) {
  const args = normalizeArgs(rawArgs);
  const automatic = args.includes('--yes') || !process.stdin.isTTY;
  const { ask, close } = terminalQuestions(automatic);
  console.log('\n  Configuremos tu oficina. Enter acepta lo que va entre corchetes.\n');
  try {
    await setup({ ask, automatic });
    console.log('');
  } finally {
    close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  enforceRequirements();
  main().catch((e) => {
    console.error(`\n  No se pudo terminar la configuración: ${e.message}\n`);
    process.exit(1);
  });
}
