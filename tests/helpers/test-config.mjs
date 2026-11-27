import os from 'node:os';
import path from 'node:path';
import { normalizeConfig } from '../../server/config.mjs';

export function testConfig(dir = path.join(os.tmpdir(), 'aw-tests')) {
  return normalizeConfig(
    {
      office: { name: 'Oficina de prueba', company: 'Pruebas' },
      concurrency: { global: 3 },
      allowed_roots: [dir],
      workspace_root: path.join(dir, 'workspaces'),
      areas: [
        { id: 'reception', name: 'Recepción', color: '#5B6CFF' },
        { id: 'team', name: 'Equipo', color: '#E8613C' },
      ],
      agents: [
        { id: 'boss', name: 'Jefa', role: 'Coordina', area: 'reception', coordinator: true, delegates_to: '*' },
        { id: 'lead', name: 'Líder', role: 'Lidera', area: 'team', coordinator: true, delegates_to: ['a', 'b'] },
        { id: 'a', name: 'Ana', role: 'Hace A', area: 'team', skill: 'skill-a' },
        { id: 'b', name: 'Beto', role: 'Hace B', area: 'team' },
        { id: 'robot', name: 'Robot', role: 'Automatiza', area: 'reception', type: 'automaton' },
      ],
      commands: [
        { id: 'echo', name: 'Eco', command: ['node', '-e', 'console.log("hola desde el comando")'], folder: dir },
        { id: 'failure', name: 'Falla', command: ['node', '-e', 'process.exit(3)'], folder: dir },
        { id: 'slow', name: 'Lento', command: ['node', '-e', 'setTimeout(()=>{}, 60000)'], folder: dir, max_seconds: 1 },
      ],
      jobs: [{ id: 'seed', name: 'Semilla', type: 'reminder', schedule: '0 9 * * 1', text: 'Hola' }],
    },
    { projectRoot: dir },
  );
}

/** Scripted engine: each agent answers whatever `script[agentId]` says (text or function). */
export function scriptedEngine(script, { delay = 5 } = {}) {
  const calls = [];
  return {
    name: 'scripted',
    calls,
    async execute({ agent, task, prompt, system, signal: abortSignal, onEvent, extraDirs, readOnly = false, forbidden = [] }) {
      calls.push({ agent: agent.id, task: task.id, type: task.type, prompt, system, extraDirs, readOnly, forbidden, tools: agent.tools });
      onEvent({ type: 'tool', tool: 'Read', text: 'x.md' });
      await new Promise((resolve, reject) => {
        const t = setTimeout(resolve, delay);
        abortSignal.addEventListener('abort', () => {
          clearTimeout(t);
          const e = new Error('Cancelada');
          e.name = 'AbortError';
          reject(e);
        });
      });
      const r = script[agent.id];
      const text = typeof r === 'function' ? r(task, prompt) : r ?? `Resultado de ${agent.id}`;
      if (text instanceof Error) throw text;
      return { text: await text, session: null, cost: 0.01, turns: 3, tokens: { input: 10, output: 20, cache_read: 100, cache_created: 5 } };
    },
  };
}

export function waitFor(condition, { maximum = 6000, every = 10 } = {}) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      if (condition()) return resolve();
      if (Date.now() - start > maximum) return reject(new Error('Se agotó el tiempo esperando la condición'));
      setTimeout(check, every);
    };
    check();
  });
}
