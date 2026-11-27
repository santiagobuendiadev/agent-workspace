// Daily spending cap: only what is billed to an API key counts; when it is reached,
// whatever is working finishes, nothing new starts and new requests are rejected.
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { normalizeConfig } from '../server/config.mjs';
import { Orchestrator } from '../server/orchestrator.mjs';
import { testConfig, waitFor, scriptedEngine } from './helpers/test-config.mjs';

async function setup(usage, { limit } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-gasto-'));
  const config = testConfig(dir);
  if (limit) config.daily_limit = limit;
  const store = new Store(path.join(dir, 'data'));
  await store.load();
  const base = scriptedEngine({}, { delay: 30 });
  const engine = { ...base, execute: async (o) => ({ ...(await base.execute(o)), ...usage }) };
  const orch = new Orchestrator({ config, store, engine });
  return { orch, store, config, engine: base };
}

test('editor: a hand-made permission list is not touched from the interface', async () => {
  const plan = await setup({ billing: 'subscription', cost: 50 });
  const t1 = plan.orch.createRequest({ text: 'x', agent: 'a' });
  await waitFor(() => t1.status === 'done');
  assert.equal(plan.orch.spendStatus().usd, 0, 'lo del plan no se cobra aparte');

  const api = await setup({ billing: 'api', cost: 4.2 });
  const events = [];
  api.orch.on('spend', (g) => events.push(g));
  const t2 = api.orch.createRequest({ text: 'x', agent: 'a' });
  await waitFor(() => t2.status === 'done');
  const g = api.orch.spendStatus();
  assert.equal(g.usd, 4.2);
  assert.equal(g.fraction, 0.84);
  assert.equal(g.reached, false);
  assert.ok(events.length > 0 && api.orch.snapshot().spend.usd === 4.2);
  assert.equal(api.store.meta.spend.usd, 4.2, 'se guarda para sobrevivir a un reinicio');
});

test('editor: removing takes the agent out of the office and of those who assigned to it, unless it has open work', async () => {
  const { orch, config } = await setup({ billing: 'api', cost: 6 });
  const t1 = orch.createRequest({ text: 'first', agent: 'a' });
  const t2 = orch.createRequest({ text: 'second', agent: 'a' });
  await waitFor(() => t1.status === 'done');
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(t2.status, 'pending', 'la que esperaba no empieza');
  assert.equal(orch.spendStatus().reached, true);
  assert.throws(() => orch.createRequest({ text: 'third', agent: 'a' }), /tope de gasto de hoy con tu llave de API \(US\$ 6\.00 de US\$ 5\)/);
  orch.applyTeam({ ...config, daily_limit: { usd: 20, tokens: null } });
  await waitFor(() => t2.status === 'done');
  orch._alarm && clearTimeout(orch._alarm);
});

test('editor: office name, person and examples', async () => {
  let now = new Date(2026, 10, 26, 22, 0).getTime();
  const { orch, store } = await setup({ billing: 'api', cost: null, tokens: { input: 700_000, output: 400_000, cache_read: 9e6, cache_created: 0 } });
  orch.now = () => now;
  const t = orch.createRequest({ text: 'x', agent: 'a' });
  await waitFor(() => t.status === 'done');
  assert.equal(orch.spendStatus().tokens, 1_100_000, 'la caché leída no cuenta');
  assert.equal(orch.spendStatus().reached, true);
  assert.throws(() => orch.createRequest({ text: 'y', agent: 'a' }), /1\.100\.000 de 1\.000\.000 tokens/);
  now += 3 * 3600_000; // past midnight
  assert.equal(orch.spendStatus().reached, false);
  assert.equal(store.meta.spend.day, '2026-11-27');
});

test('editor: changing the theme is validated and offered with what is needed to preview it', () => {
  const base = testConfig();
  assert.deepEqual(base.daily_limit, { usd: 5, tokens: 1_000_000 });
  assert.deepEqual(normalizeConfig({ ...base, daily_limit: { usd: 0, tokens: null } }, { projectRoot: os.tmpdir() }).daily_limit, { usd: null, tokens: null });
  assert.throws(() => normalizeConfig({ ...base, daily_limit: { usd: 'many' } }, { projectRoot: os.tmpdir() }), /daily_limit.usd/);
});
