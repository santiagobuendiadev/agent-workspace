// Phase 1: engine, theme and team kept apart.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig, findTeamFile } from '../server/config.mjs';
import { buildSystem } from '../server/prompts.mjs';
import { loadTheme, availableThemes, validateTheme } from '../server/themes.mjs';
import { COLORS, TEXTS, applySceneTheme, buildScene } from '../web/office/scene.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const THEMES = path.join(ROOT, 'themes');

async function testThemes(extra) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-temas-'));
  await mkdir(path.join(dir, 'office'), { recursive: true });
  await writeFile(path.join(dir, 'office', 'theme.json'), await readFile(path.join(THEMES, 'office', 'theme.json')));
  for (const [id, t] of Object.entries(extra)) {
    await mkdir(path.join(dir, id), { recursive: true });
    await writeFile(path.join(dir, id, 'theme.json'), JSON.stringify(t));
  }
  return dir;
}

test('base theme: «office» is valid and has every color the scene uses', async () => {
  const base = await loadTheme(THEMES);
  assert.deepEqual(validateTheme(base), []);
  for (const k of Object.keys(COLORS)) assert.ok(k in base.palette, `falta palette.${k}`);
  for (const k of Object.keys(TEXTS)) assert.ok(k in base.texts, `falta texts.${k}`);
  assert.ok((await availableThemes(THEMES)).includes('office'));
});

test('theme: a new one gives only what changes; the rest comes from «office»', async () => {
  const dir = await testThemes({ station: { id: 'station', name: 'Estación', texts: { plaza: 'Anillo central' }, palette: { wood: '#334455' } } });
  const t = await loadTheme(dir, 'station');
  assert.equal(t.texts.plaza, 'Anillo central');
  assert.equal(t.texts.reception, 'Recepción');
  assert.equal(t.palette.wood, '#334455');
  assert.equal(t.name, 'Estación');
});

test('theme: errors say what to fix and never touch permissions', async () => {
  const dir = await testThemes({
    broken: { id: 'broken', name: 'Roto', palette: { wood: 'red', invented: '#000000' }, characters: { hairstyles: ['crest'] }, tools: ['Bash'] },
  });
  await assert.rejects(loadTheme(dir, 'broken'), (e) => /palette\.wood/.test(e.message) && /palette\.invented/.test(e.message) && /hairstyles/.test(e.message) && /tools: clave desconocida/.test(e.message));
  await assert.rejects(loadTheme(dir, 'missing'), /No existe el tema «missing»\. Temas instalados: broken, office/);
});

test('scene: the theme changes the room names and the palette, and one can go back to the base', () => {
  const areas = [{ id: 'd', name: 'Dirección', color: '#5B6CFF', type: 'leadership' }, { id: 'e', name: 'Equipo', color: '#E8613C', type: 'department' }];
  const agents = [{ id: 'j', name: 'Ana', area: 'd', type: 'ai', coordinator: true }, { id: 'b', name: 'Bruno', area: 'e', type: 'ai' }];
  applySceneTheme({ texts: { plaza: 'Patio', office_of: 'Despacho de {name}' }, palette: { wood: '#112233' } });
  const rooms = buildScene({ areas, agents, defaultCoordinator: 'j' }).rooms.map((s) => s.name);
  assert.ok(rooms.includes('Patio'));
  assert.equal(COLORS.wood, '#112233');
  applySceneTheme(null);
  assert.equal(TEXTS.plaza, 'Plaza');
  assert.notEqual(COLORS.wood, '#112233');
});

test('team: team/team.json is used if it exists; otherwise, the example one', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aw-equipo-'));
  await mkdir(path.join(root, 'config'), { recursive: true });
  await writeFile(path.join(root, 'config', 'example-team.json'), '{}');
  assert.equal((await findTeamFile(root)).source, 'example');
  await mkdir(path.join(root, 'team'), { recursive: true });
  await writeFile(path.join(root, 'team', 'team.json'), '{}');
  assert.equal((await findTeamFile(root)).path, path.join(root, 'team', 'team.json'));
  assert.equal((await findTeamFile(root, { CONFIG: '/x/y.json' })).path, '/x/y.json');
});

test('example team: loads, uses the office theme and the agents talk to «quien usa la oficina»', async () => {
  const config = await loadConfig(path.join(ROOT, 'config', 'example-team.json'), { projectRoot: ROOT });
  assert.equal(config.office.theme, 'office');
  assert.equal(config.office.examples.length, 3);
  assert.ok(config.agents.every((a) => !(a.tools ?? []).some((h) => /^Bash\((python|node|git -C)/.test(h))), 'sin Bash amplio');
  const agent = config.agents.find((a) => a.id === 'writing');
  const system = buildSystem({ config, agent, task: { type: 'request' }, agentsById: new Map() });
  assert.match(system, /en el computador de quien usa la oficina/);
  const withPerson = buildSystem({ config: { ...config, office: { ...config.office, person: 'Lucía' } }, agent, task: { type: 'request' }, agentsById: new Map() });
  assert.match(withPerson, /en el computador de Lucía/);
});

test('team: a manual with a relative path is looked for next to the team file', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-manual-rel-'));
  const raw = JSON.parse(await readFile(path.join(ROOT, 'config', 'example-team.json'), 'utf8'));
  raw.agents[1].definition = 'manuals/bruno.md';
  raw.allowed_roots = [dir];
  await writeFile(path.join(dir, 'team.json'), JSON.stringify(raw));
  const config = await loadConfig(path.join(dir, 'team.json'), { projectRoot: dir });
  assert.equal(config.agents[1].definition, path.join(dir, 'manuals', 'bruno.md'));
});

test('the four themes: valid, with their central piece, their rooms and the whole vocabulary', async () => {
  const ids = await availableThemes(THEMES);
  assert.deepEqual(ids, ['academy', 'headquarters', 'office', 'station']);
  const base = await loadTheme(THEMES);
  const centers = new Set();
  const styles = new Set();
  for (const id of ids) {
    const t = await loadTheme(THEMES, id);
    assert.deepEqual(Object.keys(t.vocabulary).sort(), Object.keys(base.vocabulary).sort(), `${id}: vocabulario completo`);
    assert.ok(t.texts.office_of.includes('{name}'));
    centers.add(t.scene.center);
    styles.add(t.scene.style);
    if (id !== 'office') {
      const raw = JSON.parse(await readFile(path.join(THEMES, id, 'theme.json'), 'utf8'));
      assert.equal(Object.keys(raw.palette).length, Object.keys(base.palette).length, `${id}: define toda la paleta`);
      assert.doesNotMatch(JSON.stringify(raw), /marvel|avenger|hogwarts|potter|star ?wars|jedi|sith|stark|wakanda/i, `${id}: sin franquicias`);
    }
  }
  assert.equal(centers.size, 4, 'cada tema tiene su propia pieza central');
  assert.equal(styles.size, 4, 'cada tema tiene su propia escenografía');
});

test('scene.style: only the styles the scene knows how to draw', async () => {
  const base = await loadTheme(THEMES);
  assert.deepEqual(validateTheme({ id: 'x', name: 'X', scene: { style: 'academy', center: 'tree' } }, { base }), []);
  assert.match(validateTheme({ id: 'x', name: 'X', scene: { style: 'castle' } }, { base }).join(), /scene\.style: solo office, headquarters, academy, station/);
  assert.match(validateTheme({ id: 'x', name: 'X', scene: { ground: 'lava' } }, { base }).join(), /scene\.ground: clave desconocida/);
});

test('scene: each central piece is built and leaves the path free to every workstation', async () => {
  const { hasRoute } = await import('../web/office/pathfinding.mjs');
  const areas = [{ id: 'd', name: 'Dirección', color: '#5B6CFF', type: 'leadership' }, { id: 'e', name: 'Equipo', color: '#E8613C', type: 'department' }];
  const agents = [{ id: 'j', name: 'Ana', area: 'd', type: 'ai', coordinator: true }, { id: 'b', name: 'Bruno', area: 'e', type: 'ai' }];
  for (const id of ['office', 'headquarters', 'academy', 'station']) {
    applySceneTheme(await loadTheme(THEMES, id));
    const scene = buildScene({ areas, agents, defaultCoordinator: 'j' });
    const a = scene.workstations.get('j').seat;
    const b = scene.workstations.get('b').seat;
    assert.ok(hasRoute(scene.grid, a, b), `${id}: se puede caminar`);
    for (const d of scene.rest) assert.ok(hasRoute(scene.grid, a, d), `${id}: llega a ${d.place}`);
  }
  applySceneTheme(null);
});
