// Practice engine: does not call any AI. Each agent follows the script of its
// craft, always the same: loads its skill, reads what was left for it, does the
// steps of its role and writes a real file with the STRUCTURE of its
// delivery (no made-up content). It shows the whole process
// —questions, dispatch, dependencies, delivery and rounds of changes— without
// using any quota.
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const DURATION = { Skill: 700, Read: 1100, Grep: 900, Glob: 700, WebSearch: 1800, WebFetch: 1500, Write: 2200, Edit: 1800, think: 1400 };

// '@previous' = read the delivery of each task it depends on; '@delivery' = write its file.
const CRAFT_GENERAL = { name: 'Entrega', file: 'delivery.md', steps: [['Read', 'el encargo'], '@previous', '@delivery'], sections: ['Resultado'] };

// Each team's script (crafts by skill, which director the general director sends each
// theme to, and which assignments each director builds) lives in team/simulation.json. Without
// a script, the simulation dispatches by the words in each agent's role and description.
const regex = (x) => (x instanceof RegExp ? x : typeof x === 'string' && x ? new RegExp(x, 'i') : null);
const OLD_STEPS = { '@previas': '@previous', '@entrega': '@delivery' };

export function prepareScript(raw = {}) {
  return {
    crafts: Object.fromEntries(Object.entries(raw.crafts ?? {}).map(([k, c]) => [k, { ...c, steps: (c.steps ?? []).map((st) => OLD_STEPS[st] ?? st) }])),
    themes: (raw.themes ?? []).map((t) => ({ ...t, pattern: regex(t.pattern) })).filter((t) => t.pattern && t.agent),
    plans: Object.fromEntries(Object.entries(raw.plans ?? {}).map(([k, v]) => [k, v.map((x) => ({ ...x, confirm: regex(x.confirm) }))])),
    questions: raw.questions ?? {},
  };
}

const WORD = /[a-záéíóúñü]{4,}/g;
const roots = (text) => new Set((String(text).toLowerCase().match(WORD) ?? []).map((w) => w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').slice(0, 5)));

/** Without a script: chooses whom to assign by the words in their role and description; if none fits, the first one. */
function genericPlan(agent, task, agentsById) {
  const text = roots(fullText(task));
  const candidates = agent.delegates_to.map((id) => agentsById?.get(id)).filter(Boolean);
  if (!candidates.length) return [];
  const points = (a) => [...roots(`${a.role} ${a.description}`)].filter((w) => text.has(w)).length;
  let chosen = candidates.filter((a) => points(a) > 0);
  if (!chosen.length) chosen = [candidates.find((a) => !a.coordinator) ?? candidates[0]];
  // In team order, each one starts from what the previous one left.
  return chosen.map((a, i) => ({ key: a.id, agent: a.id, title: `${a.role}: ${task.title}`.slice(0, 120), depends_on: i ? [chosen[i - 1].id] : [] }));
}

function aborted() {
  const e = new Error('Cancelada');
  e.name = 'AbortError';
  return e;
}

function wait(ms, abortSignal) {
  return new Promise((resolve, reject) => {
    if (abortSignal?.aborted) return reject(aborted());
    const t = setTimeout(() => {
      abortSignal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(aborted());
    };
    abortSignal?.addEventListener('abort', onAbort, { once: true });
  });
}

const fullText = (task) => [task.title, task.instructions, ...(task.answers ?? []).map((r) => r.answer), ...(task.changes ?? []).map((c) => c.text)].join('\n');

function planFor(agent, task, script, agentsById) {
  const text = fullText(task);
  const allowed = (list) => list.filter((s) => agent.delegates_to.includes(s.agent));
  if (script.plans[agent.id]) {
    const all = allowed(script.plans[agent.id]);
    let chosen = all.filter((s) => !s.confirm || s.confirm.test(text));
    if (!chosen.some((s) => s.confirm)) chosen = [...chosen, ...all.filter((s) => s.base && !chosen.includes(s))];
    const keys = new Set(chosen.map((s) => s.key));
    return all.filter((s) => keys.has(s.key)).map((s) => ({ key: s.key, agent: s.agent, title: s.title, depends_on: (s.depends_on ?? []).filter((d) => keys.has(d)) }));
  }
  if (script.themes.length) return allowed(script.themes.filter((r) => r.pattern.test(text)).map((r) => ({ key: r.agent, agent: r.agent, title: r.title, depends_on: [] })));
  return genericPlan(agent, task, agentsById);
}

/** A question with options: the script's or, without a script, the areas of those it can assign to. */
function questionOf(key, agent, script, agentsById) {
  const p = script.questions[key];
  if (Array.isArray(p) && p.length >= 3) return `${p[0]}\n${p.slice(1, 5).map((o) => `- ${o}`).join('\n')}`;
  const roles = [...new Set(agent.delegates_to.map((id) => agentsById?.get(id)?.role).filter(Boolean))].slice(0, 4);
  return roles.length >= 2 ? `¿Qué necesitas exactamente?\n${roles.map((r) => `- Algo de ${r.toLowerCase()}`).join('\n')}` : null;
}

const block = (name, content) => `\`\`\`${name}\n${content}\n\`\`\``;

export function createSimulatedEngine({ speed = 1, canDelegate = () => false, folderBase = null, script: rawScript = null, agents = [] } = {}) {
  const script = prepareScript(rawScript ?? {});
  const agentsById = new Map(agents.map((a) => [a.id, a]));
  const pause = (key, abortSignal) => wait(Math.round((DURATION[key] ?? 1000) / speed), abortSignal);

  async function use(tool, detail, abortSignal, onEvent, filePath) {
    onEvent({ type: 'tool', tool, text: detail, path: filePath });
    await pause(tool, abortSignal);
  }

  async function think(abortSignal, onEvent) {
    onEvent({ type: 'thinking' });
    await pause('think', abortSignal);
  }

  async function coordinate({ agent, task, prior, signal: abortSignal, onEvent }) {
    const change = task.round > 1 ? task.changes?.at(-1)?.text : null;
    await use('Read', change ? 'los cambios pedidos' : 'la petición', abortSignal, onEvent);
    await think(abortSignal, onEvent);

    if (task.type === 'consolidation') {
      for (const p of prior) await use('Read', `la entrega de ${p.agent}`, abortSignal, onEvent);
      const ok = prior.filter((p) => p.status === 'done');
      const bad = prior.filter((p) => p.status !== 'done');
      return [
        `Listo: el equipo terminó ${ok.length} de ${prior.length} ${prior.length === 1 ? 'encargo' : 'encargos'}${bad.length ? ` y ${bad.length} no se completaron` : ''}. Revisé las entregas y te las dejo juntas. Esto es una simulación: con Claude Code, cada parte trae trabajo real.`,
        '',
        '## Detalle',
        ...ok.map((p) => `- **${p.title}**, de ${p.agent}${p.files.length ? `: ${p.files.map((a) => path.basename(a)).join(', ')}` : ''}`),
        ...(bad.length ? ['', ...bad.map((p) => `- No se completó «${p.title}» (${p.agent}): ${p.error ?? p.status}`)] : []),
      ].join('\n');
    }

    const unclarified = !(task.answers?.length);
    if (task.type === 'request' && !task.parent && unclarified && task.instructions.trim().length < 20) {
      const p = questionOf('product', agent, script, agentsById);
      if (p) return block('question', p);
    }
    const plan = planFor(agent, task, script, agentsById);
    if (!plan.length) {
      const p = unclarified && !script.plans[agent.id] ? questionOf('area', agent, script, agentsById) : null;
      if (p) return block('question', p);
      return 'No encontré a quién encargarle esto en mi equipo. ¿Me dices de qué producto o área es? (Simulación.)';
    }
    const subtasks = plan.map((s) => ({
      ...s,
      instructions: [`${s.title}.`, '', `Petición original: ${task.instructions}`, ...(task.answers ?? []).map((r) => `Aclaración: ${r.answer}`), ...(change ? [`Cambios pedidos: ${change}`] : [])].join('\n'),
    }));
    const who = plan.map((s) => s.title.toLowerCase()).join('; ');
    return `${change ? 'Para aplicar los cambios, r' : 'R'}eparto el trabajo en ${plan.length} ${plan.length === 1 ? 'encargo' : 'encargos'}: ${who}.\n\n${block('delegate', JSON.stringify({ subtasks }, null, 1))}`;
  }

  async function workStep({ agent, task, signal: abortSignal, onEvent }) {
    const craft = script.crafts[agent.skill] ?? CRAFT_GENERAL;
    await use('Read', 'document.md', abortSignal, onEvent);
    await think(abortSignal, onEvent);
    const contribution = [`\n## ${agent.role} (${agent.name})`, '', `> Simulación: aquí va su aporte real sobre ${craft.sections.slice(0, 3).join(', ').toLowerCase()}.`, ''].join('\n');
    await appendFile(task.document, contribution);
    await use('Edit', 'document.md', abortSignal, onEvent, task.document);
    return [`Leí el documento y agregué mi parte de ${agent.role.toLowerCase()}.${task.step === task.total ? ' Con esto queda completo.' : ' Sigue el siguiente.'} (Simulación.)`, '', '## Detalle', `- ${task.document}`].join('\n');
  }

  async function work({ agent, task, prior, signal: abortSignal, onEvent }) {
    const craft = script.crafts[agent.skill] ?? CRAFT_GENERAL;
    const change = task.round > 1 ? task.changes?.at(-1)?.text : null;
    // The simulation never writes in real project folders: only in the office's work folder.
    const filePath = path.join(folderBase ? path.join(folderBase, agent.area) : agent.folder, `${task.folio ?? task.id}-${craft.file}`);
    const readOnly = Array.isArray(agent.tools) && !agent.tools.includes('Write');
    const returned = task.returns?.at(-1)?.reason ?? null;
    let steps = 0;
    for (const step of craft.steps) {
      if (step === '@previous') {
        for (const p of prior) {
          await use('Read', p.files[0] ? path.basename(p.files[0]) : `la entrega de ${p.agent}`, abortSignal, onEvent);
          steps++;
        }
      } else if (step === '@delivery') {
        await think(abortSignal, onEvent);
        if (readOnly) continue;
        const content = [
          `# ${craft.name}: ${task.title}`,
          '',
          `> Simulación. Este archivo muestra la estructura de la entrega de ${agent.name} (${agent.role}). Con el motor Claude Code, cada sección se llena con trabajo real.`,
          '',
          '## Encargo',
          task.instructions.slice(0, 1200),
          ...(change ? ['', '## Cambios pedidos', change] : []),
          ...craft.sections.flatMap((s) => ['', `## ${s}`, '(por hacer con el motor real)']),
          '',
        ].join('\n');
        await mkdir(path.dirname(filePath), { recursive: true });
        await writeFile(filePath, content);
        await use('Write', path.basename(filePath), abortSignal, onEvent, filePath);
        steps++;
      } else {
        await use(step[0], step[1], abortSignal, onEvent);
        steps++;
      }
    }
    return [
      `Listo, dejé armada la estructura de «${craft.name}».${prior.length ? ` Partí de lo que hicieron antes: ${prior.map((p) => p.title.toLowerCase()).join('; ')}.` : ''}${change ? ` Tuve en cuenta tus cambios: «${change}».` : ''}${returned ? ` Corregí lo que me devolvieron: «${returned}».` : ''} Es una simulación: con Claude Code, cada sección trae trabajo real.`,
      '',
      '## Detalle',
      `- Pasos de su oficio: ${steps}. Secciones: ${craft.sections.join(', ').toLowerCase()}.`,
      readOnly ? '- Trabaja en solo lectura: su informe va en esta respuesta.' : `- Archivo: ${filePath}`,
    ].join('\n');
  }

  return {
    name: 'simulated',

    async execute(ctx) {
      const { agent, task, signal: abortSignal, onEvent } = ctx;
      const prior = ctx.prior ?? [];
      onEvent({ type: 'status', text: 'Sesión de práctica iniciada.' });
      if (agent.skill) await use('Skill', agent.skill, abortSignal, onEvent);
      let text;
      if (task.type === 'step') text = await workStep({ agent, task, signal: abortSignal, onEvent });
      else if (task.type === 'consolidation' || canDelegate(agent, task)) text = await coordinate({ agent, task, prior, signal: abortSignal, onEvent });
      else text = await work({ agent, task, prior, signal: abortSignal, onEvent });
      return { text, session: null, cost: 0 };
    },
  };
}
