// Fase 1: motor, tema y equipo separados.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cargarConfig, rutaDelEquipo } from '../servidor/config.mjs';
import { construirSistema } from '../servidor/prompts.mjs';
import { cargarTema, temasDisponibles, validarTema } from '../servidor/temas.mjs';
import { COLORES, TEXTOS, aplicarTemaEscena, construirEscena } from '../web/oficina/escena.mjs';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMAS = path.join(RAIZ, 'temas');

async function temasDePrueba(extra) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-temas-'));
  await mkdir(path.join(dir, 'oficina'), { recursive: true });
  await writeFile(path.join(dir, 'oficina', 'tema.json'), await readFile(path.join(TEMAS, 'oficina', 'tema.json')));
  for (const [id, t] of Object.entries(extra)) {
    await mkdir(path.join(dir, id), { recursive: true });
    await writeFile(path.join(dir, id, 'tema.json'), JSON.stringify(t));
  }
  return dir;
}

test('tema base: «oficina» es válido y trae todos los colores que usa la escena', async () => {
  const base = await cargarTema(TEMAS);
  assert.deepEqual(validarTema(base), []);
  for (const k of Object.keys(COLORES)) assert.ok(k in base.paleta, `falta paleta.${k}`);
  for (const k of Object.keys(TEXTOS)) assert.ok(k in base.textos, `falta textos.${k}`);
  assert.ok((await temasDisponibles(TEMAS)).includes('oficina'));
});

test('tema: uno nuevo da solo lo que cambia; el resto sale de «oficina»', async () => {
  const dir = await temasDePrueba({ estacion: { id: 'estacion', nombre: 'Estación', textos: { plaza: 'Anillo central' }, paleta: { madera: '#334455' } } });
  const t = await cargarTema(dir, 'estacion');
  assert.equal(t.textos.plaza, 'Anillo central');
  assert.equal(t.textos.recepcion, 'Recepción');
  assert.equal(t.paleta.madera, '#334455');
  assert.equal(t.nombre, 'Estación');
});

test('tema: los errores dicen qué arreglar y nunca tocan permisos', async () => {
  const dir = await temasDePrueba({
    roto: { id: 'roto', nombre: 'Roto', paleta: { madera: 'rojo', inventado: '#000000' }, personajes: { peinados: ['cresta'] }, herramientas: ['Bash'] },
  });
  await assert.rejects(cargarTema(dir, 'roto'), (e) => /paleta\.madera/.test(e.message) && /paleta\.inventado/.test(e.message) && /peinados/.test(e.message) && /herramientas: clave desconocida/.test(e.message));
  await assert.rejects(cargarTema(dir, 'no-existe'), /No existe el tema «no-existe»\. Temas instalados: oficina, roto/);
});

test('escena: el tema cambia los nombres de las salas y la paleta, y se puede volver al base', () => {
  const areas = [{ id: 'd', nombre: 'Dirección', color: '#5B6CFF', tipo: 'direccion' }, { id: 'e', nombre: 'Equipo', color: '#E8613C', tipo: 'departamento' }];
  const agentes = [{ id: 'j', nombre: 'Ana', area: 'd', tipo: 'ia', coordinador: true }, { id: 'b', nombre: 'Bruno', area: 'e', tipo: 'ia' }];
  aplicarTemaEscena({ textos: { plaza: 'Patio', oficina_de: 'Despacho de {nombre}' }, paleta: { madera: '#112233' } });
  const salas = construirEscena({ areas, agentes, coordinadorPorDefecto: 'j' }).salas.map((s) => s.nombre);
  assert.ok(salas.includes('Patio'));
  assert.equal(COLORES.madera, '#112233');
  aplicarTemaEscena(null);
  assert.equal(TEXTOS.plaza, 'Plaza');
  assert.notEqual(COLORES.madera, '#112233');
});

test('equipo: se usa equipo/equipo.json si existe; si no, el de ejemplo', async () => {
  const raiz = await mkdtemp(path.join(os.tmpdir(), 'aw-equipo-'));
  await mkdir(path.join(raiz, 'config'), { recursive: true });
  await writeFile(path.join(raiz, 'config', 'equipo-ejemplo.json'), '{}');
  assert.equal((await rutaDelEquipo(raiz)).origen, 'equipo de ejemplo');
  await mkdir(path.join(raiz, 'equipo'), { recursive: true });
  await writeFile(path.join(raiz, 'equipo', 'equipo.json'), '{}');
  assert.equal((await rutaDelEquipo(raiz)).ruta, path.join(raiz, 'equipo', 'equipo.json'));
  assert.equal((await rutaDelEquipo(raiz, { CONFIG: '/x/y.json' })).ruta, '/x/y.json');
});

test('equipo de ejemplo: carga, usa el tema oficina y los agentes hablan con «quien usa la oficina»', async () => {
  const config = await cargarConfig(path.join(RAIZ, 'config', 'equipo-ejemplo.json'), { raizProyecto: RAIZ });
  assert.equal(config.oficina.tema, 'oficina');
  assert.equal(config.oficina.ejemplos.length, 3);
  assert.ok(config.agentes.every((a) => !(a.herramientas ?? []).some((h) => /^Bash\((python|node|git -C)/.test(h))), 'sin Bash amplio');
  const agente = config.agentes.find((a) => a.id === 'redaccion');
  const sistema = construirSistema({ config, agente, tarea: { tipo: 'peticion' }, agentesPorId: new Map() });
  assert.match(sistema, /en el computador de quien usa la oficina/);
  const conPersona = construirSistema({ config: { ...config, oficina: { ...config.oficina, persona: 'Lucía' } }, agente, tarea: { tipo: 'peticion' }, agentesPorId: new Map() });
  assert.match(conPersona, /en el computador de Lucía/);
});

test('equipo: un manual con ruta relativa se busca junto al archivo del equipo', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-manual-rel-'));
  const crudo = JSON.parse(await readFile(path.join(RAIZ, 'config', 'equipo-ejemplo.json'), 'utf8'));
  crudo.agentes[1].definicion = 'manuales/bruno.md';
  crudo.raices_permitidas = [dir];
  await writeFile(path.join(dir, 'equipo.json'), JSON.stringify(crudo));
  const config = await cargarConfig(path.join(dir, 'equipo.json'), { raizProyecto: dir });
  assert.equal(config.agentes[1].definicion, path.join(dir, 'manuales', 'bruno.md'));
});

test('los cuatro temas: válidos, con su pieza central, sus salas y todo el vocabulario', async () => {
  const ids = await temasDisponibles(TEMAS);
  assert.deepEqual(ids, ['academia', 'cuartel', 'estacion', 'oficina']);
  const base = await cargarTema(TEMAS);
  const centros = new Set();
  const estilos = new Set();
  for (const id of ids) {
    const t = await cargarTema(TEMAS, id);
    assert.deepEqual(Object.keys(t.vocabulario).sort(), Object.keys(base.vocabulario).sort(), `${id}: vocabulario completo`);
    assert.ok(t.textos.oficina_de.includes('{nombre}'));
    centros.add(t.escena.centro);
    estilos.add(t.escena.estilo);
    if (id !== 'oficina') {
      const crudo = JSON.parse(await readFile(path.join(TEMAS, id, 'tema.json'), 'utf8'));
      assert.equal(Object.keys(crudo.paleta).length, Object.keys(base.paleta).length, `${id}: define toda la paleta`);
      assert.doesNotMatch(JSON.stringify(crudo), /marvel|avenger|hogwarts|potter|star ?wars|jedi|sith|stark|wakanda/i, `${id}: sin franquicias`);
    }
  }
  assert.equal(centros.size, 4, 'cada tema tiene su propia pieza central');
  assert.equal(estilos.size, 4, 'cada tema tiene su propia escenografía');
});

test('escena.estilo: solo los estilos que la escena sabe dibujar', async () => {
  const base = await cargarTema(TEMAS);
  assert.deepEqual(validarTema({ id: 'x', nombre: 'X', escena: { estilo: 'academia', centro: 'arbol' } }, { base }), []);
  assert.match(validarTema({ id: 'x', nombre: 'X', escena: { estilo: 'castillo' } }, { base }).join(), /escena\.estilo: solo oficina, cuartel, academia, estacion/);
  assert.match(validarTema({ id: 'x', nombre: 'X', escena: { suelo: 'lava' } }, { base }).join(), /escena\.suelo: clave desconocida/);
});

test('escena: cada pieza central se arma y deja libre el camino a todos los puestos', async () => {
  const { hayCamino } = await import('../web/oficina/rutas.mjs');
  const areas = [{ id: 'd', nombre: 'Dirección', color: '#5B6CFF', tipo: 'direccion' }, { id: 'e', nombre: 'Equipo', color: '#E8613C', tipo: 'departamento' }];
  const agentes = [{ id: 'j', nombre: 'Ana', area: 'd', tipo: 'ia', coordinador: true }, { id: 'b', nombre: 'Bruno', area: 'e', tipo: 'ia' }];
  for (const id of ['oficina', 'cuartel', 'academia', 'estacion']) {
    aplicarTemaEscena(await cargarTema(TEMAS, id));
    const escena = construirEscena({ areas, agentes, coordinadorPorDefecto: 'j' });
    const a = escena.puestos.get('j').asiento;
    const b = escena.puestos.get('b').asiento;
    assert.ok(hayCamino(escena.grilla, a, b), `${id}: se puede caminar`);
    for (const d of escena.descanso) assert.ok(hayCamino(escena.grilla, a, d), `${id}: llega a ${d.lugar}`);
  }
  aplicarTemaEscena(null);
});
