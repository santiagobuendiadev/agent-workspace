// The AIs the office can work with: their names, how they are installed,
// how to sign in and how to tell whether they are on this computer.
// One for the whole office: engine.type in the team file.
import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAntigravityEngine } from './antigravity.mjs';
import { createApiEngine, apiTarget, PROVIDERS } from './api.mjs';
import { createClaudeCodeEngine } from './claude-code.mjs';
import { createCodexEngine } from './codex.mjs';
import { createGeminiEngine } from './gemini.mjs';

export const ENGINES = {
  'claude-code': {
    name: 'Claude Code',
    company: 'Anthropic',
    binary: 'claude',
    install: 'curl -fsSL https://claude.ai/install.sh | bash',
    signIn: 'Corre «claude auth login» y entra con tu cuenta: con tu plan de claude.ai no se cobra por tarea.',
    // What «npm run setup» runs, with your permission, to install and to sign in.
    installCommand: ['bash', '-c', 'curl -fsSL https://claude.ai/install.sh | bash'],
    signInCommand: ['claude', 'auth', 'login'],
    site: 'https://claude.com/claude-code',
    create: createClaudeCodeEngine,
  },
  codex: {
    name: 'Codex CLI',
    company: 'OpenAI',
    binary: 'codex',
    install: 'npm install -g @openai/codex',
    alternative: 'brew install --cask codex',
    signIn: 'Corre «codex login» y entra con tu cuenta de ChatGPT (o define CODEX_API_KEY para pagar por uso).',
    installCommand: ['npm', 'install', '-g', '@openai/codex'],
    signInCommand: ['codex', 'login'],
    site: 'https://developers.openai.com/codex',
    experimental: true,
    permissions: 'Con Codex no hay cerco de lectura ni lista de comandos por agente: cada agente puede leer cualquier archivo de tu usuario, también llaves y .env, y correr cualquier comando dentro de su aislamiento (solo escribe en sus carpetas).',
    create: createCodexEngine,
  },
  gemini: {
    name: 'Gemini CLI',
    company: 'Google',
    binary: 'gemini',
    install: 'npm install -g @google/gemini-cli',
    alternative: 'brew install gemini-cli',
    installCommand: ['npm', 'install', '-g', '@google/gemini-cli'],
    key: { variable: 'GEMINI_API_KEY', where: 'https://aistudio.google.com/apikey' },
    signIn: 'Define GEMINI_API_KEY con una llave de Google AI Studio. Desde junio de 2026 las cuentas personales de Google usan Antigravity CLI.',
    site: 'https://github.com/google-gemini/gemini-cli',
    experimental: true,
    permissions: 'Con Gemini, quien escribe edita sin preguntar dentro de sus carpetas y solo corre los comandos de su lista; las llaves y los .env no tienen un cerco propio.',
    create: createGeminiEngine,
  },
  antigravity: {
    name: 'Antigravity CLI',
    company: 'Google',
    binary: 'agy',
    install: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
    signIn: 'Abre «agy» una vez e inicia sesión con tu cuenta de Google.',
    installCommand: ['bash', '-c', 'curl -fsSL https://antigravity.google/cli/install.sh | bash'],
    signInCommand: ['agy'],
    signInNote: 'Se abre Antigravity: inicia sesión y, cuando veas que entraste, ciérralo con Ctrl+C para seguir aquí.',
    site: 'https://antigravity.google/docs/cli/overview',
    experimental: true,
    permissions: 'Con Antigravity no hay lista de comandos por agente: corre lo que su modo automático considere seguro, y cada agente trabaja solo en su carpeta (sin carpetas adicionales).',
    create: createAntigravityEngine,
  },
  api: {
    name: 'API compatible con OpenAI',
    company: 'OpenAI, OpenRouter, DeepSeek, Ollama, LM Studio…',
    binary: null,
    install: 'Para un modelo en tu computador: Ollama (https://ollama.com) o LM Studio (https://lmstudio.ai).',
    signIn: 'Para un servicio en la nube, define su llave en el entorno (por ejemplo OPENAI_API_KEY) y escribe engine.provider y engine.model en el archivo del equipo.',
    site: 'https://platform.openai.com/docs/api-reference/chat',
    experimental: true,
    permissions: 'Con una API los agentes solo escriben texto: no leen ni escriben archivos, no abren páginas ni corren comandos.',
    create: createApiEngine,
  },
};

export const ENGINE_TYPES = Object.keys(ENGINES);

/** The display name of a configuration's engine («Codex CLI», «API de Ollama»). */
export function engineDisplayName(engine = {}) {
  if (engine.type === 'api') return `API de ${apiTarget(engine).name}`;
  return ENGINES[engine.type]?.name ?? 'Claude Code';
}

/** Creates the office's engine according to engine.type. */
export function createEngine(engine, extras = {}) {
  const info = ENGINES[engine?.type ?? 'claude-code'];
  if (!info) throw new Error(`Motor desconocido: ${engine?.type}. Usa ${ENGINE_TYPES.join(', ')}.`);
  return info.create({ ...engine, ...extras });
}

const exists = (filePath) => access(filePath).then(() => true, () => false);

/** Runs a short command and returns { code, output } (or null if it does not exist). Never takes more than 8 s. */
export function runShort(binary, args, { env = process.env, ms = 8000 } = {}) {
  return new Promise((resolve) => {
    let output = '';
    let child;
    try {
      child = spawn(binary, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      return resolve(null);
    }
    const limit = setTimeout(() => {
      child.kill();
      resolve(null);
    }, ms);
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    child.on('error', () => {
      clearTimeout(limit);
      resolve(null);
    });
    child.on('close', (code) => {
      clearTimeout(limit);
      resolve({ code, output: output.trim() });
    });
  });
}

export async function versionOf(binary, run = runShort) {
  const r = await run(binary, ['--version']);
  if (r?.code !== 0) return null;
  return r.output.split('\n')[0].trim() || null;
}

// Installers put the commands in folders that are sometimes not on the PATH
// of the terminal that opens the office: if the command does not answer, it is tried there.
export function possiblePaths(binary, home = os.homedir()) {
  return [
    path.join(home, '.local', 'bin', binary),
    ...(binary === 'claude' ? [path.join(home, '.claude', 'local', 'claude')] : []),
    path.join(home, '.npm-global', 'bin', binary),
    path.join(home, '.antigravity', 'bin', binary),
    '/opt/homebrew/bin/' + binary,
    '/usr/local/bin/' + binary,
  ];
}

export async function findBinary(binary, { home = os.homedir(), run = runShort, fallback = binary } = {}) {
  const v = await versionOf(binary, run);
  if (v || binary !== fallback) return { binary, version: v };
  for (const filePath of possiblePaths(binary, home)) {
    if (!(await exists(filePath))) continue;
    const vr = await versionOf(filePath, run);
    if (vr) return { binary: filePath, version: vr };
  }
  return { binary, version: null };
}

// Which account each program uses, without reading any key: only whether there is an
// environment variable, whether the program says there is a session or whether its session file exists.
async function accountOf(type, binary, { home, env, run }) {
  if (type === 'claude-code') {
    if (env.ANTHROPIC_API_KEY) return { status: 'api', text: 'con ANTHROPIC_API_KEY (se cobra por uso)' };
    // «claude auth status» exits with 0 if there is a session (2026 versions); if it does not know it, we can't tell.
    const r = await run(binary, ['auth', 'status']);
    if (r?.code === 0 && /logged|email|account|auth/i.test(r.output)) return /api[_ ]?key|console/i.test(r.output) ? { status: 'api', text: 'con una API key (se cobra por uso)' } : { status: 'plan', text: 'con tu cuenta de claude.ai' };
    if (r?.code === 1 && /logged|sesi|auth/i.test(r.output)) return { status: 'no', text: 'no has entrado: corre «claude auth login»' };
    return { status: 'unknown', text: 'si no has entrado, corre «claude auth login»' };
  }
  if (type === 'codex') {
    if (env.CODEX_API_KEY) return { status: 'api', text: 'con CODEX_API_KEY (se cobra por uso)' };
    const r = await run(binary, ['login', 'status']);
    if (r?.code === 0) return /chatgpt/i.test(r.output) ? { status: 'plan', text: 'con tu cuenta de ChatGPT' } : { status: 'api', text: 'con una API key (se cobra por uso)' };
    return { status: 'no', text: 'no has entrado: corre «codex login»' };
  }
  if (type === 'gemini') {
    if (env.GEMINI_API_KEY || env.GOOGLE_API_KEY) return { status: 'api', text: `con ${env.GEMINI_API_KEY ? 'GEMINI_API_KEY' : 'GOOGLE_API_KEY'}` };
    if (await exists(path.join(home, '.gemini', 'oauth_creds.json'))) return { status: 'unknown', text: 'con tu cuenta de Google: si ya no responde, pasa a Antigravity CLI o usa GEMINI_API_KEY' };
    return { status: 'no', text: 'sin llave: define GEMINI_API_KEY' };
  }
  if (type === 'antigravity') {
    if (await exists(path.join(home, '.gemini', 'antigravity-cli'))) return { status: 'unknown', text: 'si no has entrado, abre «agy» una vez' };
    return { status: 'no', text: 'abre «agy» una vez para iniciar sesión' };
  }
  return null;
}

async function query(url, call, ms = 1500) {
  try {
    const r = await call(url, { signal: AbortSignal.timeout(ms) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

/**
 * Which AI is on this computer. For each program: whether it is there, its version and which
 * account it works with. For APIs: the local models that answer and the keys that are
 * defined (only their name, never their value).
 */
export async function detectEngines({ home = os.homedir(), env = process.env, run = runShort, call = globalThis.fetch, binaries = {} } = {}) {
  const list = [];
  for (const type of ['claude-code', 'codex', 'gemini', 'antigravity']) {
    const info = ENGINES[type];
    const found = await findBinary(binaries[type] ?? info.binary, { home, run, fallback: info.binary });
    const row = { type, name: info.name, company: info.company, installed: Boolean(found.version), binary: found.binary, version: found.version, account: null, install: info.install, signIn: info.signIn };
    if (row.installed) row.account = await accountOf(type, found.binary, { home, env, run });
    list.push(row);
  }
  const ollama = await query('http://127.0.0.1:11434/api/tags', call);
  const lmstudio = await query('http://127.0.0.1:1234/v1/models', call);
  const apis = [];
  if (ollama) apis.push({ provider: 'ollama', name: 'Ollama', local: true, models: (ollama.models ?? []).map((m) => m.name ?? m.model).filter(Boolean).slice(0, 12) });
  if (lmstudio) apis.push({ provider: 'lmstudio', name: 'LM Studio', local: true, models: (lmstudio.data ?? []).map((m) => m.id).filter(Boolean).slice(0, 12) });
  for (const [id, p] of Object.entries(PROVIDERS)) if (p.api_key_env && env[p.api_key_env]) apis.push({ provider: id, name: p.name, local: false, api_key_env: p.api_key_env, models: [] });
  list.push({ type: 'api', name: ENGINES.api.name, company: ENGINES.api.company, installed: apis.length > 0, apis, install: ENGINES.api.install, signIn: ENGINES.api.signIn });
  return list;
}

/** One line per AI, for the terminal. */
export function detectionText(list, active = null) {
  return list.map((m) => {
    const mark = m.type === active ? '›' : m.installed ? '✓' : '·';
    if (m.type === 'api') {
      const what = m.apis.length ? m.apis.map((a) => (a.local ? `${a.name} (${a.models.length ? a.models.slice(0, 4).join(', ') : 'sin modelos'})` : `${a.name} (${a.api_key_env})`)).join(', ') : 'ningún modelo local abierto ni llave definida';
      return `  ${mark} ${m.name} [en prueba]: ${what}`;
    }
    return `  ${mark} ${m.name} (${m.company})${ENGINES[m.type]?.experimental ? ' [en prueba]' : ''}: ${m.installed ? `${m.version}${m.account ? `, ${m.account.text}` : ''}` : `no está. Instálalo con: ${m.install}`}`;
  });
}
