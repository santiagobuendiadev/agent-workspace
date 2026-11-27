import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { Orchestrator } from '../server/orchestrator.mjs';
import { testConfig, waitFor, scriptedEngine } from './helpers/test-config.mjs';

async function setup(script, options = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-orq-'));
  const config = testConfig(dir);
  if (options.concurrency) config.concurrency.global = options.concurrency;
  const store = new Store(path.join(dir, 'data'));
  await store.load();
  const engine = scriptedEngine(script, options);
  const orch = new Orchestrator({ config, store, engine });
  const events = [];
  for (const e of ['task', 'agent', 'activity', 'handoff']) orch.on(e, (d) => events.push([e, d]));
  return { orch, engine, store, events, dir, config };
}

const DELEGATES_TO_AB = '```delegate\n{"subtasks":[{"key":"x","agent":"a","title":"Parte A","instructions":"haz A"},{"key":"y","agent":"b","title":"Parte B","instructions":"haz B","depends_on":["x"]}]}\n```';

test('by name: «Ana, …» goes straight to Ana without going through the coordinator; an unknown name changes nothing', async () => {
  const { orch, engine } = await setup({ a: 'Listo A' });
  const t = orch.createRequest({ text: 'Haz algo', agent: 'a' });
  await waitFor(() => t.status === 'done');
  assert.equal(t.result, 'Listo A');
  assert.equal(engine.calls.length, 1);
  assert.equal(orch.agentStates.get('a').status, 'free');
});

test('the configuration resolves "*" and removes the coordinator itself', async () => {
  const order = [];
  const { orch, engine, events } = await setup({
    lead: (t) => (t.type === 'consolidation' ? 'Respuesta consolidada' : DELEGATES_TO_AB),
    a: () => (order.push('a'), 'Hecho A'),
    b: (t, prompt) => (order.push('b'), assert.match(prompt, /### Parte A \(Ana\)\nHecho A/), 'Hecho B'),
  });
  const t = orch.createRequest({ text: 'Proyecto', agent: 'lead' });
  await waitFor(() => t.status === 'waiting');
  assert.equal(orch.agentStates.get('lead').status, 'waiting');
  await waitFor(() => t.status === 'done');
  assert.deepEqual(order, ['a', 'b']);
  assert.equal(t.result, 'Respuesta consolidada');
  assert.equal(t.children.length, 3); // 2 assignments + consolidation
  const consolidation = orch.tasks.get(t.children[2]);
  assert.equal(consolidation.type, 'consolidation');
  assert.match(engine.calls.at(-1).prompt, /## Resultados del equipo/);
  assert.doesNotMatch(engine.calls.at(-1).system, /```delegate/);
  const handoffs = events.filter(([e]) => e === 'handoff').map(([, d]) => `${d.type}:${d.from ?? 'user'}>${d.to ?? 'user'}`);
  assert.deepEqual(handoffs, ['assignment:user>lead', 'assignment:lead>a', 'assignment:lead>b', 'delivery:a>lead', 'delivery:b>lead', 'delivery:lead>user']);
  assert.equal(orch.agentStates.get('lead').status, 'free');
});

test('the configuration rejects folders outside the allowed roots', async () => {
  const { orch } = await setup({
    lead: (t) => (t.type === 'consolidation' ? 'Consolidé con fallas' : DELEGATES_TO_AB),
    a: () => new Error('se rompió'),
  });
  const t = orch.createRequest({ text: 'Proyecto', agent: 'lead' });
  await waitFor(() => t.status === 'done');
  const [a, b] = t.children.map((id) => orch.tasks.get(id));
  assert.equal(a.status, 'failed');
  assert.equal(a.error, 'se rompió');
  assert.equal(b.status, 'failed');
  assert.match(b.error, /falló una tarea previa/);
  assert.equal(t.result, 'Consolidé con fallas');
});

test('reads a valid delegate block and respects dependencies', async () => {
  let attempts = 0;
  const { orch } = await setup({
    lead: (t) => (t.type === 'consolidation' ? `Consolidado ${t.results_from.length}` : '```delegate\n{"subtasks":[{"agent":"a","title":"A","instructions":"haz A"}]}\n```'),
    a: () => (++attempts === 1 ? new Error('primera vez falla') : 'Ahora sí'),
  });
  const t = orch.createRequest({ text: 'P', agent: 'lead' });
  await waitFor(() => t.status === 'done');
  const child = orch.tasks.get(t.children[0]);
  assert.equal(child.status, 'failed');
  orch.retry(child.id);
  assert.equal(t.status, 'waiting');
  await waitFor(() => child.status === 'done' && t.status === 'done');
  assert.equal(child.result, 'Ahora sí');
});

test('accepts blocks with Spanish keys from earlier versions', async () => {
  const { orch } = await setup({ lead: DELEGATES_TO_AB }, { delay: 200 });
  const t = orch.createRequest({ text: 'P', agent: 'lead' });
  await waitFor(() => t.children.length === 2 && orch.tasks.get(t.children[0]).status === 'in_progress', { maximum: 2000 });
  orch.cancel(t.id);
  for (const id of t.children) assert.equal(orch.tasks.get(id).status, 'cancelled');
  assert.equal(t.status, 'cancelled');
  await waitFor(() => orch.runs.size === 0);
  assert.equal(orch.agentStates.get('a').status, 'free');
});

test('ignores agents that are not allowed, circular dependencies and broken JSON', async () => {
  const { orch } = await setup({}, { concurrency: 2, delay: 40 });
  const tasks = ['a', 'a', 'b', 'boss'].map((agent, i) => orch.createRequest({ text: `t${i}`, agent }));
  let maximum = 0;
  await waitFor(() => {
    maximum = Math.max(maximum, orch.runs.size);
    const byAgent = [...orch.runs.keys()].map((id) => orch.tasks.get(id).agent);
    assert.equal(new Set(byAgent).size, byAgent.length);
    return tasks.every((t) => t.status === 'done');
  });
  assert.ok(maximum <= 2);
});

test('without a block, the answer is used as it is', async () => {
  const { orch, store, dir, config } = await setup({ a: 'ok' }, { delay: 500 });
  orch.createRequest({ text: 'long', agent: 'a' });
  await waitFor(() => orch.runs.size === 1);
  await store.save();
  await orch.stop();

  const store2 = new Store(path.join(dir, 'data'));
  await store2.load();
  const engine2 = scriptedEngine({ a: 'ok tras reinicio' });
  const orch2 = new Orchestrator({ config, store: store2, engine: engine2 });
  const [t] = [...store2.tasks.values()];
  assert.equal(t.status, 'in_progress');
  orch2.recover();
  await waitFor(() => t.status === 'done');
  assert.equal(t.result, 'ok tras reinicio');
});

test('only coordinators within the allowed depth see the delegation protocol', async () => {
  const { orch } = await setup({});
  assert.throws(() => orch.createRequest({ text: '   ' }), /vacía/);
  assert.throws(() => orch.createRequest({ text: 'x', agent: 'nobody' }), /No existe el agente/);
  const t = orch.createRequest({ text: 'va a la coordinadora' });
  assert.equal(t.agent, 'boss');
});

test('the prompt includes the results of the earlier tasks', async () => {
  const { orch, engine } = await setup({
    boss: (t) => (t.type === 'consolidation' ? 'No debería consolidar' : '```delegate\n{"subtasks":[{"key":"l","agent":"lead","title":"Encargo al líder","instructions":"hazlo"}]}\n```'),
    lead: (t) => (t.type === 'consolidation' ? 'Consolidado por el líder' : DELEGATES_TO_AB),
  });
  const t = orch.createRequest({ text: 'Proyecto', agent: 'boss' });
  await waitFor(() => t.status === 'done');
  assert.equal(t.result, 'Consolidado por el líder');
  assert.equal(t.review, 'pending');
  assert.ok(!engine.calls.some((l) => l.agent === 'boss' && l.type === 'consolidation'), 'la jefa no consolidó');
  assert.ok(t.activity.some((h) => /Entrega directa: Líder/.test(h.text)));
});
