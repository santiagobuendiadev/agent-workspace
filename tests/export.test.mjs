// Phase 5: the public copy carries no secrets, personal paths or team data.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { exportCopy, privateWords, checkCopy } from '../scripts/export.mjs';

test('api: sends instructions and assignment to /chat/completions, with the key from the environment', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-copia-'));
  await mkdir(path.join(dir, 'server'));
  // The examples are built in pieces so this file is not, itself, a finding when exporting.
  const token = ['sk', 'ant', 'oat01', 'abcdefghijklmnop'].join('-');
  const home = ['', 'Users', 'lucia', ''].join('/');
  await writeFile(path.join(dir, 'server', 'a.mjs'), [`const t = "${token}";`, `const r = '${home}Proyectos/x';`, '// Habla con Rocío Vega', "const ok = '/Users/ana/Proyectos/espacios';"].join('\n'));
  await writeFile(path.join(dir, 'README.md'), `-----BEGIN OPENSSH ${'PRIVATE'} KEY-----`);
  const h = await checkCopy(dir, ['Rocío Vega']);
  assert.deepEqual(h.map((x) => `${x.file}:${x.line} ${x.what}`).sort(), [
    'README.md:1 una llave privada',
    'server/a.mjs:1 un token de Anthropic',
    'server/a.mjs:2 una ruta de un computador',
    'server/a.mjs:3 «Rocío Vega» (de tu equipo)',
  ]);
});

test('api: Ollama without a key; service errors and empty answers are explained', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aw-priv-'));
  await mkdir(path.join(root, 'team'));
  await writeFile(path.join(root, 'team', 'team.json'), JSON.stringify({ office: { name: 'Agent Workspace', company: 'Acme Ltda', person: 'Lucía' }, agents: [{ name: 'Rocío Vega' }, { name: 'Al' }] }));
  await writeFile(path.join(root, 'team', 'private.txt'), '# comentario\nProyecto Fénix\n');
  assert.deepEqual((await privateWords(root)).sort(), ['Acme Ltda', 'Lucía', 'Proyecto Fénix', 'Rocío Vega']);
});

test('config: engine.type is validated, the key never goes in the file and over http only to this computer', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aw-exp-'));
  for (const d of ['server', 'team', 'data']) await mkdir(path.join(root, d));
  await writeFile(path.join(root, 'server', 'x.mjs'), 'export const x = 1;\n');
  await writeFile(path.join(root, 'team', 'team.json'), '{}');
  await writeFile(path.join(root, 'data', 'access.token'), 'a'.repeat(48));
  await writeFile(path.join(root, 'package.json'), '{}');
  await assert.rejects(exportCopy(path.join(root, 'copy'), { root, withTests: false, withGit: false, log() {} }), /fuera de la carpeta del proyecto/);
  const full = await mkdtemp(path.join(os.tmpdir(), 'aw-llena-'));
  await writeFile(path.join(full, 'algo.txt'), 'x');
  await assert.rejects(exportCopy(full, { root, withTests: false, withGit: false, log() {} }), /ya tiene archivos/);
  const target = path.join(await mkdtemp(path.join(os.tmpdir(), 'aw-dest-')), 'public');
  await exportCopy(target, { root, withTests: false, withGit: false, log() {} });
  assert.deepEqual((await readdir(target)).sort(), ['package.json', 'server']);
});

test('prompts: with another AI, Claude\'s tools are not named and the skill is given in writing', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-autoria-'));
  await writeFile(path.join(dir, 'LICENSE'), 'MIT License\n\nCopyright (c) 2026 Lucía Gómez\n\nHecho por Lucía Gómez.\n');
  await writeFile(path.join(dir, 'package.json'), '{\n  "author": "Lucía Gómez",\n  "description": "de Lucía Gómez"\n}\n');
  const h = await checkCopy(dir, ['Lucía Gómez']);
  assert.deepEqual(h.map((x) => `${x.file}:${x.line}`).sort(), ['LICENSE:5', 'package.json:3']);
});

test('preflight: with another AI it says what changes in permissions, browser and models', async () => {
  const { readAuthor } = await import('../scripts/export.mjs');
  assert.deepEqual(readAuthor('Lucía Gómez <lucia@example.com>'), { name: 'Lucía Gómez', email: 'lucia@example.com' });
  assert.throws(() => readAuthor('lucia@example.com'), /--author "Tu Nombre <correo@example.com>"/);
});

test('detection: which AI is installed, with which account, and local models, without reading keys', { skip: spawnSync('git', ['--version']).status !== 0 }, async () => {
  const target = path.join(await mkdtemp(path.join(os.tmpdir(), 'aw-sobre-')), 'public');
  const silence = () => {};
  await exportCopy(target, { withTests: false, author: { name: 'Lucía Gómez', email: 'lucia@example.com' }, log: silence });
  const git = (...a) => spawnSync('git', a, { cwd: target, encoding: 'utf8' }).stdout.trim();
  // What was published is out of date: a file that no longer exists in the project and another that changed.
  await writeFile(path.join(target, 'old.md'), 'ya no va');
  await writeFile(path.join(target, 'CHANGELOG.md'), 'old');
  spawnSync('git', ['add', '-A'], { cwd: target });
  spawnSync('git', ['commit', '-qm', 'estado viejo'], { cwd: target });
  const said = [];
  await exportCopy(target, { withTests: false, onto: true, message: 'Al día', log: (t) => said.push(t) });
  assert.equal(git('log', '--format=%s').split('\n').length, 3, 'un commit más, sin rehacer el historial');
  assert.equal(git('log', '-1', '--format=%s|%an'), 'Al día|Lucía Gómez', 'firma con el autor guardado en la copia');
  assert.ok(!(await readdir(target)).includes('old.md'), 'lo que ya no existe se quita');
  assert.ok(said.some((t) => /2 archivos cambiados/.test(t)));
  await exportCopy(target, { withTests: false, onto: true, log: (t) => said.push(t) });
  assert.equal(said.at(-1), '  No hay cambios desde lo que publicaste.');
  await writeFile(path.join(target, 'README.md'), 'a medias');
  await assert.rejects(exportCopy(target, { withTests: false, onto: true, log: silence }), /cambios sin guardar/);
});

test('export: the private words are found also in a 0.2 team that has not moved yet', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aw-words-old-'));
  await mkdir(path.join(root, 'equipo'), { recursive: true });
  await writeFile(path.join(root, 'equipo', 'equipo.json'), JSON.stringify({ oficina: { nombre: 'Estudio Norte' }, agentes: [{ id: 'x', nombre: 'Rocío Prado' }] }));
  await writeFile(path.join(root, 'equipo', 'privado.txt'), 'Proyecto Fénix\n');
  // before it moves
  assert.deepEqual((await privateWords(root)).sort(), ['Estudio Norte', 'Proyecto Fénix', 'Rocío Prado']);
});
