import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Almacen } from '../servidor/almacen.mjs';
import { Orquestador } from '../servidor/orquestador.mjs';
import { configDePrueba, esperarA, motorGuionado } from './apoyo/config-prueba.mjs';

async function montar(guion, opciones = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-orq-'));
  const config = configDePrueba(dir);
  if (opciones.concurrencia) config.concurrencia.global = opciones.concurrencia;
  const almacen = new Almacen(path.join(dir, 'datos'));
  await almacen.cargar();
  const motor = motorGuionado(guion, opciones);
  const orq = new Orquestador({ config, almacen, motor });
  const eventos = [];
  for (const e of ['tarea', 'agente', 'actividad', 'traspaso']) orq.on(e, (d) => eventos.push([e, d]));
  return { orq, motor, almacen, eventos, dir, config };
}

const DELEGA_AB = '```delegar\n{"subtareas":[{"clave":"x","agente":"a","titulo":"Parte A","instrucciones":"haz A"},{"clave":"y","agente":"b","titulo":"Parte B","instrucciones":"haz B","depende_de":["x"]}]}\n```';

test('una petición sin delegación termina con el resultado del agente', async () => {
  const { orq, motor } = await montar({ a: 'Listo A' });
  const t = orq.crearPeticion({ texto: 'Haz algo', agente: 'a' });
  await esperarA(() => t.estado === 'hecha');
  assert.equal(t.resultado, 'Listo A');
  assert.equal(motor.llamadas.length, 1);
  assert.equal(orq.estadoAgentes.get('a').estado, 'libre');
});

test('delegación con dependencias y consolidación final', async () => {
  const orden = [];
  const { orq, motor, eventos } = await montar({
    lider: (t) => (t.tipo === 'consolidacion' ? 'Respuesta consolidada' : DELEGA_AB),
    a: () => (orden.push('a'), 'Hecho A'),
    b: (t, prompt) => (orden.push('b'), assert.match(prompt, /### Parte A \(Ana\)\nHecho A/), 'Hecho B'),
  });
  const t = orq.crearPeticion({ texto: 'Proyecto', agente: 'lider' });
  await esperarA(() => t.estado === 'esperando');
  assert.equal(orq.estadoAgentes.get('lider').estado, 'esperando');
  await esperarA(() => t.estado === 'hecha');
  assert.deepEqual(orden, ['a', 'b']);
  assert.equal(t.resultado, 'Respuesta consolidada');
  assert.equal(t.hijas.length, 3); // 2 encargos + consolidación
  const consolidacion = orq.tareas.get(t.hijas[2]);
  assert.equal(consolidacion.tipo, 'consolidacion');
  assert.match(motor.llamadas.at(-1).prompt, /## Resultados del equipo/);
  assert.doesNotMatch(motor.llamadas.at(-1).sistema, /```delegar/);
  const traspasos = eventos.filter(([e]) => e === 'traspaso').map(([, d]) => `${d.tipo}:${d.de ?? 'usuario'}>${d.a ?? 'usuario'}`);
  assert.deepEqual(traspasos, ['encargo:usuario>lider', 'encargo:lider>a', 'encargo:lider>b', 'entrega:a>lider', 'entrega:b>lider', 'entrega:lider>usuario']);
  assert.equal(orq.estadoAgentes.get('lider').estado, 'libre');
});

test('si un encargo falla, los que dependen de él fallan y el coordinador igual consolida', async () => {
  const { orq } = await montar({
    lider: (t) => (t.tipo === 'consolidacion' ? 'Consolidé con fallas' : DELEGA_AB),
    a: () => new Error('se rompió'),
  });
  const t = orq.crearPeticion({ texto: 'Proyecto', agente: 'lider' });
  await esperarA(() => t.estado === 'hecha');
  const [a, b] = t.hijas.map((id) => orq.tareas.get(id));
  assert.equal(a.estado, 'fallida');
  assert.equal(a.error, 'se rompió');
  assert.equal(b.estado, 'fallida');
  assert.match(b.error, /falló una tarea previa/);
  assert.equal(t.resultado, 'Consolidé con fallas');
});

test('reintentar una subtarea fallida reabre al padre', async () => {
  let intentos = 0;
  const { orq } = await montar({
    lider: (t) => (t.tipo === 'consolidacion' ? `Consolidado ${t.resultados_de.length}` : '```delegar\n{"subtareas":[{"agente":"a","titulo":"A","instrucciones":"haz A"}]}\n```'),
    a: () => (++intentos === 1 ? new Error('primera vez falla') : 'Ahora sí'),
  });
  const t = orq.crearPeticion({ texto: 'P', agente: 'lider' });
  await esperarA(() => t.estado === 'hecha');
  const hija = orq.tareas.get(t.hijas[0]);
  assert.equal(hija.estado, 'fallida');
  orq.reintentar(hija.id);
  assert.equal(t.estado, 'esperando');
  await esperarA(() => hija.estado === 'hecha' && t.estado === 'hecha');
  assert.equal(hija.resultado, 'Ahora sí');
});

test('cancelar una petición cancela todo su árbol, incluido lo que está corriendo', async () => {
  const { orq } = await montar({ lider: DELEGA_AB }, { demora: 200 });
  const t = orq.crearPeticion({ texto: 'P', agente: 'lider' });
  await esperarA(() => t.hijas.length === 2 && orq.tareas.get(t.hijas[0]).estado === 'en_curso', { maximo: 2000 });
  orq.cancelar(t.id);
  for (const id of t.hijas) assert.equal(orq.tareas.get(id).estado, 'cancelada');
  assert.equal(t.estado, 'cancelada');
  await esperarA(() => orq.ejecuciones.size === 0);
  assert.equal(orq.estadoAgentes.get('a').estado, 'libre');
});

test('respeta la concurrencia global y un trabajo por agente', async () => {
  const { orq } = await montar({}, { concurrencia: 2, demora: 40 });
  const tareas = ['a', 'a', 'b', 'jefa'].map((agente, i) => orq.crearPeticion({ texto: `t${i}`, agente }));
  let maximo = 0;
  await esperarA(() => {
    maximo = Math.max(maximo, orq.ejecuciones.size);
    const porAgente = [...orq.ejecuciones.keys()].map((id) => orq.tareas.get(id).agente);
    assert.equal(new Set(porAgente).size, porAgente.length);
    return tareas.every((t) => t.estado === 'hecha');
  });
  assert.ok(maximo <= 2);
});

test('al reiniciar, lo que estaba en curso vuelve a la cola y se guarda en disco', async () => {
  const { orq, almacen, dir, config } = await montar({ a: 'ok' }, { demora: 500 });
  orq.crearPeticion({ texto: 'largo', agente: 'a' });
  await esperarA(() => orq.ejecuciones.size === 1);
  await almacen.guardar();
  await orq.detener();

  const almacen2 = new Almacen(path.join(dir, 'datos'));
  await almacen2.cargar();
  const motor2 = motorGuionado({ a: 'ok tras reinicio' });
  const orq2 = new Orquestador({ config, almacen: almacen2, motor: motor2 });
  const [t] = [...almacen2.tareas.values()];
  assert.equal(t.estado, 'en_curso');
  orq2.recuperar();
  await esperarA(() => t.estado === 'hecha');
  assert.equal(t.resultado, 'ok tras reinicio');
});

test('rechaza peticiones vacías o a agentes que no existen', async () => {
  const { orq } = await montar({});
  assert.throws(() => orq.crearPeticion({ texto: '   ' }), /vacía/);
  assert.throws(() => orq.crearPeticion({ texto: 'x', agente: 'nadie' }), /No existe el agente/);
  const t = orq.crearPeticion({ texto: 'va a la coordinadora' });
  assert.equal(t.agente, 'jefa');
});

test('si el único encargo ya lo consolidó otro coordinador, la entrega pasa sin volver a consolidar', async () => {
  const { orq, motor } = await montar({
    jefa: (t) => (t.tipo === 'consolidacion' ? 'No debería consolidar' : '```delegar\n{"subtareas":[{"clave":"l","agente":"lider","titulo":"Encargo al líder","instrucciones":"hazlo"}]}\n```'),
    lider: (t) => (t.tipo === 'consolidacion' ? 'Consolidado por el líder' : DELEGA_AB),
  });
  const t = orq.crearPeticion({ texto: 'Proyecto', agente: 'jefa' });
  await esperarA(() => t.estado === 'hecha');
  assert.equal(t.resultado, 'Consolidado por el líder');
  assert.equal(t.revision, 'pendiente');
  assert.ok(!motor.llamadas.some((l) => l.agente === 'jefa' && l.tipo === 'consolidacion'), 'la jefa no consolidó');
  assert.ok(t.actividad.some((h) => /Entrega directa: Líder/.test(h.texto)));
});
