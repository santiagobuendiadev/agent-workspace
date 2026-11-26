import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Almacen } from '../servidor/almacen.mjs';
import { Historial } from '../servidor/historial.mjs';
import { Orquestador } from '../servidor/orquestador.mjs';
import { configDePrueba, esperarA, motorGuionado } from './apoyo/config-prueba.mjs';

async function montar(guion, { dir = null, ahora } = {}) {
  dir ??= await mkdtemp(path.join(os.tmpdir(), 'aw-hist-'));
  const config = configDePrueba(dir);
  const almacen = new Almacen(path.join(dir, 'datos'));
  await almacen.cargar();
  const historial = new Historial(path.join(dir, 'datos'));
  await historial.cargar();
  const orq = new Orquestador({ config, almacen, historial, motor: motorGuionado(guion), ...(ahora ? { ahora } : {}) });
  const borradas = [];
  orq.on('borradas', (b) => borradas.push(b));
  return { orq, dir, historial, borradas, almacen };
}
const DELEGA = '```delegar\n{"subtareas":[{"agente":"a","titulo":"Parte A","instrucciones":"haz A"},{"agente":"b","titulo":"Parte B","instrucciones":"haz B"}]}\n```';

test('archivar: solo peticiones cerradas y revisadas; salen del tablero y se pueden buscar y abrir', async () => {
  const { orq, dir, borradas, almacen } = await montar({ lider: (t) => (t.tipo === 'consolidacion' ? 'Informe de ventas listo' : DELEGA) });
  const t = orq.crearPeticion({ texto: 'Informe de ventas de noviembre', agente: 'lider' });
  await assert.rejects(orq.archivar(t.id), /Solo se archivan peticiones cerradas/);
  await esperarA(() => t.estado === 'hecha');
  await assert.rejects(orq.archivar(t.id), /Primero aprueba/);
  await assert.rejects(orq.archivar(t.hijas[0]), /petición completa/);
  orq.aprobar(t.id);
  assert.equal(await orq.archivar(t.id), 4);
  assert.equal(orq.tareas.size, 0);
  assert.equal(borradas[0].ids.length, 4);

  assert.equal(orq.historia({ q: 'ventas líder' }).total, 1, 'busca por texto y por nombre del agente');
  assert.equal(orq.historia({ q: 'compras' }).total, 0);
  const [item] = orq.historia().items;
  assert.equal(item.archivada, true);
  assert.equal(item.folio, 'P-0001');
  const arbol = await orq.leerArchivada(t.id);
  assert.equal(arbol.length, 4);
  assert.equal(arbol[0].resultado, 'Informe de ventas listo');
  assert.ok(arbol.every((x) => x.archivada) && arbol[0].actividad.length > 0);

  // sobrevive a un reinicio y los folios no se repiten
  await almacen.guardar();
  const otra = await montar({}, { dir });
  assert.equal(otra.orq.historia().total, 1);
  assert.equal(otra.orq.crearPeticion({ texto: 'nueva', agente: 'a' }).folio, 'P-0002');
});

test('archivado automático: solo lo cerrado hace más de N días', async () => {
  let ahora = Date.parse('2026-11-01T10:00:00');
  const { orq } = await montar({}, { ahora: () => ahora });
  const vieja = orq.crearPeticion({ texto: 'vieja', agente: 'a' });
  const sinRevisar = orq.crearPeticion({ texto: 'sin revisar', agente: 'b' });
  await esperarA(() => vieja.estado === 'hecha' && sinRevisar.estado === 'hecha');
  orq.aprobar(vieja.id);
  ahora += 3 * 86400_000;
  const reciente = orq.crearPeticion({ texto: 'reciente', agente: 'a' });
  await esperarA(() => reciente.estado === 'hecha');
  orq.aprobar(reciente.id);
  ahora += 5 * 86400_000;
  assert.equal(await orq.archivarViejas(7), 1);
  assert.deepEqual([...orq.tareas.values()].map((t) => t.titulo).sort(), ['reciente', 'sin revisar']);
  assert.equal(orq.historia().total, 3, 'el historial junta lo archivado y lo cerrado que sigue en el tablero');
  assert.equal(await orq.archivarViejas(0), 0, 'con 0 días no se archiva solo');
});

test('eliminar: borra la petición entera, del tablero o del archivo, y nunca una en marcha', async () => {
  const { orq, dir, borradas } = await montar({ lider: (t) => (t.tipo === 'consolidacion' ? 'fin' : DELEGA) });
  const t = orq.crearPeticion({ texto: 'Uno', agente: 'lider' });
  await assert.rejects(orq.eliminar(t.id), /cancélala primero/);
  await esperarA(() => t.estado === 'hecha');
  await assert.rejects(orq.eliminar(t.hijas[0]), /petición completa/);
  assert.equal(await orq.eliminar(t.id), 4);
  assert.equal(orq.tareas.size, 0);
  assert.equal(borradas.at(-1).motivo, 'eliminada');

  const dos = orq.crearPeticion({ texto: 'Dos', agente: 'a' });
  const tres = orq.crearPeticion({ texto: 'Tres', agente: 'b' });
  await esperarA(() => dos.estado === 'hecha' && tres.estado === 'hecha');
  orq.aprobar(dos.id);
  orq.aprobar(tres.id);
  await orq.archivar(dos.id);
  await orq.archivar(tres.id);
  await orq.eliminar(dos.id);
  assert.deepEqual(orq.historia().items.map((x) => x.titulo), ['Tres']);
  await assert.rejects(orq.leerArchivada(dos.id), /No existe/);
  const mes = (await orq.leerArchivada(tres.id))[0];
  assert.equal(mes.titulo, 'Tres');
  const f = new Date(tres.terminada);
  const linea = await readFile(path.join(dir, 'datos', 'historial', `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}.jsonl`), 'utf8');
  assert.equal(linea.trim().split('\n').length, 1);
  await assert.rejects(orq.eliminar('no-existe'), /No existe esa petición/);
});

test('archivar las cerradas: de una vez, y con aprobarPendientes también las que esperaban revisión', async () => {
  const { orq } = await montar({ a: 'listo', b: 'listo' });
  const uno = orq.crearPeticion({ texto: 'Uno', agente: 'a' });
  const dos = orq.crearPeticion({ texto: 'Dos', agente: 'b' });
  await esperarA(() => uno.estado === 'hecha' && dos.estado === 'hecha');
  orq.aprobar(uno.id);
  assert.equal(await orq.archivarCerradas(), 1, 'sin aprobar, solo la revisada');
  assert.ok(orq.tareas.has(dos.id));
  assert.equal(await orq.archivarCerradas({ aprobarPendientes: true }), 1);
  assert.equal(orq.tareas.size, 0);
  assert.equal(orq.historia().total, 2);
});

test('limpiar el tablero: borra todo lo cerrado, revisado o no, y los folios siguen (no se repiten)', async () => {
  const { orq, almacen } = await montar({ a: 'listo', b: 'listo' });
  const uno = orq.crearPeticion({ texto: 'Uno', agente: 'a' });
  const dos = orq.crearPeticion({ texto: 'Dos', agente: 'b' });
  await esperarA(() => uno.estado === 'hecha' && dos.estado === 'hecha');
  orq.aprobar(uno.id);
  assert.equal(await orq.eliminarCerradas(), 2);
  assert.equal(orq.tareas.size, 0);
  assert.equal(orq.historia().total, 0, 'no pasan al archivo');
  assert.equal(orq.crearPeticion({ texto: 'Nueva', agente: 'a' }).folio, 'P-0003');
});
