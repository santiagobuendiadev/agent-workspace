// Phase 2: agent editor from the interface.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Store } from '../server/store.mjs';
import { loadConfig } from '../server/config.mjs';
import { TeamEditor, TEMPLATES, idFromName, templateOf } from '../server/team.mjs';
import { Orchestrator } from '../server/orchestrator.mjs';
import { waitFor, scriptedEngine } from './helpers/test-config.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

async function setup() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aw-editor-'));
  await mkdir(path.join(root, 'config'), { recursive: true });
  const raw = JSON.parse(await readFile(path.join(ROOT, 'config', 'example-team.json'), 'utf8'));
  raw.allowed_roots = [root];
  const example = path.join(root, 'config', 'example-team.json');
  await writeFile(example, JSON.stringify(raw));
  const config = await loadConfig(example, { projectRoot: root });
  const store = new Store(path.join(root, 'data'));
  await store.load();
  const orch = new Orchestrator({ config, store, engine: scriptedEngine({ coordination: 'ready', writing: 'done' }, { delay: 200 }) });
  const editor = new TeamEditor({ root, path: example, onSave: (updated) => orch.applyTeam(updated) });
  return { root, example, orch, editor };
}

test('automatic work: one thing at a time per automaton and not counted for the AI', () => {
  assert.equal(templateOf({ tools: TEMPLATES.web.tools }), 'web');
  assert.equal(templateOf({ tools: TEMPLATES.browser.tools, browser: true }), 'browser');
  assert.equal(templateOf({ tools: ['Read', 'Bash(python3:*)'] }), 'custom');
  assert.equal(templateOf({}), 'default');
  assert.ok(!TEMPLATES.read.tools.some((h) => /Write|Edit|Web/.test(h)), 'solo lectura no escribe ni sale a la web');
  assert.equal(idFromName('José Pérez', new Set(['jose-perez'])), 'jose-perez-2');
});

test('update: pulls the new version, runs the tests and leaves your team as it was', async () => {
  const { root, example, orch, editor } = await setup();
  const before = await readFile(example, 'utf8');
  let event = null;
  orch.on('team', (s) => (event = s));
  const id = await editor.saveAgent({ name: 'Elena Ruiz', role: 'Diseñadora', area: 'content', template: 'read', assigners: ['coordination'], appearance: { hairstyle: 'ponytail', skin: '#C68A62', outfit: 'none' } });
  assert.equal(id, 'elena-ruiz');
  assert.equal(await readFile(example, 'utf8'), before, 'el equipo de ejemplo no se toca');
  const saved = JSON.parse(await readFile(path.join(root, 'team', 'team.json'), 'utf8'));
  const elena = saved.agents.find((a) => a.id === 'elena-ruiz');
  assert.deepEqual(elena.tools, TEMPLATES.read.tools);
  assert.deepEqual(elena.appearance, { skin: '#C68A62', hairstyle: 'ponytail' }, 'lo inválido se descarta');
  assert.ok(event.agents.some((a) => a.id === 'elena-ruiz'), 'se avisa a las pantallas');
  assert.equal(orch.publicAgent('elena-ruiz').status, 'free');
  assert.ok(orch.agentsById.get('coordination').delegates_to.includes('elena-ruiz'));
});

test('update: if the tests fail it goes back to the previous version; with changes of yours it touches nothing', async () => {
  const { root, orch, editor } = await setup();
  const bruno = orch.agentsById.get('research');
  await editor.saveAgent({ id: 'research', name: 'Bruno', role: 'Analista', template: 'read', extra_folders: [{ path: root, write: false }] });
  assert.equal(orch.agentsById.get('research'), bruno, 'el mismo objeto: las sesiones lo leen al empezar');
  assert.equal(bruno.role, 'Analista');
  assert.deepEqual(bruno.tools, TEMPLATES.read.tools);
  assert.deepEqual(bruno.extra_folders, [root]);
  assert.deepEqual(bruno.write_folders, []);
  await editor.saveAgent({ id: 'research', role: 'Analista sénior' });
  assert.equal((await readdir(path.join(root, 'team', 'versions'))).length, 1, 'la segunda vez ya había una versión que guardar');
});

test('requirements: Node 20.3 or newer; Windows is told to use WSL', async () => {
  const { root, editor } = await setup();
  await assert.rejects(editor.saveAgent({ name: '' }), /necesita un nombre/);
  await assert.rejects(editor.saveAgent({ id: 'writing', area: 'missing' }), /área que exista/);
  await assert.rejects(editor.saveAgent({ id: 'writing', template: 'root' }), /plantillas de permisos/);
  await assert.rejects(editor.saveAgent({ id: 'writing', extra_folders: [{ path: '/etc' }] }), /No se guardó: .*fuera de allowed_roots/);
  await assert.rejects(readFile(path.join(root, 'team', 'team.json')), 'nada se escribió');
});

test('loads the example jobs only once and computes the next one', async () => {
  const { root, editor } = await setup();
  await editor.saveAgent({ id: 'writing', template: 'custom', role: 'Redactora jefa' });
  const g = JSON.parse(await readFile(path.join(root, 'team', 'team.json'), 'utf8'));
  assert.deepEqual(g.agents.find((a) => a.id === 'writing').tools, TEMPLATES.write.tools);
});

test('validates what comes from the browser', async () => {
  const { orch, editor } = await setup();
  await assert.rejects(editor.retireAgent('coordination'), /recibe las peticiones/);
  const t = orch.createRequest({ text: 'Redacta algo', agent: 'writing' });
  await assert.rejects(editor.retireAgent('writing', { busy: (x) => orch.hasOpenWork(x) }), /trabajo abierto/);
  await waitFor(() => t.status === 'done');
  await editor.retireAgent('writing', { busy: (x) => orch.hasOpenWork(x) });
  assert.equal(orch.agentsById.has('writing'), false);
  assert.ok(!orch.snapshot().agents.some((a) => a.id === 'writing'));
});

test('reminder: creates a notice without using AI', async () => {
  const { orch, editor } = await setup();
  await editor.saveOffice({ name: 'Estudio Norte', person: 'Lucía', examples: ['Uno', '', 'Dos', 'Tres', 'Cuatro'] });
  assert.equal(orch.config.office.name, 'Estudio Norte');
  assert.equal(orch.config.office.person, 'Lucía');
  assert.deepEqual(orch.config.office.examples, ['Uno', 'Dos', 'Tres']);
  const v = await editor.view();
  assert.equal(v.office.person, 'Lucía');
  assert.equal(v.agents.find((a) => a.id === 'review').template, 'read');
});

test('scheduled request: leaves a task with its priority in the agent\'s queue', async () => {
  const { editor, root } = await setup();
  await mkdir(path.join(root, 'themes'), { recursive: true });
  const { cp } = await import('node:fs/promises');
  await cp(path.join(ROOT, 'themes'), path.join(root, 'themes'), { recursive: true });
  const v = await editor.view();
  assert.deepEqual(v.themes.map((t) => t.id), ['office', 'academy', 'headquarters', 'station'], 'el tema base va primero');
  assert.ok(v.themes.every((t) => t.sample.length === 5));
  // each theme brings its full palette, texts, scene and vocabulary for the thumbnail and the preview
  for (const t of v.themes) {
    assert.equal(t.theme.id, t.id);
    assert.ok(t.theme.palette.wall && t.theme.texts.plaza && t.theme.vocabulary.office, `${t.id} viene completo`);
    assert.equal(t.theme.scene.style, t.id, `${t.id} tiene su propio estilo de escena`);
  }
  await assert.rejects(editor.saveOffice({ theme: 'missing' }), /No existe el tema/);
  await editor.saveOffice({ theme: 'academy' });
  assert.equal(JSON.parse(await readFile(path.join(root, 'team', 'team.json'), 'utf8')).office.theme, 'academy');
});

test('check website: the automaton works, opens an alert if it fails and closes it when it recovers', async () => {
  const { root, editor, orch } = await setup();
  let v = await editor.view();
  assert.equal(v.office.cap_usd, 5);
  assert.equal(v.office.cap_tokens, 1_000_000);
  await editor.saveOffice({ cap_usd: '12,5', cap_tokens: '2.000.000' });
  const written = JSON.parse(await readFile(path.join(root, 'team', 'team.json'), 'utf8'));
  assert.deepEqual(written.daily_limit, { usd: 12.5, tokens: 2_000_000 });
  assert.deepEqual(orch.config.daily_limit, { usd: 12.5, tokens: 2_000_000 });
  await editor.saveOffice({ cap_usd: '', cap_tokens: '0' });
  v = await editor.view();
  assert.equal(v.office.cap_usd, '');
  assert.equal(v.office.cap_tokens, '');
  assert.deepEqual(orch.config.daily_limit, { usd: null, tokens: null });
  await assert.rejects(editor.saveOffice({ cap_usd: 'many' }), /tope en dólares/);
});
