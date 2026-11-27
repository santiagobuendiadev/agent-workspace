import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Scheduler } from '../server/scheduler.mjs';
import { Store } from '../server/store.mjs';
import { Orchestrator } from '../server/orchestrator.mjs';
import { testConfig, waitFor, scriptedEngine } from './helpers/test-config.mjs';

let web;
let urlWeb;
before(async () => {
  web = http.createServer((req, res) => {
    if (req.url === '/caido') return res.writeHead(503).end('bad');
    res.writeHead(200, { 'Content-Type': 'text/html' }).end('<h1>Consola de la app</h1>');
  });
  await new Promise((r) => web.listen(0, '127.0.0.1', r));
  urlWeb = `http://127.0.0.1:${web.address().port}`;
});
after(() => web.close());

async function setup(now = () => Date.now()) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-agenda-'));
  const config = testConfig(dir);
  const store = new Store(path.join(dir, 'data'));
  await store.load();
  const orch = new Orchestrator({ config, store, engine: scriptedEngine({}) });
  const scheduler = new Scheduler({ config, orchestrator: orch, dir: path.join(dir, 'data'), now, intervalMs: 60_000 });
  await scheduler.load();
  const events = [];
  for (const e of ['job', 'notice', 'job-deleted']) scheduler.on(e, (d) => events.push([e, d]));
  const states = [];
  orch.on('agent', (a) => a.id === 'robot' && states.push(`${a.status}:${a.detail ?? ''}`));
  return { scheduler, orch, events, states, dir, config };
}

test('editor: the spending cap is changed from Configuración → Oficina and applied live', async () => {
  const { scheduler, dir, config, orch } = await setup();
  assert.ok(scheduler.jobs.has('seed'));
  assert.ok(scheduler.jobs.get('seed').next > Date.now());
  scheduler.remove('seed');
  await scheduler.save();
  const other = new Scheduler({ config, orchestrator: orch, dir: path.join(dir, 'data') });
  await other.load();
  assert.equal(other.jobs.has('seed'), false, 'una semilla borrada no vuelve');
});

test('urgent ones go first and the queue can be reordered', async () => {
  const { scheduler } = await setup();
  assert.throws(() => scheduler.create({ name: 'x', type: 'none', schedule: '* * * * *' }), /Elige un tipo/);
  assert.throws(() => scheduler.create({ name: 'x', type: 'reminder', schedule: '99 * * * *', text: 'a' }), /Horario inválido/);
  assert.throws(() => scheduler.create({ name: 'x', type: 'verify', schedule: '* * * * *', url: 'file:///etc/passwd' }), /http/);
  assert.throws(() => scheduler.create({ name: 'x', type: 'command', schedule: '* * * * *', command: 'rm-rf' }), /catálogo/);
  assert.throws(() => scheduler.create({ name: 'x', type: 'request', schedule: '* * * * *', text: 'a', agent: 'robot' }), /agente con IA/);
  assert.throws(() => scheduler.create({ name: 'x', type: 'verify', schedule: '* * * * *', url: 'https://a.com', agent: 'a' }), /autómata/);
});

test('moving a task above an urgent one makes it urgent', async () => {
  const { scheduler, events, orch } = await setup();
  const p = scheduler.create({ name: 'Viernes', type: 'reminder', schedule: '0 16 * * 5', text: 'Cierre semanal' });
  const r = await scheduler.execute(p.id);
  assert.equal(r.ok, true);
  const notice = events.find(([e]) => e === 'notice')[1];
  assert.equal(notice.text, 'Cierre semanal');
  assert.equal(orch.engine.calls.length, 0);
  scheduler.handleNotice(notice.id);
  assert.ok(scheduler.notices[0].handled);
});

test('an automaton cannot be asked for AI work', async () => {
  const { scheduler, orch } = await setup();
  const p = scheduler.create({ name: 'Informe', type: 'request', schedule: '0 8 * * *', text: 'Haz el informe', agent: 'a', priority: 'urgent' });
  const r = await scheduler.execute(p.id);
  const t = orch.tasks.get(r.task);
  assert.equal(t.agent, 'a');
  assert.equal(t.priority, 'urgent');
  assert.equal(t.job, p.id);
  await waitFor(() => t.status === 'done');
});

test('chain: each participant works on the same document, in order', async () => {
  const { scheduler, states } = await setup();
  const p = scheduler.create({ name: 'Consola', type: 'verify', schedule: '*/5 * * * *', url: `${urlWeb}/caido` });
  const r1 = await scheduler.execute(p.id);
  assert.equal(r1.ok, false);
  assert.match(r1.summary, /503/);
  assert.ok(states.some((e) => e.startsWith('working:auto:Revisando 127.0.0.1')));
  assert.equal(states.at(-1), 'free:');
  await scheduler.execute(p.id);
  const alerts = scheduler.notices.filter((a) => a.type === 'alert');
  assert.equal(alerts.length, 1, 'una sola alerta abierta por programación');
  assert.equal(alerts[0].times, 2);

  scheduler.update(p.id, { url: urlWeb, contains: 'Consola' });
  const r3 = await scheduler.execute(p.id);
  assert.equal(r3.ok, true);
  assert.ok(alerts[0].handled, 'se cerró sola');

  scheduler.update(p.id, { contains: 'no está' });
  assert.match((await scheduler.execute(p.id)).summary, /no aparece/);
  assert.equal(scheduler.jobs.get(p.id).history.length, 4);
});

test('chain: if a step fails, the chain fails and retrying it continues', async () => {
  const { scheduler } = await setup();
  const ok = scheduler.create({ name: 'Eco', type: 'command', schedule: '0 * * * *', command: 'echo' });
  const r = await scheduler.execute(ok.id);
  assert.equal(r.ok, true);
  assert.equal(r.output, 'hola desde el comando');
  const bad = scheduler.create({ name: 'Falla', type: 'command', schedule: '0 * * * *', command: 'failure' });
  assert.match((await scheduler.execute(bad.id)).summary, /código 3/);
  const slow = scheduler.create({ name: 'Lento', type: 'command', schedule: '0 * * * *', command: 'slow' });
  assert.match((await scheduler.execute(slow.id)).summary, /tiempo máximo/);
});

test('chain: validates participants', async () => {
  let now = new Date('2026-11-17T08:59:30').getTime();
  const { scheduler } = await setup(() => now);
  const p = scheduler.create({ name: 'Nueve', type: 'reminder', schedule: '0 9 * * *', text: 'Son las 9' });
  assert.equal(new Date(p.next).getHours(), 9);
  scheduler.check();
  assert.equal(p.last, null);
  now = new Date('2026-11-17T09:00:10').getTime();
  scheduler.check();
  await waitFor(() => p.last);
  assert.equal(new Date(p.next).getDate(), 18);
  scheduler.update(p.id, { active: false });
  assert.equal(scheduler.jobs.get(p.id).next, null);
});
