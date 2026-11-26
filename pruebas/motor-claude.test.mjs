import assert from 'node:assert/strict';
import { chmod } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { crearMotorClaudeCode } from '../servidor/motores/claude-code.mjs';

const FALSO = path.join(path.dirname(fileURLToPath(import.meta.url)), 'apoyo', 'claude-falso.mjs');
const agente = { id: 'a', herramientas: undefined };

async function correr(prompt, opciones = {}) {
  await chmod(FALSO, 0o755);
  const motor = crearMotorClaudeCode({ binario: FALSO, herramientas: ['Read', 'Write'], modelo: 'sonnet', ...opciones });
  const eventos = [];
  const salida = await motor.ejecutar({ agente, sistema: 'Eres Ana.', prompt, cwd: os.tmpdir(), senal: new AbortController().signal, alEvento: (e) => eventos.push(e) });
  return { salida, eventos };
}

test('traduce la salida stream-json a eventos y resultado', async () => {
  const { salida, eventos } = await correr('Hola');
  assert.equal(salida.sesion, 'sesion-falsa');
  assert.equal(salida.costo, 0.0123);
  assert.match(salida.texto, /Recibí 4 caracteres/);
  // argumentos que recibe Claude Code
  for (const parte of ['-p', '--output-format stream-json', '--verbose', '--append-system-prompt Eres Ana.', '--permission-mode acceptEdits', '--allowedTools Read ', '--model sonnet', '--max-turns 40']) {
    assert.ok(salida.texto.includes(parte), `falta ${parte}`);
  }
  const tipos = eventos.map((e) => e.tipo);
  assert.deepEqual(tipos, ['estado', 'pensando', 'herramienta', 'pensando', 'texto']);
  assert.deepEqual(eventos[2], { tipo: 'herramienta', herramienta: 'Read', texto: 'brief.md', ruta: '/tmp/brief.md' });
});

test('un resultado con error se vuelve una falla legible', async () => {
  await assert.rejects(correr('FALLA'), /Claude Code terminó con error: algo salió mal/);
});

test('si no existe el comando, lo explica', async () => {
  const motor = crearMotorClaudeCode({ binario: 'comando-que-no-existe-aw' });
  await assert.rejects(
    motor.ejecutar({ agente, sistema: '', prompt: 'x', cwd: os.tmpdir(), senal: new AbortController().signal, alEvento: () => {} }),
    /No se encontró el comando "comando-que-no-existe-aw"/,
  );
});

test('cancelar detiene el proceso', async () => {
  const motor = crearMotorClaudeCode({ binario: FALSO });
  const control = new AbortController();
  const promesa = motor.ejecutar({ agente, sistema: '', prompt: 'LENTO', cwd: os.tmpdir(), senal: control.signal, alEvento: () => {} });
  setTimeout(() => control.abort(), 50);
  await assert.rejects(promesa, { name: 'AbortError' });
});

test('cada agente puede tener su propio modelo', async () => {
  const { normalizarConfig } = await import('../servidor/config.mjs');
  const c = normalizarConfig(
    { areas: [{ id: 'x', nombre: 'X' }], raices_permitidas: ['/tmp'], carpeta_trabajo_base: '/tmp/esp', agentes: [{ id: 'a', nombre: 'A', rol: 'r', area: 'x', modelo: 'sonnet' }, { id: 'b', nombre: 'B', rol: 'r', area: 'x', modelo: 'mal modelo; rm' }] },
    { raizProyecto: '/tmp' },
  );
  assert.equal(c.agentes[0].modelo, 'sonnet');
  assert.equal(c.agentes[1].modelo, null);
});

test('si se le acaban los turnos, retoma la sesión y entrega lo que alcanzó (sumando el uso)', async () => {
  const { salida, eventos } = await correr('SIN_TURNOS');
  assert.match(salida.texto, /Lo que alcancé/);
  assert.match(salida.texto, /--resume sesion-falsa/);
  assert.match(salida.texto, /--max-turns 2/);
  assert.equal(salida.turnos, 41);
  assert.equal(salida.tokens.salida, 380);
  assert.ok(Math.abs(salida.costo - 0.55) < 1e-9);
  assert.ok(eventos.some((e) => /Se le acabaron los turnos/.test(e.texto ?? '')));
});

test('un agente puede tener su propio tope de turnos', async () => {
  await chmod(FALSO, 0o755);
  const motor = crearMotorClaudeCode({ binario: FALSO, herramientas: ['Read'] });
  const salida = await motor.ejecutar({ agente: { id: 'a', max_turnos: 120 }, sistema: 'x', prompt: 'Hola', cwd: os.tmpdir(), senal: new AbortController().signal, alEvento: () => {} });
  assert.match(salida.texto, /--max-turns 120/);
});
