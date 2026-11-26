import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Almacen } from '../servidor/almacen.mjs';
import { Orquestador } from '../servidor/orquestador.mjs';
import { configDePrueba, esperarA, motorGuionado } from './apoyo/config-prueba.mjs';

async function montar(guion, opciones = {}) {
  const dir = opciones.dir ?? (await mkdtemp(path.join(os.tmpdir(), 'aw-ord-')));
  const config = configDePrueba(dir);
  const almacen = new Almacen(path.join(dir, 'datos'));
  await almacen.cargar();
  const motor = opciones.motor ?? motorGuionado(guion, opciones);
  const orq = new Orquestador({ config, almacen, motor });
  return { orq, motor, dir, almacen };
}
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

test('a descansar: lo que está en curso termina y nada nuevo empieza hasta reanudar', async () => {
  const { orq } = await montar({}, { demora: 40 });
  const [uno, dos] = orq.crearVarias({ textos: ['uno', 'dos'], agente: 'a' });
  await esperarA(() => uno.estado === 'en_curso');
  const r = orq.ordenar({ orden: 'descansar' });
  assert.equal(r.detenidas, 0);
  await esperarA(() => uno.estado === 'hecha');
  await pausa(60);
  assert.equal(dos.estado, 'pendiente');
  assert.equal(orq.estadoAgentes.get('a').estado, 'descanso');
  assert.equal(orq.estadoAgentes.get('b').estado, 'descanso');
  assert.equal(orq.agentePublico('a').en_pausa, true);
  orq.ordenar({ orden: 'reanudar' });
  await esperarA(() => dos.estado === 'hecha');
  assert.equal(orq.estadoAgentes.get('a').estado, 'libre');
});

test('detener: interrumpe, devuelve la tarea a la fila y al reanudar retoma la sesión', async () => {
  const vistos = [];
  const motor = {
    nombre: 'prueba',
    ejecutar({ reanudar, senal }) {
      vistos.push(reanudar);
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => resolve({ texto: 'listo', sesion: 's-2' }), reanudar ? 10 : 5000);
        senal.addEventListener('abort', () => {
          clearTimeout(t);
          const e = new Error('Cancelada');
          e.name = 'AbortError';
          e.sesion = 's-1';
          reject(e);
        });
      });
    },
  };
  const { orq } = await montar({}, { motor });
  const t = orq.crearPeticion({ texto: 'largo', agente: 'a' });
  const otra = orq.crearPeticion({ texto: 'de otro', agente: 'b' });
  await esperarA(() => t.estado === 'en_curso' && otra.estado === 'en_curso');
  const r = orq.ordenar({ orden: 'detener', alcance: 'agente', id: 'a' });
  assert.equal(r.detenidas, 1);
  await esperarA(() => t.estado === 'pendiente');
  assert.equal(otra.estado, 'en_curso', 'solo se detiene al agente indicado');
  assert.equal(t.sesion, 's-1');
  assert.ok(t.actividad.some((a) => /Detenida por orden tuya/.test(a.texto)));
  assert.equal(orq.estadoAgentes.get('a').estado, 'descanso');
  orq.ordenar({ orden: 'reanudar', alcance: 'agente', id: 'a' });
  await esperarA(() => t.estado === 'hecha');
  assert.deepEqual(vistos.filter((v) => v !== null), ['s-1']);
  orq.cancelar(otra.id);
});

test('por área, validaciones y la orden sobrevive a un reinicio', async () => {
  const { orq, dir, almacen } = await montar({});
  orq.ordenar({ orden: 'descansar', alcance: 'area', id: 'equipo' });
  assert.equal(orq.estaPausado('a'), true);
  assert.equal(orq.estaPausado('jefa'), false);
  assert.throws(() => orq.ordenar({ orden: 'reanudar', alcance: 'agente', id: 'a' }), /reanuda el área/);
  assert.throws(() => orq.ordenar({ orden: 'bailar' }), /Orden desconocida/);
  assert.throws(() => orq.ordenar({ orden: 'descansar', alcance: 'area', id: 'nada' }), /No existe esa área/);
  const libre = orq.crearPeticion({ texto: 'para la jefa', agente: 'jefa' });
  const frenada = orq.crearPeticion({ texto: 'para ana', agente: 'a' });
  await esperarA(() => libre.estado === 'hecha');
  assert.equal(frenada.estado, 'pendiente');
  await almacen.guardar();
  const otra = await montar({}, { dir });
  otra.orq.recuperar();
  assert.equal(otra.orq.estaPausado('a'), true);
  assert.equal(otra.orq.estadoAgentes.get('a').estado, 'descanso');
  orq.ordenar({ orden: 'descansar' });
  assert.throws(() => orq.ordenar({ orden: 'reanudar', alcance: 'area', id: 'equipo' }), /reanúdala completa/);
});

test('editar: solo tareas en fila; cambia texto y responsable', async () => {
  const { orq, motor } = await montar({}, { demora: 60 });
  const ocupa = orq.crearPeticion({ texto: 'ocupa', agente: 'a' });
  const t = orq.crearPeticion({ texto: 'Informe viejo', agente: 'a' });
  await esperarA(() => ocupa.estado === 'en_curso');
  assert.throws(() => orq.editar(ocupa.id, { titulo: 'x' }), /detén primero/);
  assert.throws(() => orq.editar(t.id, { instrucciones: '  ' }), /no pueden quedar vacías/);
  assert.throws(() => orq.editar(t.id, { agente: 'robot' }), /autómata/);
  orq.editar(t.id, { titulo: 'Informe nuevo', instrucciones: 'Haz el informe de noviembre', agente: 'b' });
  assert.equal(t.agente, 'b');
  await esperarA(() => t.estado === 'hecha' && ocupa.estado === 'hecha');
  const llamada = motor.llamadas.find((l) => l.tarea === t.id);
  assert.equal(llamada.agente, 'b');
  assert.match(llamada.prompt, /# Tarea: Informe nuevo\n\nHaz el informe de noviembre/);
  assert.ok(t.actividad.some((a) => /Editaste el título, las instrucciones, el responsable \(de Ana a Beto\)/.test(a.texto)));
  assert.throws(() => orq.editar(t.id, { titulo: 'tarde' }), /Solo se edita una tarea que está en la fila/);
});
