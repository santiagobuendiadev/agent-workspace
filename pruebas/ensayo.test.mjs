import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Almacen } from '../servidor/almacen.mjs';
import { herramientasDeEnsayo, informe } from '../servidor/ensayo.mjs';
import { Orquestador } from '../servidor/orquestador.mjs';
import { configDePrueba, esperarA, motorGuionado } from './apoyo/config-prueba.mjs';

async function montar(guion) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-ensayo-'));
  const config = configDePrueba(dir);
  const almacen = new Almacen(path.join(dir, 'datos'));
  await almacen.cargar();
  const motor = motorGuionado(guion);
  const orq = new Orquestador({ config, almacen, motor });
  return { orq, motor, dir, config };
}

const DELEGA = '```delegar\n{"subtareas":[{"clave":"a","agente":"a","titulo":"Parte A","instrucciones":"haz A"},{"clave":"b","agente":"b","titulo":"Parte B","instrucciones":"haz B","depende_de":["a"]}]}\n```';

test('herramientas de ensayo: solo lectura; nada que escriba, produzca o publique', () => {
  const quedan = herramientasDeEnsayo([
    'Read', 'Write', 'Edit', 'Skill', 'ToolSearch', 'WebSearch', 'WebFetch', 'RemoteTrigger',
    'Bash(grep:*)', 'Bash(ls:*)', 'Bash(ffprobe:*)', 'Bash(ffmpeg:*)', 'Bash(python3:*)', 'Bash(node:*)', 'Bash(python3 bitacora.py:*)',
    'Bash(git -C /x log:*)', 'Bash(git -C /x show:*)', 'Bash(git -C /x commit:*)', 'Bash(git push:*)',
    'mcp__claude_ai_Notion', 'mcp__claude_ai_Claude_Docs__guide', 'mcp__claude_ai_Claude_Docs__read', 'mcp__claude_ai_Claude_Docs__query',
    'mcp__claude_ai_Claude_Docs__batch', 'mcp__claude_ai_Claude_Docs__update', 'mcp__claude_ai_Notion__notion-create-pages', 'mcp__claude_ai_Notion__notion-fetch',
  ]);
  assert.deepEqual(quedan, [
    'Read', 'Skill', 'ToolSearch', 'WebSearch', 'WebFetch',
    'Bash(grep:*)', 'Bash(ls:*)', 'Bash(ffprobe:*)',
    'Bash(git -C /x log:*)', 'Bash(git -C /x show:*)',
    'mcp__claude_ai_Claude_Docs__guide', 'mcp__claude_ai_Claude_Docs__read', 'mcp__claude_ai_Claude_Docs__query', 'mcp__claude_ai_Notion__notion-fetch',
  ]);
});

test('ensayo: todo el árbol trabaja en solo lectura, no pide revisión y deja la medición en espacios/ensayos', async () => {
  const { orq, motor, config } = await montar({ lider: (t) => (t.tipo === 'consolidacion' ? 'Consolidado del ensayo' : DELEGA), a: 'Brief completo', b: 'Guion completo\n## Lo que haría\nProducir el video.' });
  const t = orq.crearPeticion({ texto: 'Un video de 30 s', agente: 'lider', ensayo: true });
  await esperarA(() => t.estado === 'hecha' && t.carpeta_ensayo);

  assert.equal(t.revision, 'ensayo', 'un ensayo no queda esperando tu aprobación');
  assert.equal(motor.llamadas.length, 4, 'líder, A, B y la consolidación');
  for (const l of motor.llamadas) {
    assert.equal(l.soloLectura, true);
    assert.ok(l.prohibidas.includes('Write') && l.prohibidas.includes('Edit'));
    assert.ok(!(l.herramientas ?? []).some((h) => ['Write', 'Edit'].includes(h)));
    assert.match(l.sistema, /Esto es un ensayo/);
  }
  for (const id of t.hijas) assert.equal(orq.tareas.get(id).ensayo, true, 'los encargos heredan el ensayo');

  const m = orq.medicion(t.id);
  assert.equal(m.ensayo, true);
  assert.equal(m.sesiones, 4);
  assert.equal(m.turnos, 12);
  assert.equal(m.tokens.salida, 80);
  assert.equal(m.encargos, 2);
  assert.equal(m.costo_usd, 0.04);
  assert.match(m.ruta, /P-0001 Líder\n {2}P-0001\.1 Ana\n {2}P-0001\.2 Beto\n {2}P-0001 Líder \(consolida\)/);
  assert.deepEqual(m.agentes.map((a) => a.nombre), ['Líder', 'Ana', 'Beto']);
  assert.equal(m.agentes[1].herramientas.Read, 1);

  const archivos = await readdir(t.carpeta_ensayo);
  assert.ok(archivos.includes('medicion.md') && archivos.includes('medicion.json'));
  assert.ok(archivos.some((f) => /^P-0001\.2-beto\.md$/.test(f)));
  assert.match(await readFile(path.join(t.carpeta_ensayo, 'P-0001.2-beto.md'), 'utf8'), /Lo que haría/);
  const csv = (await readFile(path.join(config.carpeta_trabajo_base, 'ensayos', 'mediciones.csv'), 'utf8')).trim().split('\n');
  assert.equal(csv.length, 2);
  assert.match(csv[0], /^fecha,folio,titulo/);
  assert.match(csv[1], /,P-0001,/);
});

test('sin ensayo: herramientas normales y entrega por revisar; la medición sirve igual', async () => {
  const { orq, motor } = await montar({ a: 'listo' });
  const t = orq.crearPeticion({ texto: 'Normal', agente: 'a' });
  await esperarA(() => t.estado === 'hecha');
  assert.equal(t.revision, 'pendiente');
  assert.equal(motor.llamadas[0].soloLectura, false);
  assert.doesNotMatch(motor.llamadas[0].sistema, /Esto es un ensayo/);
  const m = orq.medicion(t.id);
  assert.equal(m.ensayo, false);
  assert.match(informe(m), /# Medición P-0001: Normal[\s\S]*De principio a fin/);
});

test('buzón: un archivo en ensayos-pendientes se vuelve ensayo, aunque diga lo contrario, y queda su recibo', async () => {
  const { BuzonEnsayos } = await import('../servidor/buzon.mjs');
  const { writeFile, mkdir } = await import('node:fs/promises');
  const { orq, dir } = await montar({ a: 'listo' });
  const datos = path.join(dir, 'datos');
  const buzon = new BuzonEnsayos({ datos, orquestador: orq, cadaMs: 60_000 });
  await mkdir(path.join(datos, 'ensayos-pendientes'), { recursive: true });
  await writeFile(path.join(datos, 'ensayos-pendientes', '01-prueba.json'), JSON.stringify({ texto: 'Ana, prueba', ensayo: false }));
  await writeFile(path.join(datos, 'ensayos-pendientes', '02-roto.json'), '{ no es json');
  await buzon.iniciar();
  buzon.detener();
  const t = [...orq.tareas.values()][0];
  assert.equal(orq.tareas.size, 1);
  assert.equal(t.ensayo, true);
  assert.equal(t.agente, 'a');
  const tomados = await readdir(path.join(datos, 'ensayos-pendientes', 'tomados'));
  assert.deepEqual(tomados.sort(), ['01-prueba.json', '01-prueba.recibo.json', '02-roto.json', '02-roto.recibo.json']);
  const recibo = JSON.parse(await readFile(path.join(datos, 'ensayos-pendientes', 'tomados', '01-prueba.recibo.json'), 'utf8'));
  assert.equal(recibo.folio, 'P-0001');
  assert.equal(JSON.parse(await readFile(path.join(datos, 'ensayos-pendientes', 'tomados', '02-roto.recibo.json'), 'utf8')).ok, false);
  await esperarA(() => t.estado === 'hecha');
});

test('ensayo: los verificadores declarados en ensayo_permite sí pasan, si el agente ya los tiene', async () => {
  const { orq, motor } = await montar({ a: 'listo' });
  const a = orq.agentesPorId.get('a');
  a.herramientas = ['Read', 'Write', 'Bash(python3 scripts/check-style.py:*)', 'Bash(python3:*)'];
  a.ensayo_permite = ['Bash(python3 scripts/check-style.py:*)', 'Bash(rm:*)'];
  const t = orq.crearPeticion({ texto: 'Revisa', agente: 'a', ensayo: true });
  await esperarA(() => t.estado === 'hecha');
  assert.deepEqual(motor.llamadas[0].herramientas, ['Read', 'Bash(python3 scripts/check-style.py:*)']);
});

test('entregas largas: el siguiente recibe el texto recortado con la ruta de la copia completa', async () => {
  const largo = `Brief completo ${'x'.repeat(20000)} FIN-DEL-BRIEF`;
  const { orq, motor, config } = await montar({ lider: (t) => (t.tipo === 'consolidacion' ? 'ok' : DELEGA), a: largo, b: 'Guion' });
  const t = orq.crearPeticion({ texto: 'Pieza', agente: 'lider' });
  await esperarA(() => t.estado === 'hecha');
  const deB = motor.llamadas.find((l) => l.agente === 'b');
  const ruta = path.join(config.carpeta_trabajo_base, 'entregas', 'P-0001.1.md');
  assert.ok(deB.prompt.includes(`Léelo completo con Read en ${ruta}`));
  assert.doesNotMatch(deB.prompt, /FIN-DEL-BRIEF/);
  await new Promise((r) => setTimeout(r, 100));
  assert.match(await readFile(ruta, 'utf8'), /FIN-DEL-BRIEF/);
});
