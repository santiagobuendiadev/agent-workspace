import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { Orchestrator } from '../server/orchestrator.mjs';
import { testConfig, waitFor, scriptedEngine } from './helpers/test-config.mjs';

const DELEGATES = '```delegate\n{"subtasks":[{"agent":"a","title":"Parte A","instructions":"haz A"},{"agent":"b","title":"Parte B","instructions":"haz B"}]}\n```';

test('cancel stops the process', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-consol-'));
  const store = new Store(path.join(dir, 'data'));
  await store.load();
  const engine = scriptedEngine({ lead: (t) => (t.type === 'consolidation' ? new Error('Authentication error') : DELEGATES) });
  const orch = new Orchestrator({ config: testConfig(dir), store, engine });
  const t = orch.createRequest({ text: 'Proyecto', agent: 'lead' });
  await waitFor(() => t.status === 'failed');
  await new Promise((r) => setTimeout(r, 100));
  const consolidations = t.children.map((id) => orch.tasks.get(id)).filter((h) => h.type === 'consolidation');
  assert.equal(consolidations.length, 1);
  assert.match(t.error, /Authentication error/);
  assert.equal(engine.calls.filter((c) => c.type === 'consolidation').length, 1);
});
