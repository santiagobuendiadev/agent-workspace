// Phase 3: guided start (init, doctor, link without access).
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../server/config.mjs';
import { createTeam, teamOf, TYPES } from '../scripts/init.mjs';
import { diagnose } from '../scripts/doctor.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

async function cleanRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aw-init-'));
  await mkdir(path.join(root, 'config'), { recursive: true });
  await cp(path.join(ROOT, 'config', 'example-team.json'), path.join(root, 'config', 'example-team.json'));
  await cp(path.join(ROOT, 'themes'), path.join(root, 'themes'), { recursive: true });
  return root;
}

test('init: each team type passes the start validation', async () => {
  const project = await mkdtemp(path.join(os.tmpdir(), 'aw-proyecto-'));
  for (const type of Object.keys(TYPES)) {
    const root = await cleanRoot();
    const filePath = await createTeam({ root, type, name: 'Estudio', person: 'Ana', project: type === 'software' ? project : null });
    const config = await loadConfig(filePath, { projectRoot: root });
    assert.equal(config.office.name, 'Estudio');
    assert.equal(config.office.person, 'Ana');
    assert.ok(config.agents.some((a) => a.coordinator), `${type} tiene quien reparta`);
    assert.ok(config.agents.every((a) => !(a.tools ?? []).some((h) => /^Bash\((python|node|git -C:)/.test(h) || h === 'Bash(git -C:*)')), `${type}: sin Bash amplio`);
  }
});

test('init: software works in your project and its reviewers only read', async () => {
  const project = await mkdtemp(path.join(os.tmpdir(), 'aw-proyecto-'));
  const e = await teamOf('software', { project });
  const reviewer = e.agents.find((a) => a.id === 'review');
  assert.ok(!reviewer.tools.includes('Write') && !reviewer.tools.includes('Edit'));
  assert.ok(reviewer.tools.every((h) => !h.startsWith('Bash(git -C') || h.startsWith(`Bash(git -C ${project} `)), 'git -C solo con la ruta del proyecto');
  await assert.rejects(teamOf('software', {}), /carpeta de tu proyecto/);
});

test('init: never overwrites an existing team, except with --again (and keeps a copy)', async () => {
  const root = await cleanRoot();
  await createTeam({ root, type: 'minimum', name: 'A' });
  await assert.rejects(createTeam({ root, type: 'content', name: 'B' }), /Ya tienes un equipo/);
  await createTeam({ root, type: 'content', name: 'B', again: true });
  assert.equal(JSON.parse(await readFile(path.join(root, 'team', 'team.json'), 'utf8')).office.name, 'B');
});

test('doctor: without a team it says it is the example one; with data in git not ignored, it fails', async () => {
  const root = await cleanRoot();
  let r = await diagnose({ root, env: {}, withClaude: false });
  assert.ok(r.some((x) => x.status === 'notice' && /equipo de ejemplo/.test(x.title)));
  assert.ok(r.some((x) => /no está en git/.test(x.title)));
  await mkdir(path.join(root, '.git'));
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n');
  r = await diagnose({ root, env: { ANTHROPIC_API_KEY: 'x' }, withClaude: false });
  assert.ok(r.some((x) => x.status === 'failure' && /subir tus datos/.test(x.title)));
  assert.ok(r.some((x) => /ANTHROPIC_API_KEY/.test(x.title)));
  r = await diagnose({ root, env: {}, version: '18.2.0', withClaude: false });
  assert.ok(r.some((x) => x.status === 'failure' && /Node 18/.test(x.title)));
});

test('init: the office\'s AI is chosen when the team is created (one for everyone)', async () => {
  const root = await cleanRoot();
  let filePath = await createTeam({ root, type: 'minimum', name: 'A', engine: 'codex' });
  let config = await loadConfig(filePath, { projectRoot: root });
  assert.equal(config.engine.type, 'codex');
  assert.equal(config.engine.binary, 'codex');
  filePath = await createTeam({ root, type: 'minimum', name: 'A', engine: 'api', provider: 'ollama', model: 'llama3.2', again: true });
  const written = JSON.parse(await readFile(filePath, 'utf8'));
  assert.deepEqual(written.engine, { type: 'api', provider: 'ollama', model: 'llama3.2', max_minutes: 30 });
  config = await loadConfig(filePath, { projectRoot: root });
  assert.equal(config.engine.type, 'api');
  await assert.rejects(createTeam({ root, type: 'minimum', engine: 'api', provider: 'openai', again: true }), /escribe el modelo/);
  await assert.rejects(createTeam({ root, type: 'minimum', engine: 'chatgpt', again: true }), /IA desconocida/);
});
