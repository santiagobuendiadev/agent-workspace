// Motores para otras IA: Codex CLI, Gemini CLI, Antigravity CLI y una API
// compatible con OpenAI. Se prueban con programas falsos y un fetch falso.
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { normalizarConfig } from '../servidor/config.mjs';
import { crearMotorAntigravity } from '../servidor/motores/antigravity.mjs';
import { crearMotorApi } from '../servidor/motores/api.mjs';
import { crearMotor, detectarMotores, nombreDelMotor, textoDeteccion } from '../servidor/motores/catalogo.mjs';
import { crearMotorCodex } from '../servidor/motores/codex.mjs';
import { modeloPara, permisosDe } from '../servidor/motores/comun.mjs';
import { crearMotorGemini } from '../servidor/motores/gemini.mjs';
import { construirSistema } from '../servidor/prompts.mjs';
import { revisar } from '../servidor/revision.mjs';
import { configDePrueba } from './apoyo/config-prueba.mjs';

const FALSA = path.join(path.dirname(fileURLToPath(import.meta.url)), 'apoyo', 'ia-falsa.mjs');
const escritor = { id: 'a', herramientas: ['Read', 'Write', 'Edit', 'Bash(grep:*)', 'Bash(node build/film.cjs:*)', 'WebSearch'] };
const lector = { id: 'b', herramientas: ['Read', 'Bash(ls:*)'] };

async function correr(crear, tipo, { agente = escritor, prompt = 'Hola', ...resto } = {}) {
  await chmod(FALSA, 0o755);
  process.env.IA_FALSA = tipo;
  const motor = crear({ binario: FALSA, modelo: 'modelo-oficina', tiempo_max_min: 1 });
  const eventos = [];
  const salida = await motor.ejecutar({ agente, sistema: 'Eres Ana.', prompt, cwd: os.tmpdir(), directoriosExtra: ['/tmp/extra', '/tmp/solo-leer'], directoriosLectura: ['/tmp/solo-leer'], senal: new AbortController().signal, alEvento: (e) => eventos.push(e), ...resto });
  return { salida, eventos };
}

test('permisos: escribe quien tiene Write, web con WebSearch, y los Bash(…) son sus comandos', () => {
  assert.deepEqual(permisosDe({ agente: escritor }), { permitidas: escritor.herramientas, escribe: true, web: true, comandos: ['grep', 'node build/film.cjs'] });
  assert.equal(permisosDe({ agente: lector }).escribe, false);
  assert.equal(permisosDe({ agente: escritor, soloLectura: true }).escribe, false, 'un ensayo nunca escribe');
  assert.equal(modeloPara({ modelo: 'sonnet' }, 'gpt-5.1'), 'gpt-5.1', 'un modelo de Claude no se le pasa a otra IA');
  assert.equal(modeloPara({ modelo: 'llama3.2:3b' }, 'gpt-5.1'), 'llama3.2:3b');
});

test('codex: aislamiento según permisos, instrucciones como developer_instructions y eventos traducidos', async () => {
  const { salida, eventos } = await correr(crearMotorCodex, 'codex');
  assert.equal(salida.sesion, 'hilo-falso');
  assert.deepEqual(salida.tokens, { entrada: 100, salida: 25, cache_leida: 40, cache_creada: 0 });
  for (const parte of ['exec --json --skip-git-repo-check', '--sandbox workspace-write', 'developer_instructions="Eres Ana."', 'web_search="live"', '-m modelo-oficina', '--add-dir /tmp/extra']) assert.ok(salida.texto.includes(parte), `falta ${parte}`);
  assert.ok(!salida.texto.includes('--add-dir /tmp/solo-leer'), 'una carpeta de solo lectura no se abre para escribir');
  assert.match(salida.texto, /Recibí 4 caracteres/, 'el encargo va por la entrada');
  assert.deepEqual(eventos.map((e) => e.tipo), ['estado', 'pensando', 'herramienta', 'herramienta', 'texto']);
  assert.deepEqual(eventos[2], { tipo: 'herramienta', herramienta: 'Bash', texto: 'ls' });
  assert.equal(eventos[3].ruta, '/tmp/nota.md');

  const solo = await correr(crearMotorCodex, 'codex', { agente: lector });
  assert.match(solo.salida.texto, /--sandbox read-only/);
  assert.match(solo.salida.texto, /web_search="disabled"/);
  assert.ok(!solo.salida.texto.includes('--add-dir'));
});

test('codex: retoma la sesión con «exec resume» y, si ya no existe, empieza una nueva', async () => {
  const r = await correr(crearMotorCodex, 'codex', { reanudar: 'hilo-1' });
  assert.match(r.salida.texto, /resume hilo-1 -$/);
  const perdida = await correr(crearMotorCodex, 'codex', { reanudar: 'perdida' });
  assert.ok(!perdida.salida.texto.includes('resume'));
  assert.ok(perdida.eventos.some((e) => /No se pudo retomar/.test(e.texto ?? '')));
});

test('codex: un turno fallido es una falla legible y conserva el uso', async () => {
  await assert.rejects(correr(crearMotorCodex, 'codex', { prompt: 'FALLA' }), (e) => /Codex CLI .*algo salió mal/.test(e.message) && e.uso?.sesion === 'hilo-falso');
});

test('gemini: modo según permisos, comandos permitidos, carpetas y texto por partes', async () => {
  const { salida, eventos } = await correr(crearMotorGemini, 'gemini');
  assert.equal(salida.sesion, 'sesion-gemini');
  assert.equal(salida.modelo, 'gemini-falso');
  assert.deepEqual(salida.tokens, { entrada: 70, salida: 30, cache_leida: 0, cache_creada: 0 });
  for (const parte of ['--output-format stream-json', '--approval-mode auto_edit', '--allowed-tools run_shell_command(grep),run_shell_command(node build/film.cjs),google_web_search,web_fetch', '--include-directories /tmp/extra,/tmp/solo-leer', '-m modelo-oficina']) assert.ok(salida.texto.includes(parte), `falta ${parte}`);
  assert.match(salida.texto, /^Hecho\. Recibí \d+ caracteres/, 'la respuesta es el texto después de la última herramienta, unido');
  assert.ok(eventos.some((e) => e.tipo === 'texto' && e.texto === 'Voy a leer.'));
  assert.deepEqual(eventos.find((e) => e.tipo === 'herramienta'), { tipo: 'herramienta', herramienta: 'Read', texto: 'brief.md', ruta: undefined });

  const solo = await correr(crearMotorGemini, 'gemini', { agente: lector, reanudar: 's-1' });
  assert.match(solo.salida.texto, /--approval-mode default/);
  assert.match(solo.salida.texto, /--resume s-1/);
  await assert.rejects(correr(crearMotorGemini, 'gemini', { prompt: 'FALLA' }), /Gemini CLI .*API key invalid/);
});

test('antigravity: el encargo va en -p, modo default para quien solo lee y la respuesta del resultado', async () => {
  const { salida, eventos } = await correr(crearMotorAntigravity, 'agy');
  assert.equal(salida.sesion, 'conv-falsa');
  assert.equal(salida.turnos, 2);
  assert.deepEqual(salida.tokens, { entrada: 50, salida: 14, cache_leida: 8, cache_creada: 0 });
  assert.ok(salida.texto.includes('--sandbox') && salida.texto.includes('--print-timeout 1m') && !salida.texto.includes('--mode default'));
  assert.equal(eventos.filter((e) => e.tipo === 'herramienta').length, 1, 'cada paso de herramienta se cuenta una vez');
  assert.ok(eventos.some((e) => e.tipo === 'texto' && e.texto === 'Hecho.'));
  const solo = await correr(crearMotorAntigravity, 'agy', { agente: lector, reanudar: 'c-1' });
  assert.ok(solo.salida.texto.includes('--mode default') && solo.salida.texto.includes('--conversation c-1'));
  await assert.rejects(correr(crearMotorAntigravity, 'agy', { prompt: 'FALLA' }), /Antigravity CLI terminó con error: algo salió mal/);
});

test('los motores de terminal respetan la orden de detener y dicen si falta el programa', async () => {
  process.env.IA_FALSA = 'codex';
  const motor = crearMotorCodex({ binario: FALSA });
  const control = new AbortController();
  const promesa = motor.ejecutar({ agente: escritor, sistema: '', prompt: 'LENTO', cwd: os.tmpdir(), senal: control.signal, alEvento: () => {} });
  setTimeout(() => control.abort(), 50);
  await assert.rejects(promesa, (e) => e.name === 'AbortError');
  await assert.rejects(crearMotorGemini({ binario: 'gemini-que-no-existe-aw' }).ejecutar({ agente: escritor, sistema: '', prompt: 'x', cwd: os.tmpdir(), alEvento: () => {} }), /No se encontró el comando "gemini-que-no-existe-aw". Instala Gemini CLI/);
});

function fetchFalso(respuesta, { estado = 200 } = {}) {
  const llamadas = [];
  const fn = async (url, opciones) => {
    llamadas.push({ url, opciones, cuerpo: opciones?.body ? JSON.parse(opciones.body) : null });
    return { ok: estado < 400, status: estado, text: async () => JSON.stringify(respuesta), json: async () => respuesta };
  };
  fn.llamadas = llamadas;
  return fn;
}

test('api: manda instrucciones y encargo a /chat/completions, con la llave del entorno', async () => {
  const fetch = fetchFalso({ model: 'gpt-x', choices: [{ message: { content: 'Listo.' } }], usage: { prompt_tokens: 12, completion_tokens: 3 } });
  process.env.AW_LLAVE_PRUEBA = 'secreto';
  const motor = crearMotorApi({ url: 'https://api.ejemplo.com/v1/', clave_env: 'AW_LLAVE_PRUEBA', modelo: 'gpt-x', fetch });
  const eventos = [];
  const r = await motor.ejecutar({ agente: { id: 'a', modelo: 'sonnet' }, sistema: 'Eres Ana.', prompt: 'Resume', alEvento: (e) => eventos.push(e) });
  assert.equal(r.texto, 'Listo.');
  assert.deepEqual(r.tokens, { entrada: 12, salida: 3, cache_leida: 0, cache_creada: 0 });
  assert.equal(r.credito, 'api');
  const [l] = fetch.llamadas;
  assert.equal(l.url, 'https://api.ejemplo.com/v1/chat/completions');
  assert.equal(l.opciones.headers.authorization, 'Bearer secreto');
  assert.deepEqual(l.cuerpo.messages, [{ role: 'system', content: 'Eres Ana.' }, { role: 'user', content: 'Resume' }]);
  assert.equal(l.cuerpo.model, 'gpt-x', 'un modelo de Claude del agente no se manda');
  assert.equal(eventos.at(-1).tipo, 'texto');
  delete process.env.AW_LLAVE_PRUEBA;
  await assert.rejects(motor.ejecutar({ agente: { id: 'a' }, sistema: '', prompt: 'x', alEvento: () => {} }), /define la variable AW_LLAVE_PRUEBA/);
});

test('api: Ollama sin llave; errores del servicio y vacíos se explican', async () => {
  const ok = fetchFalso({ choices: [{ message: { content: 'Hola' } }] });
  const local = crearMotorApi({ proveedor: 'ollama', modelo: 'llama3.2', fetch: ok });
  const r = await local.ejecutar({ agente: { id: 'a' }, sistema: '', prompt: 'x', alEvento: () => {} });
  assert.equal(ok.llamadas[0].url, 'http://127.0.0.1:11434/v1/chat/completions');
  assert.equal(ok.llamadas[0].opciones.headers.authorization, undefined);
  assert.equal(r.credito, null, 'un modelo local no se cobra');
  assert.equal(local.etiqueta, 'API de Ollama');
  const mala = crearMotorApi({ proveedor: 'ollama', modelo: 'm', fetch: fetchFalso({ error: { message: 'model not found' } }, { estado: 404 }) });
  await assert.rejects(mala.ejecutar({ agente: { id: 'a' }, sistema: '', prompt: 'x', alEvento: () => {} }), /Ollama respondió 404: model not found/);
  const vacia = crearMotorApi({ proveedor: 'ollama', modelo: 'm', fetch: fetchFalso({ choices: [{ message: { content: '' }, finish_reason: 'length' }] }) });
  await assert.rejects(vacia.ejecutar({ agente: { id: 'a' }, sistema: '', prompt: 'x', alEvento: () => {} }), /respondió vacío \(length\)/);
  const caida = crearMotorApi({ proveedor: 'lmstudio', modelo: 'm', fetch: async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); } });
  await assert.rejects(caida.ejecutar({ agente: { id: 'a' }, sistema: '', prompt: 'x', alEvento: () => {} }), /¿Está abierto LM Studio\?/);
});

test('config: motor.tipo se valida, la llave nunca va en el archivo y por http solo a este computador', () => {
  const base = configDePrueba();
  const con = (motor) => normalizarConfig({ ...base, motor }, { raizProyecto: os.tmpdir() });
  assert.equal(con({ tipo: 'codex', binario: 'claude' }).motor.binario, 'codex', 'un equipo que viene de Claude no queda con binario claude');
  assert.equal(con({ tipo: 'gemini' }).motor.binario, 'gemini');
  assert.throws(() => con({ tipo: 'chatgpt' }), /motor.tipo desconocido/);
  assert.throws(() => con({ tipo: 'api', proveedor: 'openai', api_key: 'sk-1' }), /No escribas la llave/);
  assert.throws(() => con({ tipo: 'api', proveedor: 'openai', clave_env: 'sk-abc' }), /nombre de una variable/);
  assert.throws(() => con({ tipo: 'api', url: 'http://servidor.ejemplo.com/v1' }), /https/);
  assert.equal(con({ tipo: 'api', url: 'http://localhost:8080/v1', modelo: 'm' }).motor.tipo, 'api');
  assert.equal(nombreDelMotor({ tipo: 'api', proveedor: 'openrouter' }), 'API de OpenRouter');
  assert.equal(crearMotor({ tipo: 'gemini' }).nombre, 'gemini');
});

test('prompts: con otra IA no se nombran las herramientas de Claude y la skill va escrita', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-skill-'));
  await mkdir(path.join(dir, 'mi-skill'));
  await writeFile(path.join(dir, 'mi-skill', 'SKILL.md'), '---\nname: mi-skill\n---\nPaso 1: revisa el brief con cuidado.');
  const config = normalizarConfig(configDePrueba(), { raizProyecto: os.tmpdir() });
  const agente = { ...config.agentes.find((a) => a.tipo === 'ia'), skill: 'mi-skill', skill_dir: path.join(dir, 'mi-skill') };
  const tarea = { tipo: 'peticion', respuestas: [] };
  const conClaude = construirSistema({ config, agente, tarea, agentesPorId: new Map() });
  assert.match(conClaude, /Cárgala con la herramienta Skill/);
  assert.ok(!conClaude.includes('Paso 1: revisa el brief'));

  const codex = construirSistema({ config: { ...config, motor: { ...config.motor, tipo: 'codex' } }, agente, tarea, agentesPorId: new Map() });
  assert.match(codex, /en Codex CLI, en el computador/);
  assert.match(codex, /Paso 1: revisa el brief con cuidado/);
  assert.ok(!/herramienta Skill|Claude in Chrome|mcp__claude_ai/.test(codex));

  const api = construirSistema({ config: { ...config, motor: { tipo: 'api', proveedor: 'ollama' } }, agente, tarea, agentesPorId: new Map() });
  assert.match(api, /API de texto, sin herramientas/);
  assert.match(api, /Paso 1: revisa el brief/);
});

test('revisión: con otra IA avisa lo que cambia en permisos, navegador y modelos', async () => {
  const config = normalizarConfig(configDePrueba(), { raizProyecto: os.tmpdir() });
  config.motor = { ...config.motor, tipo: 'codex', binario: 'codex-que-no-existe-aw' };
  config.agentes.find((a) => a.tipo === 'ia').navegador = true;
  config.agentes.find((a) => a.tipo === 'ia').modelo = 'opus';
  const informe = await revisar(config, { casa: await mkdtemp(path.join(os.tmpdir(), 'aw-casa-')) });
  assert.equal(informe.motor_nombre, 'Codex CLI');
  assert.ok(informe.avisos.some((a) => /No se encontró el comando "codex-que-no-existe-aw". Instala Codex CLI/.test(a)));
  assert.ok(informe.avisos.some((a) => /no hay cerco de lectura/.test(a)));
  assert.ok(informe.avisos.some((a) => /solo existe con Claude Code/.test(a)));
  assert.ok(informe.avisos.some((a) => /modelo de Claude/.test(a)));
});

test('detección: qué IA hay instalada, con qué cuenta, y modelos locales, sin leer llaves', async () => {
  const correr = async (binario, args) => {
    if (binario === 'codex' && args[0] === '--version') return { codigo: 0, salida: 'codex-cli 0.60.0' };
    if (binario === 'codex' && args[0] === 'login') return { codigo: 0, salida: 'Logged in using ChatGPT' };
    if (binario === 'claude' && args[0] === '--version') return { codigo: 0, salida: '2.1.332 (Claude Code)' };
    return null;
  };
  const llamar = async (url) => (url.includes('11434') ? { ok: true, json: async () => ({ models: [{ name: 'llama3.2:3b' }] }) } : Promise.reject(new Error('no')));
  const lista = await detectarMotores({ casa: await mkdtemp(path.join(os.tmpdir(), 'aw-casa-')), entorno: { OPENROUTER_API_KEY: 'sk-or-secreto' }, correr, llamar });
  const por = Object.fromEntries(lista.map((m) => [m.tipo, m]));
  assert.equal(por.codex.version, 'codex-cli 0.60.0');
  assert.equal(por.codex.cuenta.estado, 'plan');
  assert.equal(por['claude-code'].instalado, true);
  assert.equal(por.gemini.instalado, false);
  assert.match(por.gemini.instalar, /npm install -g @google\/gemini-cli/);
  assert.deepEqual(por.api.apis.map((a) => a.proveedor), ['ollama', 'openrouter']);
  const texto = textoDeteccion(lista, 'codex').join('\n');
  assert.match(texto, /› Codex CLI \(OpenAI\) \[en prueba\]: codex-cli 0\.60\.0, con tu cuenta de ChatGPT/);
  assert.match(texto, /Ollama \(llama3\.2:3b\)/);
  assert.ok(!texto.includes('sk-or-secreto'), 'nunca muestra una llave');
});
