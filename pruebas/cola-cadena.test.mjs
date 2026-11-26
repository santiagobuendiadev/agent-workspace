import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Almacen } from '../servidor/almacen.mjs';
import { Orquestador } from '../servidor/orquestador.mjs';
import { configDePrueba, esperarA, motorGuionado } from './apoyo/config-prueba.mjs';

async function montar(guion, opciones = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-cola-'));
  const config = configDePrueba(dir);
  config.concurrencia.global = opciones.concurrencia ?? 3;
  const almacen = new Almacen(path.join(dir, 'datos'));
  await almacen.cargar();
  const motor = motorGuionado(guion, opciones);
  const orq = new Orquestador({ config, almacen, motor });
  const traspasos = [];
  orq.on('traspaso', (t) => traspasos.push(`${t.tipo}:${t.de ?? 'usuario'}>${t.a ?? 'usuario'}`));
  return { orq, motor, traspasos };
}

test('las urgentes pasan primero y se puede reordenar la fila', async () => {
  const orden = [];
  const { orq } = await montar({ a: (t) => (orden.push(t.titulo), 'ok') }, { demora: 30 });
  const [uno, dos, tres] = orq.crearVarias({ textos: ['uno', 'dos', 'tres'], agente: 'a' });
  // "uno" arranca enseguida; el resto queda en la fila
  await esperarA(() => uno.estado === 'en_curso');
  const urgente = orq.crearPeticion({ texto: 'urgente', agente: 'a', prioridad: 'urgente' });
  orq.moverEnCola(tres.id, 'arriba');
  assert.deepEqual(orq.colaDe('a').map((t) => t.titulo), ['urgente', 'tres', 'dos']);
  await esperarA(() => [uno, dos, tres, urgente].every((t) => t.estado === 'hecha'));
  assert.deepEqual(orden, ['uno', 'urgente', 'tres', 'dos']);
});

test('subir una tarea por encima de una urgente la vuelve urgente', async () => {
  const { orq } = await montar({}, { demora: 200 });
  orq.crearPeticion({ texto: 'ocupa', agente: 'b' });
  await esperarA(() => orq.ejecuciones.size === 1);
  const u = orq.crearPeticion({ texto: 'u', agente: 'b', prioridad: 'urgente' });
  const n = orq.crearPeticion({ texto: 'n', agente: 'b' });
  orq.moverEnCola(n.id, 'arriba');
  assert.equal(n.prioridad, 'urgente');
  assert.deepEqual(orq.colaDe('b').map((t) => t.id), [n.id, u.id]);
  assert.throws(() => orq.cambiarPrioridad(n.id, 'altísima'), /Prioridad inválida/);
  assert.throws(() => orq.crearVarias({ textos: [] , agente: 'b'}), /No hay tareas/);
});

test('no se le puede pedir trabajo con IA a un autómata', async () => {
  const { orq } = await montar({});
  assert.throws(() => orq.crearPeticion({ texto: 'x', agente: 'robot' }), /autómata/);
  assert.ok(!orq.agentesPorId.get('jefa').delega_a.includes('robot'));
});

test('cadena: cada participante trabaja sobre el mismo documento, en orden', async () => {
  const { orq, motor, traspasos } = await montar({
    a: (t, prompt) => {
      assert.match(prompt, /Eres el paso 1 de 3/);
      assert.match(prompt, /> Un guion de 30 s/);
      return 'Aporte de Ana';
    },
    // Beto edita el archivo directamente (como haría Claude Code con Edit)
    b: async (t, prompt) => {
      assert.match(prompt, /## Aporte de Ana \(Hace A\)/);
      await writeFile(t.documento, `${await readFile(t.documento, 'utf8')}\nEditado por Beto\n`);
      return 'Edité el guion';
    },
    lider: (t, prompt) => {
      assert.match(prompt, /Eres el último/);
      assert.match(prompt, /Editado por Beto/);
      return 'Versión final';
    },
  });
  const c = await orq.crearCadena({ titulo: 'Guion', instrucciones: 'Un guion de 30 s', participantes: ['a', 'b', 'lider'] });
  assert.equal(c.tipo, 'cadena');
  assert.equal(c.hijas.length, 3);
  await esperarA(() => c.estado === 'hecha');
  const doc = await readFile(c.documento, 'utf8');
  assert.match(doc, /Aporte de Ana/);
  assert.match(doc, /Editado por Beto/);
  assert.doesNotMatch(doc, /Edité el guion/, 'si el agente editó el archivo, no se duplica su respuesta');
  assert.match(doc, /## Aporte de Líder/);
  assert.equal(c.resultado, doc);
  assert.deepEqual(motor.llamadas.map((l) => l.agente), ['a', 'b', 'lider']);
  assert.deepEqual(motor.llamadas[0].directoriosExtra, [path.dirname(c.documento)]);
  assert.doesNotMatch(motor.llamadas[2].sistema, /```delegar/, 'un paso de cadena no delega');
  assert.deepEqual(traspasos, ['encargo:usuario>a', 'encargo:a>b', 'encargo:b>lider', 'entrega:lider>usuario']);
  assert.equal(orq.estadoAgentes.get('a').estado, 'libre');
});

test('cadena: si un paso falla, la cadena falla y al reintentarlo continúa', async () => {
  let intentos = 0;
  const { orq } = await montar({ b: () => (++intentos === 1 ? new Error('sin datos') : 'ahora sí') });
  const c = await orq.crearCadena({ instrucciones: 'X', participantes: ['a', 'b', 'lider'] });
  await esperarA(() => c.estado === 'fallida');
  assert.match(c.error, /paso 2 \(Beto\)/);
  const [, paso2, paso3] = c.hijas.map((id) => orq.tareas.get(id));
  assert.equal(paso3.estado, 'fallida');
  orq.reintentar(paso2.id);
  assert.equal(paso3.estado, 'pendiente', 'lo que dependía del paso vuelve a la fila');
  assert.equal(c.estado, 'esperando');
  await esperarA(() => c.estado === 'hecha');
});

test('cadena: valida participantes', async () => {
  const { orq } = await montar({});
  await assert.rejects(orq.crearCadena({ instrucciones: 'x', participantes: ['a'] }), /al menos dos/);
  await assert.rejects(orq.crearCadena({ instrucciones: 'x', participantes: ['a', 'robot'] }), /autómata/);
  await assert.rejects(orq.crearCadena({ instrucciones: '', participantes: ['a', 'b'] }), /Escribe qué hay que hacer/);
});

test('trabajo automático: una cosa a la vez por autómata y sin contar para la IA', async () => {
  const { orq } = await montar({});
  const orden = [];
  const lento = (n) => () => new Promise((r) => setTimeout(() => (orden.push(n), r(n)), 20));
  const [r1, r2] = await Promise.all([orq.trabajoAutomatico('robot', 'uno', lento(1)), orq.trabajoAutomatico('robot', 'dos', lento(2))]);
  assert.deepEqual([r1, r2, ...orden], [1, 2, 1, 2]);
  assert.equal(orq.ejecuciones.size, 0);
  await assert.rejects(orq.trabajoAutomatico('a', 'x', () => 1), /no es un autómata/);
});
