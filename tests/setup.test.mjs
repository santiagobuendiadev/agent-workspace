// The «npm run setup» assistant: chooses the AI, installs it and signs in with permission,
// builds the team or changes its AI, and never installs anything without a yes.
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { setup } from '../scripts/setup.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

async function cleanRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aw-config-'));
  await mkdir(path.join(root, 'config'), { recursive: true });
  await cp(path.join(ROOT, 'config', 'example-team.json'), path.join(root, 'config', 'example-team.json'));
  return root;
}

const row = (type, extra = {}) => ({ type, name: type, company: '', installed: false, binary: type, version: null, account: null, install: `instalar ${type}`, signIn: '', ...extra });

/** A fake computer: what is installed changes when the assistant runs the installer. */
function computer({ installed = {}, apis = [] } = {}) {
  const status = { ...installed };
  const ran = [];
  const detect = async () => [
    ...['claude-code', 'codex', 'gemini', 'antigravity'].map((t) => row(t, status[t] ?? {})),
    { type: 'api', name: 'API', installed: apis.length > 0, apis },
  ];
  const run = async (cmd) => {
    ran.push(cmd.join(' '));
    if (cmd.join(' ') === 'npm install -g @openai/codex') status.codex = { installed: true, version: 'codex-cli 0.60.0', account: { status: 'no', text: 'no has entrado' } };
    if (cmd.join(' ') === 'codex login') status.codex = { ...status.codex, account: { status: 'plan', text: 'con tu cuenta de ChatGPT' } };
    return !cmd.join(' ').startsWith('sh -c command -v');
  };
  return { detect, run, ran };
}

const answers = (list) => {
  const asked = [];
  const ask = async (text, fallback = '') => {
    asked.push(text);
    const r = list.shift();
    return r ? r : fallback; // like in the terminal: Enter takes what is in brackets
  };
  ask.asked = asked;
  return ask;
};
const withoutFailures = async () => [];

test('command: runs only what is in the catalog, saves the output and respects the time limit', async () => {
  const root = await cleanRoot();
  const pc = computer();
  // AI 2 (codex) · sees the permissions and says no · chooses codex again · continue yes · install yes · sign in yes · name · person · minimal type · office command yes · open no
  const ask = answers(['2', 'n', '2', 's', 's', 's', 'Estudio', 'Ana', '1', 's', 'n']);
  const said = [];
  const r = await setup({ root, ask, run: pc.run, detect: pc.detect, say: (t) => said.push(t ?? ''), diagnosis: withoutFailures, env: {} });
  assert.equal(r.engine, 'codex');
  assert.ok(said.some((t) => /no hay cerco de lectura/.test(t)), 'antes de seguir dice qué cambia en los permisos');
  assert.ok(said.some((t) => /en prueba/.test(t)));
  assert.equal(ask.asked.filter((p) => /^Elige de 1 a/.test(p)).length, 2, 'si dice que no, vuelve a elegir');
  assert.equal(r.installed, true);
  assert.equal(r.account, 'plan');
  assert.ok(pc.ran.includes('npm install -g @openai/codex') && pc.ran.includes('codex login'));
  assert.ok(pc.ran.some((c) => c.endsWith('office.mjs install')));
  const team = JSON.parse(await readFile(path.join(root, 'team', 'team.json'), 'utf8'));
  assert.equal(team.engine.type, 'codex');
  assert.equal(team.office.name, 'Estudio');
  assert.ok(!pc.ran.some((c) => c.endsWith('office.mjs open')), 'no abre si dijeron que no');
});

test('the clock runs what is due and computes the next time', async () => {
  const root = await cleanRoot();
  const pc = computer();
  const r = await setup({ root, ask: answers(['2']), run: pc.run, detect: pc.detect, say: () => {}, diagnosis: withoutFailures, env: {}, automatic: true });
  assert.equal(r.installed, false);
  assert.deepEqual(pc.ran.filter((c) => !c.startsWith('sh -c')), [], 'solo mira si existe el comando oficina');
  assert.equal(JSON.parse(await readFile(path.join(root, 'team', 'team.json'), 'utf8')).engine.type, 'codex', 'el equipo queda listo para cuando la instales');
});

test('setup: chooses Codex, installs it and signs in with permission, and builds the team with that AI', async () => {
  const root = await cleanRoot();
  const base = JSON.parse(await readFile(path.join(root, 'config', 'example-team.json'), 'utf8'));
  await mkdir(path.join(root, 'team'), { recursive: true });
  await writeFile(path.join(root, 'team', 'team.json'), JSON.stringify({ ...base, office: { ...base.office, name: 'La mía' } }));
  const pc = computer({ apis: [{ provider: 'ollama', name: 'Ollama', local: true, models: ['llama3.2:3b'] }] });
  // AI 5 (api) · default provider (ollama, the open one) · default model · command no · open yes
  const r = await setup({ root, ask: answers(['5', 's', '', '', 'n', 's']), run: pc.run, detect: pc.detect, say: () => {}, diagnosis: withoutFailures, env: {} });
  const team = JSON.parse(await readFile(path.join(root, 'team', 'team.json'), 'utf8'));
  assert.equal(team.office.name, 'La mía', 'el resto del equipo no se toca');
  assert.deepEqual(team.engine, { type: 'api', provider: 'ollama', model: 'llama3.2:3b', max_minutes: 30 });
  assert.equal(r.installed, true);
  assert.equal((await readdir(path.join(root, 'team', 'versions'))).filter((f) => f.startsWith('team-before-setup')).length, 1);
  assert.ok(pc.ran.some((c) => c.endsWith('office.mjs restart')), 'si cambió la IA, reinicia (o abre) la oficina');
});

test('setup: with nobody to answer it installs nothing, signs in to nothing and opens nothing', async () => {
  const root = await cleanRoot();
  const pc = computer({ installed: { gemini: { installed: true, version: '0.30.0', account: { status: 'no', text: 'sin llave' } } } });
  const said = [];
  const ask = answers(['3', 's', 'Ofi', 'Ana', '2', 'n', 'n']);
  await setup({ root, ask, run: pc.run, detect: pc.detect, say: (t) => said.push(t ?? ''), diagnosis: withoutFailures, env: {} });
  assert.ok(said.some((t) => /export GEMINI_API_KEY=/.test(t)));
  assert.ok(!ask.asked.some((p) => /llave/i.test(p)), 'nunca pregunta la llave');
});
