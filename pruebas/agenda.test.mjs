import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Agenda } from '../servidor/agenda.mjs';
import { Almacen } from '../servidor/almacen.mjs';
import { Orquestador } from '../servidor/orquestador.mjs';
import { configDePrueba, esperarA, motorGuionado } from './apoyo/config-prueba.mjs';

let web;
let urlWeb;
before(async () => {
  web = http.createServer((req, res) => {
    if (req.url === '/caido') return res.writeHead(503).end('mal');
    res.writeHead(200, { 'Content-Type': 'text/html' }).end('<h1>Consola de la app</h1>');
  });
  await new Promise((r) => web.listen(0, '127.0.0.1', r));
  urlWeb = `http://127.0.0.1:${web.address().port}`;
});
after(() => web.close());

async function montar(ahora = () => Date.now()) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-agenda-'));
  const config = configDePrueba(dir);
  const almacen = new Almacen(path.join(dir, 'datos'));
  await almacen.cargar();
  const orq = new Orquestador({ config, almacen, motor: motorGuionado({}) });
  const agenda = new Agenda({ config, orquestador: orq, directorio: path.join(dir, 'datos'), ahora, intervaloMs: 60_000 });
  await agenda.cargar();
  const eventos = [];
  for (const e of ['programacion', 'aviso', 'programacion-borrada']) agenda.on(e, (d) => eventos.push([e, d]));
  const estados = [];
  orq.on('agente', (a) => a.id === 'robot' && estados.push(`${a.estado}:${a.detalle ?? ''}`));
  return { agenda, orq, eventos, estados, dir, config };
}

test('carga las programaciones de ejemplo una sola vez y calcula la próxima', async () => {
  const { agenda, dir, config, orq } = await montar();
  assert.ok(agenda.programaciones.has('semilla'));
  assert.ok(agenda.programaciones.get('semilla').proxima > Date.now());
  agenda.eliminar('semilla');
  await agenda.guardar();
  const otra = new Agenda({ config, orquestador: orq, directorio: path.join(dir, 'datos') });
  await otra.cargar();
  assert.equal(otra.programaciones.has('semilla'), false, 'una semilla borrada no vuelve');
});

test('valida lo que llega del navegador', async () => {
  const { agenda } = await montar();
  assert.throws(() => agenda.crear({ nombre: 'x', tipo: 'nada', horario: '* * * * *' }), /Elige un tipo/);
  assert.throws(() => agenda.crear({ nombre: 'x', tipo: 'recordatorio', horario: '99 * * * *', texto: 'a' }), /Horario inválido/);
  assert.throws(() => agenda.crear({ nombre: 'x', tipo: 'verificar', horario: '* * * * *', url: 'file:///etc/passwd' }), /http/);
  assert.throws(() => agenda.crear({ nombre: 'x', tipo: 'comando', horario: '* * * * *', comando: 'rm-rf' }), /catálogo/);
  assert.throws(() => agenda.crear({ nombre: 'x', tipo: 'peticion', horario: '* * * * *', texto: 'a', agente: 'robot' }), /agente con IA/);
  assert.throws(() => agenda.crear({ nombre: 'x', tipo: 'verificar', horario: '* * * * *', url: 'https://a.com', agente: 'a' }), /autómata/);
});

test('recordatorio: crea un aviso sin usar IA', async () => {
  const { agenda, eventos, orq } = await montar();
  const p = agenda.crear({ nombre: 'Viernes', tipo: 'recordatorio', horario: '0 16 * * 5', texto: 'Cierre semanal' });
  const r = await agenda.ejecutar(p.id);
  assert.equal(r.ok, true);
  const aviso = eventos.find(([e]) => e === 'aviso')[1];
  assert.equal(aviso.texto, 'Cierre semanal');
  assert.equal(orq.motor.llamadas.length, 0);
  agenda.atenderAviso(aviso.id);
  assert.ok(agenda.avisos[0].atendido);
});

test('petición programada: deja una tarea con prioridad en la fila del agente', async () => {
  const { agenda, orq } = await montar();
  const p = agenda.crear({ nombre: 'Informe', tipo: 'peticion', horario: '0 8 * * *', texto: 'Haz el informe', agente: 'a', prioridad: 'urgente' });
  const r = await agenda.ejecutar(p.id);
  const t = orq.tareas.get(r.tarea);
  assert.equal(t.agente, 'a');
  assert.equal(t.prioridad, 'urgente');
  assert.equal(t.programacion, p.id);
  await esperarA(() => t.estado === 'hecha');
});

test('revisar web: el autómata trabaja, abre una alerta si falla y la cierra al recuperarse', async () => {
  const { agenda, estados } = await montar();
  const p = agenda.crear({ nombre: 'Consola', tipo: 'verificar', horario: '*/5 * * * *', url: `${urlWeb}/caido` });
  const r1 = await agenda.ejecutar(p.id);
  assert.equal(r1.ok, false);
  assert.match(r1.resumen, /503/);
  assert.ok(estados.some((e) => e.startsWith('trabajando:auto:Revisando 127.0.0.1')));
  assert.equal(estados.at(-1), 'libre:');
  await agenda.ejecutar(p.id);
  const alertas = agenda.avisos.filter((a) => a.tipo === 'alerta');
  assert.equal(alertas.length, 1, 'una sola alerta abierta por programación');
  assert.equal(alertas[0].veces, 2);

  agenda.actualizar(p.id, { url: urlWeb, contiene: 'Consola' });
  const r3 = await agenda.ejecutar(p.id);
  assert.equal(r3.ok, true);
  assert.ok(alertas[0].atendido, 'se cerró sola');

  agenda.actualizar(p.id, { contiene: 'no está' });
  assert.match((await agenda.ejecutar(p.id)).resumen, /no aparece/);
  assert.equal(agenda.programaciones.get(p.id).historial.length, 4);
});

test('comando: corre solo lo del catálogo, guarda la salida y respeta el tiempo máximo', async () => {
  const { agenda } = await montar();
  const ok = agenda.crear({ nombre: 'Eco', tipo: 'comando', horario: '0 * * * *', comando: 'eco' });
  const r = await agenda.ejecutar(ok.id);
  assert.equal(r.ok, true);
  assert.equal(r.salida, 'hola desde el comando');
  const mal = agenda.crear({ nombre: 'Falla', tipo: 'comando', horario: '0 * * * *', comando: 'falla' });
  assert.match((await agenda.ejecutar(mal.id)).resumen, /código 3/);
  const lento = agenda.crear({ nombre: 'Lento', tipo: 'comando', horario: '0 * * * *', comando: 'lento' });
  assert.match((await agenda.ejecutar(lento.id)).resumen, /tiempo máximo/);
});

test('el reloj ejecuta lo que toca y calcula la siguiente vez', async () => {
  let ahora = new Date('2026-11-17T08:59:30').getTime();
  const { agenda } = await montar(() => ahora);
  const p = agenda.crear({ nombre: 'Nueve', tipo: 'recordatorio', horario: '0 9 * * *', texto: 'Son las 9' });
  assert.equal(new Date(p.proxima).getHours(), 9);
  agenda.revisar();
  assert.equal(p.ultima, null);
  ahora = new Date('2026-11-17T09:00:10').getTime();
  agenda.revisar();
  await esperarA(() => p.ultima);
  assert.equal(new Date(p.proxima).getDate(), 18);
  agenda.actualizar(p.id, { activa: false });
  assert.equal(agenda.programaciones.get(p.id).proxima, null);
});
