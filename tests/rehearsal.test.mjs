import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { rehearsalTools, report } from '../server/rehearsal.mjs';
import { Orchestrator } from '../server/orchestrator.mjs';
import { testConfig, waitFor, scriptedEngine } from './helpers/test-config.mjs';

async function setup(script) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-ensayo-'));
  const config = testConfig(dir);
  const store = new Store(path.join(dir, 'data'));
  await store.load();
  const engine = scriptedEngine(script);
  const orch = new Orchestrator({ config, store, engine });
  return { orch, engine, dir, config };
}

const DELEGATES = '```delegate\n{"subtasks":[{"key":"a","agent":"a","title":"Parte A","instructions":"haz A"},{"key":"b","agent":"b","title":"Parte B","instructions":"haz B","depends_on":["a"]}]}\n```';

test('records times, files touched and resumes the previous session', () => {
  const remaining = rehearsalTools([
    'Read', 'Write', 'Edit', 'Skill', 'ToolSearch', 'WebSearch', 'WebFetch', 'RemoteTrigger',
    'Bash(grep:*)', 'Bash(ls:*)', 'Bash(ffprobe:*)', 'Bash(ffmpeg:*)', 'Bash(python3:*)', 'Bash(node:*)', 'Bash(python3 bitacora.py:*)',
    'Bash(git -C /x log:*)', 'Bash(git -C /x show:*)', 'Bash(git -C /x commit:*)', 'Bash(git push:*)',
    'mcp__claude_ai_Notion', 'mcp__claude_ai_Claude_Docs__guide', 'mcp__claude_ai_Claude_Docs__read', 'mcp__claude_ai_Claude_Docs__query',
    'mcp__claude_ai_Claude_Docs__batch', 'mcp__claude_ai_Claude_Docs__update', 'mcp__claude_ai_Notion__notion-create-pages', 'mcp__claude_ai_Notion__notion-fetch',
  ]);
  assert.deepEqual(remaining, [
    'Read', 'Skill', 'ToolSearch', 'WebSearch', 'WebFetch',
    'Bash(grep:*)', 'Bash(ls:*)', 'Bash(ffprobe:*)',
    'Bash(git -C /x log:*)', 'Bash(git -C /x show:*)',
    'mcp__claude_ai_Claude_Docs__guide', 'mcp__claude_ai_Claude_Docs__read', 'mcp__claude_ai_Claude_Docs__query', 'mcp__claude_ai_Notion__notion-fetch',
  ]);
});

test('simulation without a script: dispatches by each agent\'s role, asks if the request is vague and writes real files', async () => {
  const { orch, engine, config } = await setup({ lead: (t) => (t.type === 'consolidation' ? 'Consolidado del ensayo' : DELEGATES), a: 'Brief completo', b: 'Guion completo\n## Lo que haría\nProducir el video.' });
  const t = orch.createRequest({ text: 'Un video de 30 s', agent: 'lead', rehearsal: true });
  await waitFor(() => t.status === 'done' && t.rehearsal_folder);

  assert.equal(t.review, 'rehearsal', 'un ensayo no queda esperando tu aprobación');
  assert.equal(engine.calls.length, 4, 'líder, A, B y la consolidación');
  for (const l of engine.calls) {
    assert.equal(l.readOnly, true);
    assert.ok(l.forbidden.includes('Write') && l.forbidden.includes('Edit'));
    assert.ok(!(l.tools ?? []).some((h) => ['Write', 'Edit'].includes(h)));
    assert.match(l.system, /Esto es un ensayo/);
  }
  for (const id of t.children) assert.equal(orch.tasks.get(id).rehearsal, true, 'los encargos heredan el ensayo');

  const m = orch.metrics(t.id);
  assert.equal(m.rehearsal, true);
  assert.equal(m.sessions, 4);
  assert.equal(m.turns, 12);
  assert.equal(m.tokens.output, 80);
  assert.equal(m.assignments, 2);
  assert.equal(m.cost_usd, 0.04);
  assert.match(m.path, /P-0001 Líder\n {2}P-0001\.1 Ana\n {2}P-0001\.2 Beto\n {2}P-0001 Líder \(consolida\)/);
  assert.deepEqual(m.agents.map((a) => a.name), ['Líder', 'Ana', 'Beto']);
  assert.equal(m.agents[1].tools.Read, 1);

  const files = await readdir(t.rehearsal_folder);
  assert.ok(files.includes('metrics.md') && files.includes('metrics.json'));
  assert.ok(files.some((f) => /^P-0001\.2-beto\.md$/.test(f)));
  assert.match(await readFile(path.join(t.rehearsal_folder, 'P-0001.2-beto.md'), 'utf8'), /Lo que haría/);
  const csv = (await readFile(path.join(config.workspace_root, 'rehearsals', 'metrics.csv'), 'utf8')).trim().split('\n');
  assert.equal(csv.length, 2);
  assert.match(csv[0], /^date,folio,title/);
  assert.match(csv[1], /,P-0001,/);
});

test('return: the director returns an assignment only once before consolidating', async () => {
  const { orch, engine } = await setup({ a: 'ready' });
  const t = orch.createRequest({ text: 'Normal', agent: 'a' });
  await waitFor(() => t.status === 'done');
  assert.equal(t.review, 'pending');
  assert.equal(engine.calls[0].readOnly, false);
  assert.doesNotMatch(engine.calls[0].system, /Esto es un ensayo/);
  const m = orch.metrics(t.id);
  assert.equal(m.rehearsal, false);
  assert.match(report(m), /# Medición P-0001: Normal[\s\S]*De principio a fin/);
});

test('preflight: finds installed skills and what is missing', async () => {
  const { RehearsalInbox } = await import('../server/rehearsal-inbox.mjs');
  const { writeFile, mkdir } = await import('node:fs/promises');
  const { orch, dir } = await setup({ a: 'ready' });
  const data = path.join(dir, 'data');
  const inbox = new RehearsalInbox({ data, orchestrator: orch, everyMs: 60_000 });
  await mkdir(path.join(data, 'pending-rehearsals'), { recursive: true });
  await writeFile(path.join(data, 'pending-rehearsals', '01-prueba.json'), JSON.stringify({ text: 'Ana, prueba', rehearsal: false }));
  await writeFile(path.join(data, 'pending-rehearsals', '02-roto.json'), '{ no es json');
  await inbox.start();
  inbox.stop();
  const t = [...orch.tasks.values()][0];
  assert.equal(orch.tasks.size, 1);
  assert.equal(t.rehearsal, true);
  assert.equal(t.agent, 'a');
  const taken = await readdir(path.join(data, 'pending-rehearsals', 'taken'));
  assert.deepEqual(taken.sort(), ['01-prueba.json', '01-prueba.receipt.json', '02-roto.json', '02-roto.receipt.json']);
  const received = JSON.parse(await readFile(path.join(data, 'pending-rehearsals', 'taken', '01-prueba.receipt.json'), 'utf8'));
  assert.equal(received.folio, 'P-0001');
  assert.equal(JSON.parse(await readFile(path.join(data, 'pending-rehearsals', 'taken', '02-roto.receipt.json'), 'utf8')).ok, false);
  await waitFor(() => t.status === 'done');
});

test('preflight: recognizes the skills Claude Code syncs from the claude.ai account', async () => {
  const { orch, engine } = await setup({ a: 'ready' });
  const a = orch.agentsById.get('a');
  a.tools = ['Read', 'Write', 'Bash(python3 scripts/check-style.py:*)', 'Bash(python3:*)'];
  a.rehearsal_allows = ['Bash(python3 scripts/check-style.py:*)', 'Bash(rm:*)'];
  const t = orch.createRequest({ text: 'Revisa', agent: 'a', rehearsal: true });
  await waitFor(() => t.status === 'done');
  assert.deepEqual(engine.calls[0].tools, ['Read', 'Bash(python3 scripts/check-style.py:*)']);
});

test('direct delivery: a single finished assignment passes as it is, without another coordinator session', async () => {
  const long = `Brief completo ${'x'.repeat(20000)} FIN-DEL-BRIEF`;
  const { orch, engine, config } = await setup({ lead: (t) => (t.type === 'consolidation' ? 'ok' : DELEGATES), a: long, b: 'Guion' });
  const t = orch.createRequest({ text: 'Pieza', agent: 'lead' });
  await waitFor(() => t.status === 'done');
  const fromB = engine.calls.find((l) => l.agent === 'b');
  const filePath = path.join(config.workspace_root, 'deliveries', 'P-0001.1.md');
  assert.ok(fromB.prompt.includes(`Léelo completo con Read en ${filePath}`));
  assert.doesNotMatch(fromB.prompt, /FIN-DEL-BRIEF/);
  await new Promise((r) => setTimeout(r, 100));
  assert.match(await readFile(filePath, 'utf8'), /FIN-DEL-BRIEF/);
});
