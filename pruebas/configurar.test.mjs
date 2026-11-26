// El asistente «npm run configurar»: elige la IA, la instala y entra con permiso,
// arma el equipo o le cambia la IA, y nunca instala nada sin que le digan que sí.
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { configurar } from '../scripts/configurar.mjs';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

async function raizLimpia() {
  const raiz = await mkdtemp(path.join(os.tmpdir(), 'aw-config-'));
  await mkdir(path.join(raiz, 'config'), { recursive: true });
  await cp(path.join(RAIZ, 'config', 'equipo-ejemplo.json'), path.join(raiz, 'config', 'equipo-ejemplo.json'));
  return raiz;
}

const fila = (tipo, extra = {}) => ({ tipo, nombre: tipo, empresa: '', instalado: false, binario: tipo, version: null, cuenta: null, instalar: `instalar ${tipo}`, entrar: '', ...extra });

/** Un computador falso: qué hay instalado cambia cuando el asistente corre el instalador. */
function computador({ instaladas = {}, apis = [] } = {}) {
  const estado = { ...instaladas };
  const corridos = [];
  const detectar = async () => [
    ...['claude-code', 'codex', 'gemini', 'antigravity'].map((t) => fila(t, estado[t] ?? {})),
    { tipo: 'api', nombre: 'API', instalado: apis.length > 0, apis },
  ];
  const correr = async (cmd) => {
    corridos.push(cmd.join(' '));
    if (cmd.join(' ') === 'npm install -g @openai/codex') estado.codex = { instalado: true, version: 'codex-cli 0.60.0', cuenta: { estado: 'no', texto: 'no has entrado' } };
    if (cmd.join(' ') === 'codex login') estado.codex = { ...estado.codex, cuenta: { estado: 'plan', texto: 'con tu cuenta de ChatGPT' } };
    return !cmd.join(' ').startsWith('sh -c command -v');
  };
  return { detectar, correr, corridos };
}

const respuestas = (lista) => {
  const preguntadas = [];
  const preguntar = async (texto, porDefecto = '') => {
    preguntadas.push(texto);
    const r = lista.shift();
    return r ? r : porDefecto; // como en la terminal: Enter toma lo de los corchetes
  };
  preguntar.preguntadas = preguntadas;
  return preguntar;
};
const sinFallas = async () => [];

test('configurar: elige Codex, lo instala y entra con permiso, y arma el equipo con esa IA', async () => {
  const raiz = await raizLimpia();
  const pc = computador();
  // IA 2 (codex) · ve los permisos y dice que no · elige otra vez codex · sigue sí · instalar sí · entrar sí · nombre · persona · tipo mínimo · comando oficina sí · abrir no
  const preguntar = respuestas(['2', 'n', '2', 's', 's', 's', 'Estudio', 'Ana', '1', 's', 'n']);
  const dicho = [];
  const r = await configurar({ raiz, preguntar, correr: pc.correr, detectar: pc.detectar, decir: (t) => dicho.push(t ?? ''), diagnostico: sinFallas, entorno: {} });
  assert.equal(r.motor, 'codex');
  assert.ok(dicho.some((t) => /no hay cerco de lectura/.test(t)), 'antes de seguir dice qué cambia en los permisos');
  assert.ok(dicho.some((t) => /en prueba/.test(t)));
  assert.equal(preguntar.preguntadas.filter((p) => /^Elige de 1 a/.test(p)).length, 2, 'si dice que no, vuelve a elegir');
  assert.equal(r.instalada, true);
  assert.equal(r.cuenta, 'plan');
  assert.ok(pc.corridos.includes('npm install -g @openai/codex') && pc.corridos.includes('codex login'));
  assert.ok(pc.corridos.some((c) => c.endsWith('oficina.mjs instalar')));
  const equipo = JSON.parse(await readFile(path.join(raiz, 'equipo', 'equipo.json'), 'utf8'));
  assert.equal(equipo.motor.tipo, 'codex');
  assert.equal(equipo.oficina.nombre, 'Estudio');
  assert.ok(!pc.corridos.some((c) => c.endsWith('oficina.mjs abrir')), 'no abre si dijeron que no');
});

test('configurar: sin nadie que conteste no instala, no entra y no abre nada', async () => {
  const raiz = await raizLimpia();
  const pc = computador();
  const r = await configurar({ raiz, preguntar: respuestas(['2']), correr: pc.correr, detectar: pc.detectar, decir: () => {}, diagnostico: sinFallas, entorno: {}, automatico: true });
  assert.equal(r.instalada, false);
  assert.deepEqual(pc.corridos.filter((c) => !c.startsWith('sh -c')), [], 'solo mira si existe el comando oficina');
  assert.equal(JSON.parse(await readFile(path.join(raiz, 'equipo', 'equipo.json'), 'utf8')).motor.tipo, 'codex', 'el equipo queda listo para cuando la instales');
});

test('configurar: con equipo, solo le cambia la IA y guarda copia del anterior', async () => {
  const raiz = await raizLimpia();
  const base = JSON.parse(await readFile(path.join(raiz, 'config', 'equipo-ejemplo.json'), 'utf8'));
  await mkdir(path.join(raiz, 'equipo'), { recursive: true });
  await writeFile(path.join(raiz, 'equipo', 'equipo.json'), JSON.stringify({ ...base, oficina: { ...base.oficina, nombre: 'La mía' } }));
  const pc = computador({ apis: [{ proveedor: 'ollama', nombre: 'Ollama', local: true, modelos: ['llama3.2:3b'] }] });
  // IA 5 (api) · proveedor por defecto (ollama, el abierto) · modelo por defecto · comando no · abrir sí
  const r = await configurar({ raiz, preguntar: respuestas(['5', 's', '', '', 'n', 's']), correr: pc.correr, detectar: pc.detectar, decir: () => {}, diagnostico: sinFallas, entorno: {} });
  const equipo = JSON.parse(await readFile(path.join(raiz, 'equipo', 'equipo.json'), 'utf8'));
  assert.equal(equipo.oficina.nombre, 'La mía', 'el resto del equipo no se toca');
  assert.deepEqual(equipo.motor, { tipo: 'api', proveedor: 'ollama', modelo: 'llama3.2:3b', tiempo_max_min: 30 });
  assert.equal(r.instalada, true);
  assert.equal((await readdir(path.join(raiz, 'equipo', 'versiones'))).filter((f) => f.startsWith('equipo-antes-de-configurar')).length, 1);
  assert.ok(pc.corridos.some((c) => c.endsWith('oficina.mjs reiniciar')), 'si cambió la IA, reinicia (o abre) la oficina');
});

test('configurar: Gemini sin llave explica dónde sacarla y no la pide', async () => {
  const raiz = await raizLimpia();
  const pc = computador({ instaladas: { gemini: { instalado: true, version: '0.30.0', cuenta: { estado: 'no', texto: 'sin llave' } } } });
  const dicho = [];
  const preguntar = respuestas(['3', 's', 'Ofi', 'Ana', '2', 'n', 'n']);
  await configurar({ raiz, preguntar, correr: pc.correr, detectar: pc.detectar, decir: (t) => dicho.push(t ?? ''), diagnostico: sinFallas, entorno: {} });
  assert.ok(dicho.some((t) => /export GEMINI_API_KEY=/.test(t)));
  assert.ok(!preguntar.preguntadas.some((p) => /llave/i.test(p)), 'nunca pregunta la llave');
});
