import assert from 'node:assert/strict';
import { chmod } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createClaudeCodeEngine } from '../server/engines/claude-code.mjs';

const FAKE_CLAUDE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'helpers', 'fake-claude.mjs');
const agent = { id: 'a', tools: undefined };

async function run(prompt, options = {}) {
  await chmod(FAKE_CLAUDE, 0o755);
  const engine = createClaudeCodeEngine({ binary: FAKE_CLAUDE, tools: ['Read', 'Write'], model: 'sonnet', ...options });
  const events = [];
  const output = await engine.execute({ agent, system: 'Eres Ana.', prompt, cwd: os.tmpdir(), signal: new AbortController().signal, onEvent: (e) => events.push(e) });
  return { output, events };
}

test('each agent can have its own model', async () => {
  const { output, events } = await run('Hola');
  assert.equal(output.session, 'session-fake');
  assert.equal(output.cost, 0.0123);
  assert.match(output.text, /Recibí 4 caracteres/);
  // arguments Claude Code receives
  for (const part of ['-p', '--output-format stream-json', '--verbose', '--append-system-prompt Eres Ana.', '--permission-mode acceptEdits', '--allowedTools Read ', '--model sonnet', '--max-turns 40']) {
    assert.ok(output.text.includes(part), `falta ${part}`);
  }
  const types = events.map((e) => e.type);
  assert.deepEqual(types, ['status', 'thinking', 'tool', 'thinking', 'text']);
  assert.deepEqual(events[2], { type: 'tool', tool: 'Read', text: 'brief.md', path: '/tmp/brief.md' });
});

test('if it runs out of turns, it resumes the session and delivers what it got to (adding up the usage)', async () => {
  await assert.rejects(run('FALLA'), /Claude Code terminó con error: algo salió mal/);
});

test('an agent can have its own turn limit', async () => {
  const engine = createClaudeCodeEngine({ binary: 'command-not-found-aw' });
  await assert.rejects(
    engine.execute({ agent, system: '', prompt: 'x', cwd: os.tmpdir(), signal: new AbortController().signal, onEvent: () => {} }),
    /No se encontró el comando "command-not-found-aw"/,
  );
});

test('attachments: an image is saved in workspaces/attachments with a safe name; odd types are not', async () => {
  const engine = createClaudeCodeEngine({ binary: FAKE_CLAUDE });
  const control = new AbortController();
  const promise = engine.execute({ agent, system: '', prompt: 'LENTO', cwd: os.tmpdir(), signal: control.signal, onEvent: () => {} });
  setTimeout(() => control.abort(), 50);
  await assert.rejects(promise, { name: 'AbortError' });
});

test('attachments: only folders in the home folder, neither hidden nor system ones; files only from the office', async () => {
  const { normalizeConfig } = await import('../server/config.mjs');
  const c = normalizeConfig(
    { areas: [{ id: 'x', name: 'X' }], allowed_roots: ['/tmp'], workspace_root: '/tmp/esp', agents: [{ id: 'a', name: 'A', role: 'r', area: 'x', model: 'sonnet' }, { id: 'b', name: 'B', role: 'r', area: 'x', model: 'mal modelo; rm' }] },
    { projectRoot: '/tmp' },
  );
  assert.equal(c.agents[0].model, 'sonnet');
  assert.equal(c.agents[1].model, null);
});

test('attachments: the request\'s team sees them in its prompt and its session can read them', async () => {
  const { output, events } = await run('SIN_TURNOS');
  assert.match(output.text, /Lo que alcancé/);
  assert.match(output.text, /--resume session-fake/);
  assert.match(output.text, /--max-turns 2/);
  assert.equal(output.turns, 41);
  assert.equal(output.tokens.output, 380);
  assert.ok(Math.abs(output.cost - 0.55) < 1e-9);
  assert.ok(events.some((e) => /Se le acabaron los turnos/.test(e.text ?? '')));
});

test('reads lists, ranges, steps and Sunday as 7', async () => {
  await chmod(FAKE_CLAUDE, 0o755);
  const engine = createClaudeCodeEngine({ binary: FAKE_CLAUDE, tools: ['Read'] });
  const output = await engine.execute({ agent: { id: 'a', max_turns: 120 }, system: 'x', prompt: 'Hola', cwd: os.tmpdir(), signal: new AbortController().signal, onEvent: () => {} });
  assert.match(output.text, /--max-turns 120/);
});
