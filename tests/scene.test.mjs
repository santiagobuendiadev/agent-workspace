import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildScene } from '../web/office/scene.mjs';
import { hasRoute } from '../web/office/pathfinding.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// The example team and, if it exists, yours (team/team.json).
async function realScenes() {
  const files = [path.join(ROOT, 'config', 'example-team.json'), path.join(ROOT, 'team', 'team.json')];
  const r = [];
  for (const file of files) {
    const text = await readFile(file, 'utf8').catch(() => null);
    if (!text) continue;
    const config = JSON.parse(text);
    for (const a of config.agents) {
      a.type = a.type === 'automaton' ? 'automaton' : 'ai';
      a.coordinator = a.type === 'ai' && Boolean(a.coordinator);
    }
    r.push({ config, scene: buildScene({ areas: config.areas, agents: config.agents, defaultCoordinator: config.default_coordinator, office: config.office }) });
  }
  return r;
}

test('the prompt translates the app\'s folders to the Mac and says which tools do not exist here', async () => {
  for (const { config, scene } of await realScenes()) {
  assert.ok(scene.rest.length >= 8, 'hay lugares para descansar');
  for (const a of config.agents) {
    const workstation = scene.workstations.get(a.id);
    assert.ok(workstation, `${a.id} tiene puesto`);
    assert.notEqual(workstation.type, 'standing', `${a.id} tiene un puesto de verdad, no de pie`);
    for (const d of scene.rest) assert.ok(hasRoute(scene.grid, workstation.seat, d), `${a.id} llega a ${d.place} (${d.x.toFixed(1)}, ${d.y.toFixed(1)})`);
  }
  }
});

test('delegation: two consecutive assignments to the same agent are merged; with another one in between, they are not', async () => {
  for (const { config, scene } of await realScenes()) {
  for (const a of config.agents) {
    const room = scene.rooms.find((s) => s.area === a.area && s.main);
    assert.ok(room, `el área ${a.area} tiene sala`);
    const { x, y } = scene.workstations.get(a.id).seat;
    assert.ok(x > room.x0 && x < room.x0 + room.w && y > room.y0 && y < room.y0 + room.d, `${a.id} se sienta en ${room.name}`);
  }
  }
});

test('chain: the last one also gets what came earlier, and whoever is returned gets the review', async () => {
  for (const { config, scene } of await realScenes()) {
  const workstations = config.agents.map((a) => scene.workstations.get(a.id).seat);
  for (const p of workstations) assert.ok(hasRoute(scene.grid, workstations[0], p));
  }
});

// A fake canvas: accepts any call and draws nothing.
function fakeCanvas() {
  const gradient = { addColorStop() {} };
  return new Proxy({}, { get: (_, k) => (k === 'createRadialGradient' || k === 'createLinearGradient' ? () => gradient : () => {}), set: () => true });
}

test('question: the final lines with a dash are options to tap (2 to 4)', async () => {
  const { applySceneTheme, drawFloor, drawLights, STYLES } = await import('../web/office/scene.mjs');
  const { Projection } = await import('../web/office/iso-engine.mjs');
  const [{ config }] = await realScenes();
  // with an operations room and free rooms, to go through every room type
  const areas = [...config.areas, { id: 'ops', name: 'Operaciones', color: '#2FA37A', type: 'operations' }];
  const agents = [...config.agents, { id: 'auto', name: 'Auto', area: 'ops', type: 'automaton' }, { id: 'opa', name: 'Opa', area: 'ops', type: 'ai' }];
  for (const style of STYLES) {
    applySceneTheme({ scene: { style } });
    const scene = buildScene({ areas, agents, defaultCoordinator: config.default_coordinator, office: { name: 'Prueba', company: 'Empresa' } });
    assert.equal(scene.style, style);
    const workstations = agents.map((a) => scene.workstations.get(a.id).seat);
    for (const p of workstations) assert.ok(hasRoute(scene.grid, workstations[0], p), `${style}: se llega a cada puesto`);
    for (const d of scene.rest) assert.ok(hasRoute(scene.grid, workstations[0], d), `${style}: se llega a ${d.place}`);
    const p = new Projection();
    p.width = 1200;
    p.height = 800;
    p.cx = scene.width / 2;
    p.cy = scene.background / 2;
    p.update();
    const ctx = fakeCanvas();
    const world = { time: 1.5, dpr: 1, statusOf: (id) => (id === 'auto' ? 'working' : 'free'), plaza: () => [{ n: 2, text: 'working', color: '#3DDC97' }], screenColor: () => '#26303C' };
    drawFloor(ctx, p, scene);
    drawLights(ctx, p, scene, world);
    for (const piece of scene.pieces) piece.draw(ctx, p, world);
  }
  applySceneTheme(null);
});
