import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Store } from '../server/store.mjs';
import { normalizeConfig } from '../server/config.mjs';
import { createSimulatedEngine } from '../server/engines/simulated.mjs';
import { Orchestrator } from '../server/orchestrator.mjs';
import { canDelegate } from '../server/prompts.mjs';
import { testConfig, waitFor, scriptedEngine } from './helpers/test-config.mjs';

async function setup(script, options = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-proc-'));
  const config = testConfig(dir);
  const store = new Store(path.join(dir, 'data'));
  await store.load();
  const engine = options.engine ?? scriptedEngine(script, options);
  const orch = new Orchestrator({ config, store, engine });
  return { orch, engine, dir, config, store };
}

const QUESTION = '```question\n1. ¿Para qué producto?\n```';
const DELEGATES_TO_A = '```delegate\n{"subtasks":[{"agent":"a","title":"Parte A","instructions":"haz A"},{"agent":"b","title":"Parte B","instructions":"haz B"}]}\n```';
const ONLY_A = '```delegate\n{"subtasks":[{"agent":"a","title":"Parte A","instructions":"haz A"}]}\n```';

test('system: the answer is a conversation, with the detail apart', async () => {
  const { orch } = await setup({ lead: (t) => (t.type === 'consolidation' ? 'end' : '```delegate\n{"subtasks":[{"agent":"a","title":"A","instructions":"x"},{"agent":"b","title":"B","instructions":"y"}]}\n```') });
  const t = orch.createRequest({ text: 'Proyecto', agent: 'lead' });
  const other = orch.createRequest({ text: 'Otra', agent: 'a' });
  assert.equal(t.folio, 'P-0001');
  assert.equal(other.folio, 'P-0002');
  await waitFor(() => t.status === 'done');
  assert.deepEqual(t.children.map((id) => orch.tasks.get(id).folio), ['P-0001.1', 'P-0001.2', 'P-0001']);
});

test('system: if something external fails, it asks right then instead of delivering half the work', async () => {
  const { orch, engine } = await setup({
    a: (t, prompt) => (t.title === 'Dudosa' && !t.answers.length ? QUESTION : `ok ${/Respuesta: App móvil/.test(prompt)}`),
  });
  const doubtful = orch.createRequest({ text: 'Dudosa', agent: 'a' });
  const clear = orch.createRequest({ text: 'Clara', agent: 'a' });
  await waitFor(() => doubtful.status === 'question' && clear.status === 'done');
  assert.equal(doubtful.question.text, '1. ¿Para qué producto?');
  assert.equal(orch.agentStates.get('a').status, 'query');
  assert.throws(() => orch.reply(clear.id, 'x'), /no tiene una pregunta/);
  assert.throws(() => orch.reply(doubtful.id, '  '), /Escribe la respuesta/);
  orch.reply(doubtful.id, 'App móvil');
  await waitFor(() => doubtful.status === 'done');
  assert.equal(doubtful.result, 'ok true');
  assert.equal(doubtful.answers.length, 1);
  assert.equal(orch.agentStates.get('a').status, 'free');
  assert.match(engine.calls[0].system, /```question/);
});

test('rehearsal tools: read-only; nothing that writes, produces or publishes', async () => {
  const { orch, engine } = await setup({ a: QUESTION });
  const t = orch.createRequest({ text: 'X', agent: 'a' });
  for (let i = 0; i < 3; i++) {
    await waitFor(() => t.status === 'question');
    orch.reply(t.id, `respuesta ${i}`);
  }
  await waitFor(() => t.status === 'done');
  assert.match(engine.calls.at(-1).system, /Ya no puedes hacer más preguntas/);
});

test('rehearsal: the whole tree works read-only, asks for no review and leaves the metrics in workspaces/rehearsals', async () => {
  let round = 0;
  const { orch, engine } = await setup({
    lead: (t, prompt) => {
      if (t.type === 'consolidation') return `Entrega ronda ${t.round}`;
      round = t.round;
      if (t.round === 2) assert.match(prompt, /## Cambios pedidos \(ronda 2\)\nMás corto[\s\S]*## Entrega anterior\nEntrega ronda 1/);
      return DELEGATES_TO_A;
    },
  });
  const t = orch.createRequest({ text: 'Proyecto', agent: 'lead' });
  await waitFor(() => t.status === 'done');
  assert.equal(t.review, 'pending');
  assert.equal(orch.tasks.get(t.children[0]).review, null, 'los encargos no se aprueban');
  assert.throws(() => orch.approve(t.children[0]), /petición completa/);
  assert.throws(() => orch.askChanges(t.id, ''), /qué hay que cambiar/);

  orch.askChanges(t.id, 'Más corto');
  assert.equal(t.status, 'pending');
  assert.equal(t.round, 2);
  await waitFor(() => t.status === 'done');
  assert.equal(round, 2);
  assert.equal(t.result, 'Entrega ronda 2');
  assert.deepEqual(t.deliveries.map((e) => e.round), [1, 2]);
  assert.equal(t.children.length, 6, 'dos encargos y una consolidación por ronda');
  const consolidation2 = engine.calls.at(-1);
  assert.equal((consolidation2.prompt.match(/### Parte A/g) ?? []).length, 1, 'consolida solo lo de la ronda actual');
  orch.approve(t.id);
  assert.equal(t.review, 'approved');
  assert.throws(() => orch.approve(t.id), /no tiene una entrega/);
});

test('without a rehearsal: normal tools and a delivery to review; the metrics work the same', async () => {
  const { orch } = await setup({ a: 'A', b: (t, prompt) => (t.round === 2 ? (assert.match(prompt, /## Cambios pedidos sobre la versión anterior\nTono más formal/), 'B2') : 'B') });
  const c = await orch.createChain({ title: 'Guion', instructions: 'X', participants: ['a', 'b'] });
  await waitFor(() => c.status === 'done');
  orch.askChanges(c.id, 'Tono más formal');
  assert.equal(c.status, 'waiting');
  await waitFor(() => c.status === 'done');
  assert.equal(c.children.length, 4);
  assert.match(orch.tasks.get(c.children[3]).title, /paso 2 de 2, ronda 2/);
  assert.match(await readFile(c.document, 'utf8'), /B2/);
});

test('inbox: a file in pending-rehearsals becomes a rehearsal, even if it says otherwise, and leaves its receipt', async () => {
  const seen = [];
  const engine = {
    name: 'test',
    async execute({ task, resumeSession, onEvent }) {
      seen.push(resumeSession);
      onEvent({ type: 'tool', tool: 'Read', text: 'brief.md', path: '/tmp/brief.md' });
      onEvent({ type: 'tool', tool: 'Write', text: 'script.md', path: '/tmp/guion.md' });
      await new Promise((r) => setTimeout(r, 15));
      return { text: task.answers.length ? 'ready' : QUESTION, session: 'session1' };
    },
  };
  const { orch } = await setup({}, { engine });
  const states = [];
  orch.on('agent', (a) => a.id === 'a' && states.push(a.detail));
  const t = orch.createRequest({ text: 'X', agent: 'a' });
  await waitFor(() => t.status === 'question');
  orch.reply(t.id, 'dale');
  await waitFor(() => t.status === 'done');
  assert.deepEqual(seen, [null, 'session1']);
  assert.deepEqual(t.files, ['/tmp/guion.md'], 'solo cuenta lo que escribió, no lo que leyó');
  assert.ok(t.work_ms >= 25 && t.first_started >= t.created);
  assert.ok(states.includes('herramienta:Write|script.md'));
  assert.ok(t.activity.some((x) => x.text === 'Leyó brief.md') && t.activity.some((x) => x.text === 'Escribió script.md'));
});

test('rehearsal: the checkers declared in rehearsal_allows do pass, if the agent already has them', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-sim-'));
  const raw = JSON.parse(await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'config', 'example-team.json'), 'utf8'));
  const config = normalizeConfig({ ...raw, allowed_roots: [dir], workspace_root: path.join(dir, 'workspaces'), commands: [] }, { projectRoot: dir });
  const run = async (text, answer) => {
    const store = new Store(await mkdtemp(path.join(dir, 'datos-')));
    await store.load();
    const orch = new Orchestrator({ config, store, engine: createSimulatedEngine({ speed: 400, canDelegate, folderBase: path.join(dir, 'workspaces'), agents: config.agents }) });
    const t = orch.createRequest({ text });
    if (answer) {
      await waitFor(() => t.status === 'question');
      orch.reply(t.id, answer);
    }
    await waitFor(() => t.status === 'done', { maximum: 8000 });
    return { t, orch };
  };
  const one = await run('Investiga tres herramientas para agendar citas y compáralas');
  const two = await run('Investiga tres herramientas para agendar citas y compáralas');
  const shape = (r) => [...r.orch.tasks.values()].map((x) => `${x.type} ${x.agent}`).sort();
  assert.deepEqual(shape(one), shape(two), 'sin azar');
  const who = [...one.orch.tasks.values()].map((x) => x.agent);
  assert.ok(who.includes('research'), 'el investigador recibe lo que es de investigar');
  assert.ok(!who.includes('review'), 'solo participan los que el pedido necesita');
  const inv = [...one.orch.tasks.values()].find((x) => x.agent === 'research');
  assert.ok(inv.files[0].startsWith(path.join(dir, 'workspaces')), 'la simulación solo escribe en la carpeta de la oficina');

  const vague = await run('un post', 'Algo de redactora');
  assert.equal(vague.t.answers.length, 1);
  assert.ok([...vague.orch.tasks.values()].some((x) => x.agent === 'writing'));
});

test('long deliveries: the next one gets the trimmed text with the path to the full copy', async () => {
  let consolidations = 0;
  const { orch } = await setup({
    lead: (t, prompt) => {
      if (t.type !== 'consolidation') return DELEGATES_TO_A;
      consolidations++;
      const folio = prompt.match(/### Parte A \(Ana, (P-[\d.]+)\)/)[1];
      if (consolidations === 1) {
        assert.match(prompt, /Encargos que puedes devolver: P-0001\.1, P-0001\.2\./);
        return `\`\`\`return\n{"returns":[{"assignment":"${folio}","reason":"Falta el precio"}]}\n\`\`\``;
      }
      assert.match(prompt, /Encargos que puedes devolver: P-0001\.2\./, 'A ya no se puede devolver otra vez');
      assert.match(prompt, /A corregida/);
      return 'Consolidado';
    },
    a: (t, prompt) => (t.returns.length ? (assert.match(prompt, /## Devuelto por Líder\nFalta el precio[\s\S]*## Tu entrega anterior\nA primera/), 'A corregida') : 'A primera'),
  });
  const t = orch.createRequest({ text: 'Proyecto', agent: 'lead' });
  await waitFor(() => t.status === 'done');
  assert.equal(consolidations, 2);
  assert.equal(t.result, 'Consolidado');
  const assignment = orch.tasks.get(t.children[0]);
  assert.equal(assignment.result, 'A corregida');
  assert.equal(assignment.returns.length, 1);
  assert.ok(t.activity.some((a) => a.type === 'return'));
});

test('each agent has a workstation and can walk to every resting place', async () => {
  const { check } = await import('../server/preflight.mjs');
  const { mkdir, writeFile } = await import('node:fs/promises');
  const { config, dir } = await setup({});
  await mkdir(path.join(dir, 'home', '.claude', 'skills', 'skill-a'), { recursive: true });
  await writeFile(path.join(dir, 'home', '.claude', 'skills', 'skill-a', 'SKILL.md'), 'x');
  config.agents.find((x) => x.id === 'b').skill = 'skill-b';
  config.engine.binary = 'command-not-found-aw';
  const report = await check(config, { home: path.join(dir, 'home') });
  assert.equal(config.agents.find((x) => x.id === 'a').skill_installed, true);
  assert.equal(config.agents.find((x) => x.id === 'b').skill_installed, false);
  assert.equal(report.claude, null);
  assert.ok(report.notices.some((a) => /skill-b/.test(a)) && report.notices.some((a) => /No se encontró el comando/.test(a)));
});

test('workstations are inside their area\'s room', async () => {
  const { check, reportText } = await import('../server/preflight.mjs');
  const { mkdir, writeFile } = await import('node:fs/promises');
  const { config, dir } = await setup({});
  const sync = path.join(dir, 'home', '.claude', 'skills', 'synced', 'user_org', 'skill-b');
  await mkdir(sync, { recursive: true });
  await writeFile(path.join(sync, 'SKILL.md'), 'x');
  config.agents.find((x) => x.id === 'b').skill = 'skill-b';
  const report = await check(config, { home: path.join(dir, 'home'), withEngine: false });
  assert.equal(config.agents.find((x) => x.id === 'b').skill_installed, true);
  assert.match(reportText(report), /skill-b OK \(de tu cuenta\)/);
});

test('one can walk from any workstation to any other', async () => {
  let consolidations = 0;
  const { orch } = await setup({
    lead: (t) => (t.type === 'consolidation' ? (consolidations++, 'summary') : ONLY_A),
    a: 'Trabajo de A listo',
  });
  const t = orch.createRequest({ text: 'Solo A', agent: 'lead' });
  await waitFor(() => t.status === 'done');
  assert.equal(consolidations, 0);
  assert.equal(t.result, 'Trabajo de A listo');
  assert.equal(t.children.length, 1);
  assert.ok(t.activity.some((a) => /Entrega directa: el trabajo de Ana pasa tal cual/.test(a.text)));
});

test('each theme style builds its scene, lets everyone walk and draws without errors', async () => {
  const { orch } = await setup({ a: 'hecho por Ana' });
  const direct = orch.createRequest({ text: 'Ana, prepara la parte A' });
  assert.equal(direct.agent, 'a');
  assert.ok(direct.activity.some((x) => /Va directo a Ana/.test(x.text)));
  const chosen = orch.createRequest({ text: 'Ana, prepara la parte A', agent: 'b' });
  assert.equal(chosen.agent, 'b', 'si eliges otro destinatario, manda tu elección');
  const other = orch.createRequest({ text: 'Carlos, haz esto' });
  assert.equal(other.agent, orch.config.default_coordinator);
  await waitFor(() => direct.status === 'done');
});
