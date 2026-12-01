import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { migrateLegacy, migrateWorkspaces, dataDir, dataFile, officeRunning } from '../server/migrate.mjs';
import { COMMAND_ALIASES, normalizeArgs, withEnvAliases } from '../server/compat.mjs';
import { fromLegacy } from '../server/legacy.mjs';
import { loadConfig } from '../server/config.mjs';

const json = async (file) => JSON.parse(await readFile(file, 'utf8'));

/** A folder as a 0.2 office leaves it: Spanish folders, file names and fields. */
async function oldInstall() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aw-migrate-'));
  const w = path.join(root, 'espacios');
  await mkdir(path.join(root, 'equipo', 'versiones'), { recursive: true });
  await mkdir(path.join(root, 'equipo', 'manuales'), { recursive: true });
  await writeFile(path.join(root, 'equipo', 'manuales', 'bruno.md'), '# Bruno\n');
  await writeFile(path.join(root, 'equipo', 'privado.txt'), 'Proyecto Fénix\n');
  await writeFile(
    path.join(root, 'equipo', 'equipo.json'),
    JSON.stringify({
      oficina: { nombre: 'Estudio', empresa: 'Acme', tema: 'cuartel' },
      motor: { tipo: 'claude-code', tiempo_max_min: 30 },
      carpeta_trabajo_base: `${root}/espacios`,
      raices_permitidas: [root],
      limite_diario: { usd: 5, tokens: 1000000 },
      areas: [{ id: 'dir', nombre: 'Dirección', color: '#5B6CFF', tipo: 'direccion' }],
      agentes: [
        { id: 'jefa', nombre: 'Ana', rol: 'Coordina', area: 'dir', tipo: 'ia', coordinador: true, delega_a: ['bruno'], carpeta: `${root}/espacios/dir`, apariencia: { peinado: 'coleta', prenda: 'saco' } },
        { id: 'bruno', nombre: 'Bruno', rol: 'Redacta', area: 'dir', tipo: 'ia', carpeta: `${root}/espacios/dir/bruno`, herramientas: ['Read', 'Write'], definicion: 'manuales/bruno.md' },
      ],
      coordinador_por_defecto: 'jefa',
    }),
  );
  await mkdir(path.join(root, 'datos', 'historial'), { recursive: true });
  await mkdir(path.join(root, 'datos', 'ensayos-pendientes', 'tomados'), { recursive: true });
  await writeFile(path.join(root, 'datos', 'acceso.token'), 'a'.repeat(48));
  await writeFile(
    path.join(root, 'datos', 'estado.json'),
    JSON.stringify({
      meta: { folio: 3 },
      tareas: [
        { id: 't1', folio: 'P-0001', tipo: 'peticion', estado: 'hecha', revision: 'pendiente', agente: 'jefa', titulo: 'Informe', instrucciones: 'Haz el informe', creada: 1, entrega: `${root}/espacios/entregas/P-0001.md` },
        { id: 't2', folio: 'P-0002', tipo: 'cadena', estado: 'en_curso', agente: 'bruno', titulo: 'Guion', instrucciones: 'Escribe', documento: `${root}/espacios/colaborativas/guion-x1/documento.md`, prioridad: 'urgente' },
      ],
    }),
  );
  await writeFile(path.join(root, 'datos', 'agenda.json'), JSON.stringify({ programaciones: [{ id: 'p1', tipo: 'recordatorio', nombre: 'Cierre', horario: '0 16 * * 5', activa: true }], avisos: [] }));
  await writeFile(path.join(root, 'datos', 'historial', 'indice.json'), JSON.stringify({ version: 1, peticiones: [{ id: 'h1', folio: 'P-0000', titulo: 'Vieja', estado: 'hecha', mes: '2026-10' }] }));
  await writeFile(path.join(root, 'datos', 'historial', '2026-10.jsonl'), `${JSON.stringify({ raiz: 'h1', tareas: [{ id: 'h1', estado: 'hecha', entrega: `${root}/espacios/entregas/P-0000.md` }] })}\n`);
  await mkdir(path.join(w, 'entregas'), { recursive: true });
  await writeFile(path.join(w, 'entregas', 'P-0001.md'), 'Informe');
  await mkdir(path.join(w, 'colaborativas', 'guion-x1'), { recursive: true });
  await writeFile(path.join(w, 'colaborativas', 'guion-x1', 'documento.md'), 'Guion');
  await mkdir(path.join(w, 'ensayos', 'E-1'), { recursive: true });
  await writeFile(path.join(w, 'ensayos', 'mediciones.csv'), 'fecha,folio,titulo,total_seg\n2026-11-01,P-1,X,10\n');
  await writeFile(path.join(w, 'ensayos', 'E-1', 'medicion.md'), '# Medición');
  await mkdir(path.join(w, 'dir', 'bruno'), { recursive: true });
  return root;
}

test('migration: 0.2 folders, files and fields move to the new names, with a copy of the team', async () => {
  const root = await oldInstall();
  const report = await migrateLegacy({ root });
  for (const old of ['equipo', 'datos', 'espacios']) assert.ok(!existsSync(path.join(root, old)), `${old}/ ya no está`);

  const team = await json(path.join(root, 'team', 'team.json'));
  assert.equal(team.office.name, 'Estudio');
  assert.equal(team.office.theme, 'headquarters');
  assert.equal(team.workspace_root, `${root}/workspaces`);
  assert.deepEqual(team.agents.map((a) => a.folder), [`${root}/workspaces/dir`, `${root}/workspaces/dir/bruno`]);
  assert.equal(team.agents[0].type, 'ai');
  assert.deepEqual(team.agents[0].delegates_to, ['bruno']);
  assert.equal(team.agents[0].appearance.hairstyle, 'ponytail');
  assert.equal(team.areas[0].type, 'leadership');
  assert.equal(team.agents[1].definition, 'manuals/bruno.md', 'a manual relative to the team folder follows it');
  assert.equal(team.default_coordinator, 'jefa', 'los ids del equipo son tuyos y no cambian');
  assert.ok((await readdir(path.join(root, 'team', 'versions'))).some((f) => f.startsWith('team-before-0.3-')), 'queda copia del equipo anterior');
  assert.ok(existsSync(path.join(root, 'team', 'manuals')) && existsSync(path.join(root, 'team', 'private.txt')));
  const config = await loadConfig(path.join(root, 'team', 'team.json'), { projectRoot: root });
  assert.equal(config.agents.length, 2, 'el equipo convertido pasa la validación');

  const state = await json(path.join(root, 'data', 'state.json'));
  assert.deepEqual(state.meta, { folio: 3 });
  const [t1, t2] = state.tasks;
  assert.equal(t1.type, 'request');
  assert.equal(t1.status, 'done');
  assert.equal(t1.review, 'pending');
  assert.equal(t1.agent, 'jefa');
  assert.equal(t2.status, 'in_progress');
  assert.equal(t2.priority, 'urgent');
  assert.equal(t2.document, `${root}/workspaces/collaborative/guion-x1/document.md`);
  assert.ok(existsSync(t2.document), 'la ruta guardada apunta al archivo movido');
  assert.ok(JSON.stringify(t1).includes(`${root}/workspaces/deliveries/P-0001.md`));
  assert.ok(existsSync(path.join(root, 'workspaces', 'deliveries', 'P-0001.md')));

  const scheduler = await json(path.join(root, 'data', 'scheduler.json'));
  assert.equal(scheduler.jobs[0].type, 'reminder');
  assert.equal(scheduler.jobs[0].active, true);
  const index = await json(path.join(root, 'data', 'history', 'index.json'));
  assert.equal(index.requests[0].title, 'Vieja');
  const line = JSON.parse((await readFile(path.join(root, 'data', 'history', '2026-10.jsonl'), 'utf8')).trim());
  assert.equal(line.root, 'h1');
  assert.equal(line.tasks[0].status, 'done');
  assert.ok(existsSync(path.join(root, 'data', 'access.token')));
  assert.ok(existsSync(path.join(root, 'data', 'pending-rehearsals', 'taken')));
  assert.match(await readFile(path.join(root, 'workspaces', 'rehearsals', 'metrics.csv'), 'utf8'), /^date,folio,title,total_sec\n2026-11-01,P-1,X,10/);
  assert.ok(existsSync(path.join(root, 'workspaces', 'rehearsals', 'E-1', 'metrics.md')));
  assert.equal(report.kept.length, 0);

  const again = await migrateLegacy({ root });
  assert.deepEqual([again.moved, again.converted], [[], []], 'la segunda vez no queda nada por hacer');
});

test('migration: never overwrites; if the new name already exists, it leaves the old one and says so', async () => {
  const root = await oldInstall();
  await mkdir(path.join(root, 'team'), { recursive: true });
  await writeFile(path.join(root, 'team', 'team.json'), '{"office":{"name":"Nueva"}}');
  const report = await migrateLegacy({ root });
  assert.ok(existsSync(path.join(root, 'equipo', 'equipo.json')), 'el equipo viejo sigue donde estaba');
  assert.equal((await json(path.join(root, 'team', 'team.json'))).office.name, 'Nueva');
  assert.ok(report.kept.some((k) => k.includes('equipo')));
  assert.ok(existsSync(path.join(root, 'data', 'state.json')), 'lo demás sí se movió');
});

test('migration: a work folder outside the project stays in place and is renamed inside', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aw-migrate-out-'));
  const work = await mkdtemp(path.join(os.tmpdir(), 'aw-work-'));
  await mkdir(path.join(work, 'entregas'), { recursive: true });
  await mkdir(path.join(root, 'equipo'), { recursive: true });
  await writeFile(path.join(root, 'equipo', 'equipo.json'), JSON.stringify({ carpeta_trabajo_base: work, areas: [], agentes: [] }));
  await mkdir(path.join(root, 'datos'), { recursive: true });
  await writeFile(path.join(root, 'datos', 'estado.json'), JSON.stringify({ tareas: [{ id: 'a', entrega: `${work}/entregas/P-1.md` }] }));
  await migrateLegacy({ root });
  assert.ok(existsSync(path.join(work, 'deliveries')));
  assert.equal((await json(path.join(root, 'data', 'state.json'))).tasks[0].delivery, `${work}/deliveries/P-1.md`);
  const solo = await migrateWorkspaces(work);
  assert.deepEqual(solo.moved, []);
});

test('until the data folder is moved, the command finds the old office in datos/', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aw-datadir-'));
  assert.equal(dataDir(root, {}), path.join(root, 'data'));
  await mkdir(path.join(root, 'datos'));
  await writeFile(path.join(root, 'datos', 'oficina.pid'), String(process.pid));
  assert.equal(dataDir(root, {}), path.join(root, 'datos'));
  assert.equal(dataFile(path.join(root, 'datos'), 'office.pid'), path.join(root, 'datos', 'oficina.pid'));
  assert.equal(dataFile(path.join(root, 'datos'), 'office.resume'), path.join(root, 'datos', 'office.resume'));
  assert.equal(dataDir(root, { DATOS: '/x/y' }), '/x/y');
  assert.equal(await officeRunning(root, 0), false, 'su propio pid no cuenta');
});

test('old names: Spanish variables, flags and subcommands still work', () => {
  assert.deepEqual(withEnvAliases({ PUERTO: '4800', DATOS: '/d', NO_ABRIR: '1', PORT: undefined }), { PUERTO: '4800', DATOS: '/d', NO_ABRIR: '1', PORT: '4800', DATA_DIR: '/d', NO_OPEN: '1' });
  assert.equal(withEnvAliases({ PORT: '1', PUERTO: '2' }).PORT, '1', 'el nombre nuevo manda');
  assert.deepEqual(normalizeArgs(['--simulado', '--ya', '--sobre', 'x', '--real']), ['--simulated', '--now', '--onto', 'x', '--real']);
  assert.equal(COMMAND_ALIASES.reiniciar, 'restart');
  assert.equal(COMMAND_ALIASES.detener, 'stop');
  assert.deepEqual(fromLegacy({ tareas: [{ estado: 'en_curso' }] }), { tasks: [{ status: 'in_progress' }] });
});
