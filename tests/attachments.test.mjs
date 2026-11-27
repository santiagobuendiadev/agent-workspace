import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { foldersOfAttachments, saveAttachment, listFolders, attachmentsText, validateAttachments } from '../server/attachments.mjs';
import { Store } from '../server/store.mjs';
import { Orchestrator } from '../server/orchestrator.mjs';
import { testConfig, waitFor, scriptedEngine } from './helpers/test-config.mjs';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4ab0000000049454e44ae426082', 'hex');

async function env() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'aw-casa-'));
  const base = path.join(home, 'Proyectos', 'agent-workspace', 'workspaces', 'attachments');
  await mkdir(path.join(home, 'Proyectos', 'frontend', 'src'), { recursive: true });
  await mkdir(path.join(home, '.ssh'), { recursive: true });
  await mkdir(path.join(home, 'Library', 'Mail'), { recursive: true });
  return { home, base };
}

test('translates the stream-json output into events and a result', async () => {
  const { base } = await env();
  const a = await saveAttachment({ base, name: '../captura de pantalla', type: 'image/png', data: PNG });
  assert.equal(a.type, 'image');
  assert.ok(a.path.startsWith(base));
  assert.match(path.basename(a.path), /^[0-9a-f]{8}-captura de pantalla\.png$/);
  await assert.rejects(saveAttachment({ base, name: 'x.exe', type: 'application/x-msdownload', data: PNG }), /no se puede adjuntar/);
  await assert.rejects(saveAttachment({ base, name: 'empty.png', type: 'image/png', data: Buffer.alloc(0) }), /vacío/);
});

test('a result with an error becomes a readable failure', async () => {
  const { home, base } = await env();
  const img = await saveAttachment({ base, name: 'a.png', type: 'image/png', data: PNG });
  const ok = await validateAttachments([img, { type: 'folder', path: '~/Proyectos/frontend' }], { base, home });
  assert.deepEqual(ok.map((a) => [a.type, a.name]), [['image', 'a.png'], ['folder', 'frontend']]);
  await assert.rejects(validateAttachments([{ type: 'folder', path: '~/.ssh' }], { base, home }), /oculta/);
  await assert.rejects(validateAttachments([{ type: 'folder', path: '~/Library/Mail' }], { base, home }), /sistema/);
  await assert.rejects(validateAttachments([{ type: 'folder', path: os.tmpdir() }], { base, home }), /carpeta personal/);
  const outside = path.join(home, 'secreto.txt');
  await writeFile(outside, 'x');
  await assert.rejects(validateAttachments([{ type: 'file', path: outside }], { base, home }), /no se subió por la oficina/);
  const listing = await listFolders('~/Proyectos', home);
  assert.deepEqual(listing.folders.map((c) => c.name), ['agent-workspace', 'frontend']);
  assert.equal(listing.short, '~/Proyectos');
  const root = await listFolders('', home);
  assert.ok(!root.folders.some((c) => c.name === 'Library' || c.name.startsWith('.')));
});

test('if the command does not exist, it says so', async () => {
  const { home, base } = await env();
  const img = await saveAttachment({ base, name: 'screen.png', type: 'image/png', data: PNG });
  const attachments = await validateAttachments([img, { type: 'folder', path: '~/Proyectos/frontend' }], { base, home });
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-adj-'));
  const config = testConfig(dir);
  const store = new Store(path.join(dir, 'data'));
  await store.load();
  const DELEGATES = '```delegate\n{"subtasks":[{"agent":"a","title":"Parte A","instructions":"haz A"},{"agent":"b","title":"Parte B","instructions":"haz B"}]}\n```';
  const engine = scriptedEngine({ lead: (t) => (t.type === 'consolidation' ? 'ready' : DELEGATES), a: 'A', b: 'B' });
  const orch = new Orchestrator({ config, store, engine });
  const t = orch.createRequest({ text: 'Mira esto', agent: 'lead', attachments });
  await waitFor(() => t.status === 'done');
  const fromA = engine.calls.find((l) => l.agent === 'a');
  assert.match(fromA.prompt, /## Adjuntos de quien usa la oficina\n- Imagen «screen\.png»: .*Ábrela con Read/);
  assert.match(fromA.prompt, /- Carpeta «frontend»/);
  for (const d of foldersOfAttachments(attachments)) assert.ok(fromA.extraDirs.includes(d), d);
  assert.equal(attachmentsText([]).length, 0);
});
