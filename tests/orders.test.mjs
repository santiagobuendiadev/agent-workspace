import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { Orchestrator } from '../server/orchestrator.mjs';
import { testConfig, waitFor, scriptedEngine } from './helpers/test-config.mjs';

async function setup(script, options = {}) {
  const dir = options.dir ?? (await mkdtemp(path.join(os.tmpdir(), 'aw-ord-')));
  const config = testConfig(dir);
  const store = new Store(path.join(dir, 'data'));
  await store.load();
  const engine = options.engine ?? scriptedEngine(script, options);
  const orch = new Orchestrator({ config, store, engine });
  return { orch, engine, dir, store };
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test('a request without delegation ends with the agent\'s result', async () => {
  const { orch } = await setup({}, { delay: 40 });
  const [one, two] = orch.createMany({ texts: ['one', 'two'], agent: 'a' });
  await waitFor(() => one.status === 'in_progress');
  const r = orch.sendOrder({ order: 'rest' });
  assert.equal(r.stopped, 0);
  await waitFor(() => one.status === 'done');
  await pause(60);
  assert.equal(two.status, 'pending');
  assert.equal(orch.agentStates.get('a').status, 'rest');
  assert.equal(orch.agentStates.get('b').status, 'rest');
  assert.equal(orch.publicAgent('a').paused, true);
  orch.sendOrder({ order: 'resume' });
  await waitFor(() => two.status === 'done');
  assert.equal(orch.agentStates.get('a').status, 'free');
});

test('delegation with dependencies and final consolidation', async () => {
  const seen = [];
  const engine = {
    name: 'test',
    execute({ resumeSession, signal: abortSignal }) {
      seen.push(resumeSession);
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => resolve({ text: 'ready', session: 's-2' }), resumeSession ? 10 : 5000);
        abortSignal.addEventListener('abort', () => {
          clearTimeout(t);
          const e = new Error('Cancelada');
          e.name = 'AbortError';
          e.session = 's-1';
          reject(e);
        });
      });
    },
  };
  const { orch } = await setup({}, { engine });
  const t = orch.createRequest({ text: 'long', agent: 'a' });
  const other = orch.createRequest({ text: 'de otro', agent: 'b' });
  await waitFor(() => t.status === 'in_progress' && other.status === 'in_progress');
  const r = orch.sendOrder({ order: 'stop', scope: 'agent', id: 'a' });
  assert.equal(r.stopped, 1);
  await waitFor(() => t.status === 'pending');
  assert.equal(other.status, 'in_progress', 'solo se detiene al agente indicado');
  assert.equal(t.session, 's-1');
  assert.ok(t.activity.some((a) => /Detenida por orden tuya/.test(a.text)));
  assert.equal(orch.agentStates.get('a').status, 'rest');
  orch.sendOrder({ order: 'resume', scope: 'agent', id: 'a' });
  await waitFor(() => t.status === 'done');
  assert.deepEqual(seen.filter((v) => v !== null), ['s-1']);
  orch.cancel(other.id);
});

test('if an assignment fails, the ones that depend on it fail and the coordinator consolidates anyway', async () => {
  const { orch, dir, store } = await setup({});
  orch.sendOrder({ order: 'rest', scope: 'area', id: 'team' });
  assert.equal(orch.isPaused('a'), true);
  assert.equal(orch.isPaused('boss'), false);
  assert.throws(() => orch.sendOrder({ order: 'resume', scope: 'agent', id: 'a' }), /reanuda el área/);
  assert.throws(() => orch.sendOrder({ order: 'dance' }), /Orden desconocida/);
  assert.throws(() => orch.sendOrder({ order: 'rest', scope: 'area', id: 'none' }), /No existe esa área/);
  const free = orch.createRequest({ text: 'para la jefa', agent: 'boss' });
  const stopped = orch.createRequest({ text: 'para ana', agent: 'a' });
  await waitFor(() => free.status === 'done');
  assert.equal(stopped.status, 'pending');
  await store.save();
  const other = await setup({}, { dir });
  other.orch.recover();
  assert.equal(other.orch.isPaused('a'), true);
  assert.equal(other.orch.agentStates.get('a').status, 'rest');
  orch.sendOrder({ order: 'rest' });
  assert.throws(() => orch.sendOrder({ order: 'resume', scope: 'area', id: 'team' }), /reanúdala completa/);
});

test('retrying a failed subtask reopens its parent', async () => {
  const { orch, engine } = await setup({}, { delay: 60 });
  const takes = orch.createRequest({ text: 'takes', agent: 'a' });
  const t = orch.createRequest({ text: 'Informe viejo', agent: 'a' });
  await waitFor(() => takes.status === 'in_progress');
  assert.throws(() => orch.edit(takes.id, { title: 'x' }), /detén primero/);
  assert.throws(() => orch.edit(t.id, { instructions: '  ' }), /no pueden quedar vacías/);
  assert.throws(() => orch.edit(t.id, { agent: 'robot' }), /autómata/);
  orch.edit(t.id, { title: 'Informe nuevo', instructions: 'Haz el informe de noviembre', agent: 'b' });
  assert.equal(t.agent, 'b');
  await waitFor(() => t.status === 'done' && takes.status === 'done');
  const call = engine.calls.find((l) => l.task === t.id);
  assert.equal(call.agent, 'b');
  assert.match(call.prompt, /# Tarea: Informe nuevo\n\nHaz el informe de noviembre/);
  assert.ok(t.activity.some((a) => /Editaste el título, las instrucciones, el responsable \(de Ana a Beto\)/.test(a.text)));
  assert.throws(() => orch.edit(t.id, { title: 'afternoon' }), /Solo se edita una tarea que está en la fila/);
});
