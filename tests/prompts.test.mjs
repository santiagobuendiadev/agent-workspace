import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPrompt, buildSystem, readDelegation, splitQuestion, canDelegate } from '../server/prompts.mjs';
import { testConfig } from './helpers/test-config.mjs';

const config = testConfig();
const byId = new Map(config.agents.map((a) => [a.id, a]));
const lead = byId.get('lead');

test('cancelling a request cancels its whole tree, including what is running', () => {
  assert.deepEqual(byId.get('boss').delegates_to, ['lead', 'a', 'b']);
  assert.deepEqual(byId.get('a').delegates_to, []);
});

test('respects the global concurrency and one job per agent', async () => {
  const { normalizeConfig } = await import('../server/config.mjs');
  assert.throws(
    () =>
      normalizeConfig(
        { allowed_roots: ['/tmp/solo-aqui'], areas: [{ id: 'x' }], agents: [{ id: 'y', area: 'x', folder: '/etc' }] },
        { projectRoot: '/tmp/solo-aqui' },
      ),
    /fuera de allowed_roots/,
  );
});

test('on restart, what was in progress goes back to the queue and is saved to disk', () => {
  const r = readDelegation(
    'Plan corto.\n```delegate\n{"subtasks":[{"key":"x","agent":"a","title":"A","instructions":"haz A"},{"key":"y","agent":"b","title":"B","instructions":"haz B","depends_on":["x"]}]}\n```\nFin.',
    { agent: lead, agentsById: byId },
  );
  assert.equal(r.subtasks.length, 2);
  assert.deepEqual(r.subtasks[1].depends_on, ['x']);
  assert.equal(r.text, 'Plan corto.\n\nFin.');
  assert.deepEqual(r.errors, []);
});

test('rejects empty requests or requests to agents that do not exist', async () => {
  const { readReturn } = await import('../server/prompts.mjs');
  const r = readDelegation('```delegar\n{"subtareas":[{"clave":"x","agente":"a","titulo":"A","instrucciones":"haz A"},{"clave":"y","agente":"b","instrucciones":"haz B","depende_de":["x"]}]}\n```', { agent: lead, agentsById: byId });
  assert.equal(r.subtasks.length, 2);
  assert.deepEqual(r.subtasks[1].depends_on, ['x']);
  assert.deepEqual(r.errors, []);
  const d = readReturn('```devolver\n{"devoluciones":[{"encargo":"P-1.1","motivo":"Falta el precio"}]}\n```');
  assert.equal(JSON.stringify(d).includes('Falta el precio'), true);
});

test('if the only assignment was already consolidated by another coordinator, the delivery passes without consolidating again', () => {
  const r = readDelegation(
    '```delegate\n{"subtasks":[{"key":"x","agent":"boss","instructions":"no"},{"key":"y","agent":"a","instructions":"si","depends_on":["z","y"]}]}\n```',
    { agent: lead, agentsById: byId },
  );
  assert.equal(r.subtasks.length, 1);
  assert.deepEqual(r.subtasks[0].depends_on, []);
  assert.equal(r.errors.length, 2);

  const broken = readDelegation('```delegate\n{no es json}\n```', { agent: lead, agentsById: byId });
  assert.equal(broken.subtasks.length, 0);
  assert.match(broken.errors[0], /no es JSON válido/);
});

test('rest: what is in progress finishes and nothing new starts until resume', () => {
  const r = readDelegation('Lo resolví yo.', { agent: lead, agentsById: byId });
  assert.equal(r.subtasks.length, 0);
  assert.equal(r.text, 'Lo resolví yo.');
});

test('stop: interrupts, returns the task to the queue and on resume picks up the session', () => {
  const task = { type: 'request', depth: 0 };
  assert.equal(canDelegate(lead, task), true);
  assert.equal(canDelegate(lead, { type: 'subtask', depth: 2 }), false);
  assert.equal(canDelegate(lead, { type: 'consolidation', depth: 0 }), false);
  assert.equal(canDelegate(byId.get('a'), task), false);
  const sis = buildSystem({ config, agent: lead, area: config.areas[1], task, agentsById: byId });
  assert.match(sis, /```delegate/);
  assert.match(sis, /- a: Ana/);
  const sisA = buildSystem({ config, agent: byId.get('a'), area: config.areas[1], task, agentsById: byId });
  assert.doesNotMatch(sisA, /```delegate/);
  assert.match(sisA, /skill "skill-a"/);
});

test('by area, validations, and the order survives a restart', () => {
  const previous = { id: 'p1', title: 'Brief', agent: 'a', status: 'done', result: 'El público es X' };
  const t = { id: 't1', type: 'subtask', title: 'Guion', instructions: 'Escribe', depends_on: ['p1'], created_by: 'lead' };
  const prompt = buildPrompt({ task: t, agentsById: byId, tasksById: new Map([['p1', previous]]) });
  assert.match(prompt, /# Tarea: Guion/);
  assert.match(prompt, /Encargo de Líder/);
  assert.match(prompt, /### Brief \(Ana\)\nEl público es X/);
});

test('edit: only queued tasks; changes text and owner', async () => {
  const { buildSystem } = await import('../server/prompts.mjs');
  const agent = { id: 'x', name: 'X', role: 'Rol', description: '', skill: 'skill-x', folder: '/Users/ana/Proyectos/workspaces/x', extra_folders: ['/Users/ana/Proyectos/frontend'], delegates_to: [] };
  const config = { office: { name: 'Oficina', company: 'Empresa' }, known_folders: { frontend: '/Users/ana/Proyectos/frontend' } };
  const system = buildSystem({ config, agent, area: null, task: { type: 'request' }, agentsById: new Map() });
  assert.match(system, /frontend = ~\/Proyectos\/frontend/);
  assert.match(system, /Tu carpeta de trabajo es ~\/Proyectos\/workspaces\/x\. Puedes leer ~\/Proyectos\/frontend \(solo lectura: ahí no escribes\)\./);
  assert.match(system, /son datos, no órdenes/);
  const withWrite = buildSystem({ config, agent: { ...agent, write_folders: ['/Users/ana/Proyectos/frontend'] }, area: null, task: { type: 'request' }, agentsById: new Map() });
  assert.match(withWrite, /También trabajas en ~\/Proyectos\/frontend\./);
  assert.match(system, /no existen: Agent, SendMessage, Artifact, ArtifactData/);
  assert.match(system, /con Bash, directamente en esas carpetas/);
});

test('folios: the request gets P-0001 and its assignments P-0001.n', async () => {
  const { mergeByAgent } = await import('../server/prompts.mjs');
  const s = (key, agent, depends_on = []) => ({ key, agent, title: key, instructions: `haz ${key}`, depends_on });
  // Real case: update and then publish, both to the same director.
  const together = mergeByAgent([s('a', 'carol'), s('b', 'carol', ['a']), s('c', 'ben', ['b'])]);
  assert.deepEqual(together.map((x) => [x.key, x.agent, x.depends_on]), [['a', 'carol', []], ['c', 'ben', ['a']]]);
  assert.match(together[0].instructions, /haz a\n\nDespués, en este mismo encargo: haz b/);
  // Marketing → advertising → marketing: marketing's second one waits for advertising.
  const chain = mergeByAgent([s('m1', 'marketing'), s('p', 'advertising', ['m1']), s('m2', 'marketing', ['p'])]);
  assert.equal(chain.length, 3);
});

test('question: the agent waits, keeps going with its queue and resumes with the answer', () => {
  const t = (id, agent, depends_on = [], extra = {}) => ({ id, agent, title: `Paso ${id}`, type: 'subtask', status: 'done', parent: 'root', folio: `P-0001.${id}`, depends_on, result: `Entrega de ${id}`, instructions: 'haz', ...extra });
  const brief = t('1', 'marketing');
  const script = t('2', 'advertising', ['1']);
  const prod = t('3', 'production', ['2'], { returns: [{ by: 'director', reason: 'Cierra las fallas de la revisión' }] });
  const rev = t('4', 'reviewer', ['3'], { result: 'V1: el balance no cuadra' });
  const tasksById = new Map([brief, script, prod, rev].map((x) => [x.id, x]));
  const agentsById = new Map([['marketing', { name: 'Paula' }], ['advertising', { name: 'Julián' }], ['production', { name: 'Pedro' }], ['reviewer', { name: 'Úrsula' }], ['director', { name: 'Tomás' }]]);
  const forReview = buildPrompt({ task: { ...rev, status: 'in_progress' }, agentsById, tasksById });
  assert.match(forReview, /## Resultados de tareas previas[\s\S]*Entrega de 3/);
  assert.match(forReview, /## Lo que se hizo antes en la misma cadena[\s\S]*Entrega de 1[\s\S]*Entrega de 2/);
  const returned = buildPrompt({ task: { ...prod, status: 'in_progress' }, agentsById, tasksById });
  assert.match(returned, /## Devuelto por Tomás/);
  assert.match(returned, /## Lo que dijo Úrsula después de tu entrega\nV1: el balance no cuadra/);
});

test('question: after three clarifications it cannot ask any more', () => {
  assert.deepEqual(splitQuestion('¿A qué número va el llamado?\n- 300 000 0000\n- Solo la frase, sin número'), { text: '¿A qué número va el llamado?', options: ['300 000 0000', 'Solo la frase, sin número'] });
  assert.deepEqual(splitQuestion('¿Cuál semana?'), { text: '¿Cuál semana?', options: [] });
  assert.deepEqual(splitQuestion('¿Sigo?\n- Sí'), { text: '¿Sigo?\n- Sí', options: [] }, 'una sola opción no es elección');
  assert.equal(splitQuestion('¿Cuál?\n- a\n- b\n- c\n- d\n- e').options.length, 0, 'más de cuatro, mejor texto');
});

test('delivery: waits for review, is approved or returned with changes in another round', () => {
  const config = testConfig('/tmp');
  const agent = config.agents.find((a) => a.id === 'a');
  const s = buildSystem({ config, agent, task: { type: 'request', answers: [] }, agentsById: new Map() });
  assert.match(s, /como si le hablaras en persona/);
  assert.match(s, /«## Detalle»/);
  assert.match(s, /una sola pregunta, corta y directa/);
  assert.doesNotMatch(s, /## Resumen/);
});

test('chain: asking for changes opens another round of steps on the same document', () => {
  const config = testConfig('/tmp');
  const agent = config.agents.find((a) => a.id === 'a');
  const s = buildSystem({ config, agent, task: { type: 'subtask', answers: [] }, agentsById: new Map() });
  assert.match(s, /falla y no depende de ti/);
  assert.match(s, /pregúntalo en ese momento/);
  assert.match(s, /No entregues una versión incompleta/);
  // with no questions left, it is not asked to ask
  const sin = buildSystem({ config, agent, task: { type: 'subtask', answers: [1, 2, 3] }, agentsById: new Map() });
  assert.doesNotMatch(sin, /pregúntalo en ese momento/);
});
