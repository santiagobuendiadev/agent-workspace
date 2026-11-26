import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { construirEscena } from '../web/oficina/escena.mjs';
import { hayCamino } from '../web/oficina/rutas.mjs';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// El equipo de ejemplo y, si existe, el tuyo (equipo/equipo.json).
async function escenasReales() {
  const archivos = [path.join(RAIZ, 'config', 'equipo-ejemplo.json'), path.join(RAIZ, 'equipo', 'equipo.json')];
  const r = [];
  for (const archivo of archivos) {
    const texto = await readFile(archivo, 'utf8').catch(() => null);
    if (!texto) continue;
    const config = JSON.parse(texto);
    for (const a of config.agentes) {
      a.tipo = a.tipo === 'automata' ? 'automata' : 'ia';
      a.coordinador = a.tipo === 'ia' && Boolean(a.coordinador);
    }
    r.push({ config, escena: construirEscena({ areas: config.areas, agentes: config.agentes, coordinadorPorDefecto: config.coordinador_por_defecto, oficina: config.oficina }) });
  }
  return r;
}

test('cada agente tiene puesto y puede ir caminando a cada lugar de descanso', async () => {
  for (const { config, escena } of await escenasReales()) {
  assert.ok(escena.descanso.length >= 8, 'hay lugares para descansar');
  for (const a of config.agentes) {
    const puesto = escena.puestos.get(a.id);
    assert.ok(puesto, `${a.id} tiene puesto`);
    assert.notEqual(puesto.tipo, 'pie', `${a.id} tiene un puesto de verdad, no de pie`);
    for (const d of escena.descanso) assert.ok(hayCamino(escena.grilla, puesto.asiento, d), `${a.id} llega a ${d.lugar} (${d.x.toFixed(1)}, ${d.y.toFixed(1)})`);
  }
  }
});

test('los puestos están dentro de la sala de su área', async () => {
  for (const { config, escena } of await escenasReales()) {
  for (const a of config.agentes) {
    const sala = escena.salas.find((s) => s.area === a.area && s.principal);
    assert.ok(sala, `el área ${a.area} tiene sala`);
    const { x, y } = escena.puestos.get(a.id).asiento;
    assert.ok(x > sala.x0 && x < sala.x0 + sala.w && y > sala.y0 && y < sala.y0 + sala.d, `${a.id} se sienta en ${sala.nombre}`);
  }
  }
});

test('se puede llegar caminando de cualquier puesto a cualquier otro', async () => {
  for (const { config, escena } of await escenasReales()) {
  const puestos = config.agentes.map((a) => escena.puestos.get(a.id).asiento);
  for (const p of puestos) assert.ok(hayCamino(escena.grilla, puestos[0], p));
  }
});

// Un lienzo de mentira: acepta cualquier llamada y no dibuja nada.
function lienzoFalso() {
  const gradiente = { addColorStop() {} };
  return new Proxy({}, { get: (_, k) => (k === 'createRadialGradient' || k === 'createLinearGradient' ? () => gradiente : () => {}), set: () => true });
}

test('cada estilo de tema arma su escena, deja caminar a todos y se dibuja sin errores', async () => {
  const { aplicarTemaEscena, dibujarPiso, dibujarLuces, ESTILOS } = await import('../web/oficina/escena.mjs');
  const { Proyeccion } = await import('../web/oficina/motor-iso.mjs');
  const [{ config }] = await escenasReales();
  // con una sala de operaciones y salas libres, para pasar por todos los tipos de sala
  const areas = [...config.areas, { id: 'ops', nombre: 'Operaciones', color: '#2FA37A', tipo: 'operaciones' }];
  const agentes = [...config.agentes, { id: 'auto', nombre: 'Auto', area: 'ops', tipo: 'automata' }, { id: 'opa', nombre: 'Opa', area: 'ops', tipo: 'ia' }];
  for (const estilo of ESTILOS) {
    aplicarTemaEscena({ escena: { estilo } });
    const escena = construirEscena({ areas, agentes, coordinadorPorDefecto: config.coordinador_por_defecto, oficina: { nombre: 'Prueba', empresa: 'Empresa' } });
    assert.equal(escena.estilo, estilo);
    const puestos = agentes.map((a) => escena.puestos.get(a.id).asiento);
    for (const p of puestos) assert.ok(hayCamino(escena.grilla, puestos[0], p), `${estilo}: se llega a cada puesto`);
    for (const d of escena.descanso) assert.ok(hayCamino(escena.grilla, puestos[0], d), `${estilo}: se llega a ${d.lugar}`);
    const p = new Proyeccion();
    p.ancho = 1200;
    p.alto = 800;
    p.cx = escena.ancho / 2;
    p.cy = escena.fondo / 2;
    p.actualizar();
    const ctx = lienzoFalso();
    const mundo = { tiempo: 1.5, dpr: 1, estadoDe: (id) => (id === 'auto' ? 'trabajando' : 'libre'), plaza: () => [{ n: 2, texto: 'trabajando', color: '#3DDC97' }], colorPantalla: () => '#26303C' };
    dibujarPiso(ctx, p, escena);
    dibujarLuces(ctx, p, escena, mundo);
    for (const pieza of escena.piezas) pieza.dibujar(ctx, p, mundo);
  }
  aplicarTemaEscena(null);
});
