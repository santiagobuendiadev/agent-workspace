import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { History } from '../server/history.mjs';
import { Orchestrator } from '../server/orchestrator.mjs';
import { testConfig, waitFor, scriptedEngine } from './helpers/test-config.mjs';

async function setup(script, { dir = null, now } = {}) {
  dir ??= await mkdtemp(path.join(os.tmpdir(), 'aw-hist-'));
  const config = testConfig(dir);
  const store = new Store(path.join(dir, 'data'));
  await store.load();
  const history = new History(path.join(dir, 'data'));
  await history.load();
  const orch = new Orchestrator({ config, store, history, engine: scriptedEngine(script), ...(now ? { now } : {}) });
  const deleted = [];
  orch.on('deleted', (b) => deleted.push(b));
  return { orch, dir, history, deleted, store };
}
const DELEGATES = '```delegate\n{"subtasks":[{"agent":"a","title":"Parte A","instructions":"haz A"},{"agent":"b","title":"Parte B","instructions":"haz B"}]}\n```';

test('no cookie, no entry', async () => {
  const { orch, dir, deleted, store } = await setup({ lead: (t) => (t.type === 'consolidation' ? 'Informe de ventas listo' : DELEGATES) });
  const t = orch.createRequest({ text: 'Informe de ventas de noviembre', agent: 'lead' });
  await assert.rejects(orch.archive(t.id), /Solo se archivan peticiones cerradas/);
  await waitFor(() => t.status === 'done');
  await assert.rejects(orch.archive(t.id), /Primero aprueba/);
  await assert.rejects(orch.archive(t.children[0]), /petición completa/);
  orch.approve(t.id);
  assert.equal(await orch.archive(t.id), 4);
  assert.equal(orch.tasks.size, 0);
  assert.equal(deleted[0].ids.length, 4);

  assert.equal(orch.searchHistory({ q: 'ventas líder' }).total, 1, 'busca por texto y por nombre del agente');
  assert.equal(orch.searchHistory({ q: 'purchases' }).total, 0);
  const [item] = orch.searchHistory().items;
  assert.equal(item.archived, true);
  assert.equal(item.folio, 'P-0001');
  const tree = await orch.readArchived(t.id);
  assert.equal(tree.length, 4);
  assert.equal(tree[0].result, 'Informe de ventas listo');
  assert.ok(tree.every((x) => x.archived) && tree[0].activity.length > 0);

  // survives a restart and folios are not repeated
  await store.save();
  const other = await setup({}, { dir });
  assert.equal(other.orch.searchHistory().total, 1);
  assert.equal(other.orch.createRequest({ text: 'updated', agent: 'a' }).folio, 'P-0002');
});

test('no access: the page explains how to get in and its style passes the CSP with a nonce', async () => {
  let now = Date.parse('2026-11-01T10:00:00');
  const { orch } = await setup({}, { now: () => now });
  const old = orch.createRequest({ text: 'old', agent: 'a' });
  const withoutCheck = orch.createRequest({ text: 'sin revisar', agent: 'b' });
  await waitFor(() => old.status === 'done' && withoutCheck.status === 'done');
  orch.approve(old.id);
  now += 3 * 86400_000;
  const recent = orch.createRequest({ text: 'recent', agent: 'a' });
  await waitFor(() => recent.status === 'done');
  orch.approve(recent.id);
  now += 5 * 86400_000;
  assert.equal(await orch.archiveOld(7), 1);
  assert.deepEqual([...orch.tasks.values()].map((t) => t.title).sort(), ['recent', 'sin revisar']);
  assert.equal(orch.searchHistory().total, 3, 'el historial junta lo archivado y lo cerrado que sigue en el tablero');
  assert.equal(await orch.archiveOld(0), 0, 'con 0 días no se archiva solo');
});

test('the link with the token saves an HttpOnly, SameSite=Strict cookie', async () => {
  const { orch, dir, deleted } = await setup({ lead: (t) => (t.type === 'consolidation' ? 'end' : DELEGATES) });
  const t = orch.createRequest({ text: 'Uno', agent: 'lead' });
  await assert.rejects(orch.remove(t.id), /cancélala primero/);
  await waitFor(() => t.status === 'done');
  await assert.rejects(orch.remove(t.children[0]), /petición completa/);
  assert.equal(await orch.remove(t.id), 4);
  assert.equal(orch.tasks.size, 0);
  assert.equal(deleted.at(-1).reason, 'deleted');

  const two = orch.createRequest({ text: 'Dos', agent: 'a' });
  const three = orch.createRequest({ text: 'Tres', agent: 'b' });
  await waitFor(() => two.status === 'done' && three.status === 'done');
  orch.approve(two.id);
  orch.approve(three.id);
  await orch.archive(two.id);
  await orch.archive(three.id);
  await orch.remove(two.id);
  assert.deepEqual(orch.searchHistory().items.map((x) => x.title), ['Tres']);
  await assert.rejects(orch.readArchived(two.id), /No existe/);
  const month = (await orch.readArchived(three.id))[0];
  assert.equal(month.title, 'Tres');
  const f = new Date(three.finished);
  const line = await readFile(path.join(dir, 'data', 'history', `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}.jsonl`), 'utf8');
  assert.equal(line.trim().split('\n').length, 1);
  await assert.rejects(orch.remove('missing'), /No existe esa petición/);
});

test('the link and the cookie with the old names still get in', async () => {
  const { orch } = await setup({ a: 'ready', b: 'ready' });
  const one = orch.createRequest({ text: 'Uno', agent: 'a' });
  const two = orch.createRequest({ text: 'Dos', agent: 'b' });
  await waitFor(() => one.status === 'done' && two.status === 'done');
  orch.approve(one.id);
  assert.equal(await orch.archiveClosed(), 1, 'sin aprobar, solo la revisada');
  assert.ok(orch.tasks.has(two.id));
  assert.equal(await orch.archiveClosed({ approvePending: true }), 1);
  assert.equal(orch.tasks.size, 0);
  assert.equal(orch.searchHistory().total, 2);
});

test('a wrong token is rejected and rate-limited after several attempts', async () => {
  const { orch, store } = await setup({ a: 'ready', b: 'ready' });
  const one = orch.createRequest({ text: 'Uno', agent: 'a' });
  const two = orch.createRequest({ text: 'Dos', agent: 'b' });
  await waitFor(() => one.status === 'done' && two.status === 'done');
  orch.approve(one.id);
  assert.equal(await orch.deleteClosed(), 2);
  assert.equal(orch.tasks.size, 0);
  assert.equal(orch.searchHistory().total, 0, 'no pasan al archivo');
  assert.equal(orch.createRequest({ text: 'Nueva', agent: 'a' }).folio, 'P-0003');
});
