// Tope de gasto diario: solo cuenta lo que se cobra a una llave de API; al llegar,
// lo que trabaja termina, lo nuevo no empieza y las peticiones nuevas se rechazan.
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Almacen } from '../servidor/almacen.mjs';
import { normalizarConfig } from '../servidor/config.mjs';
import { Orquestador } from '../servidor/orquestador.mjs';
import { configDePrueba, esperarA, motorGuionado } from './apoyo/config-prueba.mjs';

async function montar(uso, { limite } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-gasto-'));
  const config = configDePrueba(dir);
  if (limite) config.limite_diario = limite;
  const almacen = new Almacen(path.join(dir, 'datos'));
  await almacen.cargar();
  const base = motorGuionado({}, { demora: 30 });
  const motor = { ...base, ejecutar: async (o) => ({ ...(await base.ejecutar(o)), ...uso }) };
  const orq = new Orquestador({ config, almacen, motor });
  return { orq, almacen, config, motor: base };
}

test('gasto: con el plan no cuenta; con llave de API suma y avisa', async () => {
  const plan = await montar({ credito: 'suscripcion', costo: 50 });
  const t1 = plan.orq.crearPeticion({ texto: 'x', agente: 'a' });
  await esperarA(() => t1.estado === 'hecha');
  assert.equal(plan.orq.estadoGasto().usd, 0, 'lo del plan no se cobra aparte');

  const api = await montar({ credito: 'api', costo: 4.2 });
  const eventos = [];
  api.orq.on('gasto', (g) => eventos.push(g));
  const t2 = api.orq.crearPeticion({ texto: 'x', agente: 'a' });
  await esperarA(() => t2.estado === 'hecha');
  const g = api.orq.estadoGasto();
  assert.equal(g.usd, 4.2);
  assert.equal(g.fraccion, 0.84);
  assert.equal(g.alcanzado, false);
  assert.ok(eventos.length > 0 && api.orq.snapshot().gasto.usd === 4.2);
  assert.equal(api.almacen.meta.gasto.usd, 4.2, 'se guarda para sobrevivir a un reinicio');
});

test('gasto: al llegar al tope lo que espera no empieza y lo nuevo se rechaza; subir el tope lo libera', async () => {
  const { orq, config } = await montar({ credito: 'api', costo: 6 });
  const t1 = orq.crearPeticion({ texto: 'primera', agente: 'a' });
  const t2 = orq.crearPeticion({ texto: 'segunda', agente: 'a' });
  await esperarA(() => t1.estado === 'hecha');
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(t2.estado, 'pendiente', 'la que esperaba no empieza');
  assert.equal(orq.estadoGasto().alcanzado, true);
  assert.throws(() => orq.crearPeticion({ texto: 'tercera', agente: 'a' }), /tope de gasto de hoy con tu llave de API \(US\$ 6\.00 de US\$ 5\)/);
  orq.aplicarEquipo({ ...config, limite_diario: { usd: 20, tokens: null } });
  await esperarA(() => t2.estado === 'hecha');
  orq._despertador && clearTimeout(orq._despertador);
});

test('gasto: si la IA no informa el costo, cuenta tokens; un día nuevo empieza de cero', async () => {
  let ahora = new Date(2026, 10, 26, 22, 0).getTime();
  const { orq, almacen } = await montar({ credito: 'api', costo: null, tokens: { entrada: 700_000, salida: 400_000, cache_leida: 9e6, cache_creada: 0 } });
  orq.ahora = () => ahora;
  const t = orq.crearPeticion({ texto: 'x', agente: 'a' });
  await esperarA(() => t.estado === 'hecha');
  assert.equal(orq.estadoGasto().tokens, 1_100_000, 'la caché leída no cuenta');
  assert.equal(orq.estadoGasto().alcanzado, true);
  assert.throws(() => orq.crearPeticion({ texto: 'y', agente: 'a' }), /1\.100\.000 de 1\.000\.000 tokens/);
  ahora += 3 * 3600_000; // pasada la medianoche
  assert.equal(orq.estadoGasto().alcanzado, false);
  assert.equal(almacen.meta.gasto.dia, '2026-11-27');
});

test('config: el tope por defecto es US$ 5 y un millón de tokens; 0 o null es sin tope', () => {
  const base = configDePrueba();
  assert.deepEqual(base.limite_diario, { usd: 5, tokens: 1_000_000 });
  assert.deepEqual(normalizarConfig({ ...base, limite_diario: { usd: 0, tokens: null } }, { raizProyecto: os.tmpdir() }).limite_diario, { usd: null, tokens: null });
  assert.throws(() => normalizarConfig({ ...base, limite_diario: { usd: 'mucho' } }, { raizProyecto: os.tmpdir() }), /limite_diario.usd/);
});
