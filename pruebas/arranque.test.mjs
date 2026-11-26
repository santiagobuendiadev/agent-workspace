// Fase 3: arranque guiado (init, doctor, enlace sin acceso).
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cargarConfig } from '../servidor/config.mjs';
import { crearEquipo, equipoDe, TIPOS } from '../scripts/init.mjs';
import { diagnosticar } from '../scripts/doctor.mjs';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

async function raizLimpia() {
  const raiz = await mkdtemp(path.join(os.tmpdir(), 'aw-init-'));
  await mkdir(path.join(raiz, 'config'), { recursive: true });
  await cp(path.join(RAIZ, 'config', 'equipo-ejemplo.json'), path.join(raiz, 'config', 'equipo-ejemplo.json'));
  await cp(path.join(RAIZ, 'temas'), path.join(raiz, 'temas'), { recursive: true });
  return raiz;
}

test('init: cada tipo de equipo pasa la validación del arranque', async () => {
  const proyecto = await mkdtemp(path.join(os.tmpdir(), 'aw-proyecto-'));
  for (const tipo of Object.keys(TIPOS)) {
    const raiz = await raizLimpia();
    const ruta = await crearEquipo({ raiz, tipo, nombre: 'Estudio', persona: 'Ana', proyecto: tipo === 'software' ? proyecto : null });
    const config = await cargarConfig(ruta, { raizProyecto: raiz });
    assert.equal(config.oficina.nombre, 'Estudio');
    assert.equal(config.oficina.persona, 'Ana');
    assert.ok(config.agentes.some((a) => a.coordinador), `${tipo} tiene quien reparta`);
    assert.ok(config.agentes.every((a) => !(a.herramientas ?? []).some((h) => /^Bash\((python|node|git -C:)/.test(h) || h === 'Bash(git -C:*)')), `${tipo}: sin Bash amplio`);
  }
});

test('init: software trabaja en tu proyecto y sus revisores solo leen', async () => {
  const proyecto = await mkdtemp(path.join(os.tmpdir(), 'aw-proyecto-'));
  const e = await equipoDe('software', { proyecto });
  const revisor = e.agentes.find((a) => a.id === 'revision');
  assert.ok(!revisor.herramientas.includes('Write') && !revisor.herramientas.includes('Edit'));
  assert.ok(revisor.herramientas.every((h) => !h.startsWith('Bash(git -C') || h.startsWith(`Bash(git -C ${proyecto} `)), 'git -C solo con la ruta del proyecto');
  await assert.rejects(equipoDe('software', {}), /carpeta de tu proyecto/);
});

test('init: no pisa un equipo que ya existe, salvo --de-nuevo (y guarda copia)', async () => {
  const raiz = await raizLimpia();
  await crearEquipo({ raiz, tipo: 'minimo', nombre: 'A' });
  await assert.rejects(crearEquipo({ raiz, tipo: 'contenido', nombre: 'B' }), /Ya tienes un equipo/);
  await crearEquipo({ raiz, tipo: 'contenido', nombre: 'B', deNuevo: true });
  assert.equal(JSON.parse(await readFile(path.join(raiz, 'equipo', 'equipo.json'), 'utf8')).oficina.nombre, 'B');
});

test('doctor: sin equipo avisa que es el de ejemplo; con datos en git sin ignorar, falla', async () => {
  const raiz = await raizLimpia();
  let r = await diagnosticar({ raiz, entorno: {}, conClaude: false });
  assert.ok(r.some((x) => x.estado === 'aviso' && /equipo de ejemplo/.test(x.titulo)));
  assert.ok(r.some((x) => /no está en git/.test(x.titulo)));
  await mkdir(path.join(raiz, '.git'));
  await writeFile(path.join(raiz, '.gitignore'), 'node_modules/\n');
  r = await diagnosticar({ raiz, entorno: { ANTHROPIC_API_KEY: 'x' }, conClaude: false });
  assert.ok(r.some((x) => x.estado === 'falla' && /subir tus datos/.test(x.titulo)));
  assert.ok(r.some((x) => /ANTHROPIC_API_KEY/.test(x.titulo)));
  r = await diagnosticar({ raiz, entorno: {}, version: '18.2.0', conClaude: false });
  assert.ok(r.some((x) => x.estado === 'falla' && /Node 18/.test(x.titulo)));
});

test('init: la IA de la oficina se elige al crear el equipo (una para todos)', async () => {
  const raiz = await raizLimpia();
  let ruta = await crearEquipo({ raiz, tipo: 'minimo', nombre: 'A', motor: 'codex' });
  let config = await cargarConfig(ruta, { raizProyecto: raiz });
  assert.equal(config.motor.tipo, 'codex');
  assert.equal(config.motor.binario, 'codex');
  ruta = await crearEquipo({ raiz, tipo: 'minimo', nombre: 'A', motor: 'api', proveedor: 'ollama', modelo: 'llama3.2', deNuevo: true });
  const escrito = JSON.parse(await readFile(ruta, 'utf8'));
  assert.deepEqual(escrito.motor, { tipo: 'api', proveedor: 'ollama', modelo: 'llama3.2', tiempo_max_min: 30 });
  config = await cargarConfig(ruta, { raizProyecto: raiz });
  assert.equal(config.motor.tipo, 'api');
  await assert.rejects(crearEquipo({ raiz, tipo: 'minimo', motor: 'api', proveedor: 'openai', deNuevo: true }), /escribe el modelo/);
  await assert.rejects(crearEquipo({ raiz, tipo: 'minimo', motor: 'chatgpt', deNuevo: true }), /IA desconocida/);
});
