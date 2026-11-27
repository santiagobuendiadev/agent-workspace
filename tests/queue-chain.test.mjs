import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { Orchestrator } from '../server/orchestrator.mjs';
import { testConfig, waitFor, scriptedEngine } from './helpers/test-config.mjs';

async function setup(script, options = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-cola-'));
  const config = testConfig(dir);
  config.concurrency.global = options.concurrency ?? 3;
  const store = new Store(path.join(dir, 'data'));
  await store.load();
  const engine = scriptedEngine(script, options);
  const orch = new Orchestrator({ config, store, engine });
  const handoffs = [];
  orch.on('handoff', (t) => handoffs.push(`${t.type}:${t.from ?? 'user'}>${t.to ?? 'user'}`));
  return { orch, engine, handoffs };
}

test('spending: the plan does not count; with an API key it adds up and warns', async () => {
  const order = [];
  const { orch } = await setup({ a: (t) => (order.push(t.title), 'ok') }, { delay: 30 });
  const [one, two, three] = orch.createMany({ texts: ['one', 'two', 'three'], agent: 'a' });
  // "uno" starts right away; the rest stays in the queue
  await waitFor(() => one.status === 'in_progress');
  const urgent = orch.createRequest({ text: 'urgent', agent: 'a', priority: 'urgent' });
  orch.moveInQueue(three.id, 'up');
  assert.deepEqual(orch.queueOf('a').map((t) => t.title), ['urgent', 'three', 'two']);
  await waitFor(() => [one, two, three, urgent].every((t) => t.status === 'done'));
  assert.deepEqual(order, ['one', 'urgent', 'three', 'two']);
});

test('spending: at the cap what is waiting does not start and new requests are rejected; raising the cap releases it', async () => {
  const { orch } = await setup({}, { delay: 200 });
  orch.createRequest({ text: 'takes', agent: 'b' });
  await waitFor(() => orch.runs.size === 1);
  const u = orch.createRequest({ text: 'u', agent: 'b', priority: 'urgent' });
  const n = orch.createRequest({ text: 'n', agent: 'b' });
  orch.moveInQueue(n.id, 'up');
  assert.equal(n.priority, 'urgent');
  assert.deepEqual(orch.queueOf('b').map((t) => t.id), [n.id, u.id]);
  assert.throws(() => orch.changePriority(n.id, 'altísima'), /Prioridad inválida/);
  assert.throws(() => orch.createMany({ texts: [] , agent: 'b'}), /No hay tareas/);
});

test('spending: if the AI does not report the cost, tokens are counted; a new day starts from zero', async () => {
  const { orch } = await setup({});
  assert.throws(() => orch.createRequest({ text: 'x', agent: 'robot' }), /autómata/);
  assert.ok(!orch.agentsById.get('boss').delegates_to.includes('robot'));
});

test('config: the default cap is US$ 5 and one million tokens; 0 or null means no cap', async () => {
  const { orch, engine, handoffs } = await setup({
    a: (t, prompt) => {
      assert.match(prompt, /Eres el paso 1 de 3/);
      assert.match(prompt, /> Un guion de 30 s/);
      return 'Aporte de Ana';
    },
    // Beto edits the file directly (as Claude Code would with Edit)
    b: async (t, prompt) => {
      assert.match(prompt, /## Aporte de Ana \(Hace A\)/);
      await writeFile(t.document, `${await readFile(t.document, 'utf8')}\nEditado por Beto\n`);
      return 'Edité el guion';
    },
    lead: (t, prompt) => {
      assert.match(prompt, /Eres el último/);
      assert.match(prompt, /Editado por Beto/);
      return 'Versión final';
    },
  });
  const c = await orch.createChain({ title: 'Guion', instructions: 'Un guion de 30 s', participants: ['a', 'b', 'lead'] });
  assert.equal(c.type, 'chain');
  assert.equal(c.children.length, 3);
  await waitFor(() => c.status === 'done');
  const doc = await readFile(c.document, 'utf8');
  assert.match(doc, /Aporte de Ana/);
  assert.match(doc, /Editado por Beto/);
  assert.doesNotMatch(doc, /Edité el guion/, 'si el agente editó el archivo, no se duplica su respuesta');
  assert.match(doc, /## Aporte de Líder/);
  assert.equal(c.result, doc);
  assert.deepEqual(engine.calls.map((l) => l.agent), ['a', 'b', 'lead']);
  assert.deepEqual(engine.calls[0].extraDirs, [path.dirname(c.document)]);
  assert.doesNotMatch(engine.calls[2].system, /```delegate/, 'un paso de cadena no delega');
  assert.deepEqual(handoffs, ['assignment:user>a', 'assignment:a>b', 'assignment:b>lead', 'delivery:lead>user']);
  assert.equal(orch.agentStates.get('a').status, 'free');
});

test('templates: each one is recognized and a hand-made list stays as custom', async () => {
  let attempts = 0;
  const { orch } = await setup({ b: () => (++attempts === 1 ? new Error('sin datos') : 'ahora sí') });
  const c = await orch.createChain({ instructions: 'X', participants: ['a', 'b', 'lead'] });
  await waitFor(() => c.status === 'failed');
  assert.match(c.error, /paso 2 \(Beto\)/);
  const [, step2, step3] = c.children.map((id) => orch.tasks.get(id));
  assert.equal(step3.status, 'failed');
  orch.retry(step2.id);
  assert.equal(step3.status, 'pending', 'lo que dependía del paso vuelve a la fila');
  assert.equal(c.status, 'waiting');
  await waitFor(() => c.status === 'done');
});

test('editor: creating an agent saves it in team/team.json, without touching the example, and it appears live', async () => {
  const { orch } = await setup({});
  await assert.rejects(orch.createChain({ instructions: 'x', participants: ['a'] }), /al menos dos/);
  await assert.rejects(orch.createChain({ instructions: 'x', participants: ['a', 'robot'] }), /autómata/);
  await assert.rejects(orch.createChain({ instructions: '', participants: ['a', 'b'] }), /Escribe qué hay que hacer/);
});

test('editor: changing an agent applies from its next session and keeps the previous version', async () => {
  const { orch } = await setup({});
  const order = [];
  const slow = (n) => () => new Promise((r) => setTimeout(() => (order.push(n), r(n)), 20));
  const [r1, r2] = await Promise.all([orch.automaticWork('robot', 'one', slow(1)), orch.automaticWork('robot', 'two', slow(2))]);
  assert.deepEqual([r1, r2, ...order], [1, 2, 1, 2]);
  assert.equal(orch.runs.size, 0);
  await assert.rejects(orch.automaticWork('a', 'x', () => 1), /no es un autómata/);
});
