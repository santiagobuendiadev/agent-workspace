// «oficina actualizar»: baja la versión nueva sin pisar cambios tuyos y vuelve atrás
// si las pruebas fallan. Tu equipo y tus datos no están en git y no se tocan.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { actualizar } from '../scripts/oficina.mjs';

const git = (dir, ...args) => {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=Prueba', '-c', 'user.email=prueba@ejemplo.com', ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
};
const hayGit = spawnSync('git', ['--version']).status === 0;

async function repos() {
  const base = await mkdtemp(path.join(os.tmpdir(), 'aw-actualizar-'));
  const origen = path.join(base, 'origen');
  await mkdir(origen);
  git(origen, 'init', '-q', '-b', 'main');
  await writeFile(path.join(origen, 'package.json'), '{"version":"0.1.0"}\n');
  await writeFile(path.join(origen, '.gitignore'), 'equipo/\n');
  git(origen, 'add', '.');
  git(origen, 'commit', '-q', '-m', 'Primera');
  const copia = path.join(base, 'copia');
  spawnSync('git', ['clone', '-q', origen, copia]);
  await mkdir(path.join(copia, 'equipo'));
  await writeFile(path.join(copia, 'equipo', 'equipo.json'), '{"mio":true}');
  await writeFile(path.join(origen, 'package.json'), '{"version":"0.2.0"}\n');
  git(origen, 'commit', '-q', '-am', 'Versión nueva');
  return { origen, copia };
}

test('actualizar: baja la versión nueva, corre las pruebas y deja tu equipo igual', { skip: !hayGit }, async () => {
  const { copia } = await repos();
  const dicho = [];
  const r = await actualizar({ raiz: copia, correrPruebas: () => true, hablar: (t) => dicho.push(t) });
  assert.equal(r, 0);
  assert.match(await readFile(path.join(copia, 'package.json'), 'utf8'), /0\.2\.0/);
  assert.equal(await readFile(path.join(copia, 'equipo', 'equipo.json'), 'utf8'), '{"mio":true}');
  assert.ok(dicho.some((t) => /Versión nueva/.test(t)) && dicho.some((t) => /versión 0\.2\.0/.test(t)));
  assert.equal(await actualizar({ raiz: copia, correrPruebas: () => true, hablar: (t) => dicho.push(t) }), 0);
  assert.equal(dicho.at(-1), 'Ya tienes la última versión.');
});

test('actualizar: si las pruebas fallan vuelve a la versión anterior; con cambios tuyos no toca nada', { skip: !hayGit }, async () => {
  const { copia } = await repos();
  const antes = git(copia, 'rev-parse', 'HEAD');
  assert.equal(await actualizar({ raiz: copia, correrPruebas: () => false, hablar: () => {} }), 1);
  assert.equal(git(copia, 'rev-parse', 'HEAD'), antes);
  assert.match(await readFile(path.join(copia, 'package.json'), 'utf8'), /0\.1\.0/);

  await writeFile(path.join(copia, 'package.json'), '{"version":"0.1.0-mio"}\n');
  const dicho = [];
  assert.equal(await actualizar({ raiz: copia, correrPruebas: () => true, hablar: (t) => dicho.push(t) }), 1);
  assert.ok(dicho.some((t) => /cambios tuyos/.test(t)));
  assert.match(await readFile(path.join(copia, 'package.json'), 'utf8'), /0\.1\.0-mio/);
});
