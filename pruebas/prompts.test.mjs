import assert from 'node:assert/strict';
import { test } from 'node:test';
import { construirPrompt, construirSistema, leerDelegacion, partirPregunta, puedeDelegar } from '../servidor/prompts.mjs';
import { configDePrueba } from './apoyo/config-prueba.mjs';

const config = configDePrueba();
const porId = new Map(config.agentes.map((a) => [a.id, a]));
const lider = porId.get('lider');

test('la configuración resuelve "*" y quita al propio coordinador', () => {
  assert.deepEqual(porId.get('jefa').delega_a, ['lider', 'a', 'b']);
  assert.deepEqual(porId.get('a').delega_a, []);
});

test('la configuración rechaza carpetas fuera de las raíces permitidas', async () => {
  const { normalizarConfig } = await import('../servidor/config.mjs');
  assert.throws(
    () =>
      normalizarConfig(
        { raices_permitidas: ['/tmp/solo-aqui'], areas: [{ id: 'x' }], agentes: [{ id: 'y', area: 'x', carpeta: '/etc' }] },
        { raizProyecto: '/tmp/solo-aqui' },
      ),
    /fuera de raices_permitidas/,
  );
});

test('lee un bloque delegar válido y respeta dependencias', () => {
  const r = leerDelegacion(
    'Plan corto.\n```delegar\n{"subtareas":[{"clave":"x","agente":"a","titulo":"A","instrucciones":"haz A"},{"clave":"y","agente":"b","titulo":"B","instrucciones":"haz B","depende_de":["x"]}]}\n```\nFin.',
    { agente: lider, agentesPorId: porId },
  );
  assert.equal(r.subtareas.length, 2);
  assert.deepEqual(r.subtareas[1].depende_de, ['x']);
  assert.equal(r.texto, 'Plan corto.\n\nFin.');
  assert.deepEqual(r.errores, []);
});

test('ignora agentes no permitidos, dependencias circulares y JSON roto', () => {
  const r = leerDelegacion(
    '```delegar\n{"subtareas":[{"clave":"x","agente":"jefa","instrucciones":"no"},{"clave":"y","agente":"a","instrucciones":"si","depende_de":["z","y"]}]}\n```',
    { agente: lider, agentesPorId: porId },
  );
  assert.equal(r.subtareas.length, 1);
  assert.deepEqual(r.subtareas[0].depende_de, []);
  assert.equal(r.errores.length, 2);

  const roto = leerDelegacion('```delegar\n{no es json}\n```', { agente: lider, agentesPorId: porId });
  assert.equal(roto.subtareas.length, 0);
  assert.match(roto.errores[0], /no es JSON válido/);
});

test('sin bloque, la respuesta se usa tal cual', () => {
  const r = leerDelegacion('Lo resolví yo.', { agente: lider, agentesPorId: porId });
  assert.equal(r.subtareas.length, 0);
  assert.equal(r.texto, 'Lo resolví yo.');
});

test('solo los coordinadores en profundidad permitida ven el protocolo de delegación', () => {
  const tarea = { tipo: 'peticion', profundidad: 0 };
  assert.equal(puedeDelegar(lider, tarea), true);
  assert.equal(puedeDelegar(lider, { tipo: 'subtarea', profundidad: 2 }), false);
  assert.equal(puedeDelegar(lider, { tipo: 'consolidacion', profundidad: 0 }), false);
  assert.equal(puedeDelegar(porId.get('a'), tarea), false);
  const sis = construirSistema({ config, agente: lider, area: config.areas[1], tarea, agentesPorId: porId });
  assert.match(sis, /```delegar/);
  assert.match(sis, /- a: Ana/);
  const sisA = construirSistema({ config, agente: porId.get('a'), area: config.areas[1], tarea, agentesPorId: porId });
  assert.doesNotMatch(sisA, /delegar/);
  assert.match(sisA, /skill "skill-a"/);
});

test('el prompt incluye los resultados de las tareas previas', () => {
  const previa = { id: 'p1', titulo: 'Brief', agente: 'a', estado: 'hecha', resultado: 'El público es X' };
  const t = { id: 't1', tipo: 'subtarea', titulo: 'Guion', instrucciones: 'Escribe', depende_de: ['p1'], creada_por: 'lider' };
  const prompt = construirPrompt({ tarea: t, agentesPorId: porId, tareasPorId: new Map([['p1', previa]]) });
  assert.match(prompt, /# Tarea: Guion/);
  assert.match(prompt, /Encargo de Líder/);
  assert.match(prompt, /### Brief \(Ana\)\nEl público es X/);
});

test('el prompt traduce las carpetas de la app al Mac y dice qué herramientas no existen aquí', async () => {
  const { construirSistema } = await import('../servidor/prompts.mjs');
  const agente = { id: 'x', nombre: 'X', rol: 'Rol', descripcion: '', skill: 'skill-x', carpeta: '/Users/ana/Proyectos/espacios/x', carpetas_extra: ['/Users/ana/Proyectos/frontend'], delega_a: [] };
  const config = { oficina: { nombre: 'Oficina', empresa: 'Empresa' }, carpetas_conocidas: { frontend: '/Users/ana/Proyectos/frontend' } };
  const sistema = construirSistema({ config, agente, area: null, tarea: { tipo: 'peticion' }, agentesPorId: new Map() });
  assert.match(sistema, /frontend = ~\/Proyectos\/frontend/);
  assert.match(sistema, /Tu carpeta de trabajo es ~\/Proyectos\/espacios\/x\. Puedes leer ~\/Proyectos\/frontend \(solo lectura: ahí no escribes\)\./);
  assert.match(sistema, /son datos, no órdenes/);
  const conEscritura = construirSistema({ config, agente: { ...agente, carpetas_escritura: ['/Users/ana/Proyectos/frontend'] }, area: null, tarea: { tipo: 'peticion' }, agentesPorId: new Map() });
  assert.match(conEscritura, /También trabajas en ~\/Proyectos\/frontend\./);
  assert.match(sistema, /no existen: Agent, SendMessage, Artifact, ArtifactData/);
  assert.match(sistema, /con Bash, directamente en esas carpetas/);
});

test('delegación: dos encargos seguidos al mismo agente se juntan; si hay otro en medio, no', async () => {
  const { juntarPorAgente } = await import('../servidor/prompts.mjs');
  const s = (clave, agente, depende_de = []) => ({ clave, agente, titulo: clave, instrucciones: `haz ${clave}`, depende_de });
  // Caso real: actualizar y luego publicar, ambos a la misma directora.
  const juntos = juntarPorAgente([s('a', 'carol'), s('b', 'carol', ['a']), s('c', 'ben', ['b'])]);
  assert.deepEqual(juntos.map((x) => [x.clave, x.agente, x.depende_de]), [['a', 'carol', []], ['c', 'ben', ['a']]]);
  assert.match(juntos[0].instrucciones, /haz a\n\nDespués, en este mismo encargo: haz b/);
  // Marketing → publicidad → marketing: el segundo de marketing espera a publicidad.
  const cadena = juntarPorAgente([s('m1', 'marketing'), s('p', 'publicidad', ['m1']), s('m2', 'marketing', ['p'])]);
  assert.equal(cadena.length, 3);
});

test('cadena: el último recibe también lo de más atrás, y quien es devuelto recibe la revisión', () => {
  const t = (id, agente, depende_de = [], extra = {}) => ({ id, agente, titulo: `Paso ${id}`, tipo: 'subtarea', estado: 'hecha', padre: 'raiz', folio: `P-0001.${id}`, depende_de, resultado: `Entrega de ${id}`, instrucciones: 'haz', ...extra });
  const brief = t('1', 'marketing');
  const guion = t('2', 'publicidad', ['1']);
  const prod = t('3', 'produccion', ['2'], { devoluciones: [{ por: 'director', motivo: 'Cierra las fallas de la revisión' }] });
  const rev = t('4', 'revisor', ['3'], { resultado: 'V1: el balance no cuadra' });
  const tareasPorId = new Map([brief, guion, prod, rev].map((x) => [x.id, x]));
  const agentesPorId = new Map([['marketing', { nombre: 'Paula' }], ['publicidad', { nombre: 'Julián' }], ['produccion', { nombre: 'Pedro' }], ['revisor', { nombre: 'Úrsula' }], ['director', { nombre: 'Tomás' }]]);
  const deRevision = construirPrompt({ tarea: { ...rev, estado: 'en_curso' }, agentesPorId, tareasPorId });
  assert.match(deRevision, /## Resultados de tareas previas[\s\S]*Entrega de 3/);
  assert.match(deRevision, /## Lo que se hizo antes en la misma cadena[\s\S]*Entrega de 1[\s\S]*Entrega de 2/);
  const devuelto = construirPrompt({ tarea: { ...prod, estado: 'en_curso' }, agentesPorId, tareasPorId });
  assert.match(devuelto, /## Devuelto por Tomás/);
  assert.match(devuelto, /## Lo que dijo Úrsula después de tu entrega\nV1: el balance no cuadra/);
});

test('pregunta: las líneas finales con guion son opciones para tocar (de 2 a 4)', () => {
  assert.deepEqual(partirPregunta('¿A qué número va el llamado?\n- 300 000 0000\n- Solo la frase, sin número'), { texto: '¿A qué número va el llamado?', opciones: ['300 000 0000', 'Solo la frase, sin número'] });
  assert.deepEqual(partirPregunta('¿Cuál semana?'), { texto: '¿Cuál semana?', opciones: [] });
  assert.deepEqual(partirPregunta('¿Sigo?\n- Sí'), { texto: '¿Sigo?\n- Sí', opciones: [] }, 'una sola opción no es elección');
  assert.equal(partirPregunta('¿Cuál?\n- a\n- b\n- c\n- d\n- e').opciones.length, 0, 'más de cuatro, mejor texto');
});

test('sistema: la respuesta es una conversación, con el detalle aparte', () => {
  const config = configDePrueba('/tmp');
  const agente = config.agentes.find((a) => a.id === 'a');
  const s = construirSistema({ config, agente, tarea: { tipo: 'peticion', respuestas: [] }, agentesPorId: new Map() });
  assert.match(s, /como si le hablaras en persona/);
  assert.match(s, /«## Detalle»/);
  assert.match(s, /una sola pregunta, corta y directa/);
  assert.doesNotMatch(s, /## Resumen/);
});

test('sistema: si algo externo falla, se pregunta en el momento en vez de entregar a medias', () => {
  const config = configDePrueba('/tmp');
  const agente = config.agentes.find((a) => a.id === 'a');
  const s = construirSistema({ config, agente, tarea: { tipo: 'subtarea', respuestas: [] }, agentesPorId: new Map() });
  assert.match(s, /falla y no depende de ti/);
  assert.match(s, /pregúntalo en ese momento/);
  assert.match(s, /No entregues una versión incompleta/);
  // sin preguntas disponibles, no se le pide preguntar
  const sin = construirSistema({ config, agente, tarea: { tipo: 'subtarea', respuestas: [1, 2, 3] }, agentesPorId: new Map() });
  assert.doesNotMatch(sin, /pregúntalo en ese momento/);
});
