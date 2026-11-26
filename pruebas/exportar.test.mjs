// Fase 5: la copia pública no lleva secretos, rutas personales ni datos del equipo.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { exportar, palabrasPrivadas, revisarCopia } from '../scripts/exportar.mjs';

test('exportar: detecta tokens, llaves, rutas personales y nombres del equipo', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-copia-'));
  await mkdir(path.join(dir, 'servidor'));
  // Los ejemplos se arman por partes para que este archivo no sea, él mismo, un hallazgo al exportar.
  const token = ['sk', 'ant', 'oat01', 'abcdefghijklmnop'].join('-');
  const casa = ['', 'Users', 'lucia', ''].join('/');
  await writeFile(path.join(dir, 'servidor', 'a.mjs'), [`const t = "${token}";`, `const r = '${casa}Proyectos/x';`, '// Habla con Rocío Vega', "const ok = '/Users/ana/Proyectos/espacios';"].join('\n'));
  await writeFile(path.join(dir, 'README.md'), `-----BEGIN OPENSSH ${'PRIVATE'} KEY-----`);
  const h = await revisarCopia(dir, ['Rocío Vega']);
  assert.deepEqual(h.map((x) => `${x.archivo}:${x.linea} ${x.que}`).sort(), [
    'README.md:1 una llave privada',
    'servidor/a.mjs:1 un token de Anthropic',
    'servidor/a.mjs:2 una ruta de un computador',
    'servidor/a.mjs:3 «Rocío Vega» (de tu equipo)',
  ]);
});

test('exportar: las palabras privadas salen del equipo y de equipo/privado.txt', async () => {
  const raiz = await mkdtemp(path.join(os.tmpdir(), 'aw-priv-'));
  await mkdir(path.join(raiz, 'equipo'));
  await writeFile(path.join(raiz, 'equipo', 'equipo.json'), JSON.stringify({ oficina: { nombre: 'Agent Workspace', empresa: 'Acme Ltda', persona: 'Lucía' }, agentes: [{ nombre: 'Rocío Vega' }, { nombre: 'Al' }] }));
  await writeFile(path.join(raiz, 'equipo', 'privado.txt'), '# comentario\nProyecto Fénix\n');
  assert.deepEqual((await palabrasPrivadas(raiz)).sort(), ['Acme Ltda', 'Lucía', 'Proyecto Fénix', 'Rocío Vega']);
});

test('exportar: no escribe dentro del proyecto ni sobre una carpeta con archivos, y nunca copia equipo/ ni datos/', async () => {
  const raiz = await mkdtemp(path.join(os.tmpdir(), 'aw-exp-'));
  for (const d of ['servidor', 'equipo', 'datos']) await mkdir(path.join(raiz, d));
  await writeFile(path.join(raiz, 'servidor', 'x.mjs'), 'export const x = 1;\n');
  await writeFile(path.join(raiz, 'equipo', 'equipo.json'), '{}');
  await writeFile(path.join(raiz, 'datos', 'acceso.token'), 'a'.repeat(48));
  await writeFile(path.join(raiz, 'package.json'), '{}');
  await assert.rejects(exportar(path.join(raiz, 'copia'), { raiz, conPruebas: false, conGit: false, registrar() {} }), /fuera de la carpeta del proyecto/);
  const llena = await mkdtemp(path.join(os.tmpdir(), 'aw-llena-'));
  await writeFile(path.join(llena, 'algo.txt'), 'x');
  await assert.rejects(exportar(llena, { raiz, conPruebas: false, conGit: false, registrar() {} }), /ya tiene archivos/);
  const destino = path.join(await mkdtemp(path.join(os.tmpdir(), 'aw-dest-')), 'publico');
  await exportar(destino, { raiz, conPruebas: false, conGit: false, registrar() {} });
  assert.deepEqual((await readdir(destino)).sort(), ['package.json', 'servidor']);
});

test('exportar: la autoría (copyright de LICENSE y autor de package.json) puede llevar tu nombre; el resto no', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-autoria-'));
  await writeFile(path.join(dir, 'LICENSE'), 'MIT License\n\nCopyright (c) 2026 Lucía Gómez\n\nHecho por Lucía Gómez.\n');
  await writeFile(path.join(dir, 'package.json'), '{\n  "author": "Lucía Gómez",\n  "description": "de Lucía Gómez"\n}\n');
  const h = await revisarCopia(dir, ['Lucía Gómez']);
  assert.deepEqual(h.map((x) => `${x.archivo}:${x.linea}`).sort(), ['LICENSE:5', 'package.json:3']);
});

test('exportar: --autor se lee como «Nombre <correo>»', async () => {
  const { leerAutor } = await import('../scripts/exportar.mjs');
  assert.deepEqual(leerAutor('Lucía Gómez <lucia@ejemplo.com>'), { nombre: 'Lucía Gómez', correo: 'lucia@ejemplo.com' });
  assert.throws(() => leerAutor('lucia@ejemplo.com'), /--autor "Tu Nombre <correo@ejemplo.com>"/);
});
