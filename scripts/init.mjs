#!/usr/bin/env node
// npm run init: builds your team in team/team.json from a template.
//
//   npm run init                         questions in the terminal
//   npm run init -- --team software --project ~/code/app --name "My studio" --person Ana --yes
//   npm run init -- --engine codex       with another AI (claude-code, codex, gemini, antigravity or api)
//   npm run init -- --engine api --provider ollama --model llama3.2
//
// Never overwrites an existing team unless --again is given (and then it keeps a copy).
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { expandPath, normalizeConfig } from '../server/config.mjs';
import { TEMPLATES } from '../server/team.mjs';
import { enforceRequirements } from '../server/requirements.mjs';
import { PROVIDERS } from '../server/engines/api.mjs';
import { detectEngines, ENGINES, detectionText } from '../server/engines/catalog.mjs';
import { normalizeArgs } from '../server/compat.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = (id) => [...TEMPLATES[id].tools];
const GIT_READ = (filePath) => ['log', 'diff', 'status', 'show'].map((s) => `Bash(git -C ${filePath} ${s}:*)`);
const ASSISTANT = { id: 'assistant', name: 'Asistente', role: 'Tareas programadas sin IA', area: 'operations', type: 'automaton', description: 'Corre los recordatorios, revisiones de webs y comandos del catálogo. No usa IA.' };
const COORDINATOR_SEED = { id: 'coordination', name: 'Ana', role: 'Coordinadora', area: 'leadership', coordinator: true, delegates_to: '*', model: 'sonnet', description: 'Recibe las peticiones y las reparte con los menos pasos posibles.', instructions: 'Si basta una persona del equipo, encárgaselo directo. Reparte entre varias solo cuando haga falta, y al consolidar sé breve.' };

export const TYPES = {
  minimum: { name: 'Mínimo', description: 'Una coordinadora y un asistente que investiga y redacta. Para probar.' },
  content: { name: 'Contenido', description: 'Coordinadora, investigador, redactora y revisor. Para textos, resúmenes e investigación.' },
  software: { name: 'Software', description: 'Coordinadora, desarrolladora, revisor y probador que intenta romper tu proyecto. Necesita la carpeta del proyecto.' },
};

/** The team of each type, ready to write. */
export async function teamOf(type, { name = 'Mi oficina', person = '', project = null } = {}) {
  const base = JSON.parse(await readFile(path.join(ROOT, 'config', 'example-team.json'), 'utf8'));
  const c = { ...base, office: { ...base.office, name, person } };
  if (type === 'content') return c;
  if (type === 'minimum') {
    c.areas = base.areas;
    c.agents = [
      COORDINATOR_SEED,
      { id: 'helper', name: 'Bruno', role: 'Asistente', area: 'content', description: 'Investiga en la web y redacta lo que le pidan.', tools: P('web') },
      ASSISTANT,
    ];
    c.office.examples = ['Resume las notas de la reunión', 'Busca tres ideas para un post', 'Escribe un correo de seguimiento'];
    return c;
  }
  if (type === 'software') {
    if (!project) throw new Error('El equipo de software necesita la carpeta de tu proyecto (--proyecto).');
    const filePath = expandPath(project);
    const short = filePath.startsWith(os.homedir()) ? `~${filePath.slice(os.homedir().length)}` : filePath;
    c.allowed_roots = [short];
    c.areas = [
      { id: 'leadership', name: 'Coordinación', color: '#5B6CFF', type: 'leadership' },
      { id: 'development', name: 'Desarrollo', color: '#2BA36B', type: 'department' },
      { id: 'operations', name: 'Operaciones', color: '#7A869A', type: 'operations' },
    ];
    c.agents = [
      COORDINATOR_SEED,
      { id: 'development', name: 'Carla', role: 'Desarrolladora', area: 'development', folder: short, description: 'Hace cambios en el código del proyecto y explica qué tocó.', tools: [...P('write'), ...GIT_READ(filePath)], instructions: 'Antes de cambiar algo, lee el código cercano y sigue su estilo. No hagas commit ni push: deja los cambios en la carpeta y explica cada uno.' },
      { id: 'review', name: 'Diego', role: 'Revisor de código', area: 'development', folder: short, description: 'Revisa cambios y código: errores, riesgos y claridad. Solo lee.', tools: [...P('read'), ...GIT_READ(filePath)] },
      { id: 'tests', name: 'Elena', role: 'Probadora adversarial', area: 'development', folder: short, description: 'Intenta romper el proyecto: casos raros, entradas malas, permisos. Solo informa.', tools: [...P('read'), ...GIT_READ(filePath)], instructions: 'Busca dónde se rompe, dónde miente y dónde deja hacer lo que no debería. Cada hallazgo con cómo reproducirlo. No cambias archivos.' },
      ASSISTANT,
    ];
    c.office.examples = ['Revisa los cambios sin commit', 'Busca casos que rompan el login', 'Explica cómo está organizado el código'];
    c.commands = [{ id: 'changes', name: 'Cambios sin guardar', description: 'git status del proyecto.', command: ['git', 'status', '--short', '--branch'], folder: short, max_seconds: 30 }];
    return c;
  }
  throw new Error(`Tipo de equipo desconocido: ${type}. Usa ${Object.keys(TYPES).join(', ')}.`);
}

/** The team's engine block for the chosen AI. */
export function engineOf(base = {}, { engine = 'claude-code', provider = null, model = null } = {}) {
  if (!ENGINES[engine]) throw new Error(`IA desconocida: ${engine}. Usa ${Object.keys(ENGINES).join(', ')}.`);
  if (engine === 'claude-code') return { ...base, type: 'claude-code' };
  const { binary, permission_mode, max_turns, ...rest } = base;
  if (engine === 'api') {
    if (!PROVIDERS[provider]) throw new Error(`Con la API, elige el proveedor (--proveedor ${Object.keys(PROVIDERS).join('|')}).`);
    if (!model) throw new Error('Con la API, escribe el modelo (--modelo), por ejemplo llama3.2 en Ollama o gpt-5.1 en OpenAI.');
    return { type: 'api', provider, model, max_minutes: rest.max_minutes ?? 30 };
  }
  return { ...rest, type: engine, binary: ENGINES[engine].binary, ...(model ? { model } : {}) };
}

/** Validates and writes team/team.json. Returns the path written. */
export async function createTeam({ root = ROOT, type, name, person, project, again = false, engine = 'claude-code', provider = null, model = null }) {
  const target = path.join(root, 'team', 'team.json');
  const exists = await stat(target).then(() => true, () => false);
  if (exists && !again) throw new Error('Ya tienes un equipo en team/team.json. Cámbialo desde la oficina (Configuración → Equipo) o empieza de cero con «npm run init -- --de-nuevo».');
  if (project && !(await stat(expandPath(project)).then((s) => s.isDirectory(), () => false))) throw new Error(`No existe la carpeta ${project}.`);
  const team = await teamOf(type, { name, person, project });
  team.engine = engineOf(team.engine, { engine, provider, model });
  normalizeConfig(structuredClone(team), { projectRoot: root, relativeBase: path.dirname(target) });
  await mkdir(path.join(root, 'team', 'versions'), { recursive: true });
  if (exists) await copyFile(target, path.join(root, 'team', 'versions', `team-before-init-${Date.now()}.json`));
  await writeFile(target, `${JSON.stringify(team, null, 2)}\n`);
  return target;
}

// Which AI the office uses: the ones on this computer are listed and the first
// installed one is suggested. With --engine there is no question.
async function chooseEngine(args, ask) {
  const given = option(args, 'engine');
  if (given) return { engine: given, provider: option(args, 'provider') ?? null, model: option(args, 'model') ?? null };
  const list = await detectEngines();
  console.log('\n  IA en este computador (✓ instalada, · no está):');
  console.log(detectionText(list).join('\n'));
  const types = list.map((m) => m.type);
  const suggested = list.find((m) => m.installed && m.type !== 'api') ?? list.find((m) => m.installed) ?? list[0];
  console.log('\n  ¿Con cuál trabaja la oficina? (una para todos los agentes; la cambias luego en team/team.json)');
  list.forEach((m, i) => console.log(`   ${i + 1}. ${m.name}${m.installed ? '' : ' (no está instalada)'}`));
  const r = await ask(`Elige de 1 a ${list.length}`, String(types.indexOf(suggested.type) + 1));
  const engine = types[Number(r) - 1] ?? (ENGINES[r] ? r : suggested.type);
  const chosen = list.find((m) => m.type === engine);
  if (engine !== 'api') {
    if (!chosen.installed) console.log(`\n  ${chosen.name} no está instalado. Instálalo con: ${chosen.install}\n  ${chosen.signIn}`);
    return { engine };
  }
  const found = chosen.apis[0];
  const providers = Object.keys(PROVIDERS);
  const provider = option(args, 'provider') ?? (await ask(`Proveedor (${providers.join(', ')})`, found?.provider ?? 'ollama'));
  const model = option(args, 'model') ?? (await ask('Modelo', found?.provider === provider ? found.models[0] ?? '' : ''));
  const p = PROVIDERS[provider];
  if (p?.api_key_env && !process.env[p.api_key_env]) console.log(`\n  Antes de abrir la oficina, define la llave en tu terminal: export ${p.api_key_env}=…  (no la escribas en el archivo del equipo)`);
  return { engine, provider, model };
}

function option(args, name) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main(rawArgs = process.argv.slice(2)) {
  const args = normalizeArgs(rawArgs);
  const withoutQuestions = args.includes('--yes') || !process.stdin.isTTY;
  const rl = withoutQuestions ? null : createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (text, fallback = '') => (rl ? (await rl.question(`  ${text}${fallback ? ` [${fallback}]` : ''}: `)).trim() || fallback : fallback);
  try {
    console.log('\n  Armemos tu oficina. Enter acepta lo que va entre corchetes.\n');
    const name = option(args, 'name') ?? (await ask('Nombre de la oficina', 'Mi oficina'));
    const person = option(args, 'person') ?? (await ask('Tu nombre (así te llamarán los agentes)'));
    let type = option(args, 'team');
    if (!type) {
      console.log('\n  Tipos de equipo:');
      Object.entries(TYPES).forEach(([id, t], i) => console.log(`   ${i + 1}. ${t.name}: ${t.description}`));
      const r = await ask('Elige 1, 2 o 3', '2');
      type = Object.keys(TYPES)[Number(r) - 1] ?? (TYPES[r] ? r : 'content');
    }
    const project = type === 'software' ? (option(args, 'project') ?? (await ask('Carpeta de tu proyecto (por ejemplo ~/codigo/mi-app)'))) : null;
    const choice = await chooseEngine(args, ask);
    const filePath = await createTeam({ type, name, person, project, again: args.includes('--again'), ...choice });
    const info = ENGINES[choice.engine];
    console.log(`\n  Listo: ${path.relative(ROOT, filePath)} (equipo ${TYPES[type].name.toLowerCase()}, con ${info.name}).`);
    console.log('  Siguiente:');
    console.log(`   1. npm run doctor   revisa que ${choice.engine === 'api' ? 'la API responda' : `${info.name} esté instalado`} y las carpetas estén bien`);
    console.log('   2. npm start        abre la oficina con tus agentes');
    console.log('   Para practicar sin gastar uso: npm run simulado\n');
  } finally {
    rl?.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  enforceRequirements();
  main().catch((e) => {
    console.error(`\n  No se pudo crear el equipo: ${e.message}\n`);
    process.exit(1);
  });
}
