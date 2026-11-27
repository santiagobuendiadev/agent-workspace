// Security phase 0: what each session can read and write, and what gets logged.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { normalizeConfig } from '../server/config.mjs';
import { DENIED_READS, denialsOf, sessionRules } from '../server/engines/claude-code.mjs';
import { rehearsalTools } from '../server/rehearsal.mjs';
import { Store } from '../server/store.mjs';
import { Orchestrator } from '../server/orchestrator.mjs';
import { testConfig, scriptedEngine } from './helpers/test-config.mjs';

test('rules: secrets closed for everyone, read fence and no bare Write on the command line', () => {
  const r = sessionRules({ agent: { id: 'a' }, allowed: ['Read', 'Write', 'Edit', 'Bash(ls:*)'], cwd: '/u/workspaces/a', root: '/u/aw', data: '/u/aw/data' });
  assert.deepEqual(r.approved, ['Read', 'Bash(ls:*)']);
  for (const v of ['Read(~/.ssh/**)', 'Read(//**/.env)', 'Read(//**/.cache/machine.key)', 'Read(//u/aw/data/**)', 'Edit(//u/aw/server/**)', 'Edit(//u/aw/config/**)']) assert.ok(r.denied.includes(v), v);
  assert.equal(r.denied.length, new Set(r.denied).size);
  assert.deepEqual(r.settings, { permissions: { blockReadsOutsideWorkingDirectories: true } });
  assert.equal(DENIED_READS.every((x) => x.startsWith('~/') || x.startsWith('//')), true, 'rutas ancladas, no relativas a la carpeta');
  assert.equal(sessionRules({ agent: { id: 'a', unrestricted_read: true }, allowed: ['Read'], cwd: '/u/x' }).settings, null);
});

test('rules: read-only folders are not edited, unless they contain one where it does write', () => {
  const r = sessionRules({
    agent: { id: 'a' },
    allowed: ['Read', 'Write'],
    cwd: '/u/repo/sub',
    extraDirs: ['/u/back', '/u/repo', '/u/voces'],
    readDirs: ['/u/back', '/u/repo'],
  });
  assert.ok(r.denied.includes('Edit(//u/back/**)'));
  assert.ok(!r.denied.some((v) => v.startsWith('Edit(//u/repo')), 'contiene su carpeta de trabajo');
  assert.ok(!r.denied.some((v) => v.startsWith('Edit(//u/voces')), 'carpeta con escritura');
});

test('denials: those reported by Claude Code are summarized', () => {
  const d = denialsOf({ permission_denials: [{ tool_name: 'Read', tool_input: { file_path: '/Users/x/.ssh/id_rsa' } }, { tool_name: 'Bash', tool_input: { command: 'git -C . push origin main' } }] });
  assert.deepEqual(d, [{ tool: 'Read', detail: 'id_rsa' }, { tool: 'Bash', detail: 'git -C . push origin main' }]);
  assert.deepEqual(denialsOf({}), []);
});

test('config: extra folders read-only by default, writable if it says so', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-seg-'));
  const c = normalizeConfig(
    {
      allowed_roots: [dir],
      workspace_root: path.join(dir, 'workspaces'),
      areas: [{ id: 'a' }],
      agents: [{ id: 'x', area: 'a', extra_folders: [path.join(dir, 'reads'), { path: path.join(dir, 'writes'), write: true }] }],
    },
    { projectRoot: dir },
  );
  const x = c.agents[0];
  assert.deepEqual(x.extra_folders, [path.join(dir, 'reads'), path.join(dir, 'writes')]);
  assert.deepEqual(x.write_folders, [path.join(dir, 'writes')]);
  assert.equal('publications' in c, false);
});

test('orchestrator: opens the existing deliveries, attachments and extra folders read-only', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-seg-orq-'));
  const config = testConfig(dir);
  const store = new Store(path.join(dir, 'data'));
  await store.load();
  const engine = scriptedEngine({});
  const orch = new Orchestrator({ config, store, engine });
  const ag = config.agents.find((a) => a.id === 'a');
  const base = config.workspace_root;
  const reads = path.join(base, '..', 'repo-reads');
  const writes = path.join(base, '..', 'repo-writes');
  await mkdir(reads, { recursive: true });
  await mkdir(writes, { recursive: true });
  await mkdir(path.join(base, 'deliveries'), { recursive: true });
  const fake = { ...ag, extra_folders: [reads, writes, path.join(base, '..', 'missing')], write_folders: [writes] };
  const { extraDirs, readDirs } = orch._foldersOf({ id: 't', type: 'request', attachments: [] }, fake);
  assert.ok(extraDirs.includes(path.resolve(writes)) || extraDirs.includes(writes));
  assert.ok(readDirs.includes(reads));
  assert.ok(readDirs.includes(path.join(base, 'deliveries')));
  assert.ok(!extraDirs.some((d) => d.includes('missing')), 'Claude Code no abre la sesión con una carpeta que no existe');
  assert.ok(!readDirs.includes(writes));
  void engine;
});

test('rehearsal: find no longer passes as a read command', () => {
  assert.deepEqual(rehearsalTools(['Bash(find:*)', 'Bash(ls:*)']), ['Bash(ls:*)']);
});

test('orchestrator: whoever consolidates can read (not write) the files its team wrote', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-seg-cons-'));
  const config = testConfig(dir);
  const store = new Store(path.join(dir, 'data'));
  await store.load();
  const orch = new Orchestrator({ config, store, engine: scriptedEngine({}) });
  const ag = config.agents.find((a) => a.id === 'a');
  const video = path.join(dir, 'workspaces', 'table', 'video');
  await mkdir(video, { recursive: true });
  orch.tasks.set('h', { id: 'h', type: 'subtask', files: [path.join(video, 'final.mp4')], children: [] });
  const { readDirs } = orch._foldersOf({ id: 'r', type: 'request', children: ['h'], attachments: [] }, ag);
  assert.ok(readDirs.includes(video));
});
