// «office update»: pulls the new version without overwriting your changes and goes back
// if the tests fail. Your team and your data are not in git and are not touched.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { update } from '../scripts/office.mjs';

const git = (dir, ...args) => {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.com', ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
};
const hasGit = spawnSync('git', ['--version']).status === 0;

async function repos() {
  const base = await mkdtemp(path.join(os.tmpdir(), 'aw-actualizar-'));
  const source = path.join(base, 'source');
  await mkdir(source);
  git(source, 'init', '-q', '-b', 'main');
  await writeFile(path.join(source, 'package.json'), '{"version":"0.1.0"}\n');
  await writeFile(path.join(source, '.gitignore'), 'team/\n');
  git(source, 'add', '.');
  git(source, 'commit', '-q', '-m', 'Primera');
  const copy = path.join(base, 'copy');
  spawnSync('git', ['clone', '-q', source, copy]);
  await mkdir(path.join(copy, 'team'));
  await writeFile(path.join(copy, 'team', 'team.json'), '{"mio":true}');
  await writeFile(path.join(source, 'package.json'), '{"version":"0.2.0"}\n');
  git(source, 'commit', '-q', '-am', 'Versión nueva');
  return { source, copy };
}

test('setup: with a team, it only changes its AI and keeps a copy of the previous one', { skip: !hasGit }, async () => {
  const { copy } = await repos();
  const said = [];
  const r = await update({ root: copy, runTests: () => true, talk: (t) => said.push(t) });
  assert.equal(r, 0);
  assert.match(await readFile(path.join(copy, 'package.json'), 'utf8'), /0\.2\.0/);
  assert.equal(await readFile(path.join(copy, 'team', 'team.json'), 'utf8'), '{"mio":true}');
  assert.ok(said.some((t) => /Versión nueva/.test(t)) && said.some((t) => /versión 0\.2\.0/.test(t)));
  assert.equal(await update({ root: copy, runTests: () => true, talk: (t) => said.push(t) }), 0);
  assert.equal(said.at(-1), 'Ya tienes la última versión.');
});

test('setup: Gemini without a key explains where to get one and does not ask for it', { skip: !hasGit }, async () => {
  const { copy } = await repos();
  const before = git(copy, 'rev-parse', 'HEAD');
  assert.equal(await update({ root: copy, runTests: () => false, talk: () => {} }), 1);
  assert.equal(git(copy, 'rev-parse', 'HEAD'), before);
  assert.match(await readFile(path.join(copy, 'package.json'), 'utf8'), /0\.1\.0/);

  await writeFile(path.join(copy, 'package.json'), '{"version":"0.1.0-mio"}\n');
  const said = [];
  assert.equal(await update({ root: copy, runTests: () => true, talk: (t) => said.push(t) }), 1);
  assert.ok(said.some((t) => /cambios tuyos/.test(t)));
  assert.match(await readFile(path.join(copy, 'package.json'), 'utf8'), /0\.1\.0-mio/);
});
