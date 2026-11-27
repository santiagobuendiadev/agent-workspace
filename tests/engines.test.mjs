// Engines for other AIs: Codex CLI, Gemini CLI, Antigravity CLI and an
// OpenAI-compatible API. Tested with fake programs and a fake fetch.
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { normalizeConfig } from '../server/config.mjs';
import { createAntigravityEngine } from '../server/engines/antigravity.mjs';
import { createApiEngine } from '../server/engines/api.mjs';
import { createEngine, detectEngines, engineDisplayName, detectionText } from '../server/engines/catalog.mjs';
import { createCodexEngine } from '../server/engines/codex.mjs';
import { modelFor, permissionsOf } from '../server/engines/common.mjs';
import { createGeminiEngine } from '../server/engines/gemini.mjs';
import { buildSystem } from '../server/prompts.mjs';
import { check } from '../server/preflight.mjs';
import { testConfig } from './helpers/test-config.mjs';

const FAKE_AI_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'helpers', 'fake-ai.mjs');
const writer = { id: 'a', tools: ['Read', 'Write', 'Edit', 'Bash(grep:*)', 'Bash(node build/film.cjs:*)', 'WebSearch'] };
const reader = { id: 'b', tools: ['Read', 'Bash(ls:*)'] };

async function run(create, type, { agent = writer, prompt = 'Hola', ...rest } = {}) {
  await chmod(FAKE_AI_SCRIPT, 0o755);
  process.env.FAKE_AI = type;
  const engine = create({ binary: FAKE_AI_SCRIPT, model: 'model-office', max_minutes: 1 });
  const events = [];
  const output = await engine.execute({ agent, system: 'Eres Ana.', prompt, cwd: os.tmpdir(), extraDirs: ['/tmp/extra', '/tmp/solo-leer'], readDirs: ['/tmp/solo-leer'], signal: new AbortController().signal, onEvent: (e) => events.push(e), ...rest });
  return { output, events };
}

test('export: finds tokens, keys, personal paths and team names', () => {
  assert.deepEqual(permissionsOf({ agent: writer }), { allowed: writer.tools, writes: true, web: true, commands: ['grep', 'node build/film.cjs'] });
  assert.equal(permissionsOf({ agent: reader }).writes, false);
  assert.equal(permissionsOf({ agent: writer, readOnly: true }).writes, false, 'un ensayo nunca escribe');
  assert.equal(modelFor({ model: 'sonnet' }, 'gpt-5.1'), 'gpt-5.1', 'un modelo de Claude no se le pasa a otra IA');
  assert.equal(modelFor({ model: 'llama3.2:3b' }, 'gpt-5.1'), 'llama3.2:3b');
});

test('export: the private words come from the team and from team/private.txt', async () => {
  const { output, events } = await run(createCodexEngine, 'codex');
  assert.equal(output.session, 'thread-fake');
  assert.deepEqual(output.tokens, { input: 100, output: 25, cache_read: 40, cache_created: 0 });
  for (const part of ['exec --json --skip-git-repo-check', '--sandbox workspace-write', 'developer_instructions="Eres Ana."', 'web_search="live"', '-m model-office', '--add-dir /tmp/extra']) assert.ok(output.text.includes(part), `falta ${part}`);
  assert.ok(!output.text.includes('--add-dir /tmp/solo-leer'), 'una carpeta de solo lectura no se abre para escribir');
  assert.match(output.text, /Recibí 4 caracteres/, 'el encargo va por la entrada');
  assert.deepEqual(events.map((e) => e.type), ['status', 'thinking', 'tool', 'tool', 'text']);
  assert.deepEqual(events[2], { type: 'tool', tool: 'Bash', text: 'ls' });
  assert.equal(events[3].path, '/tmp/nota.md');

  const only = await run(createCodexEngine, 'codex', { agent: reader });
  assert.match(only.output.text, /--sandbox read-only/);
  assert.match(only.output.text, /web_search="disabled"/);
  assert.ok(!only.output.text.includes('--add-dir'));
});

test('export: never writes inside the project or over a folder with files, and never copies team/ or data/', async () => {
  const r = await run(createCodexEngine, 'codex', { resumeSession: 'thread-1' });
  assert.match(r.output.text, /resume thread-1 -$/);
  const lost = await run(createCodexEngine, 'codex', { resumeSession: 'lost' });
  assert.ok(!lost.output.text.includes('resume'));
  assert.ok(lost.events.some((e) => /No se pudo retomar/.test(e.text ?? '')));
});

test('export: authorship (LICENSE copyright and package.json author) can carry your name; nothing else', async () => {
  await assert.rejects(run(createCodexEngine, 'codex', { prompt: 'FALLA' }), (e) => /Codex CLI .*algo salió mal/.test(e.message) && e.usage?.session === 'thread-fake');
});

test('export: --author is read as «Name <email>»', async () => {
  const { output, events } = await run(createGeminiEngine, 'gemini');
  assert.equal(output.session, 'session-gemini');
  assert.equal(output.model, 'gemini-fake');
  assert.deepEqual(output.tokens, { input: 70, output: 30, cache_read: 0, cache_created: 0 });
  for (const part of ['--output-format stream-json', '--approval-mode auto_edit', '--allowed-tools run_shell_command(grep),run_shell_command(node build/film.cjs),google_web_search,web_fetch', '--include-directories /tmp/extra,/tmp/solo-leer', '-m model-office']) assert.ok(output.text.includes(part), `falta ${part}`);
  assert.match(output.text, /^Hecho\. Recibí \d+ caracteres/, 'la respuesta es el texto después de la última herramienta, unido');
  assert.ok(events.some((e) => e.type === 'text' && e.text === 'Voy a leer.'));
  assert.deepEqual(events.find((e) => e.type === 'tool'), { type: 'tool', tool: 'Read', text: 'brief.md', path: undefined });

  const only = await run(createGeminiEngine, 'gemini', { agent: reader, resumeSession: 's-1' });
  assert.match(only.output.text, /--approval-mode default/);
  assert.match(only.output.text, /--resume s-1/);
  await assert.rejects(run(createGeminiEngine, 'gemini', { prompt: 'FALLA' }), /Gemini CLI .*API key invalid/);
});

test('export --onto: the new version becomes one more commit on the published copy', async () => {
  const { output, events } = await run(createAntigravityEngine, 'agy');
  assert.equal(output.session, 'conv-fake');
  assert.equal(output.turns, 2);
  assert.deepEqual(output.tokens, { input: 50, output: 14, cache_read: 8, cache_created: 0 });
  assert.ok(output.text.includes('--sandbox') && output.text.includes('--print-timeout 1m') && !output.text.includes('--mode default'));
  assert.equal(events.filter((e) => e.type === 'tool').length, 1, 'cada paso de herramienta se cuenta una vez');
  assert.ok(events.some((e) => e.type === 'text' && e.text === 'Hecho.'));
  const only = await run(createAntigravityEngine, 'agy', { agent: reader, resumeSession: 'c-1' });
  assert.ok(only.output.text.includes('--mode default') && only.output.text.includes('--conversation c-1'));
  await assert.rejects(run(createAntigravityEngine, 'agy', { prompt: 'FALLA' }), /Antigravity CLI terminó con error: algo salió mal/);
});

test('permissions: whoever has Write writes, web with WebSearch, and the Bash(…) entries are its commands', async () => {
  process.env.FAKE_AI = 'codex';
  const engine = createCodexEngine({ binary: FAKE_AI_SCRIPT });
  const control = new AbortController();
  const promise = engine.execute({ agent: writer, system: '', prompt: 'LENTO', cwd: os.tmpdir(), signal: control.signal, onEvent: () => {} });
  setTimeout(() => control.abort(), 50);
  await assert.rejects(promise, (e) => e.name === 'AbortError');
  await assert.rejects(createGeminiEngine({ binary: 'gemini-not-found-aw' }).execute({ agent: writer, system: '', prompt: 'x', cwd: os.tmpdir(), onEvent: () => {} }), /No se encontró el comando "gemini-not-found-aw". Instala Gemini CLI/);
});

function fakeFetch(answer, { status = 200 } = {}) {
  const calls = [];
  const fn = async (url, options) => {
    calls.push({ url, options, body: options?.body ? JSON.parse(options.body) : null });
    return { ok: status < 400, status: status, text: async () => JSON.stringify(answer), json: async () => answer };
  };
  fn.calls = calls;
  return fn;
}

test('codex: sandbox by permissions, instructions as developer_instructions and translated events', async () => {
  const fetch = fakeFetch({ model: 'gpt-x', choices: [{ message: { content: 'Listo.' } }], usage: { prompt_tokens: 12, completion_tokens: 3 } });
  process.env.AW_TEST_KEY = 'secreto';
  const engine = createApiEngine({ url: 'https://api.ejemplo.com/v1/', api_key_env: 'AW_TEST_KEY', model: 'gpt-x', fetch });
  const events = [];
  const r = await engine.execute({ agent: { id: 'a', model: 'sonnet' }, system: 'Eres Ana.', prompt: 'Resume', onEvent: (e) => events.push(e) });
  assert.equal(r.text, 'Listo.');
  assert.deepEqual(r.tokens, { input: 12, output: 3, cache_read: 0, cache_created: 0 });
  assert.equal(r.billing, 'api');
  const [l] = fetch.calls;
  assert.equal(l.url, 'https://api.ejemplo.com/v1/chat/completions');
  assert.equal(l.options.headers.authorization, 'Bearer secreto');
  assert.deepEqual(l.body.messages, [{ role: 'system', content: 'Eres Ana.' }, { role: 'user', content: 'Resume' }]);
  assert.equal(l.body.model, 'gpt-x', 'un modelo de Claude del agente no se manda');
  assert.equal(events.at(-1).type, 'text');
  delete process.env.AW_TEST_KEY;
  await assert.rejects(engine.execute({ agent: { id: 'a' }, system: '', prompt: 'x', onEvent: () => {} }), /define la variable AW_TEST_KEY/);
});

test('codex: resumes the session with «exec resume» and, if it no longer exists, starts a new one', async () => {
  const ok = fakeFetch({ choices: [{ message: { content: 'Hola' } }] });
  const local = createApiEngine({ provider: 'ollama', model: 'llama3.2', fetch: ok });
  const r = await local.execute({ agent: { id: 'a' }, system: '', prompt: 'x', onEvent: () => {} });
  assert.equal(ok.calls[0].url, 'http://127.0.0.1:11434/v1/chat/completions');
  assert.equal(ok.calls[0].options.headers.authorization, undefined);
  assert.equal(r.billing, null, 'un modelo local no se cobra');
  assert.equal(local.label, 'API de Ollama');
  const bad = createApiEngine({ provider: 'ollama', model: 'm', fetch: fakeFetch({ error: { message: 'model not found' } }, { status: 404 }) });
  await assert.rejects(bad.execute({ agent: { id: 'a' }, system: '', prompt: 'x', onEvent: () => {} }), /Ollama respondió 404: model not found/);
  const empty = createApiEngine({ provider: 'ollama', model: 'm', fetch: fakeFetch({ choices: [{ message: { content: '' }, finish_reason: 'length' }] }) });
  await assert.rejects(empty.execute({ agent: { id: 'a' }, system: '', prompt: 'x', onEvent: () => {} }), /respondió vacío \(length\)/);
  const down = createApiEngine({ provider: 'lmstudio', model: 'm', fetch: async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); } });
  await assert.rejects(down.execute({ agent: { id: 'a' }, system: '', prompt: 'x', onEvent: () => {} }), /¿Está abierto LM Studio\?/);
});

test('codex: a failed turn is a readable failure and keeps the usage', () => {
  const base = testConfig();
  const configWith = (engine) => normalizeConfig({ ...base, engine }, { projectRoot: os.tmpdir() });
  assert.equal(configWith({ type: 'codex', binary: 'claude' }).engine.binary, 'codex', 'un equipo que viene de Claude no queda con binario claude');
  assert.equal(configWith({ type: 'gemini' }).engine.binary, 'gemini');
  assert.throws(() => configWith({ type: 'chatgpt' }), /engine.type desconocido/);
  assert.throws(() => configWith({ type: 'api', provider: 'openai', api_key: 'sk-1' }), /No escribas la llave/);
  assert.throws(() => configWith({ type: 'api', provider: 'openai', api_key_env: 'sk-abc' }), /nombre de una variable/);
  assert.throws(() => configWith({ type: 'api', url: 'http://servidor.ejemplo.com/v1' }), /https/);
  assert.equal(configWith({ type: 'api', url: 'http://localhost:8080/v1', model: 'm' }).engine.type, 'api');
  assert.equal(engineDisplayName({ type: 'api', provider: 'openrouter' }), 'API de OpenRouter');
  assert.equal(createEngine({ type: 'gemini' }).name, 'gemini');
});

test('gemini: mode by permissions, allowed commands, folders and text in parts', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-skill-'));
  await mkdir(path.join(dir, 'my-skill'));
  await writeFile(path.join(dir, 'my-skill', 'SKILL.md'), '---\nname: my-skill\n---\nPaso 1: revisa el brief con cuidado.');
  const config = normalizeConfig(testConfig(), { projectRoot: os.tmpdir() });
  const agent = { ...config.agents.find((a) => a.type === 'ai'), skill: 'my-skill', skill_dir: path.join(dir, 'my-skill') };
  const task = { type: 'request', answers: [] };
  const withClaude = buildSystem({ config, agent, task, agentsById: new Map() });
  assert.match(withClaude, /Cárgala con la herramienta Skill/);
  assert.ok(!withClaude.includes('Paso 1: revisa el brief'));

  const codex = buildSystem({ config: { ...config, engine: { ...config.engine, type: 'codex' } }, agent, task, agentsById: new Map() });
  assert.match(codex, /en Codex CLI, en el computador/);
  assert.match(codex, /Paso 1: revisa el brief con cuidado/);
  assert.ok(!/herramienta Skill|Claude in Chrome|mcp__claude_ai/.test(codex));

  const api = buildSystem({ config: { ...config, engine: { type: 'api', provider: 'ollama' } }, agent, task, agentsById: new Map() });
  assert.match(api, /API de texto, sin herramientas/);
  assert.match(api, /Paso 1: revisa el brief/);
});

test('antigravity: the assignment goes in -p, default mode for read-only agents and the answer from the result', async () => {
  const config = normalizeConfig(testConfig(), { projectRoot: os.tmpdir() });
  config.engine = { ...config.engine, type: 'codex', binary: 'codex-not-found-aw' };
  config.agents.find((a) => a.type === 'ai').browser = true;
  config.agents.find((a) => a.type === 'ai').model = 'opus';
  const report = await check(config, { home: await mkdtemp(path.join(os.tmpdir(), 'aw-casa-')) });
  assert.equal(report.engine_name, 'Codex CLI');
  assert.ok(report.notices.some((a) => /No se encontró el comando "codex-not-found-aw". Instala Codex CLI/.test(a)));
  assert.ok(report.notices.some((a) => /no hay cerco de lectura/.test(a)));
  assert.ok(report.notices.some((a) => /solo existe con Claude Code/.test(a)));
  assert.ok(report.notices.some((a) => /modelo de Claude/.test(a)));
});

test('terminal engines respect the stop order and say when the program is missing', async () => {
  const run = async (binary, args) => {
    if (binary === 'codex' && args[0] === '--version') return { code: 0, output: 'codex-cli 0.60.0' };
    if (binary === 'codex' && args[0] === 'login') return { code: 0, output: 'Logged in using ChatGPT' };
    if (binary === 'claude' && args[0] === '--version') return { code: 0, output: '2.1.332 (Claude Code)' };
    return null;
  };
  const call = async (url) => (url.includes('11434') ? { ok: true, json: async () => ({ models: [{ name: 'llama3.2:3b' }] }) } : Promise.reject(new Error('no')));
  const list = await detectEngines({ home: await mkdtemp(path.join(os.tmpdir(), 'aw-casa-')), env: { OPENROUTER_API_KEY: 'sk-or-secreto' }, run, call });
  const byType = Object.fromEntries(list.map((m) => [m.type, m]));
  assert.equal(byType.codex.version, 'codex-cli 0.60.0');
  assert.equal(byType.codex.account.status, 'plan');
  assert.equal(byType['claude-code'].installed, true);
  assert.equal(byType.gemini.installed, false);
  assert.match(byType.gemini.install, /npm install -g @google\/gemini-cli/);
  assert.deepEqual(byType.api.apis.map((a) => a.provider), ['ollama', 'openrouter']);
  const text = detectionText(list, 'codex').join('\n');
  assert.match(text, /› Codex CLI \(OpenAI\) \[en prueba\]: codex-cli 0\.60\.0, con tu cuenta de ChatGPT/);
  assert.match(text, /Ollama \(llama3\.2:3b\)/);
  assert.ok(!text.includes('sk-or-secreto'), 'nunca muestra una llave');
});
