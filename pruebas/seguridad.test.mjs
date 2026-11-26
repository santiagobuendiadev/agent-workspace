// Fase 0 de seguridad: qué puede leer y escribir cada sesión, y qué queda registrado.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { normalizarConfig } from '../servidor/config.mjs';
import { LECTURA_VETADA, denegacionesDe, reglasDeSesion } from '../servidor/motores/claude-code.mjs';
import { herramientasDeEnsayo } from '../servidor/ensayo.mjs';
import { Almacen } from '../servidor/almacen.mjs';
import { Orquestador } from '../servidor/orquestador.mjs';
import { configDePrueba, motorGuionado } from './apoyo/config-prueba.mjs';

test('reglas: secretos cerrados para todos, cerco de lectura y Write suelto fuera de la línea de comandos', () => {
  const r = reglasDeSesion({ agente: { id: 'a' }, permitidas: ['Read', 'Write', 'Edit', 'Bash(ls:*)'], cwd: '/u/espacios/a', raiz: '/u/aw', datos: '/u/aw/datos' });
  assert.deepEqual(r.aprobadas, ['Read', 'Bash(ls:*)']);
  for (const v of ['Read(~/.ssh/**)', 'Read(//**/.env)', 'Read(//**/.cache/machine.key)', 'Read(//u/aw/datos/**)', 'Edit(//u/aw/servidor/**)', 'Edit(//u/aw/config/**)']) assert.ok(r.vetadas.includes(v), v);
  assert.equal(r.vetadas.length, new Set(r.vetadas).size);
  assert.deepEqual(r.ajustes, { permissions: { blockReadsOutsideWorkingDirectories: true } });
  assert.equal(LECTURA_VETADA.every((x) => x.startsWith('~/') || x.startsWith('//')), true, 'rutas ancladas, no relativas a la carpeta');
  assert.equal(reglasDeSesion({ agente: { id: 'a', lectura_libre: true }, permitidas: ['Read'], cwd: '/u/x' }).ajustes, null);
});

test('reglas: las carpetas de solo lectura no se editan, salvo que contengan una donde sí escribe', () => {
  const r = reglasDeSesion({
    agente: { id: 'a' },
    permitidas: ['Read', 'Write'],
    cwd: '/u/repo/sub',
    directoriosExtra: ['/u/back', '/u/repo', '/u/voces'],
    directoriosLectura: ['/u/back', '/u/repo'],
  });
  assert.ok(r.vetadas.includes('Edit(//u/back/**)'));
  assert.ok(!r.vetadas.some((v) => v.startsWith('Edit(//u/repo')), 'contiene su carpeta de trabajo');
  assert.ok(!r.vetadas.some((v) => v.startsWith('Edit(//u/voces')), 'carpeta con escritura');
});

test('denegaciones: se resumen las que reporta Claude Code', () => {
  const d = denegacionesDe({ permission_denials: [{ tool_name: 'Read', tool_input: { file_path: '/Users/x/.ssh/id_rsa' } }, { tool_name: 'Bash', tool_input: { command: 'git -C . push origin main' } }] });
  assert.deepEqual(d, [{ herramienta: 'Read', detalle: 'id_rsa' }, { herramienta: 'Bash', detalle: 'git -C . push origin main' }]);
  assert.deepEqual(denegacionesDe({}), []);
});

test('config: carpetas adicionales de solo lectura por defecto, con escritura si se dice', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-seg-'));
  const c = normalizarConfig(
    {
      raices_permitidas: [dir],
      carpeta_trabajo_base: path.join(dir, 'espacios'),
      areas: [{ id: 'a' }],
      agentes: [{ id: 'x', area: 'a', carpetas_extra: [path.join(dir, 'lee'), { ruta: path.join(dir, 'escribe'), escritura: true }] }],
    },
    { raizProyecto: dir },
  );
  const x = c.agentes[0];
  assert.deepEqual(x.carpetas_extra, [path.join(dir, 'lee'), path.join(dir, 'escribe')]);
  assert.deepEqual(x.carpetas_escritura, [path.join(dir, 'escribe')]);
  assert.equal('publicaciones' in c, false);
});

test('orquestador: abre en solo lectura las entregas, adjuntos y carpetas adicionales que existen', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-seg-orq-'));
  const config = configDePrueba(dir);
  const almacen = new Almacen(path.join(dir, 'datos'));
  await almacen.cargar();
  const motor = motorGuionado({});
  const orq = new Orquestador({ config, almacen, motor });
  const ag = config.agentes.find((a) => a.id === 'a');
  const base = config.carpeta_trabajo_base;
  const lee = path.join(base, '..', 'repo-lee');
  const escribe = path.join(base, '..', 'repo-escribe');
  await mkdir(lee, { recursive: true });
  await mkdir(escribe, { recursive: true });
  await mkdir(path.join(base, 'entregas'), { recursive: true });
  const falsa = { ...ag, carpetas_extra: [lee, escribe, path.join(base, '..', 'no-existe')], carpetas_escritura: [escribe] };
  const { directoriosExtra, directoriosLectura } = orq._carpetasDe({ id: 't', tipo: 'peticion', adjuntos: [] }, falsa);
  assert.ok(directoriosExtra.includes(path.resolve(escribe)) || directoriosExtra.includes(escribe));
  assert.ok(directoriosLectura.includes(lee));
  assert.ok(directoriosLectura.includes(path.join(base, 'entregas')));
  assert.ok(!directoriosExtra.some((d) => d.includes('no-existe')), 'Claude Code no abre la sesión con una carpeta que no existe');
  assert.ok(!directoriosLectura.includes(escribe));
  void motor;
});

test('ensayo: find ya no pasa como comando de lectura', () => {
  assert.deepEqual(herramientasDeEnsayo(['Bash(find:*)', 'Bash(ls:*)']), ['Bash(ls:*)']);
});

test('orquestador: quien consolida puede leer (no escribir) los archivos que escribió su equipo', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-seg-cons-'));
  const config = configDePrueba(dir);
  const almacen = new Almacen(path.join(dir, 'datos'));
  await almacen.cargar();
  const orq = new Orquestador({ config, almacen, motor: motorGuionado({}) });
  const ag = config.agentes.find((a) => a.id === 'a');
  const video = path.join(dir, 'espacios', 'mesa', 'video');
  await mkdir(video, { recursive: true });
  orq.tareas.set('h', { id: 'h', tipo: 'subtarea', archivos: [path.join(video, 'final.mp4')], hijas: [] });
  const { directoriosLectura } = orq._carpetasDe({ id: 'r', tipo: 'peticion', hijas: ['h'], adjuntos: [] }, ag);
  assert.ok(directoriosLectura.includes(video));
});
