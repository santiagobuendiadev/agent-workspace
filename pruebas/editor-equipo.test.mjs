// Fase 2: editor de agentes desde la interfaz.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Almacen } from '../servidor/almacen.mjs';
import { cargarConfig } from '../servidor/config.mjs';
import { EditorEquipo, PLANTILLAS, idDesdeNombre, plantillaDe } from '../servidor/equipo.mjs';
import { Orquestador } from '../servidor/orquestador.mjs';
import { esperarA, motorGuionado } from './apoyo/config-prueba.mjs';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

async function montar() {
  const raiz = await mkdtemp(path.join(os.tmpdir(), 'aw-editor-'));
  await mkdir(path.join(raiz, 'config'), { recursive: true });
  const crudo = JSON.parse(await readFile(path.join(RAIZ, 'config', 'equipo-ejemplo.json'), 'utf8'));
  crudo.raices_permitidas = [raiz];
  const ejemplo = path.join(raiz, 'config', 'equipo-ejemplo.json');
  await writeFile(ejemplo, JSON.stringify(crudo));
  const config = await cargarConfig(ejemplo, { raizProyecto: raiz });
  const almacen = new Almacen(path.join(raiz, 'datos'));
  await almacen.cargar();
  const orq = new Orquestador({ config, almacen, motor: motorGuionado({ coordinacion: 'listo', redaccion: 'hecho' }, { demora: 200 }) });
  const editor = new EditorEquipo({ raiz, ruta: ejemplo, alGuardar: (nueva) => orq.aplicarEquipo(nueva) });
  return { raiz, ejemplo, orq, editor };
}

test('plantillas: se reconoce cada una y una lista a mano queda como personalizada', () => {
  assert.equal(plantillaDe({ herramientas: PLANTILLAS.web.herramientas }), 'web');
  assert.equal(plantillaDe({ herramientas: PLANTILLAS.navegador.herramientas, navegador: true }), 'navegador');
  assert.equal(plantillaDe({ herramientas: ['Read', 'Bash(python3:*)'] }), 'personalizada');
  assert.equal(plantillaDe({}), 'predeterminada');
  assert.ok(!PLANTILLAS.lectura.herramientas.some((h) => /Write|Edit|Web/.test(h)), 'solo lectura no escribe ni sale a la web');
  assert.equal(idDesdeNombre('José Pérez', new Set(['jose-perez'])), 'jose-perez-2');
});

test('editor: crear un agente lo guarda en equipo/equipo.json, sin tocar el ejemplo, y aparece en vivo', async () => {
  const { raiz, ejemplo, orq, editor } = await montar();
  const antes = await readFile(ejemplo, 'utf8');
  let evento = null;
  orq.on('equipo', (s) => (evento = s));
  const id = await editor.guardarAgente({ nombre: 'Elena Ruiz', rol: 'Diseñadora', area: 'contenido', plantilla: 'lectura', encargan: ['coordinacion'], apariencia: { peinado: 'coleta', piel: '#C68A62', prenda: 'nada' } });
  assert.equal(id, 'elena-ruiz');
  assert.equal(await readFile(ejemplo, 'utf8'), antes, 'el equipo de ejemplo no se toca');
  const guardado = JSON.parse(await readFile(path.join(raiz, 'equipo', 'equipo.json'), 'utf8'));
  const elena = guardado.agentes.find((a) => a.id === 'elena-ruiz');
  assert.deepEqual(elena.herramientas, PLANTILLAS.lectura.herramientas);
  assert.deepEqual(elena.apariencia, { piel: '#C68A62', peinado: 'coleta' }, 'lo inválido se descarta');
  assert.ok(evento.agentes.some((a) => a.id === 'elena-ruiz'), 'se avisa a las pantallas');
  assert.equal(orq.agentePublico('elena-ruiz').estado, 'libre');
  assert.ok(orq.agentesPorId.get('coordinacion').delega_a.includes('elena-ruiz'));
});

test('editor: cambiar un agente vale desde su próxima sesión y guarda la versión anterior', async () => {
  const { raiz, orq, editor } = await montar();
  const bruno = orq.agentesPorId.get('investigacion');
  await editor.guardarAgente({ id: 'investigacion', nombre: 'Bruno', rol: 'Analista', plantilla: 'lectura', carpetas_extra: [{ ruta: raiz, escritura: false }] });
  assert.equal(orq.agentesPorId.get('investigacion'), bruno, 'el mismo objeto: las sesiones lo leen al empezar');
  assert.equal(bruno.rol, 'Analista');
  assert.deepEqual(bruno.herramientas, PLANTILLAS.lectura.herramientas);
  assert.deepEqual(bruno.carpetas_extra, [raiz]);
  assert.deepEqual(bruno.carpetas_escritura, []);
  await editor.guardarAgente({ id: 'investigacion', rol: 'Analista sénior' });
  assert.equal((await readdir(path.join(raiz, 'equipo', 'versiones'))).length, 1, 'la segunda vez ya había una versión que guardar');
});

test('editor: lo que no pasa la validación no se guarda y se dice por qué', async () => {
  const { raiz, editor } = await montar();
  await assert.rejects(editor.guardarAgente({ nombre: '' }), /necesita un nombre/);
  await assert.rejects(editor.guardarAgente({ id: 'redaccion', area: 'no-existe' }), /área que exista/);
  await assert.rejects(editor.guardarAgente({ id: 'redaccion', plantilla: 'root' }), /plantillas de permisos/);
  await assert.rejects(editor.guardarAgente({ id: 'redaccion', carpetas_extra: [{ ruta: '/etc' }] }), /No se guardó: .*fuera de raices_permitidas/);
  await assert.rejects(readFile(path.join(raiz, 'equipo', 'equipo.json')), 'nada se escribió');
});

test('editor: una lista de permisos hecha a mano no se toca desde la interfaz', async () => {
  const { raiz, editor } = await montar();
  await editor.guardarAgente({ id: 'redaccion', plantilla: 'personalizada', rol: 'Redactora jefa' });
  const g = JSON.parse(await readFile(path.join(raiz, 'equipo', 'equipo.json'), 'utf8'));
  assert.deepEqual(g.agentes.find((a) => a.id === 'redaccion').herramientas, PLANTILLAS.escritura.herramientas);
});

test('editor: retirar quita al agente de la oficina y de quienes le encargaban, salvo que tenga trabajo abierto', async () => {
  const { orq, editor } = await montar();
  await assert.rejects(editor.retirarAgente('coordinacion'), /recibe las peticiones/);
  const t = orq.crearPeticion({ texto: 'Redacta algo', agente: 'redaccion' });
  await assert.rejects(editor.retirarAgente('redaccion', { ocupado: (x) => orq.tieneTrabajoAbierto(x) }), /trabajo abierto/);
  await esperarA(() => t.estado === 'hecha');
  await editor.retirarAgente('redaccion', { ocupado: (x) => orq.tieneTrabajoAbierto(x) });
  assert.equal(orq.agentesPorId.has('redaccion'), false);
  assert.ok(!orq.snapshot().agentes.some((a) => a.id === 'redaccion'));
});

test('editor: nombre de la oficina, persona y ejemplos', async () => {
  const { orq, editor } = await montar();
  await editor.guardarOficina({ nombre: 'Estudio Norte', persona: 'Lucía', ejemplos: ['Uno', '', 'Dos', 'Tres', 'Cuatro'] });
  assert.equal(orq.config.oficina.nombre, 'Estudio Norte');
  assert.equal(orq.config.oficina.persona, 'Lucía');
  assert.deepEqual(orq.config.oficina.ejemplos, ['Uno', 'Dos', 'Tres']);
  const v = await editor.vista();
  assert.equal(v.oficina.persona, 'Lucía');
  assert.equal(v.agentes.find((a) => a.id === 'revision').plantilla, 'lectura');
});

test('editor: cambiar de tema se valida y se ofrece con lo necesario para verlo antes', async () => {
  const { editor, raiz } = await montar();
  await mkdir(path.join(raiz, 'temas'), { recursive: true });
  const { cp } = await import('node:fs/promises');
  await cp(path.join(RAIZ, 'temas'), path.join(raiz, 'temas'), { recursive: true });
  const v = await editor.vista();
  assert.deepEqual(v.temas.map((t) => t.id), ['oficina', 'academia', 'cuartel', 'estacion'], 'el tema base va primero');
  assert.ok(v.temas.every((t) => t.muestra.length === 5));
  // cada tema trae su paleta, textos, escena y vocabulario completos para la miniatura y la vista previa
  for (const t of v.temas) {
    assert.equal(t.tema.id, t.id);
    assert.ok(t.tema.paleta.muro && t.tema.textos.plaza && t.tema.vocabulario.oficina, `${t.id} viene completo`);
    assert.equal(t.tema.escena.estilo, t.id, `${t.id} tiene su propio estilo de escena`);
  }
  await assert.rejects(editor.guardarOficina({ tema: 'no-existe' }), /No existe el tema/);
  await editor.guardarOficina({ tema: 'academia' });
  assert.equal(JSON.parse(await readFile(path.join(raiz, 'equipo', 'equipo.json'), 'utf8')).oficina.tema, 'academia');
});

test('editor: el tope de gasto se cambia desde Configuración → Oficina y se aplica en vivo', async () => {
  const { raiz, editor, orq } = await montar();
  let v = await editor.vista();
  assert.equal(v.oficina.tope_usd, 5);
  assert.equal(v.oficina.tope_tokens, 1_000_000);
  await editor.guardarOficina({ tope_usd: '12,5', tope_tokens: '2.000.000' });
  const escrito = JSON.parse(await readFile(path.join(raiz, 'equipo', 'equipo.json'), 'utf8'));
  assert.deepEqual(escrito.limite_diario, { usd: 12.5, tokens: 2_000_000 });
  assert.deepEqual(orq.config.limite_diario, { usd: 12.5, tokens: 2_000_000 });
  await editor.guardarOficina({ tope_usd: '', tope_tokens: '0' });
  v = await editor.vista();
  assert.equal(v.oficina.tope_usd, '');
  assert.equal(v.oficina.tope_tokens, '');
  assert.deepEqual(orq.config.limite_diario, { usd: null, tokens: null });
  await assert.rejects(editor.guardarOficina({ tope_usd: 'mucho' }), /tope en dólares/);
});
