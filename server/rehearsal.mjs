// Rehearsals and metrics.
//
// A rehearsal is a real request (real Claude Code sessions, with the real skills
// and data) that stops right before what is expensive or cannot be
// undone: producing video, audio or images, publishing, writing to Notion,
// Docs, Google or a repository. The agents do their part of thinking,
// researching and drafting, and describe what they would do in the steps they skip.
// It is used to measure how well and how fast the office works.
//
// The metrics come from the data the office already keeps for each task, so
// they work the same for any request, rehearsal or not.
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { statusName } from './labels.mjs';

// Tools that never change anything outside the session.
const READ = new Set(['Read', 'Skill', 'ToolSearch', 'WebSearch', 'WebFetch']);
const BASH_READ = /^(grep|ls|wc|cat|head|tail|file|stat|ffprobe|du|tree)\b/; // no find: it accepts -exec and -delete
const GIT_READ = /\b(log|show|status|diff|rev-parse|branch|ls-files|blame|describe)\b/;
const GIT_WRITE = /\b(commit|push|pull|checkout|switch|reset|add|rm|mv|merge|rebase|stash|tag|clean|restore|apply|cherry-pick|fetch|clone|init)\b/;
const MCP_READ = /(^|[_-])(read|get|guide|query|search|fetch|list|view|whoami|info|status)([_-]|$)/i;
const MCP_WRITE = /(create|update|write|delete|send|move|upload|set|edit|trash|share|copy|publish|replace|insert|remove|label|reply|forward|draft|apply|resolve|restore|execute|transition|comment|duplicate|spawn|stop|cancel)/i;

/** What a rehearsal session is forbidden even if the permission mode would accept it. */
export const FORBIDDEN_IN_REHEARSAL = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'RemoteTrigger'];

/**
 * Keeps only the read tools. For a whole connector (mcp__server) there is
 * no way to know what each tool does, so it does not pass; named tools
 * pass if their name is a read one.
 */
export function rehearsalTools(list = []) {
  return list.filter((h) => {
    if (READ.has(h)) return true;
    const bash = /^Bash\((.*)\)$/.exec(h);
    if (bash) {
      const cmd = bash[1].replace(/:\*$/, '').trim();
      if (/^git\b/.test(cmd)) return GIT_READ.test(cmd) && !GIT_WRITE.test(cmd);
      return BASH_READ.test(cmd);
    }
    if (h.startsWith('mcp__')) {
      const parts = h.split('__');
      if (parts.length < 3) return false;
      const name = parts.slice(2).join('__');
      return MCP_READ.test(name) && !MCP_WRITE.test(name);
    }
    return false;
  });
}

export function rehearsalText(person = 'quien usa la oficina') {
  return [
    '## Esto es un ensayo',
    `${person.charAt(0).toUpperCase()}${person.slice(1)} está midiendo cómo trabaja la oficina. Haz tu parte de verdad: lee, investiga, piensa, decide y redacta como en un trabajo real, con tu skill y los datos reales.`,
    'Frena justo antes de producir o publicar. En este ensayo no puedes crear ni cambiar archivos, ni generar video, audio o imágenes, ni publicar o escribir en Notion, Claude Docs, Google, una página web o un repositorio. Aunque tu skill o tus instrucciones digan que guardes, publiques o produzcas, no lo hagas.',
    'Por cada paso que te saltes, escribe en tu entrega una sección «## Lo que haría» con: qué harías, con qué herramienta o comando, qué archivo o resultado saldría, dónde quedaría y cuánto tardaría aproximadamente.',
    'Todo lo que en un trabajo real iría en un archivo (brief, guion, informe, JSON de la semana), entrégalo completo en tu respuesta.',
    'Si eres coordinador, reparte y consolida igual que en un trabajo real: también se mide.',
    'Pregunta solo lo que preguntarías en un trabajo real.',
  ];
}

const sec = (ms) => Math.round((ms ?? 0) / 1000);

function tree(root, tasks) {
  return [...tasks.values()].filter((t) => t.id === root.id || t.root === root.id).sort((a, b) => a.created - b.created);
}

/** Numbers of a request and of each agent that worked on it. */
export function measure(root, tasks, agentsById, now = Date.now()) {
  const all = tree(root, tasks);
  const end = root.finished ?? now;
  const tokens = { input: 0, output: 0, cache_read: 0, cache_created: 0 };
  const byAgent = new Map();
  let work = 0;
  let dispatch = 0;
  let specialists = 0;
  let consolidation = 0;
  let answerWaiting = 0;
  let sessions = 0;
  let turns = 0;
  let cost = 0;
  let questions = 0;
  let returns = 0;

  for (const t of all) {
    const a = agentsById.get(t.agent);
    const ms = t.work_ms ?? 0;
    work += ms;
    if (t.type === 'consolidation') consolidation += ms;
    else if (a?.coordinator && (t.children ?? []).length) dispatch += ms;
    else specialists += ms;
    sessions += t.sessions ?? (t.work_ms ? 1 : 0);
    turns += t.turns ?? 0;
    cost += t.cost_usd ?? 0;
    for (const k of Object.keys(tokens)) tokens[k] += t.tokens?.[k] ?? 0;
    questions += t.answers?.length ?? 0;
    if (t.status === 'question') questions += 1;
    returns += t.returns?.length ?? 0;
    for (const r of t.answers ?? []) if (r.since && r.t) answerWaiting += r.t - r.since;
    if (t.status === 'question' && t.question?.t) answerWaiting += now - t.question.t;

    const row = byAgent.get(t.agent) ?? {
      agent: t.agent,
      name: a?.name ?? t.agent,
      role: a?.role ?? '',
      model: t.model ?? a?.model ?? null,
      assignments: 0,
      work_sec: 0,
      sessions: 0,
      turns: 0,
      tokens_out: 0,
      tokens_in: 0,
      cost_usd: 0,
      tools: {},
      questions: 0,
      returned: 0,
    };
    row.assignments += 1;
    row.work_sec += sec(ms);
    row.sessions += t.sessions ?? (t.work_ms ? 1 : 0);
    row.turns += t.turns ?? 0;
    row.tokens_out += t.tokens?.output ?? 0;
    row.tokens_in += (t.tokens?.input ?? 0) + (t.tokens?.cache_read ?? 0) + (t.tokens?.cache_created ?? 0);
    row.cost_usd += t.cost_usd ?? 0;
    row.questions += (t.answers?.length ?? 0) + (t.status === 'question' ? 1 : 0);
    row.returned += t.returns?.length ?? 0;
    for (const [name, n] of Object.entries(t.tool_usage ?? {})) row.tools[name] = (row.tools[name] ?? 0) + n;
    byAgent.set(t.agent, row);
  }

  const total = end - root.created;
  return {
    folio: root.folio,
    title: root.title,
    rehearsal: Boolean(root.rehearsal),
    status: root.status,
    created: root.created,
    finished: root.finished ?? null,
    total_sec: sec(total),
    work_sec: sec(work),
    dispatch_sec: sec(dispatch),
    specialists_sec: sec(specialists),
    consolidation_sec: sec(consolidation),
    answer_wait_sec: sec(answerWaiting),
    // What was neither work nor waiting for your answer: queue, session starts and handoffs.
    others_sec: Math.max(0, sec(total) - sec(answerWaiting) - sec(criticalRoute(root, tasks))),
    sessions,
    turns,
    tokens,
    cost_usd: Math.round(cost * 100) / 100,
    questions,
    returns,
    assignments: all.filter((t) => t.type === 'subtask').length,
    path: filePath(root, tasks, agentsById),
    agents: [...byAgent.values()].map((f) => ({ ...f, cost_usd: Math.round(f.cost_usd * 100) / 100 })),
  };
}

// Work time along the longest chain (what could not be done in parallel).
function criticalRoute(t, tasks) {
  const own = t.work_ms ?? 0;
  const children = (t.children ?? []).map((id) => tasks.get(id)).filter(Boolean);
  if (!children.length) return own;
  const work = children.filter((h) => h.type !== 'consolidation');
  const end = new Map();
  const compute = (h) => {
    if (end.has(h.id)) return end.get(h.id);
    const before = Math.max(0, ...(h.depends_on ?? []).map((id) => tasks.get(id)).filter(Boolean).map(compute));
    const v = before + criticalRoute(h, tasks);
    end.set(h.id, v);
    return v;
  };
  const team = Math.max(0, ...work.map(compute));
  const closing = children.filter((h) => h.type === 'consolidation').reduce((s, h) => s + (h.work_ms ?? 0), 0);
  return own + team + closing;
}

function filePath(t, tasks, agentsById, level = 0) {
  const name = agentsById.get(t.agent)?.name ?? t.agent;
  const lines = [`${'  '.repeat(level)}${t.folio} ${name}${t.type === 'consolidation' ? ' (consolida)' : ''}`];
  for (const id of t.children ?? []) {
    const h = tasks.get(id);
    if (h) lines.push(...filePath(h, tasks, agentsById, level + 1));
  }
  return level ? lines : lines.join('\n');
}

const clock = (s) => (s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`);
const thousands = (n) => Number(n ?? 0).toLocaleString('es-CO');

export function report(m) {
  const date = new Date(m.created).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
  const lines = [
    `# ${m.rehearsal ? 'Ensayo' : 'Medición'} ${m.folio}: ${m.title}`,
    '',
    `${date}. Estado: ${statusName(m.status)}.`,
    '',
    '## Tiempos',
    '',
    '| | |',
    '|---|---|',
    `| De principio a fin | ${clock(m.total_sec)} |`,
    `| Repartir (coordinadores) | ${clock(m.dispatch_sec)} |`,
    `| Trabajo de especialistas (sumado; pueden ir en paralelo) | ${clock(m.specialists_sec)} |`,
    `| Consolidar | ${clock(m.consolidation_sec)} |`,
    `| Esperando tu respuesta | ${clock(m.answer_wait_sec)} |`,
    `| Fila, arranques y traspasos | ${clock(m.others_sec)} |`,
    '',
    '## Volumen',
    '',
    `- ${m.assignments} encargos, ${m.sessions} sesiones, ${m.turns} turnos.`,
    `- Tokens: ${thousands(m.tokens.output)} escritos; ${thousands(m.tokens.input + m.tokens.cache_read + m.tokens.cache_created)} leídos (${thousands(m.tokens.cache_read)} desde caché).`,
    `- Equivalente en la API: US$ ${m.cost_usd.toFixed(2)} (con el plan Max no se cobra).`,
    `- Preguntas: ${m.questions}. Devoluciones: ${m.returns}.`,
    '',
    '## Ruta',
    '',
    '```',
    m.path,
    '```',
    '',
    '## Por agente',
    '',
    '| Agente | Modelo | Encargos | Trabajo | Turnos | Tokens escritos | US$ | Herramientas |',
    '|---|---|---|---|---|---|---|---|',
    ...m.agents.map((a) => `| ${a.name} | ${a.model ?? '—'} | ${a.assignments} | ${clock(a.work_sec)} | ${a.turns} | ${thousands(a.tokens_out)} | ${a.cost_usd.toFixed(2)} | ${Object.entries(a.tools).map(([k, v]) => `${k} ×${v}`).join(', ') || '—'} |`),
    '',
  ];
  return lines.join('\n');
}

const COLUMNS = ['date', 'folio', 'title', 'status', 'total_sec', 'dispatch_sec', 'specialists_sec', 'consolidation_sec', 'answer_wait_sec', 'others_sec', 'assignments', 'sessions', 'turns', 'tokens_written', 'tokens_read', 'cost_usd', 'questions', 'returns', 'agents'];

function csvRow(m) {
  const values = {
    date: new Date(m.created).toISOString(),
    folio: m.folio,
    title: m.title,
    status: m.status,
    total_sec: m.total_sec,
    dispatch_sec: m.dispatch_sec,
    specialists_sec: m.specialists_sec,
    consolidation_sec: m.consolidation_sec,
    answer_wait_sec: m.answer_wait_sec,
    others_sec: m.others_sec,
    assignments: m.assignments,
    sessions: m.sessions,
    turns: m.turns,
    tokens_written: m.tokens.output,
    tokens_read: m.tokens.input + m.tokens.cache_read + m.tokens.cache_created,
    cost_usd: m.cost_usd,
    questions: m.questions,
    returns: m.returns,
    agents: m.agents.map((a) => a.name).join(' / '),
  };
  return COLUMNS.map((c) => {
    const v = String(values[c] ?? '');
    return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  }).join(',');
}

const slug = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'rehearsal';

/**
 * When a rehearsal closes, it leaves the metrics and each assignment's delivery in
 * workspaces/rehearsals/<folio>-<title>/, and adds a row to workspaces/rehearsals/metrics.csv
 * to compare rehearsals with each other.
 */
export async function saveRehearsal({ folderBase, root, tasks, agentsById, now }) {
  const m = measure(root, tasks, agentsById, now);
  const base = path.join(folderBase, 'rehearsals');
  const folder = path.join(base, `${root.folio}-${slug(root.title)}`);
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'metrics.md'), report(m));
  await writeFile(path.join(folder, 'metrics.json'), `${JSON.stringify(m, null, 2)}\n`);
  for (const t of tree(root, tasks)) {
    if (!t.result && !t.error) continue;
    const name = agentsById.get(t.agent)?.name ?? t.agent;
    const type = t.type === 'consolidation' ? '-consolidation' : '';
    await writeFile(path.join(folder, `${t.folio}${type}-${slug(name)}.md`), `# ${t.folio} ${t.title}\n\n${name}. Estado: ${statusName(t.status)}.\n\n${t.result ?? `Error: ${t.error}`}\n`);
  }
  const csv = path.join(base, 'metrics.csv');
  const exists = await readFile(csv, 'utf8').then(() => true, () => false);
  await appendFile(csv, `${exists ? '' : `${COLUMNS.join(',')}\n`}${csvRow(m)}\n`);
  return { folder, metrics: m };
}
