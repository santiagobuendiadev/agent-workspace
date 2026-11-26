import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Almacen } from '../servidor/almacen.mjs';
import { normalizarConfig } from '../servidor/config.mjs';
import { crearMotorSimulado } from '../servidor/motores/simulado.mjs';
import { Orquestador } from '../servidor/orquestador.mjs';
import { puedeDelegar } from '../servidor/prompts.mjs';
import { configDePrueba, esperarA, motorGuionado } from './apoyo/config-prueba.mjs';

async function montar(guion, opciones = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-proc-'));
  const config = configDePrueba(dir);
  const almacen = new Almacen(path.join(dir, 'datos'));
  await almacen.cargar();
  const motor = opciones.motor ?? motorGuionado(guion, opciones);
  const orq = new Orquestador({ config, almacen, motor });
  return { orq, motor, dir, config, almacen };
}

const PREGUNTA = '```pregunta\n1. ¿Para qué producto?\n```';
const DELEGA_A = '```delegar\n{"subtareas":[{"agente":"a","titulo":"Parte A","instrucciones":"haz A"},{"agente":"b","titulo":"Parte B","instrucciones":"haz B"}]}\n```';
const SOLO_A = '```delegar\n{"subtareas":[{"agente":"a","titulo":"Parte A","instrucciones":"haz A"}]}\n```';

test('folios: la petición recibe P-0001 y sus encargos P-0001.n', async () => {
  const { orq } = await montar({ lider: (t) => (t.tipo === 'consolidacion' ? 'fin' : '```delegar\n{"subtareas":[{"agente":"a","titulo":"A","instrucciones":"x"},{"agente":"b","titulo":"B","instrucciones":"y"}]}\n```') });
  const t = orq.crearPeticion({ texto: 'Proyecto', agente: 'lider' });
  const otra = orq.crearPeticion({ texto: 'Otra', agente: 'a' });
  assert.equal(t.folio, 'P-0001');
  assert.equal(otra.folio, 'P-0002');
  await esperarA(() => t.estado === 'hecha');
  assert.deepEqual(t.hijas.map((id) => orq.tareas.get(id).folio), ['P-0001.1', 'P-0001.2', 'P-0001']);
});

test('pregunta: el agente queda esperando, sigue con su fila y retoma con la respuesta', async () => {
  const { orq, motor } = await montar({
    a: (t, prompt) => (t.titulo === 'Dudosa' && !t.respuestas.length ? PREGUNTA : `ok ${/Respuesta: App móvil/.test(prompt)}`),
  });
  const dudosa = orq.crearPeticion({ texto: 'Dudosa', agente: 'a' });
  const clara = orq.crearPeticion({ texto: 'Clara', agente: 'a' });
  await esperarA(() => dudosa.estado === 'pregunta' && clara.estado === 'hecha');
  assert.equal(dudosa.pregunta.texto, '1. ¿Para qué producto?');
  assert.equal(orq.estadoAgentes.get('a').estado, 'consulta');
  assert.throws(() => orq.responder(clara.id, 'x'), /no tiene una pregunta/);
  assert.throws(() => orq.responder(dudosa.id, '  '), /Escribe la respuesta/);
  orq.responder(dudosa.id, 'App móvil');
  await esperarA(() => dudosa.estado === 'hecha');
  assert.equal(dudosa.resultado, 'ok true');
  assert.equal(dudosa.respuestas.length, 1);
  assert.equal(orq.estadoAgentes.get('a').estado, 'libre');
  assert.match(motor.llamadas[0].sistema, /```pregunta/);
});

test('pregunta: después de tres aclaraciones ya no puede preguntar más', async () => {
  const { orq, motor } = await montar({ a: PREGUNTA });
  const t = orq.crearPeticion({ texto: 'X', agente: 'a' });
  for (let i = 0; i < 3; i++) {
    await esperarA(() => t.estado === 'pregunta');
    orq.responder(t.id, `respuesta ${i}`);
  }
  await esperarA(() => t.estado === 'hecha');
  assert.match(motor.llamadas.at(-1).sistema, /Ya no puedes hacer más preguntas/);
});

test('entrega: queda por revisar, se aprueba o se devuelve con cambios en otra ronda', async () => {
  let ronda = 0;
  const { orq, motor } = await montar({
    lider: (t, prompt) => {
      if (t.tipo === 'consolidacion') return `Entrega ronda ${t.ronda}`;
      ronda = t.ronda;
      if (t.ronda === 2) assert.match(prompt, /## Cambios pedidos \(ronda 2\)\nMás corto[\s\S]*## Entrega anterior\nEntrega ronda 1/);
      return DELEGA_A;
    },
  });
  const t = orq.crearPeticion({ texto: 'Proyecto', agente: 'lider' });
  await esperarA(() => t.estado === 'hecha');
  assert.equal(t.revision, 'pendiente');
  assert.equal(orq.tareas.get(t.hijas[0]).revision, null, 'los encargos no se aprueban');
  assert.throws(() => orq.aprobar(t.hijas[0]), /petición completa/);
  assert.throws(() => orq.pedirCambios(t.id, ''), /qué hay que cambiar/);

  orq.pedirCambios(t.id, 'Más corto');
  assert.equal(t.estado, 'pendiente');
  assert.equal(t.ronda, 2);
  await esperarA(() => t.estado === 'hecha');
  assert.equal(ronda, 2);
  assert.equal(t.resultado, 'Entrega ronda 2');
  assert.deepEqual(t.entregas.map((e) => e.ronda), [1, 2]);
  assert.equal(t.hijas.length, 6, 'dos encargos y una consolidación por ronda');
  const consolidacion2 = motor.llamadas.at(-1);
  assert.equal((consolidacion2.prompt.match(/### Parte A/g) ?? []).length, 1, 'consolida solo lo de la ronda actual');
  orq.aprobar(t.id);
  assert.equal(t.revision, 'aprobada');
  assert.throws(() => orq.aprobar(t.id), /no tiene una entrega/);
});

test('cadena: pedir cambios abre otra ronda de pasos sobre el mismo documento', async () => {
  const { orq } = await montar({ a: 'A', b: (t, prompt) => (t.ronda === 2 ? (assert.match(prompt, /## Cambios pedidos sobre la versión anterior\nTono más formal/), 'B2') : 'B') });
  const c = await orq.crearCadena({ titulo: 'Guion', instrucciones: 'X', participantes: ['a', 'b'] });
  await esperarA(() => c.estado === 'hecha');
  orq.pedirCambios(c.id, 'Tono más formal');
  assert.equal(c.estado, 'esperando');
  await esperarA(() => c.estado === 'hecha');
  assert.equal(c.hijas.length, 4);
  assert.match(orq.tareas.get(c.hijas[3]).titulo, /paso 2 de 2, ronda 2/);
  assert.match(await readFile(c.documento, 'utf8'), /B2/);
});

test('registra tiempos, archivos tocados y retoma la sesión anterior', async () => {
  const vistos = [];
  const motor = {
    nombre: 'prueba',
    async ejecutar({ tarea, reanudar, alEvento }) {
      vistos.push(reanudar);
      alEvento({ tipo: 'herramienta', herramienta: 'Read', texto: 'brief.md', ruta: '/tmp/brief.md' });
      alEvento({ tipo: 'herramienta', herramienta: 'Write', texto: 'guion.md', ruta: '/tmp/guion.md' });
      await new Promise((r) => setTimeout(r, 15));
      return { texto: tarea.respuestas.length ? 'listo' : PREGUNTA, sesion: 'sesion-1' };
    },
  };
  const { orq } = await montar({}, { motor });
  const estados = [];
  orq.on('agente', (a) => a.id === 'a' && estados.push(a.detalle));
  const t = orq.crearPeticion({ texto: 'X', agente: 'a' });
  await esperarA(() => t.estado === 'pregunta');
  orq.responder(t.id, 'dale');
  await esperarA(() => t.estado === 'hecha');
  assert.deepEqual(vistos, [null, 'sesion-1']);
  assert.deepEqual(t.archivos, ['/tmp/guion.md'], 'solo cuenta lo que escribió, no lo que leyó');
  assert.ok(t.trabajo_ms >= 25 && t.primera_iniciada >= t.creada);
  assert.ok(estados.includes('herramienta:Write|guion.md'));
  assert.ok(t.actividad.some((x) => x.texto === 'Leyó brief.md') && t.actividad.some((x) => x.texto === 'Escribió guion.md'));
});

test('simulación sin guion: reparte por el rol de cada agente, pregunta si es vago y escribe archivos reales', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-sim-'));
  const crudo = JSON.parse(await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'config', 'equipo-ejemplo.json'), 'utf8'));
  const config = normalizarConfig({ ...crudo, raices_permitidas: [dir], carpeta_trabajo_base: path.join(dir, 'espacios'), comandos: [] }, { raizProyecto: dir });
  const correr = async (texto, respuesta) => {
    const almacen = new Almacen(await mkdtemp(path.join(dir, 'datos-')));
    await almacen.cargar();
    const orq = new Orquestador({ config, almacen, motor: crearMotorSimulado({ velocidad: 400, puedeDelegar, carpetaBase: path.join(dir, 'espacios'), agentes: config.agentes }) });
    const t = orq.crearPeticion({ texto });
    if (respuesta) {
      await esperarA(() => t.estado === 'pregunta');
      orq.responder(t.id, respuesta);
    }
    await esperarA(() => t.estado === 'hecha', { maximo: 8000 });
    return { t, orq };
  };
  const uno = await correr('Investiga tres herramientas para agendar citas y compáralas');
  const dos = await correr('Investiga tres herramientas para agendar citas y compáralas');
  const forma = (r) => [...r.orq.tareas.values()].map((x) => `${x.tipo} ${x.agente}`).sort();
  assert.deepEqual(forma(uno), forma(dos), 'sin azar');
  const quienes = [...uno.orq.tareas.values()].map((x) => x.agente);
  assert.ok(quienes.includes('investigacion'), 'el investigador recibe lo que es de investigar');
  assert.ok(!quienes.includes('revision'), 'solo participan los que el pedido necesita');
  const inv = [...uno.orq.tareas.values()].find((x) => x.agente === 'investigacion');
  assert.ok(inv.archivos[0].startsWith(path.join(dir, 'espacios')), 'la simulación solo escribe en la carpeta de la oficina');

  const vago = await correr('un post', 'Algo de redactora');
  assert.equal(vago.t.respuestas.length, 1);
  assert.ok([...vago.orq.tareas.values()].some((x) => x.agente === 'redaccion'));
});

test('devolución: el director devuelve un encargo una sola vez antes de consolidar', async () => {
  let consolidaciones = 0;
  const { orq } = await montar({
    lider: (t, prompt) => {
      if (t.tipo !== 'consolidacion') return DELEGA_A;
      consolidaciones++;
      const folio = prompt.match(/### Parte A \(Ana, (P-[\d.]+)\)/)[1];
      if (consolidaciones === 1) {
        assert.match(prompt, /Encargos que puedes devolver: P-0001\.1, P-0001\.2\./);
        return `\`\`\`devolver\n{"devoluciones":[{"encargo":"${folio}","motivo":"Falta el precio"}]}\n\`\`\``;
      }
      assert.match(prompt, /Encargos que puedes devolver: P-0001\.2\./, 'A ya no se puede devolver otra vez');
      assert.match(prompt, /A corregida/);
      return 'Consolidado';
    },
    a: (t, prompt) => (t.devoluciones.length ? (assert.match(prompt, /## Devuelto por Líder\nFalta el precio[\s\S]*## Tu entrega anterior\nA primera/), 'A corregida') : 'A primera'),
  });
  const t = orq.crearPeticion({ texto: 'Proyecto', agente: 'lider' });
  await esperarA(() => t.estado === 'hecha');
  assert.equal(consolidaciones, 2);
  assert.equal(t.resultado, 'Consolidado');
  const encargo = orq.tareas.get(t.hijas[0]);
  assert.equal(encargo.resultado, 'A corregida');
  assert.equal(encargo.devoluciones.length, 1);
  assert.ok(t.actividad.some((a) => a.tipo === 'devolucion'));
});

test('revisión previa: detecta skills instaladas y lo que falta', async () => {
  const { revisar } = await import('../servidor/revision.mjs');
  const { mkdir, writeFile } = await import('node:fs/promises');
  const { config, dir } = await montar({});
  await mkdir(path.join(dir, 'casa', '.claude', 'skills', 'skill-a'), { recursive: true });
  await writeFile(path.join(dir, 'casa', '.claude', 'skills', 'skill-a', 'SKILL.md'), 'x');
  config.agentes.find((x) => x.id === 'b').skill = 'skill-b';
  config.motor.binario = 'comando-que-no-existe-aw';
  const informe = await revisar(config, { casa: path.join(dir, 'casa') });
  assert.equal(config.agentes.find((x) => x.id === 'a').skill_instalada, true);
  assert.equal(config.agentes.find((x) => x.id === 'b').skill_instalada, false);
  assert.equal(informe.claude, null);
  assert.ok(informe.avisos.some((a) => /skill-b/.test(a)) && informe.avisos.some((a) => /No se encontró el comando/.test(a)));
});

test('revisión previa: reconoce las skills que Claude Code sincroniza desde la cuenta de claude.ai', async () => {
  const { revisar, textoInforme } = await import('../servidor/revision.mjs');
  const { mkdir, writeFile } = await import('node:fs/promises');
  const { config, dir } = await montar({});
  const sync = path.join(dir, 'casa', '.claude', 'skills', 'synced', 'org_usuario', 'skill-b');
  await mkdir(sync, { recursive: true });
  await writeFile(path.join(sync, 'SKILL.md'), 'x');
  config.agentes.find((x) => x.id === 'b').skill = 'skill-b';
  const informe = await revisar(config, { casa: path.join(dir, 'casa'), conMotor: false });
  assert.equal(config.agentes.find((x) => x.id === 'b').skill_instalada, true);
  assert.match(textoInforme(informe), /skill-b OK \(de tu cuenta\)/);
});

test('entrega directa: un solo encargo terminado pasa tal cual, sin otra sesión del coordinador', async () => {
  let consolidaciones = 0;
  const { orq } = await montar({
    lider: (t) => (t.tipo === 'consolidacion' ? (consolidaciones++, 'resumen') : SOLO_A),
    a: 'Trabajo de A listo',
  });
  const t = orq.crearPeticion({ texto: 'Solo A', agente: 'lider' });
  await esperarA(() => t.estado === 'hecha');
  assert.equal(consolidaciones, 0);
  assert.equal(t.resultado, 'Trabajo de A listo');
  assert.equal(t.hijas.length, 1);
  assert.ok(t.actividad.some((a) => /Entrega directa: el trabajo de Ana pasa tal cual/.test(a.texto)));
});

test('por nombre: «Ana, …» va directo a Ana sin pasar por el coordinador; un nombre desconocido no cambia nada', async () => {
  const { orq } = await montar({ a: 'hecho por Ana' });
  const directa = orq.crearPeticion({ texto: 'Ana, prepara la parte A' });
  assert.equal(directa.agente, 'a');
  assert.ok(directa.actividad.some((x) => /Va directo a Ana/.test(x.texto)));
  const elegida = orq.crearPeticion({ texto: 'Ana, prepara la parte A', agente: 'b' });
  assert.equal(elegida.agente, 'b', 'si eliges otro destinatario, manda tu elección');
  const otra = orq.crearPeticion({ texto: 'Carlos, haz esto' });
  assert.equal(otra.agente, orq.config.coordinador_por_defecto);
  await esperarA(() => directa.estado === 'hecha');
});
