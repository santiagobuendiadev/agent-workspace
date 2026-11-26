// Las IA con las que puede trabajar la oficina: cómo se llaman, cómo se
// instalan, cómo se entra y cómo se reconoce si están en este computador.
// Una sola para toda la oficina: motor.tipo en el archivo del equipo.
import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { crearMotorAntigravity } from './antigravity.mjs';
import { crearMotorApi, destinoApi, PROVEEDORES } from './api.mjs';
import { crearMotorClaudeCode } from './claude-code.mjs';
import { crearMotorCodex } from './codex.mjs';
import { crearMotorGemini } from './gemini.mjs';

export const MOTORES = {
  'claude-code': {
    nombre: 'Claude Code',
    empresa: 'Anthropic',
    binario: 'claude',
    instalar: 'curl -fsSL https://claude.ai/install.sh | bash',
    entrar: 'Corre «claude auth login» y entra con tu cuenta: con tu plan de claude.ai no se cobra por tarea.',
    // Lo que «npm run configurar» corre, con tu permiso, para instalar y para entrar.
    comandoInstalar: ['bash', '-c', 'curl -fsSL https://claude.ai/install.sh | bash'],
    comandoEntrar: ['claude', 'auth', 'login'],
    sitio: 'https://claude.com/claude-code',
    crear: crearMotorClaudeCode,
  },
  codex: {
    nombre: 'Codex CLI',
    empresa: 'OpenAI',
    binario: 'codex',
    instalar: 'npm install -g @openai/codex',
    otraForma: 'brew install --cask codex',
    entrar: 'Corre «codex login» y entra con tu cuenta de ChatGPT (o define CODEX_API_KEY para pagar por uso).',
    comandoInstalar: ['npm', 'install', '-g', '@openai/codex'],
    comandoEntrar: ['codex', 'login'],
    sitio: 'https://developers.openai.com/codex',
    enPrueba: true,
    permisos: 'Con Codex no hay cerco de lectura ni lista de comandos por agente: cada agente puede leer cualquier archivo de tu usuario, también llaves y .env, y correr cualquier comando dentro de su aislamiento (solo escribe en sus carpetas).',
    crear: crearMotorCodex,
  },
  gemini: {
    nombre: 'Gemini CLI',
    empresa: 'Google',
    binario: 'gemini',
    instalar: 'npm install -g @google/gemini-cli',
    otraForma: 'brew install gemini-cli',
    comandoInstalar: ['npm', 'install', '-g', '@google/gemini-cli'],
    llave: { variable: 'GEMINI_API_KEY', donde: 'https://aistudio.google.com/apikey' },
    entrar: 'Define GEMINI_API_KEY con una llave de Google AI Studio. Desde junio de 2026 las cuentas personales de Google usan Antigravity CLI.',
    sitio: 'https://github.com/google-gemini/gemini-cli',
    enPrueba: true,
    permisos: 'Con Gemini, quien escribe edita sin preguntar dentro de sus carpetas y solo corre los comandos de su lista; las llaves y los .env no tienen un cerco propio.',
    crear: crearMotorGemini,
  },
  antigravity: {
    nombre: 'Antigravity CLI',
    empresa: 'Google',
    binario: 'agy',
    instalar: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
    entrar: 'Abre «agy» una vez e inicia sesión con tu cuenta de Google.',
    comandoInstalar: ['bash', '-c', 'curl -fsSL https://antigravity.google/cli/install.sh | bash'],
    comandoEntrar: ['agy'],
    notaEntrar: 'Se abre Antigravity: inicia sesión y, cuando veas que entraste, ciérralo con Ctrl+C para seguir aquí.',
    sitio: 'https://antigravity.google/docs/cli/overview',
    enPrueba: true,
    permisos: 'Con Antigravity no hay lista de comandos por agente: corre lo que su modo automático considere seguro, y cada agente trabaja solo en su carpeta (sin carpetas adicionales).',
    crear: crearMotorAntigravity,
  },
  api: {
    nombre: 'API compatible con OpenAI',
    empresa: 'OpenAI, OpenRouter, DeepSeek, Ollama, LM Studio…',
    binario: null,
    instalar: 'Para un modelo en tu computador: Ollama (https://ollama.com) o LM Studio (https://lmstudio.ai).',
    entrar: 'Para un servicio en la nube, define su llave en el entorno (por ejemplo OPENAI_API_KEY) y escribe motor.proveedor y motor.modelo en el archivo del equipo.',
    sitio: 'https://platform.openai.com/docs/api-reference/chat',
    enPrueba: true,
    permisos: 'Con una API los agentes solo escriben texto: no leen ni escriben archivos, no abren páginas ni corren comandos.',
    crear: crearMotorApi,
  },
};

export const TIPOS_DE_MOTOR = Object.keys(MOTORES);

/** El nombre visible del motor de una configuración («Codex CLI», «API de Ollama»). */
export function nombreDelMotor(motor = {}) {
  if (motor.tipo === 'api') return `API de ${destinoApi(motor).nombre}`;
  return MOTORES[motor.tipo]?.nombre ?? 'Claude Code';
}

/** Crea el motor de la oficina según motor.tipo. */
export function crearMotor(motor, extras = {}) {
  const info = MOTORES[motor?.tipo ?? 'claude-code'];
  if (!info) throw new Error(`Motor desconocido: ${motor?.tipo}. Usa ${TIPOS_DE_MOTOR.join(', ')}.`);
  return info.crear({ ...motor, ...extras });
}

const existe = (ruta) => access(ruta).then(() => true, () => false);

/** Corre un comando corto y devuelve { codigo, salida } (o null si no existe). Nunca tarda más de 8 s. */
export function correrCorto(binario, args, { env = process.env, ms = 8000 } = {}) {
  return new Promise((resolve) => {
    let salida = '';
    let hijo;
    try {
      hijo = spawn(binario, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      return resolve(null);
    }
    const limite = setTimeout(() => {
      hijo.kill();
      resolve(null);
    }, ms);
    hijo.stdout.on('data', (d) => (salida += d));
    hijo.stderr.on('data', (d) => (salida += d));
    hijo.on('error', () => {
      clearTimeout(limite);
      resolve(null);
    });
    hijo.on('close', (codigo) => {
      clearTimeout(limite);
      resolve({ codigo, salida: salida.trim() });
    });
  });
}

export async function versionDe(binario, correr = correrCorto) {
  const r = await correr(binario, ['--version']);
  if (r?.codigo !== 0) return null;
  return r.salida.split('\n')[0].trim() || null;
}

// Los instaladores dejan los comandos en carpetas que a veces no están en el PATH
// de la terminal que abre la oficina: si el comando no responde, se prueba ahí.
export function rutasPosibles(binario, casa = os.homedir()) {
  return [
    path.join(casa, '.local', 'bin', binario),
    ...(binario === 'claude' ? [path.join(casa, '.claude', 'local', 'claude')] : []),
    path.join(casa, '.npm-global', 'bin', binario),
    path.join(casa, '.antigravity', 'bin', binario),
    '/opt/homebrew/bin/' + binario,
    '/usr/local/bin/' + binario,
  ];
}

export async function buscarBinario(binario, { casa = os.homedir(), correr = correrCorto, porDefecto = binario } = {}) {
  const v = await versionDe(binario, correr);
  if (v || binario !== porDefecto) return { binario, version: v };
  for (const ruta of rutasPosibles(binario, casa)) {
    if (!(await existe(ruta))) continue;
    const vr = await versionDe(ruta, correr);
    if (vr) return { binario: ruta, version: vr };
  }
  return { binario, version: null };
}

// Qué cuenta usa cada programa, sin leer ninguna llave: solo si hay variable de
// entorno, si el programa dice que hay sesión o si existe su archivo de sesión.
async function cuentaDe(tipo, binario, { casa, entorno, correr }) {
  if (tipo === 'claude-code') {
    if (entorno.ANTHROPIC_API_KEY) return { estado: 'api', texto: 'con ANTHROPIC_API_KEY (se cobra por uso)' };
    // «claude auth status» sale con 0 si hay sesión (versiones de 2026); si no lo conoce, no se sabe.
    const r = await correr(binario, ['auth', 'status']);
    if (r?.codigo === 0 && /logged|email|account|auth/i.test(r.salida)) return /api[_ ]?key|console/i.test(r.salida) ? { estado: 'api', texto: 'con una API key (se cobra por uso)' } : { estado: 'plan', texto: 'con tu cuenta de claude.ai' };
    if (r?.codigo === 1 && /logged|sesi|auth/i.test(r.salida)) return { estado: 'no', texto: 'no has entrado: corre «claude auth login»' };
    return { estado: 'desconocido', texto: 'si no has entrado, corre «claude auth login»' };
  }
  if (tipo === 'codex') {
    if (entorno.CODEX_API_KEY) return { estado: 'api', texto: 'con CODEX_API_KEY (se cobra por uso)' };
    const r = await correr(binario, ['login', 'status']);
    if (r?.codigo === 0) return /chatgpt/i.test(r.salida) ? { estado: 'plan', texto: 'con tu cuenta de ChatGPT' } : { estado: 'api', texto: 'con una API key (se cobra por uso)' };
    return { estado: 'no', texto: 'no has entrado: corre «codex login»' };
  }
  if (tipo === 'gemini') {
    if (entorno.GEMINI_API_KEY || entorno.GOOGLE_API_KEY) return { estado: 'api', texto: `con ${entorno.GEMINI_API_KEY ? 'GEMINI_API_KEY' : 'GOOGLE_API_KEY'}` };
    if (await existe(path.join(casa, '.gemini', 'oauth_creds.json'))) return { estado: 'desconocido', texto: 'con tu cuenta de Google: si ya no responde, pasa a Antigravity CLI o usa GEMINI_API_KEY' };
    return { estado: 'no', texto: 'sin llave: define GEMINI_API_KEY' };
  }
  if (tipo === 'antigravity') {
    if (await existe(path.join(casa, '.gemini', 'antigravity-cli'))) return { estado: 'desconocido', texto: 'si no has entrado, abre «agy» una vez' };
    return { estado: 'no', texto: 'abre «agy» una vez para iniciar sesión' };
  }
  return null;
}

async function consultar(url, llamar, ms = 1500) {
  try {
    const r = await llamar(url, { signal: AbortSignal.timeout(ms) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

/**
 * Qué IA hay en este computador. Para cada programa: si está, su versión y con qué
 * cuenta trabaja. Para las API: los modelos locales que respondan y las llaves que
 * estén definidas (solo su nombre, nunca su valor).
 */
export async function detectarMotores({ casa = os.homedir(), entorno = process.env, correr = correrCorto, llamar = globalThis.fetch, binarios = {} } = {}) {
  const lista = [];
  for (const tipo of ['claude-code', 'codex', 'gemini', 'antigravity']) {
    const info = MOTORES[tipo];
    const hallado = await buscarBinario(binarios[tipo] ?? info.binario, { casa, correr, porDefecto: info.binario });
    const fila = { tipo, nombre: info.nombre, empresa: info.empresa, instalado: Boolean(hallado.version), binario: hallado.binario, version: hallado.version, cuenta: null, instalar: info.instalar, entrar: info.entrar };
    if (fila.instalado) fila.cuenta = await cuentaDe(tipo, hallado.binario, { casa, entorno, correr });
    lista.push(fila);
  }
  const ollama = await consultar('http://127.0.0.1:11434/api/tags', llamar);
  const lmstudio = await consultar('http://127.0.0.1:1234/v1/models', llamar);
  const apis = [];
  if (ollama) apis.push({ proveedor: 'ollama', nombre: 'Ollama', local: true, modelos: (ollama.models ?? []).map((m) => m.name ?? m.model).filter(Boolean).slice(0, 12) });
  if (lmstudio) apis.push({ proveedor: 'lmstudio', nombre: 'LM Studio', local: true, modelos: (lmstudio.data ?? []).map((m) => m.id).filter(Boolean).slice(0, 12) });
  for (const [id, p] of Object.entries(PROVEEDORES)) if (p.clave_env && entorno[p.clave_env]) apis.push({ proveedor: id, nombre: p.nombre, local: false, clave_env: p.clave_env, modelos: [] });
  lista.push({ tipo: 'api', nombre: MOTORES.api.nombre, empresa: MOTORES.api.empresa, instalado: apis.length > 0, apis, instalar: MOTORES.api.instalar, entrar: MOTORES.api.entrar });
  return lista;
}

/** Una línea por IA, para la terminal. */
export function textoDeteccion(lista, activo = null) {
  return lista.map((m) => {
    const marca = m.tipo === activo ? '›' : m.instalado ? '✓' : '·';
    if (m.tipo === 'api') {
      const que = m.apis.length ? m.apis.map((a) => (a.local ? `${a.nombre} (${a.modelos.length ? a.modelos.slice(0, 4).join(', ') : 'sin modelos'})` : `${a.nombre} (${a.clave_env})`)).join(', ') : 'ningún modelo local abierto ni llave definida';
      return `  ${marca} ${m.nombre} [en prueba]: ${que}`;
    }
    return `  ${marca} ${m.nombre} (${m.empresa})${MOTORES[m.tipo]?.enPrueba ? ' [en prueba]' : ''}: ${m.instalado ? `${m.version}${m.cuenta ? `, ${m.cuenta.texto}` : ''}` : `no está. Instálalo con: ${m.instalar}`}`;
  });
}
