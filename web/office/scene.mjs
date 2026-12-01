// The office floor plan: a single building with a plaza in the middle.
//
//   ┌───────────┬───────────┬───────────┐
//   │ free /    │ General   │ free /    │   top row
//   │ operations│ direction │ meetings  │
//   ├───────────┼───────────┼───────────┤
//   │ dept 1    │   PLAZA   │ dept 2    │   middle row
//   ├───────────┼───────────┼───────────┤
//   │ dept 3    │ Reception │ dept 4    │   bottom row (entrance)
//   └───────────┴───────────┴───────────┘
//
// Each room takes 15 × 8 tiles and opens towards the plaza. The hallways that
// surround the plaza are part of it. Rooms in the left column are built
// mirrored, so their open area is always on the plaza side.
// Returns pieces to draw, what gets in the way when walking, each agent's
// workstation, the resting places and the lights that turn on at night.
//
// The floor plan is the same in every theme; what changes with the theme's
// style (scene.style) is how each thing looks: walls, floors, furniture, the
// decoration of each room and what surrounds the building.
import { box, slab, merge, tone, ambience } from './iso-engine.mjs';
import { findPath, buildGrid } from './pathfinding.mjs';

const BW = 15;
const BD = 8;
const HALLWAY = 2;
const MARGIN = 1.5;
const THICKNESS = 0.14;
const WALL_HEIGHT = 0.62;
const GLASS_HEIGHT = 1.3;

export const COLORS = {
  sideBase: '#9AA6B4',
  hallway: '#E9EDF1',
  wall: '#F7F8FA',
  glass: '#BFD9EC',
  frame: '#6F8195',
  wood: '#D9C3A0',
  darkWood: '#9A774F',
  woodFloor: '#E7D8BF',
  deck: '#DCC7A4',
  frontDesk: '#EEF1F4',
  metal: '#7D8896',
  chair: '#3F4958',
  offScreen: '#26303C',
  plant: '#4F9D69',
  clearPlant: '#6DB784',
  pot: '#C8B8A6',
  concrete: '#C9CFD6',
  shelf: '#E3D6C2',
  sofa: '#56657F',
  warmSofa: '#B97A57',
  white: '#F7F8FA',
  rack: '#323B49',
  technicalFloor: '#D3DAE2',
  stoneFloor: '#E6E8EB',
  grayRug: '#C9CED8',
  warmLight: '#FFD49A',
  coldLight: '#8FB5FF',
  meetingChair: '#5B6CFF',
};

// Room names; the theme changes them (applySceneTheme).
export const TEXTS = {
  reception: 'Recepción',
  plaza: 'Plaza',
  meetings: 'Sala de reuniones',
  servers: 'Sala de servidores',
  office: 'Oficina',
  office_of: 'Oficina de {name}',
};
// What changes the shape of the scene depending on the theme: the piece in the middle of
// the plaza and the style of everything else.
export const CENTERS = ['tree', 'flag', 'crystal', 'hologram'];
export const STYLES = ['office', 'headquarters', 'academy', 'station'];
export const SCENE = { center: 'tree', style: 'office' };
const COLORS_BASE = { ...COLORS };
const TEXTS_BASE = { ...TEXTS };
const SCENE_BASE = { ...SCENE };

/** Applies a theme's palette, texts and scene (whatever it does not bring stays as in «office»). */
export function applySceneTheme(theme) {
  Object.assign(COLORS, COLORS_BASE, theme?.palette ?? {});
  Object.assign(TEXTS, TEXTS_BASE, theme?.texts ?? {});
  Object.assign(SCENE, SCENE_BASE, theme?.scene ?? {});
  if (!CENTERS.includes(SCENE.center)) SCENE.center = SCENE_BASE.center;
  if (!STYLES.includes(SCENE.style)) SCENE.style = SCENE_BASE.style;
}

// Each style's own colors that do not come in the palette.
const EXTRA = {
  yellow: '#E2B42B',
  black: '#2A2D33',
  olive: '#5E6A48',
  darkOlive: '#454E36',
  cork: '#B89868',
  manila: '#C9A85C',
  asphalt: '#5B6068',
  books: ['#7A2E3B', '#2E4A7A', '#4F6B2E', '#8B6A2E', '#4A2E6E', '#2E5E5A'],
  parchment: '#E8DCC0',
  ink: '#3A2A1A',
  iron: '#3A3532',
  fire: '#FF8A3D',
  grass: '#86A35E',
  space: '#0A1024',
  solar: '#1E3A6E',
};

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

// A piece of a stretch of wall: `since` and `long` along the wall and
// `ext` extra on each side of the thickness.
function part(r, horizontal, since, long, ext = 0) {
  return horizontal ? { x: r.x + since, y: r.y - ext, w: long, d: r.d + ext * 2 } : { x: r.x - ext, y: r.y + since, w: r.w + ext * 2, d: long };
}

// ----------------------------------------------------------------- walls by style

function wallBoxes(e, r, horizontal, k, type) {
  const est = SCENE.style;
  const c = COLORS;
  const L = horizontal ? r.w : r.d;
  const all = (ext, z, h, extra) => ({ ...part(r, horizontal, 0, L, ext), z, h, ...extra });
  const start = horizontal ? { x: r.x + 0.08, y: r.y + r.d / 2 } : { x: r.x + r.w / 2, y: r.y + 0.08 };

  if (type === 'railing') {
    if (est === 'academy') {
      const boxes = [all(0, 0, 0.42, { color: c.concrete, edge: 0.75 }), all(0.03, 0.42, 0.06, { color: merge(c.concrete, '#000000', 0.18), edge: 0.7 })];
      if (k % 5 === 0) {
        boxes.push({ ...part(r, horizontal, 0.02, 0.12, 0), z: 0.48, h: 0.55, color: EXTRA.iron, edge: 0 }, { ...part(r, horizontal, -0.03, 0.22, 0.05), z: 1.03, h: 0.2, color: c.warmLight, edge: 0.5, emits: true });
        e.lights.push({ ...start, radius: 1.6, color: c.warmLight, always: 0.7 });
      }
      return boxes;
    }
    if (est === 'station') {
      return [
        all(0, 0, 0.16, { color: c.metal, edge: 0.75 }),
        all(0.01, 0.16, 0.03, { color: c.coldLight, edge: 0, emits: true }),
        ...(k % 2 === 0 ? [{ ...part(r, horizontal, 0, 0.08, 0), z: 0.19, h: 0.42, color: c.metal, edge: 0 }] : []),
        all(0, 0.61, 0.04, { color: c.coldLight, edge: 0, emits: true }),
      ];
    }
    if (est === 'headquarters') {
      const boxes = [
        all(0.04, 0, 0.12, { color: c.concrete, edge: 0.75 }),
        all(0, 0.12, 0.2, { color: c.concrete, edge: 0.75 }),
        { ...part(r, horizontal, 0, L / 2, 0.005), z: 0.32, h: 0.1, color: EXTRA.yellow, edge: 0 },
        { ...part(r, horizontal, L / 2, L / 2, 0.005), z: 0.32, h: 0.1, color: EXTRA.black, edge: 0 },
      ];
      if (k % 8 === 0) {
        boxes.push({ ...part(r, horizontal, 0.02, 0.1, 0), z: 0.42, h: 1.3, color: c.metal, edge: 0 }, { ...part(r, horizontal, -0.1, 0.32, 0.12), z: 1.72, h: 0.16, color: '#2A2F36', edge: 0.6 }, { ...part(r, horizontal, -0.06, 0.24, 0.08), z: 1.88, h: 0.02, color: c.warmLight, edge: 0, emits: true });
        e.lights.push({ ...start, radius: 2.2, color: c.warmLight, always: 0.6 });
      }
      return boxes;
    }
    return [
      { ...r, z: 0, h: 0.22, color: c.concrete, edge: 0.75 },
      { ...r, z: 0.22, h: 0.04, color: '#8FB5FF', edge: 0, emits: true },
    ];
  }

  if (type === 'glass') {
    if (est === 'academy') {
      // cloister: stone parapet, columns and a wooden beam
      return [
        all(0, 0, 0.36, { color: c.concrete, edge: 0.75 }),
        all(0.03, 0.36, 0.05, { color: merge(c.concrete, '#000000', 0.15), edge: 0.7 }),
        ...(k % 2 === 0 ? [{ ...part(r, horizontal, 0, 0.22, 0.05), z: 0, h: GLASS_HEIGHT - 0.14, color: c.wall, edge: 0.75 }] : []),
        all(0.01, GLASS_HEIGHT - 0.14, 0.14, { color: c.frame, edge: 0.7 }),
      ];
    }
    if (est === 'station') {
      // energy partition: lit rails and an almost transparent field
      return [
        all(0, 0, 0.08, { color: c.metal, edge: 0.7 }),
        all(0.01, 0.08, 0.03, { color: c.coldLight, edge: 0, emits: true }),
        all(0, 0.11, GLASS_HEIGHT - 0.2, { color: c.coldLight, alpha: 0.16, edge: 0.9 }),
        ...(k % 2 === 0 ? [{ ...part(r, horizontal, 0, 0.1, 0.03), z: 0, h: GLASS_HEIGHT, color: c.white, edge: 0.7 }] : []),
        all(0.01, GLASS_HEIGHT - 0.09, 0.03, { color: c.coldLight, edge: 0, emits: true }),
        all(0, GLASS_HEIGHT - 0.06, 0.06, { color: c.metal, edge: 0 }),
      ];
    }
    if (est === 'headquarters') {
      // steel fence
      return [
        all(0, 0, 0.1, { color: c.concrete, edge: 0.75 }),
        all(0, 0.1, GLASS_HEIGHT - 0.16, { color: c.frame, alpha: 0.2, edge: 0.6 }),
        ...(k % 2 === 0 ? [{ ...part(r, horizontal, 0, 0.1, 0.02), z: 0, h: GLASS_HEIGHT, color: c.metal, edge: 0.7 }] : []),
        all(0.01, 0.62, 0.04, { color: c.metal, edge: 0 }),
        all(0.01, GLASS_HEIGHT - 0.06, 0.06, { color: c.metal, edge: 0 }),
      ];
    }
    return [
      { ...r, z: 0, h: 0.1, color: c.frame, edge: 0.7 },
      { ...r, z: 0.1, h: GLASS_HEIGHT - 0.16, color: c.glass, alpha: 0.3, edge: 0.8 },
      { ...r, z: GLASS_HEIGHT - 0.06, h: 0.06, color: c.frame, edge: 0 },
    ];
  }

  // solid wall
  if (est === 'academy') {
    // stone with a plinth, cornice, stained glass and buttresses
    return [
      all(0, 0, 0.2, { color: merge(c.wall, '#000000', 0.22), edge: 0.75 }),
      all(0, 0.2, 0.72, { color: c.wall, edge: 0.8 }),
      ...(k % 2 === 0 && L > 0.6 ? [{ ...part(r, horizontal, L / 2 - 0.17, 0.34, 0.015), z: 0.36, h: 0.44, color: c.glass, edge: 0.6, emits: true }] : []),
      ...(k % 3 === 0 ? [{ ...part(r, horizontal, 0, 0.24, 0.06), z: 0, h: 1.04, color: c.concrete, edge: 0.75 }] : []),
      all(0.03, 0.92, 0.08, { color: c.concrete, edge: 0.75 }),
    ];
  }
  if (est === 'station') {
    // white hull with a strip of light and round portholes
    return [
      all(0, 0, 0.12, { color: c.frame, edge: 0.7 }),
      all(0.005, 0.12, 0.03, { color: c.coldLight, edge: 0, emits: true }),
      all(0, 0.15, 0.8, { color: c.wall, edge: 0.85 }),
      ...(k % 2 === 1 && L > 0.6
        ? [
            { ...part(r, horizontal, L / 2 - 0.23, 0.46, 0.008), z: 0.36, h: 0.42, color: c.metal, edge: 0.6 },
            { ...part(r, horizontal, L / 2 - 0.17, 0.34, 0.015), z: 0.41, h: 0.32, color: '#0E1734', edge: 0.5, emits: true },
          ]
        : []),
      all(0, 0.95, 0.05, { color: c.metal, edge: 0.7 }),
    ];
  }
  if (est === 'headquarters') {
    // reinforced concrete with a hazard stripe and steel columns
    const boxes = [all(0, 0, 0.85, { color: c.wall, edge: 0.8 })];
    for (let i = 0; i < 4; i++) boxes.push({ ...part(r, horizontal, (L * i) / 4, L / 4, 0.008), z: 0.1, h: 0.12, color: i % 2 ? EXTRA.black : EXTRA.yellow, edge: 0 });
    if (k % 4 === 0) boxes.push({ ...part(r, horizontal, 0, 0.22, 0.05), z: 0, h: 0.95, color: c.frame, edge: 0.7 });
    boxes.push(all(0.02, 0.85, 0.06, { color: c.metal, edge: 0.7 }));
    return boxes;
  }
  return [{ ...r, z: 0, h: WALL_HEIGHT, color: c.wall, edge: 0.82 }];
}

// ----------------------------------------------------------------- builder

function createBuilder() {
  const e = { pieces: [], blocks: [], rooms: [], rugs: [], strips: [], lights: [], workstations: new Map(), rest: [] };

  /** One or several boxes drawn together and sorted by (cx, cy). */
  e.group = (cx, cy, boxes, { blocks = null, skew = 0 } = {}) => {
    e.pieces.push({ x: cx, y: cy, skew, draw: (c, p) => boxes.forEach((k) => box(c, p, k)) });
    if (blocks) e.blocks.push(blocks);
  };
  e.furniture = (k, { blocks = true, skew = 0 } = {}) => e.group(k.x + k.w / 2, k.y + k.d / 2, [k], { blocks: blocks ? { x: k.x, y: k.y, w: k.w, d: k.d } : null, skew });

  /** Straight wall (horizontal or vertical) with door gaps [[a, b], …]. */
  e.wall = (x1, y1, x2, y2, type = 'wall', doors = []) => {
    const horizontal = y1 === y2;
    const since = horizontal ? Math.min(x1, x2) : Math.min(y1, y2);
    const until = horizontal ? Math.max(x1, x2) : Math.max(y1, y2);
    const cuts = [[since, until]];
    for (const [a, b] of doors) {
      for (let k = cuts.length - 1; k >= 0; k--) {
        const [c0, c1] = cuts[k];
        if (b <= c0 || a >= c1) continue;
        cuts.splice(k, 1, ...[[c0, a], [b, c1]].filter(([u, v]) => v - u > 0.02));
      }
    }
    for (const [c0, c1] of cuts) {
      for (let s = c0; s < c1 - 0.001; s += 1) {
        const t = Math.min(c1, s + 1);
        const r = horizontal ? { x: s, y: y1 - THICKNESS / 2, w: t - s, d: THICKNESS } : { x: x1 - THICKNESS / 2, y: s, w: THICKNESS, d: t - s };
        e.group(r.x + r.w / 2, r.y + r.d / 2, wallBoxes(e, r, horizontal, Math.floor(s), type), { blocks: r });
      }
    }
  };

  e.plant = (x, y, high = false) => {
    const est = SCENE.style;
    const h = hash(`${x},${y}`);
    const height = high ? 1.25 : 0.7 + (h % 4) / 10;
    const blocks = { x, y, w: 0.5, d: 0.5 };
    const c = COLORS;
    if (est === 'academy' && h % 3 === 0) {
      // iron candelabrum
      e.group(x + 0.25, y + 0.25, [
        { x: x + 0.1, y: y + 0.1, z: 0, w: 0.3, d: 0.3, h: 0.06, color: EXTRA.iron, edge: 0 },
        { x: x + 0.21, y: y + 0.21, z: 0.06, w: 0.08, d: 0.08, h: 1.2, color: EXTRA.iron, edge: 0 },
        { x: x + 0.02, y: y + 0.22, z: 1.22, w: 0.46, d: 0.06, h: 0.04, color: EXTRA.iron, edge: 0 },
        ...[0.03, 0.22, 0.41].flatMap((dx) => [
          { x: x + dx, y: y + 0.22, z: 1.26, w: 0.06, d: 0.06, h: 0.14, color: c.white, edge: 0.7 },
          { x: x + dx + 0.01, y: y + 0.23, z: 1.4, w: 0.04, d: 0.04, h: 0.07, color: EXTRA.fire, edge: 0, emits: true },
        ]),
      ], { blocks });
      e.lights.push({ x: x + 0.25, y: y + 0.25, radius: 1.6, color: c.warmLight, always: 0.75 });
      return;
    }
    if (est === 'academy') {
      // plant in a clay urn
      e.group(x + 0.25, y + 0.25, [
        { x: x + 0.1, y: y + 0.1, z: 0, w: 0.3, d: 0.3, h: 0.12, color: merge(c.pot, '#000000', 0.2) },
        { x, y, z: 0.12, w: 0.5, d: 0.5, h: 0.32, color: c.pot },
        { x: x - 0.06, y: y - 0.06, z: 0.44, w: 0.62, d: 0.62, h: height * 0.6, color: c.plant, edge: 0.75 },
        { x: x + 0.06, y: y + 0.06, z: 0.44 + height * 0.6, w: 0.38, d: 0.38, h: height * 0.35, color: c.clearPlant, edge: 0.75 },
      ], { blocks });
      return;
    }
    if (est === 'station') {
      // hydroponic column with grow light
      e.group(x + 0.25, y + 0.25, [
        { x, y, z: 0, w: 0.5, d: 0.5, h: 0.2, color: c.metal },
        { x: x + 0.01, y: y + 0.01, z: 0.2, w: 0.48, d: 0.48, h: 0.03, color: c.coldLight, edge: 0, emits: true },
        { x: x + 0.1, y: y + 0.1, z: 0.23, w: 0.3, d: 0.3, h: height, color: c.plant, edge: 0.75 },
        { x: x + 0.15, y: y + 0.15, z: 0.23 + height, w: 0.2, d: 0.2, h: 0.14, color: c.clearPlant, edge: 0.75 },
        { x: x + 0.04, y: y + 0.04, z: 0.23, w: 0.42, d: 0.42, h: height + 0.2, color: c.glass, alpha: 0.22, edge: 0.9 },
        { x: x + 0.02, y: y + 0.02, z: 0.43 + height, w: 0.46, d: 0.46, h: 0.07, color: c.white, edge: 0.7 },
      ], { blocks });
      return;
    }
    if (est === 'headquarters') {
      // stacked supply boxes
      const boxSum = (bx, by, z, side, height2) => [
        { x: bx, y: by, z, w: side, d: side, h: height2, color: EXTRA.olive, edge: 0.7 },
        { x: bx + side * 0.2, y: by - 0.005, z, w: 0.04, d: side + 0.01, h: height2, color: EXTRA.darkOlive, edge: 0 },
        { x: bx + side * 0.76, y: by - 0.005, z, w: 0.04, d: side + 0.01, h: height2, color: EXTRA.darkOlive, edge: 0 },
      ];
      e.group(x + 0.25, y + 0.25, [...boxSum(x, y, 0, 0.5, 0.42), ...boxSum(x + 0.08, y + 0.06, 0.42, 0.36, 0.3), ...(high ? boxSum(x + 0.12, y + 0.1, 0.72, 0.28, 0.26) : [])], { blocks });
      return;
    }
    e.group(
      x + 0.25,
      y + 0.25,
      [
        { x, y, z: 0, w: 0.5, d: 0.5, h: 0.4, color: c.pot },
        { x: x + 0.05, y: y + 0.05, z: 0.4, w: 0.4, d: 0.4, h: height, color: c.plant, edge: 0.75 },
        { x: x + 0.12, y: y + 0.12, z: 0.4 + height, w: 0.26, d: 0.26, h: 0.16, color: c.clearPlant, edge: 0.75 },
      ],
      { blocks },
    );
  };

  /** A single chair. `backrest`: the side where the backrest goes. */
  e.chair = (cx, cy, color = COLORS.chair, backrest = 'down', height = 0.42) => {
    const est = SCENE.style;
    const c = COLORS;
    const s = 0.5;
    const r = {
      down: { x: cx - s / 2, y: cy + s / 2 - 0.07, w: s, d: 0.07 },
      up: { x: cx - s / 2, y: cy - s / 2, w: s, d: 0.07 },
      left: { x: cx - s / 2, y: cy - s / 2, w: 0.07, d: s },
      right: { x: cx + s / 2 - 0.07, y: cy - s / 2, w: 0.07, d: s },
    }[backrest];
    const legs = (color2, g) => [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([i, j]) => ({ x: cx + i * 0.19 - g / 2, y: cy + j * 0.19 - g / 2, z: 0, w: g, d: g, h: height - 0.07, color: color2, edge: 0 }));
    if (est === 'academy') {
      e.group(cx, cy, [...legs(c.darkWood, 0.08), { x: cx - s / 2, y: cy - s / 2, z: height - 0.08, w: s, d: s, h: 0.08, color: c.darkWood }, { x: cx - s / 2 + 0.05, y: cy - s / 2 + 0.05, z: height, w: s - 0.1, d: s - 0.1, h: 0.05, color }], { skew: -0.05 });
      if (r) e.group(r.x + r.w / 2, r.y + r.d / 2, [{ ...r, z: height, h: 0.72, color: c.darkWood }, { ...r, z: height + 0.72, h: 0.06, color: c.wood }]);
      return;
    }
    if (est === 'station') {
      e.group(cx, cy, [
        { x: cx - 0.2, y: cy - 0.2, z: 0, w: 0.4, d: 0.4, h: 0.04, color: c.metal, edge: 0 },
        { x: cx - 0.05, y: cy - 0.05, z: 0.04, w: 0.1, d: 0.1, h: height - 0.14, color: c.metal, edge: 0 },
        { x: cx - 0.25, y: cy - 0.25, z: height - 0.12, w: 0.5, d: 0.5, h: 0.02, color: c.coldLight, edge: 0, emits: true },
        { x: cx - 0.28, y: cy - 0.28, z: height - 0.1, w: 0.56, d: 0.56, h: 0.1, color },
      ], { skew: -0.05 });
      if (r) e.group(r.x + r.w / 2, r.y + r.d / 2, [{ ...r, z: height, h: 0.48, color }, { ...r, z: height + 0.48, h: 0.03, color: c.coldLight, edge: 0, emits: true }]);
      return;
    }
    if (est === 'headquarters') {
      e.group(cx, cy, [...legs(c.metal, 0.05), { x: cx - s / 2, y: cy - s / 2, z: height - 0.06, w: s, d: s, h: 0.06, color }], { skew: -0.05 });
      if (r) e.group(r.x + r.w / 2, r.y + r.d / 2, [{ ...r, z: height, h: 0.34, color: c.metal }]);
      return;
    }
    const seat = { x: cx - s / 2, y: cy - s / 2, z: height - 0.07, w: s, d: s, h: 0.07, color };
    const leg = { x: cx - 0.04, y: cy - 0.04, z: 0, w: 0.08, d: 0.08, h: height - 0.07, color: c.metal, edge: 0 };
    e.group(cx, cy, [leg, seat], { skew: -0.05 });
    if (r) e.group(r.x + r.w / 2, r.y + r.d / 2, [{ ...r, z: height, h: 0.45, color }]);
  };

  /** Desk with its screen (or book, or hologram); returns the workstation (seat and screen). */
  e.desk = ({ x, y, w = 1.8, d = 0.9, person = 'down', agent, color, sideMonitor = 'center', top = COLORS.wood, withChair = true }) => {
    const est = SCENE.style;
    const height = 0.72;
    const down = person === 'down';
    const seat = { x: x + w / 2, y: down ? y + d + 0.55 : y - 0.55 };
    const mx = sideMonitor === 'left' ? x + 0.15 : sideMonitor === 'right' ? x + w - 0.85 : x + w / 2 - 0.35;
    const my = down ? y + 0.15 : y + d - 0.25;
    const screen = down ? '+y' : '-y';
    const back = down ? '-y' : '+y';
    // what goes next to the screen (candle, radio)
    const lx = sideMonitor === 'left' ? x + w - 0.42 : x + 0.12;
    const ly = y + d / 2 - 0.1;
    const paper = { x: x + w / 2 - 0.28, y: down ? y + d - 0.38 : y + 0.2 };
    if (est === 'academy') e.lights.push({ x: lx + 0.1, y: ly + 0.1, radius: 1.0, color: COLORS.warmLight, always: 0.45 });
    e.pieces.push({
      x: x + w / 2,
      y: y + d / 2,
      agent,
      draw: (c, p, world) => {
        const C = COLORS;
        const shine = world.screenColor(agent, color);
        const status = world.statusOf(agent);
        const lit = ['working', 'waiting', 'query'].includes(status);
        const legs = (col, g) => {
          for (const [px, py] of [
            [x + 0.06, y + 0.06],
            [x + w - 0.06 - g, y + 0.06],
            [x + 0.06, y + d - 0.06 - g],
            [x + w - 0.06 - g, y + d - 0.06 - g],
          ]) {
            box(c, p, { x: px, y: py, z: 0, w: g, d: g, h: height - 0.06, color: col, edge: 0 });
          }
        };
        let zText = height + 0.46;
        if (est === 'academy') {
          legs(C.darkWood, 0.12);
          box(c, p, { x, y, z: height - 0.08, w, d, h: 0.08, color: top });
          // lectern with an open book that glows while it works
          box(c, p, { x: mx + 0.22, y: my + 0.01, z: height, w: 0.26, d: 0.08, h: 0.1, color: C.darkWood, edge: 0 });
          box(c, p, { x: mx + 0.04, y: my, z: height + 0.1, w: 0.62, d: 0.07, h: 0.3, color: C.darkWood, faces: { [screen]: lit ? shine : EXTRA.parchment, [back]: C.darkWood, emits: lit ? [screen] : [] } });
          // candle
          box(c, p, { x: lx, y: ly, z: height, w: 0.2, d: 0.2, h: 0.03, color: EXTRA.iron, edge: 0 });
          box(c, p, { x: lx + 0.07, y: ly + 0.07, z: height + 0.03, w: 0.06, d: 0.06, h: 0.16, color: C.white, edge: 0.7 });
          box(c, p, { x: lx + 0.08, y: ly + 0.08, z: height + 0.19, w: 0.04, d: 0.04, h: 0.05 + 0.015 * Math.sin(world.time * 9 + x), color: EXTRA.fire, edge: 0, emits: true });
          // parchment and quill
          box(c, p, { ...paper, z: height, w: 0.56, d: 0.2, h: 0.012, color: EXTRA.parchment, edge: 0.7 });
          box(c, p, { x: paper.x + 0.44, y: paper.y + 0.02, z: height + 0.012, w: 0.03, d: 0.16, h: 0.02, color: EXTRA.ink, edge: 0 });
          zText = height + 0.34;
        } else if (est === 'station') {
          box(c, p, { x: x + w / 2 - 0.4, y: y + d / 2 - 0.3, z: 0, w: 0.8, d: 0.6, h: 0.04, color: C.metal, edge: 0 });
          box(c, p, { x: x + w / 2 - 0.15, y: y + d / 2 - 0.15, z: 0.04, w: 0.3, d: 0.3, h: height - 0.1, color: C.metal, edge: 0 });
          box(c, p, { x, y, z: height - 0.06, w, d, h: 0.06, color: merge(top, C.white, 0.6) });
          box(c, p, { x, y: down ? y + d - 0.03 : y, z: height - 0.05, w, d: 0.035, h: 0.03, color: C.coldLight, edge: 0, emits: true });
          // emitter and holographic screen
          box(c, p, { x: mx + 0.05, y: my, z: height, w: 0.6, d: 0.08, h: 0.03, color: C.metal, edge: 0 });
          box(c, p, { x: mx, y: my + 0.025, z: height + 0.08, w: 0.7, d: 0.03, h: 0.4, color: lit ? shine : C.coldLight, alpha: lit ? 0.72 : 0.2, edge: 0.9, emits: true });
          box(c, p, { ...paper, z: height, w: 0.56, d: 0.18, h: 0.01, color: C.coldLight, alpha: 0.5, edge: 0, emits: true });
          zText = height + 0.42;
        } else if (est === 'headquarters') {
          box(c, p, { x, y, z: 0, w: 0.06, d, h: height - 0.06, color: C.darkWood, edge: 0.7 });
          box(c, p, { x: x + w - 0.06, y, z: 0, w: 0.06, d, h: height - 0.06, color: C.darkWood, edge: 0.7 });
          box(c, p, { x: x + 0.06, y: down ? y + 0.02 : y + d - 0.06, z: 0.25, w: w - 0.12, d: 0.04, h: height - 0.31, color: C.darkWood, edge: 0.7 });
          box(c, p, { x, y, z: height - 0.06, w, d, h: 0.06, color: top });
          // rugged monitor
          box(c, p, { x: mx + 0.28, y: my + 0.02, z: height, w: 0.14, d: 0.1, h: 0.12, color: '#23272E', edge: 0 });
          box(c, p, { x: mx - 0.03, y: my, z: height + 0.1, w: 0.76, d: 0.1, h: 0.46, color: '#2A2F36' });
          box(c, p, { x: mx + 0.03, y: down ? my + 0.1 : my - 0.006, z: height + 0.15, w: 0.64, d: 0.006, h: 0.36, color: shine, edge: 0, emits: lit });
          // field radio and folder
          box(c, p, { x: lx, y: ly, z: height, w: 0.3, d: 0.2, h: 0.16, color: EXTRA.olive });
          box(c, p, { x: lx + 0.04, y: ly - 0.005, z: height + 0.1, w: 0.05, d: 0.21, h: 0.03, color: lit ? '#5BE38A' : EXTRA.yellow, edge: 0, emits: true });
          box(c, p, { ...paper, z: height, w: 0.5, d: 0.22, h: 0.02, color: EXTRA.manila, edge: 0.7 });
          zText = height + 0.5;
        } else {
          legs(C.metal, 0.08);
          box(c, p, { x, y, z: height - 0.06, w, d, h: 0.06, color: top });
          box(c, p, { x: mx + 0.3, y: my + 0.02, z: height, w: 0.1, d: 0.08, h: 0.12, color: C.metal, edge: 0 });
          box(c, p, { x: mx, y: my, z: height + 0.12, w: 0.7, d: 0.08, h: 0.42, color: '#3B4452', faces: { [screen]: shine, [back]: '#3B4452', emits: lit ? [screen] : [] } });
        }
        if (status === 'working') {
          c.strokeStyle = tone(shine, 1.55, 0.85);
          c.lineWidth = Math.max(0.6, 1.1 * p.zoom);
          const yy = down ? my + (est === 'headquarters' ? 0.11 : 0.09) : my - 0.01;
          for (let k = 0; k < 3; k++) {
            const long = 0.16 + 0.32 * ((Math.sin((world.time + k) * 2.3 + (hash(agent) % 7)) + 1) / 2);
            const zz = zText - k * 0.1;
            const [a1, b1] = p.a(mx + 0.1, yy, zz);
            const [a2, b2] = p.a(mx + 0.1 + long, yy, zz);
            c.beginPath();
            c.moveTo(a1, b1);
            c.lineTo(a2, b2);
            c.stroke();
          }
        }
        if (est === 'office') box(c, p, { ...paper, z: height, w: 0.56, d: 0.18, h: 0.03, color: '#E7EBF0', edge: 0.7 });
        if (est === 'headquarters') box(c, p, { x: paper.x + 0.06, y: down ? paper.y - 0.24 : paper.y + 0.24, z: height, w: 0.44, d: 0.16, h: 0.03, color: '#3A3F47', edge: 0.7 });
      },
    });
    e.blocks.push({ x, y, w, d });
    if (withChair) e.chair(seat.x, seat.y, COLORS.chair, down ? 'down' : 'up');
    const monitor = { x: mx + 0.35, y: my, z: height + 0.35 };
    if (agent) e.lights.push({ x: monitor.x, y: down ? my + 0.9 : my - 0.6, radius: 1.5, color, agent });
    return { seat, monitor, looks: down ? [0, -1] : [0, 1] };
  };

  /** Sofa with a backrest on one side; returns the points to sit on. */
  e.sofa = ({ x, y, w, d, backrest = 'up', color = COLORS.sofa }) => {
    const est = SCENE.style;
    const C = COLORS;
    const g = 0.26;
    const r = {
      up: { x, y, w, d: g },
      down: { x, y: y + d - g, w, d: g },
      left: { x, y, w: g, d },
      right: { x: x + w - g, y, w: g, d },
    }[backrest];
    const horizontal = backrest === 'up' || backrest === 'down';
    const backrestSkew = backrest === 'up' || backrest === 'left' ? -0.2 : 0.3;
    const blocks = { x, y, w, d };
    if (est === 'academy') {
      const arms = horizontal
        ? [{ x, y, w: 0.16, d, z: 0, h: 0.62, color: C.darkWood }, { x: x + w - 0.16, y, w: 0.16, d, z: 0, h: 0.62, color: C.darkWood }]
        : [{ x, y, w, d: 0.16, z: 0, h: 0.62, color: C.darkWood }, { x, y: y + d - 0.16, w, d: 0.16, z: 0, h: 0.62, color: C.darkWood }];
      e.group(x + w / 2, y + d / 2, [{ x, y, z: 0, w, d, h: 0.42, color }, ...arms], { blocks, skew: -0.1 });
      e.group(r.x + r.w / 2, r.y + r.d / 2, [{ ...r, z: 0.42, h: 0.5, color }, { ...r, z: 0.92, h: 0.07, color: C.darkWood }], { skew: backrestSkew });
    } else if (est === 'station') {
      e.group(x + w / 2, y + d / 2, [
        { x: x + 0.06, y: y + 0.06, z: 0, w: w - 0.12, d: d - 0.12, h: 0.12, color: C.metal },
        { x: x + 0.04, y: y + 0.04, z: 0.12, w: w - 0.08, d: d - 0.08, h: 0.02, color: C.coldLight, edge: 0, emits: true },
        { x, y, z: 0.14, w, d, h: 0.28, color },
      ], { blocks, skew: -0.1 });
      e.group(r.x + r.w / 2, r.y + r.d / 2, [{ ...r, z: 0.42, h: 0.34, color }], { skew: backrestSkew });
    } else if (est === 'headquarters') {
      e.group(x + w / 2, y + d / 2, [{ x: x + 0.08, y: y + 0.08, z: 0, w: w - 0.16, d: d - 0.16, h: 0.26, color: C.metal }, { x, y, z: 0.26, w, d, h: 0.12, color }], { blocks, skew: -0.1 });
      e.group(r.x + r.w / 2, r.y + r.d / 2, [{ ...r, z: 0.38, h: 0.3, color: C.metal }], { skew: backrestSkew });
    } else {
      e.group(x + w / 2, y + d / 2, [{ x, y, z: 0, w, d, h: 0.42, color }], { blocks, skew: -0.1 });
      e.group(r.x + r.w / 2, r.y + r.d / 2, [{ ...r, z: 0.42, h: 0.42, color }], { skew: backrestSkew });
    }
    const seats = [];
    const long = horizontal ? w : d;
    const n = Math.max(1, Math.floor(long / 0.9));
    const looks = { up: [0, 1], down: [0, -1], left: [1, 0], right: [-1, 0] }[backrest];
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      if (horizontal) seats.push({ x: x + w * t, y: backrest === 'up' ? y + g + (d - g) / 2 : y + (d - g) / 2, looks });
      else seats.push({ x: backrest === 'left' ? x + g + (w - g) / 2 : x + (w - g) / 2, y: y + d * t, looks });
    }
    return seats;
  };

  /** Shelf, bookcase or lockers, depending on the style. */
  e.shelf = (k) => {
    const est = SCENE.style;
    const C = COLORS;
    const longX = k.w >= k.d;
    const long = longX ? k.w : k.d;
    const background = longX ? k.d : k.w;
    const span = (a, l, ext) => (longX ? { x: k.x + a, y: k.y - ext, w: l, d: background + ext * 2 } : { x: k.x - ext, y: k.y + a, w: background + ext * 2, d: l });
    const center = [k.x + k.w / 2, k.y + k.d / 2];
    if (est === 'academy') {
      const boxes = [{ ...k, z: 0, color: C.darkWood, edge: 0.75 }];
      const levels = Math.max(2, Math.floor(k.h / 0.38));
      for (let n = 0; n < levels; n++) {
        let a = 0.06;
        let i = 0;
        while (a < long - 0.12) {
          const hv = hash(`${k.x.toFixed(2)},${k.y.toFixed(2)},${n},${i}`);
          const width = Math.min(0.1 + (hv % 5) * 0.03, long - 0.06 - a);
          boxes.push({ ...span(a, width, 0.02), z: 0.08 + (n * (k.h - 0.12)) / levels, h: 0.18 + ((hv >>> 4) % 4) * 0.03, color: EXTRA.books[hv % EXTRA.books.length], edge: 0.6 });
          a += width + 0.012;
          i++;
        }
      }
      e.group(...center, boxes, { blocks: { x: k.x, y: k.y, w: k.w, d: k.d } });
      return;
    }
    if (est === 'station' || est === 'headquarters') {
      const body = est === 'station' ? C.white : EXTRA.olive;
      const joint = est === 'station' ? C.frame : EXTRA.darkOlive;
      const boxes = [{ ...k, z: 0, color: body, edge: 0.75 }];
      const n = Math.max(1, Math.round(long / 0.5));
      for (let i = 0; i < n; i++) {
        const a = (long * i) / n;
        if (i) boxes.push({ ...span(a - 0.015, 0.03, 0.008), z: 0.04, h: k.h - 0.08, color: joint, edge: 0 });
        if (est === 'station') boxes.push({ ...span(a + long / n / 2 - 0.05, 0.1, 0.012), z: k.h - 0.32, h: 0.06, color: C.coldLight, edge: 0, emits: true });
        else boxes.push({ ...span(a + long / n / 2 - 0.1, 0.2, 0.012), z: k.h - 0.34, h: 0.12, color: EXTRA.darkOlive, edge: 0 });
      }
      if (est === 'headquarters') boxes.push({ ...span(0, long, 0.01), z: k.h - 0.1, h: 0.06, color: EXTRA.yellow, edge: 0 });
      e.group(...center, boxes, { blocks: { x: k.x, y: k.y, w: k.w, d: k.d } });
      return;
    }
    e.furniture({ ...k, color: C.shelf });
  };

  /** Floor lamp (or candelabrum, column of light, floodlight). Takes 0.5 × 0.5. */
  e.lamp = (x0, y0, always = 0.7) => {
    const est = SCENE.style;
    const C = COLORS;
    const cx = x0 + 0.25;
    const cy = y0 + 0.25;
    let boxes;
    let color = C.warmLight;
    if (est === 'academy') {
      boxes = [
        { x: x0 + 0.1, y: y0 + 0.1, z: 0, w: 0.3, d: 0.3, h: 0.06, color: EXTRA.iron, edge: 0 },
        { x: cx - 0.04, y: cy - 0.04, z: 0.06, w: 0.08, d: 0.08, h: 1.25, color: EXTRA.iron, edge: 0 },
        { x: x0 + 0.02, y: cy - 0.03, z: 1.28, w: 0.46, d: 0.06, h: 0.04, color: EXTRA.iron, edge: 0 },
        ...[0.03, 0.22, 0.41].flatMap((dx) => [
          { x: x0 + dx, y: cy - 0.03, z: 1.32, w: 0.06, d: 0.06, h: 0.14, color: C.white, edge: 0.7 },
          { x: x0 + dx + 0.01, y: cy - 0.02, z: 1.46, w: 0.04, d: 0.04, h: 0.07, color: EXTRA.fire, edge: 0, emits: true },
        ]),
      ];
    } else if (est === 'station') {
      color = C.coldLight;
      boxes = [
        { x: x0 + 0.05, y: y0 + 0.05, z: 0, w: 0.4, d: 0.4, h: 0.1, color: C.metal },
        { x: cx - 0.08, y: cy - 0.08, z: 0.1, w: 0.16, d: 0.16, h: 1.4, color: C.coldLight, alpha: 0.75, edge: 0, emits: true },
        { x: x0 + 0.1, y: y0 + 0.1, z: 1.5, w: 0.3, d: 0.3, h: 0.06, color: C.white },
      ];
    } else if (est === 'headquarters') {
      boxes = [
        { x: x0 + 0.05, y: y0 + 0.05, z: 0, w: 0.4, d: 0.4, h: 0.05, color: C.metal, edge: 0 },
        { x: cx - 0.04, y: cy - 0.04, z: 0.05, w: 0.08, d: 0.08, h: 1.35, color: C.metal, edge: 0 },
        { x: x0 + 0.04, y: cy - 0.12, z: 1.4, w: 0.42, d: 0.24, h: 0.26, color: '#2A2F36' },
        { x: x0 + 0.08, y: cy - 0.08, z: 1.66, w: 0.34, d: 0.16, h: 0.02, color: C.warmLight, edge: 0, emits: true },
      ];
    } else {
      boxes = [
        { x: cx - 0.1, y: cy - 0.1, z: 0, w: 0.2, d: 0.2, h: 1.3, color: C.metal, edge: 0 },
        { x: x0, y: y0, z: 1.3, w: 0.5, d: 0.5, h: 0.22, color: C.warmLight, edge: 0, emits: true },
      ];
    }
    e.group(cx, cy, boxes, { blocks: { x: x0, y: y0, w: 0.5, d: 0.5 } });
    e.lights.push({ x: cx, y: cy + 0.2, radius: 2.2, color, always });
  };

  /** Table: wood with legs, white with light, steel, or a wooden crate if it is low. */
  e.table = (k, color) => {
    const est = SCENE.style;
    const C = COLORS;
    const leg = (px, py, col, g = 0.1) => ({ x: px, y: py, z: 0, w: g, d: g, h: k.h - 0.06, color: col, edge: 0 });
    const corners = (col, g) => [leg(k.x + 0.05, k.y + 0.05, col, g), leg(k.x + k.w - 0.05 - g, k.y + 0.05, col, g), leg(k.x + 0.05, k.y + k.d - 0.05 - g, col, g), leg(k.x + k.w - 0.05 - g, k.y + k.d - 0.05 - g, col, g)];
    const blocks = { x: k.x, y: k.y, w: k.w, d: k.d };
    const center = [k.x + k.w / 2, k.y + k.d / 2];
    if (est === 'academy') e.group(...center, [...corners(C.darkWood, 0.12), { ...k, z: k.h - 0.08, h: 0.08, color: C.wood }], { blocks });
    else if (est === 'station')
      e.group(...center, [
        { x: center[0] - 0.15, y: center[1] - 0.15, z: 0, w: 0.3, d: 0.3, h: k.h - 0.06, color: C.metal, edge: 0 },
        { x: k.x - 0.02, y: k.y - 0.02, z: k.h - 0.05, w: k.w + 0.04, d: k.d + 0.04, h: 0.02, color: C.coldLight, edge: 0, emits: true },
        { ...k, z: k.h - 0.06, h: 0.06, color: C.white },
      ], { blocks });
    else if (est === 'headquarters' && k.h < 0.5)
      e.group(...center, [{ ...k, z: 0, color: EXTRA.olive }, { x: k.x + k.w * 0.25, y: k.y - 0.005, z: 0, w: 0.05, d: k.d + 0.01, h: k.h, color: EXTRA.darkOlive, edge: 0 }, { x: k.x + k.w * 0.72, y: k.y - 0.005, z: 0, w: 0.05, d: k.d + 0.01, h: k.h, color: EXTRA.darkOlive, edge: 0 }], { blocks });
    else if (est === 'headquarters') e.group(...center, [...corners(C.metal, 0.06), { ...k, z: k.h - 0.05, h: 0.05, color: C.wood }], { blocks });
    else e.furniture({ ...k, color });
  };

  return e;
}

// Local coordinates of a room (0..15 × 0..8). With `mirror`, x is
// reflected: what is on the left locally ends up on the right of the plan.
function local(e, { ox, oy, mirror = false }) {
  const X = (x, w = 0) => (mirror ? ox + BW - x - w : ox + x);
  const Y = (y) => oy + y;
  const side = (r) => (mirror ? ({ left: 'right', right: 'left' }[r] ?? r) : r);
  const looks = (m) => (m && mirror ? [-m[0], m[1]] : m);
  const rect = (k) => ({ ...k, x: X(k.x, k.w), y: Y(k.y) });
  const room = (s) => ({ ...s, x0: X(s.x0, s.w), y0: Y(s.y0) });
  return {
    X,
    Y,
    rect,
    mirror,
    wall(x1, y1, x2, y2, type, doors = []) {
      const horizontal = y1 === y2;
      e.wall(X(x1), Y(y1), X(x2), Y(y2), type, doors.map(([a, b]) => (horizontal ? [X(b), X(a)].sort((m, n) => m - n) : [Y(a), Y(b)])));
    },
    furniture: (k, o) => e.furniture(rect(k), o),
    group: (cx, cy, boxes, o = {}) => e.group(X(cx), Y(cy), boxes.map(rect), { ...o, blocks: o.blocks ? rect(o.blocks) : null }),
    plant: (x, y, high) => e.plant(X(x, 0.5), Y(y), high),
    chair: (cx, cy, color, backrest, height) => e.chair(X(cx), Y(cy), color, side(backrest), height),
    desk: (o) => e.desk({ ...o, x: X(o.x, o.w ?? 1.8), y: Y(o.y), sideMonitor: mirror ? ({ left: 'right', right: 'left' }[o.sideMonitor] ?? o.sideMonitor) : o.sideMonitor }),
    sofa: (o) => e.sofa({ ...o, x: X(o.x, o.w), y: Y(o.y), backrest: side(o.backrest) }),
    shelf: (k) => e.shelf(rect(k)),
    lamp: (x, y, always) => e.lamp(X(x, 0.5), Y(y), always),
    table: (k, color) => e.table(rect(k), color),
    rug: (k) => e.rugs.push(rect(k)),
    strip: (k, color) => e.strips.push({ ...rect(k), color }),
    room: (s) => e.rooms.push({ ...room(s), sign: s.sign ? room(s.sign) : undefined }),
    rest: (pt) => e.rest.push({ ...pt, x: X(pt.x), y: Y(pt.y), looks: looks(pt.looks) }),
    light: (l) => e.lights.push({ ...l, x: X(l.x), y: Y(l.y) }),
    workstation: (id, p) => e.workstations.set(id, { ...p, seat: { x: X(p.seat.x), y: Y(p.seat.y) }, monitor: { ...p.monitor, x: X(p.monitor.x), y: Y(p.monitor.y) }, looks: looks(p.looks) }),
    piece: (x, y, draw, blocks = null) => {
      e.pieces.push({ x: X(x), y: Y(y), draw });
      if (blocks) e.blocks.push(rect(blocks));
    },
  };
}

// Walls of a room: towards the outside of the building, wall; towards the inside, glass.
// `outside` says which sides (in local coordinates) face outwards.
function walls(L, { exterior, doors }) {
  const type = (side) => (exterior.includes(side) ? 'wall' : 'glass');
  L.wall(0, 0, BW, 0, type('up'), doors.up ?? []);
  L.wall(0, BD, BW, BD, type('down'), doors.down ?? []);
  L.wall(0, 0, 0, BD, type('left'), doors.left ?? []);
  L.wall(BW, 0, BW, BD, type('right'), doors.right ?? []);
}

/** Text painted on a vertical face (a screen, a brand wall). */
function faceText(c, p, world, { x, y, axis, normal, long, z0, height }, draw) {
  const [nx, ny] = p.rotateVector(normal[0], normal[1]);
  if (nx + ny <= 0.0001) return;
  let sx = x;
  let sy = y;
  let ex = axis[0];
  let ey = axis[1];
  if (p.a(x + ex * long, y + ey * long)[0] < p.a(x, y)[0]) {
    sx = x + ex * long;
    sy = y + ey * long;
    ex = -ex;
    ey = -ey;
  }
  const o = p.a(sx, sy, z0 + height);
  const u = p.a(sx + ex, sy + ey, z0 + height);
  const v = p.a(sx, sy, z0 + height - 1);
  const d = world.dpr;
  c.save();
  c.setTransform((d * (u[0] - o[0])) / 100, (d * (u[1] - o[1])) / 100, (d * (v[0] - o[0])) / 100, (d * (v[1] - o[1])) / 100, d * o[0], d * o[1]);
  draw(c, long * 100, height * 100);
  c.restore();
}

const FONT = '"Avenir Next", Avenir, "Segoe UI", system-ui, sans-serif';

// ----------------------------------------------------------------- pieces by style

// Whiteboard of a department room (local: 9.45, 0.7; 0.2 × 1.8).
function whiteboard(L) {
  const est = SCENE.style;
  const C = COLORS;
  const blocks = { x: 9.45, y: 0.7, w: 0.2, d: 1.8 };
  const legs = (col) => [
    { x: 9.5, y: 0.8, z: 0, w: 0.06, d: 0.06, h: 0.5, color: col, edge: 0 },
    { x: 9.5, y: 2.3, z: 0, w: 0.06, d: 0.06, h: 0.5, color: col, edge: 0 },
  ];
  if (est === 'academy') {
    L.group(9.55, 1.6, [
      ...legs(C.darkWood),
      { x: 9.43, y: 0.66, z: 0.46, w: 0.16, d: 1.88, h: 1.08, color: C.darkWood },
      { x: 9.42, y: 0.72, z: 0.52, w: 0.18, d: 1.76, h: 0.96, color: '#2F4A3A', edge: 0.6 },
      ...[[0.8, 1.2], [1.0, 0.8], [1.2, 1.4]].map(([dy, l]) => ({ x: 9.41, y: 0.85 + dy * 0.2, z: 0.62 + dy * 0.4, w: 0.2, d: l, h: 0.03, color: '#E8E4D8', alpha: 0.8, edge: 0 })),
    ], { blocks });
  } else if (est === 'station') {
    L.group(9.55, 1.6, [
      { x: 9.45, y: 0.7, z: 0, w: 0.2, d: 1.8, h: 0.08, color: C.metal },
      { x: 9.47, y: 0.72, z: 0.08, w: 0.16, d: 1.76, h: 0.03, color: C.coldLight, edge: 0, emits: true },
      { x: 9.5, y: 0.7, z: 0.4, w: 0.08, d: 1.8, h: 1.1, color: C.coldLight, alpha: 0.3, edge: 0.9, emits: true },
      { x: 9.48, y: 0.7, z: 1.48, w: 0.12, d: 1.8, h: 0.03, color: C.coldLight, edge: 0, emits: true },
    ], { blocks });
  } else if (est === 'headquarters') {
    const pins = [[0.9, 0.8], [1.3, 1.1], [1.7, 0.7], [2.1, 1.25], [1.1, 1.35]];
    L.group(9.55, 1.6, [
      ...legs(C.metal),
      { x: 9.45, y: 0.7, z: 0.5, w: 0.12, d: 1.8, h: 1.0, color: C.metal },
      { x: 9.44, y: 0.76, z: 0.56, w: 0.14, d: 1.68, h: 0.88, color: EXTRA.cork, edge: 0.6 },
      ...pins.map(([py, pz], i) => ({ x: 9.42, y: py, z: pz, w: 0.18, d: 0.06, h: 0.06, color: i % 2 ? EXTRA.yellow : '#C0392B', edge: 0 })),
    ], { blocks });
  } else {
    L.group(9.55, 1.6, [...legs(C.metal), { x: 9.45, y: 0.7, z: 0.5, w: 0.12, d: 1.8, h: 1.0, color: '#FFFFFF' }], { blocks });
  }
}

// High table of a department (local: 7.2, 3.0; 1.6 × 1.2).
function highTable(L, color) {
  const est = SCENE.style;
  const C = COLORS;
  const blocks = { x: 7.2, y: 3.0, w: 1.6, d: 1.2 };
  if (est === 'academy') {
    // globe on a wooden stand
    const sea = merge('#2E4A7A', color, 0.25);
    L.group(8.0, 3.6, [
      { x: 7.6, y: 3.2, z: 0, w: 0.8, d: 0.8, h: 0.1, color: C.darkWood },
      { x: 7.92, y: 3.52, z: 0.1, w: 0.16, d: 0.16, h: 0.7, color: C.darkWood, edge: 0 },
      { x: 7.65, y: 3.25, z: 0.8, w: 0.7, d: 0.7, h: 0.18, color: sea },
      { x: 7.55, y: 3.15, z: 0.98, w: 0.9, d: 0.9, h: 0.32, color: sea },
      { x: 7.7, y: 3.3, z: 1.0, w: 0.4, d: 0.92, h: 0.22, color: merge(C.plant, '#C9B48A', 0.4), edge: 0.6 },
      { x: 7.65, y: 3.25, z: 1.3, w: 0.7, d: 0.7, h: 0.18, color: sea },
      { x: 7.97, y: 3.08, z: 0.9, w: 0.06, d: 1.04, h: 0.04, color: C.warmLight, edge: 0 },
    ], { blocks });
  } else if (est === 'station') {
    L.group(8.0, 3.6, [
      { x: 7.75, y: 3.35, z: 0, w: 0.5, d: 0.5, h: 0.9, color: C.metal, edge: 0 },
      { x: 7.2, y: 3.0, z: 0.9, w: 1.6, d: 1.2, h: 0.06, color: C.white },
      { x: 7.25, y: 3.05, z: 0.96, w: 1.5, d: 1.1, h: 0.02, color: C.coldLight, alpha: 0.8, edge: 0, emits: true },
      { x: 7.6, y: 3.3, z: 1.0, w: 0.8, d: 0.6, h: 0.45, color: C.coldLight, alpha: 0.3, edge: 0.9, emits: true },
      { x: 7.75, y: 3.4, z: 1.45, w: 0.5, d: 0.4, h: 0.18, color: color, alpha: 0.5, edge: 0.9, emits: true },
    ], { blocks });
  } else if (est === 'headquarters') {
    L.group(8.0, 3.6, [
      { x: 7.2, y: 3.0, z: 0, w: 1.6, d: 1.2, h: 0.9, color: EXTRA.olive },
      { x: 7.5, y: 2.995, z: 0, w: 0.06, d: 1.21, h: 0.9, color: EXTRA.darkOlive, edge: 0 },
      { x: 8.45, y: 2.995, z: 0, w: 0.06, d: 1.21, h: 0.9, color: EXTRA.darkOlive, edge: 0 },
      { x: 7.32, y: 3.12, z: 0.9, w: 1.36, d: 0.96, h: 0.01, color: EXTRA.manila, edge: 0.7 },
      { x: 7.6, y: 3.4, z: 0.91, w: 0.06, d: 0.06, h: 0.08, color: '#C0392B', edge: 0 },
      { x: 8.2, y: 3.7, z: 0.91, w: 0.06, d: 0.06, h: 0.08, color: color, edge: 0 },
    ], { blocks });
  } else {
    L.group(8.0, 3.6, [
      { x: 7.75, y: 3.35, z: 0, w: 0.5, d: 0.5, h: 1.0, color: C.metal, edge: 0 },
      { x: 7.2, y: 3.0, z: 1.0, w: 1.6, d: 1.2, h: 0.06, color: C.white },
    ], { blocks });
  }
}

// Screen (or banner) of the team corner (local: 14.55, 5.5; 0.2 × 1.9).
function cornerScreen(L, color) {
  const est = SCENE.style;
  const C = COLORS;
  const blocks = { x: 14.55, y: 5.5, w: 0.2, d: 1.9 };
  const legs = (col) => [
    { x: 14.62, y: 5.6, z: 0, w: 0.06, d: 0.06, h: 0.5, color: col, edge: 0 },
    { x: 14.62, y: 7.3, z: 0, w: 0.06, d: 0.06, h: 0.5, color: col, edge: 0 },
  ];
  if (est === 'academy') {
    L.group(14.7, 6.5, [
      { x: 14.62, y: 5.5, z: 0, w: 0.06, d: 0.06, h: 1.7, color: C.darkWood, edge: 0 },
      { x: 14.62, y: 7.34, z: 0, w: 0.06, d: 0.06, h: 1.7, color: C.darkWood, edge: 0 },
      { x: 14.58, y: 5.45, z: 1.62, w: 0.14, d: 2.0, h: 0.06, color: C.darkWood },
      { x: 14.62, y: 5.62, z: 0.42, w: 0.06, d: 1.66, h: 1.2, color, edge: 0.7 },
      { x: 14.6, y: 6.25, z: 0.86, w: 0.1, d: 0.4, h: 0.4, color: C.warmLight, edge: 0.6 },
      { x: 14.61, y: 5.62, z: 0.42, w: 0.08, d: 1.66, h: 0.06, color: C.warmLight, edge: 0 },
    ], { blocks });
  } else {
    const face = est === 'station' ? merge(color, C.coldLight, 0.5) : est === 'headquarters' ? merge(color, '#1F3A2A', 0.55) : merge(color, '#ffffff', 0.25);
    const bevel = est === 'station' ? C.white : est === 'headquarters' ? '#2A2F36' : '#2A3442';
    L.group(14.7, 6.5, [...legs(C.metal), { x: 14.6, y: 5.5, z: 0.5, w: 0.1, d: 1.9, h: 1.0, color: bevel, faces: { '-x': face, '+x': face, emits: ['-x', '+x'] } }], { blocks });
  }
}

const STATUS_COLORS = () => {
  const est = SCENE.style;
  if (est === 'academy') return { wall: COLORS.darkWood, face: '#2A2238', bars: [COLORS.coldLight, COLORS.warmLight] };
  if (est === 'station') return { wall: COLORS.white, face: '#0E1A2E', bars: [COLORS.coldLight, COLORS.warmSofa] };
  if (est === 'headquarters') return { wall: '#2A2F36', face: '#15261C', bars: ['#5BE38A', EXTRA.yellow] };
  return { wall: '#1F2833', face: '#1E3550', bars: ['#3DDC97', '#59B7FF'] };
};

// A server rack, an archive bookcase or a data core.
function rack(L, rx, ry) {
  const est = SCENE.style;
  L.piece(rx + 0.4, ry + 0.5, (c, p, world) => {
    const C = COLORS;
    const x = L.X(rx, 0.8);
    const y = L.Y(ry);
    const t = world.time;
    if (est === 'academy') {
      box(c, p, { x, y, z: 0, w: 0.8, d: 1.0, h: 2.0, color: C.rack, faces: { top: merge(C.rack, '#000000', 0.2) } });
      for (let n = 0; n < 4; n++) {
        for (let i = 0; i < 4; i++) {
          const hv = hash(`${rx},${ry},${n},${i}`);
          const glows = Math.sin(t * 1.3 + hv % 13 + n) > 0.82;
          box(c, p, { x: x + 0.06 + i * 0.18, y: y - 0.03, z: 0.1 + n * 0.47, w: 0.15, d: 1.06, h: 0.26 + (hv % 3) * 0.04, color: glows ? C.coldLight : EXTRA.books[hv % EXTRA.books.length], edge: 0.6, emits: glows });
        }
      }
      return;
    }
    if (est === 'station') {
      const pulse = (Math.sin(t * 2 + rx + ry) + 1) / 2;
      box(c, p, { x, y, z: 0, w: 0.8, d: 1.0, h: 0.2, color: C.metal });
      box(c, p, { x: x + 0.2, y: y + 0.25, z: 0.2, w: 0.4, d: 0.5, h: 1.7, color: C.coldLight, alpha: 0.35 + 0.3 * pulse, edge: 0.5, emits: true });
      const ring = ((t * 0.5 + rx * 0.3) % 1) * 1.6;
      box(c, p, { x: x + 0.14, y: y + 0.19, z: 0.2 + ring, w: 0.52, d: 0.62, h: 0.05, color: C.coldLight, edge: 0, emits: true });
      for (const [px, py] of [[0, 0], [0.68, 0], [0, 0.88], [0.68, 0.88]]) box(c, p, { x: x + px, y: y + py, z: 0.2, w: 0.12, d: 0.12, h: 1.7, color: C.white });
      box(c, p, { x, y, z: 1.9, w: 0.8, d: 1.0, h: 0.1, color: C.metal });
      return;
    }
    const { bars } = STATUS_COLORS();
    box(c, p, { x, y, z: 0, w: 0.8, d: 1.0, h: 2.0, color: C.rack, faces: { top: est === 'headquarters' ? EXTRA.yellow : '#4A5566' } });
    if (est === 'headquarters') {
      for (let i = 0; i < 4; i++) box(c, p, { x: x + i * 0.2, y: y - 0.01, z: 0.05, w: 0.2, d: 1.02, h: 0.1, color: i % 2 ? EXTRA.black : EXTRA.yellow, edge: 0 });
    }
    for (let k = 0; k < 6; k++) {
      const on = Math.sin(t * (2 + k) + rx * 3 + ry) > -0.2;
      for (const face of [0, 1]) {
        box(c, p, { x: x + 0.12 + (k % 3) * 0.2, y: face ? y + 1.0 : y - 0.03, z: 0.4 + Math.floor(k / 3) * 0.7, w: 0.08, d: 0.03, h: 0.06, color: on ? bars[k % 2] : '#26303C', edge: 0, emits: on });
      }
    }
  }, { x: rx, y: ry, w: 0.8, d: 1.0 });
}

// ----------------------------------------------------------------- rooms

function departmentRoom(e, { ox, oy, mirror, exterior, doors, area, agents, director }) {
  const est = SCENE.style;
  const L = local(e, { ox, oy, mirror });
  const color = area.color;
  walls(L, { exterior, doors });
  // the director's private office, with glass walls
  L.wall(10, 0, 10, 5, 'glass', [[3.6, 4.8]]);
  L.wall(10, 5, BW, 5, 'glass');

  L.room({ x0: 0, y0: 0, w: BW, d: BD, floor: 'area', color, name: area.name, main: true, area: area.id, sign: { x0: 0, y0: 0, w: 10, d: BD } });
  L.room({ x0: 10, y0: 0, w: 5, d: 5, floor: 'wood', name: director ? TEXTS.office_of.replace('{name}', director.name) : TEXTS.office });
  // light strip in the area's color at the foot of the glass facing the office
  for (const side of ['up', 'down', 'left']) {
    if (exterior.includes(side) || est === 'academy') continue;
    if (side === 'left') L.strip({ x: 0.14, y: 0.3, w: 0.07, d: BD - 0.6 }, color);
    else L.strip({ x: 0.3, y: side === 'up' ? 0.14 : BD - 0.21, w: 9.4, d: 0.07 }, color);
  }
  if (est === 'academy') L.rug({ x: 0.5, y: 1.2, w: 6.2, d: 3.8, color: merge(color, '#3A2A1A', 0.45) });
  if (est === 'station') {
    L.strip({ x: 0.6, y: 1.1, w: 6.0, d: 0.05 }, color);
    L.strip({ x: 0.6, y: 5.05, w: 6.0, d: 0.05 }, color);
  }

  // two facing benches with a divider in the area's color: six workstations
  const xs = [0.9, 2.7, 4.5];
  const slots = [...xs.map((x) => ({ x, y: 2.2, person: 'up' })), ...xs.map((x) => ({ x, y: 3.1, person: 'down' }))];
  slots.forEach((s, i) => {
    const a = agents[i] ?? null;
    const workstation = L.desk({ x: s.x, y: s.y, agent: a?.id ?? null, color, person: s.person });
    if (a) e.workstations.set(a.id, { ...workstation, type: 'desk' });
  });
  const separator =
    est === 'academy'
      ? { color: COLORS.darkWood, h: 0.2 }
      : est === 'station'
        ? { color: COLORS.coldLight, h: 0.32, alpha: 0.4, emits: true, edge: 0 }
        : est === 'headquarters'
          ? { color: COLORS.metal, h: 0.36 }
          : { color: merge(color, '#ffffff', 0.35), h: 0.32 };
  L.group(3.6, 3.1, [{ x: 0.9, y: 3.06, z: 0.72, w: 5.4, d: 0.08, edge: 0.7, ...separator }]);

  // high table for standing meetings and a whiteboard
  highTable(L, color);
  whiteboard(L);
  L.plant(0.25, 0.25, true);
  L.plant(9.3, 7.25);
  L.plant(0.25, 7.25);

  // director's office
  if (director) {
    const workstation = L.desk({ x: 11.4, y: 2.0, w: 2.1, d: 0.95, person: 'up', agent: director.id, color, sideMonitor: 'left', top: COLORS.darkWood });
    e.workstations.set(director.id, { ...workstation, type: 'office' });
  }
  L.rug({ x: 11.0, y: 1.0, w: 3.0, d: 3.6, color: est === 'academy' ? merge(color, '#3A2A1A', 0.3) : est === 'headquarters' ? merge(color, EXTRA.black, 0.45) : est === 'station' ? merge(color, EXTRA.space, 0.5) : merge(color, '#ffffff', 0.55) });
  L.chair(12.0, 3.75, color, 'down');
  L.chair(13.0, 3.75, color, 'down');
  L.shelf({ x: 14.45, y: 0.5, w: 0.42, d: 2.8, h: 1.5 });
  L.lamp(10.35, 0.35);

  // team corner
  L.table({ x: 11.4, y: 6.0, w: 1.7, d: 1.0, h: 0.74 }, COLORS.white);
  for (const [sx, sy, r] of [
    [11.8, 5.55, 'up'],
    [12.7, 5.55, 'up'],
    [11.8, 7.45, 'down'],
    [12.7, 7.45, 'down'],
  ]) {
    L.chair(sx, sy, color, r, 0.5);
  }
  cornerScreen(L, color);
  L.light({ x: 12.3, y: 6.5, radius: 1.8, color: est === 'station' ? COLORS.coldLight : COLORS.warmLight, always: 0.35 });
}

function operationsRoom(e, { ox, oy, mirror, exterior, doors, area, agents, autoDesk }) {
  const est = SCENE.style;
  const L = local(e, { ox, oy, mirror });
  // the door goes to the work area, not to the server area
  const pu = { ...doors };
  for (const k of ['up', 'down']) if (pu[k]) pu[k] = [[5.4, 6.8]];
  walls(L, { exterior, doors: pu });
  L.wall(8, 0, 8, BD, 'glass', [[3.2, 4.6]]);
  L.room({ x0: 0, y0: 0, w: 8, d: BD, floor: 'area', color: area.color, name: area.name, main: true, area: area.id });
  L.room({ x0: 8, y0: 0, w: 7, d: BD, floor: 'technical', name: TEXTS.servers });

  // automation console in front of a monitoring wall
  const console = L.desk({ x: 2.6, y: 3.0, w: 2.2, d: 0.9, person: 'down', agent: autoDesk?.id ?? null, color: area.color, top: est === 'academy' ? COLORS.wood : '#C7CED8', withChair: false });
  if (autoDesk) e.workstations.set(autoDesk.id, { ...console, type: 'console' });
  L.piece(3.7, 0.4, (c, p, world) => {
    const tones = STATUS_COLORS();
    box(c, p, { x: L.X(1.6, 4.2), y: L.Y(0.25), z: 0.35, w: 4.2, d: 0.14, h: 1.1, color: tones.wall, faces: { '+y': tones.face, emits: ['+y'] } });
    // status bars on the wall: they move when the automaton works
    const active = world.statusOf(autoDesk?.id) === 'working';
    for (let k = 0; k < 6; k++) {
      const height = active ? 0.25 + 0.5 * ((Math.sin(world.time * 1.7 + k * 1.3) + 1) / 2) : 0.2 + (k % 3) * 0.1;
      const bx = L.X(1.9 + k * 0.62, 0.36);
      box(c, p, { x: bx, y: L.Y(0.39), z: 0.45, w: 0.36, d: 0.02, h: height, color: tones.bars[k % 2], edge: 0, emits: true });
    }
  }, { x: 1.6, y: 0.25, w: 4.2, d: 0.14 });
  L.light({ x: 3.7, y: 1.4, radius: 2.6, color: COLORS.coldLight, always: 0.55 });
  // other agents of the area, at desks next to the console
  agents
    .filter((a) => a !== autoDesk)
    .slice(0, 2)
    .forEach((a, i) => {
      const workstation = L.desk({ x: 1.0 + i * 3.2, y: 5.4, agent: a.id, color: area.color, person: 'down' });
      e.workstations.set(a.id, { ...workstation, type: 'desk' });
    });
  L.plant(0.25, 0.25, true);
  L.plant(7.25, 7.25);

  // servers (or bookcases, or data cores): two rows
  for (const ry of [1.0, 4.4]) for (const rx of [9.4, 10.8, 12.2, 13.6]) rack(L, rx, ry);
  L.light({ x: 11.5, y: 3.4, radius: 3.2, color: est === 'office' ? '#59B7FF' : COLORS.coldLight, always: 0.45 });
}

function meetingsRoom(e, { ox, oy, mirror, exterior, doors }) {
  const est = SCENE.style;
  const C = COLORS;
  const L = local(e, { ox, oy, mirror });
  walls(L, { exterior, doors });
  L.room({ x0: 0, y0: 0, w: BW, d: BD, floor: 'rug', color: C.grayRug, name: TEXTS.meetings });
  const blocks = { x: 4.0, y: 3.0, w: 6.4, d: 1.8 };
  if (est === 'academy') {
    // long council table with a table runner and candelabra
    const leg = (px, py) => ({ x: px, y: py, z: 0, w: 0.14, d: 0.14, h: 0.66, color: C.darkWood, edge: 0 });
    L.group(7.2, 3.9, [leg(4.1, 3.1), leg(10.16, 3.1), leg(4.1, 4.56), leg(10.16, 4.56), leg(7.1, 3.1), leg(7.1, 4.56), { x: 4.0, y: 3.0, z: 0.66, w: 6.4, d: 1.8, h: 0.08, color: C.wood }, { x: 4.4, y: 3.65, z: 0.74, w: 5.6, d: 0.5, h: 0.01, color: C.sofa, edge: 0 }], { blocks });
    for (const cx of [5.6, 8.8]) {
      L.group(cx, 3.9, [
        { x: cx - 0.12, y: 3.78, z: 0.74, w: 0.24, d: 0.24, h: 0.04, color: EXTRA.iron, edge: 0 },
        ...[-0.18, 0, 0.18].flatMap((dx) => [
          { x: cx + dx - 0.03, y: 3.87, z: 0.78, w: 0.06, d: 0.06, h: 0.16, color: C.white, edge: 0.7 },
          { x: cx + dx - 0.02, y: 3.88, z: 0.94, w: 0.04, d: 0.04, h: 0.06, color: EXTRA.fire, edge: 0, emits: true },
        ]),
      ]);
      L.light({ x: cx, y: 3.9, radius: 1.8, color: C.warmLight, always: 0.6 });
    }
  } else if (est === 'station') {
    L.group(7.2, 3.9, [
      { x: 5.0, y: 3.6, z: 0, w: 0.5, d: 0.6, h: 0.68, color: C.metal, edge: 0 },
      { x: 8.9, y: 3.6, z: 0, w: 0.5, d: 0.6, h: 0.68, color: C.metal, edge: 0 },
      { x: 3.98, y: 2.98, z: 0.69, w: 6.44, d: 1.84, h: 0.02, color: C.coldLight, edge: 0, emits: true },
      { x: 4.0, y: 3.0, z: 0.68, w: 6.4, d: 1.8, h: 0.06, color: C.white },
      { x: 6.2, y: 3.4, z: 0.74, w: 2.0, d: 1.0, h: 0.02, color: C.coldLight, alpha: 0.7, edge: 0, emits: true },
      { x: 6.6, y: 3.6, z: 0.76, w: 1.2, d: 0.6, h: 0.55, color: C.coldLight, alpha: 0.28, edge: 0.9, emits: true },
      { x: 6.9, y: 3.75, z: 1.31, w: 0.6, d: 0.3, h: 0.22, color: C.warmSofa, alpha: 0.5, edge: 0.9, emits: true },
    ], { blocks });
  } else if (est === 'headquarters') {
    // tactical map table with a glowing grid
    const lines = [];
    for (let gx = 4.4; gx < 10.4; gx += 0.8) lines.push({ x: gx, y: 3.05, z: 0.755, w: 0.02, d: 1.7, h: 0.006, color: '#5BE38A', alpha: 0.7, edge: 0, emits: true });
    for (const gy of [3.45, 3.9, 4.35]) lines.push({ x: 4.05, y: gy, z: 0.755, w: 6.3, d: 0.02, h: 0.006, color: '#5BE38A', alpha: 0.7, edge: 0, emits: true });
    L.group(7.2, 3.9, [
      { x: 4.0, y: 3.0, z: 0, w: 6.4, d: 1.8, h: 0.74, color: C.darkWood },
      { x: 4.05, y: 3.05, z: 0.74, w: 6.3, d: 1.7, h: 0.015, color: '#1F4A30', edge: 0, emits: true },
      ...lines,
      { x: 5.7, y: 3.6, z: 0.76, w: 0.14, d: 0.14, h: 0.12, color: EXTRA.yellow, edge: 0 },
      { x: 8.3, y: 4.1, z: 0.76, w: 0.14, d: 0.14, h: 0.12, color: '#C0392B', edge: 0 },
      { x: 7.0, y: 3.3, z: 0.76, w: 0.14, d: 0.14, h: 0.12, color: C.coldLight, edge: 0 },
    ], { blocks });
    L.light({ x: 7.2, y: 3.9, radius: 3.0, color: '#5BE38A', always: 0.35 });
  } else {
    L.furniture({ x: 4.0, y: 3.0, w: 6.4, d: 1.8, h: 0.74, color: C.white, faces: { top: '#FFFFFF' } });
  }
  for (const sx of [4.6, 5.8, 7.0, 8.2, 9.4]) {
    L.chair(sx, 2.45, C.meetingChair, 'up');
    L.chair(sx, 5.35, C.meetingChair, 'down');
  }
  // screen (or map on a lectern)
  const screen =
    est === 'academy'
      ? [{ x: 12.0, y: 2.6, z: 0, w: 0.5, d: 2.6, h: 0.5, color: C.darkWood }, { x: 12.18, y: 2.66, z: 0.5, w: 0.14, d: 2.48, h: 1.3, color: C.darkWood }, { x: 12.16, y: 2.76, z: 0.6, w: 0.18, d: 2.28, h: 1.1, color: EXTRA.parchment, edge: 0.6 }]
      : est === 'station'
        ? [{ x: 12.0, y: 2.6, z: 0, w: 0.5, d: 2.6, h: 0.12, color: C.metal }, { x: 12.02, y: 2.62, z: 0.12, w: 0.46, d: 2.56, h: 0.03, color: C.coldLight, edge: 0, emits: true }, { x: 12.2, y: 2.7, z: 0.5, w: 0.08, d: 2.4, h: 1.2, color: C.coldLight, alpha: 0.3, edge: 0.9, emits: true }]
        : [{ x: 12.0, y: 2.6, z: 0, w: 0.5, d: 2.6, h: 0.5, color: C.darkWood }, { x: 12.2, y: 2.7, z: 0.5, w: 0.08, d: 2.4, h: 1.2, color: '#2A3442', faces: { '-x': est === 'headquarters' ? '#1F4A30' : '#2E3F8F', emits: ['-x'] } }];
  L.group(12.3, 3.9, screen, { blocks: { x: 12.0, y: 2.6, w: 0.5, d: 2.6 } });
  L.shelf({ x: 0.4, y: 0.4, w: 0.42, d: 3.0, h: 1.6 });
  L.plant(14.25, 0.25, true);
  L.plant(14.25, 7.25);
  L.plant(0.4, 7.2);
  L.light({ x: 7.2, y: 3.9, radius: 3.2, color: est === 'station' ? C.coldLight : C.warmLight, always: 0.4 });
}

// What goes behind the general director's desk.
function leadershipBackground(L, area) {
  const est = SCENE.style;
  const C = COLORS;
  if (est === 'academy') {
    // stone fireplace with banners on each side
    L.group(7.5, 0.5, [
      { x: 6.3, y: 0.2, z: 0, w: 2.4, d: 0.55, h: 1.5, color: C.concrete },
      { x: 6.8, y: 0.5, z: 0, w: 1.4, d: 0.26, h: 0.8, color: '#1E1612' },
      { x: 6.95, y: 0.55, z: 0.05, w: 1.1, d: 0.2, h: 0.32, color: EXTRA.fire, edge: 0.4, emits: true },
      { x: 7.1, y: 0.58, z: 0.37, w: 0.8, d: 0.16, h: 0.14, color: C.warmLight, edge: 0, emits: true },
      { x: 6.15, y: 0.15, z: 1.5, w: 2.7, d: 0.7, h: 0.1, color: C.darkWood },
      { x: 6.7, y: 0.2, z: 1.6, w: 1.6, d: 0.4, h: 0.8, color: C.concrete },
    ], { blocks: { x: 6.15, y: 0.15, w: 2.7, d: 0.7 } });
    for (const bx of [5.0, 9.2]) {
      L.group(bx + 0.4, 0.3, [
        { x: bx - 0.05, y: 0.22, z: 1.66, w: 0.9, d: 0.08, h: 0.05, color: C.darkWood },
        { x: bx, y: 0.25, z: 0.4, w: 0.8, d: 0.05, h: 1.26, color: area.color, edge: 0.7 },
        { x: bx + 0.25, y: 0.24, z: 0.9, w: 0.3, d: 0.07, h: 0.3, color: C.warmLight, edge: 0.6 },
      ]);
    }
    L.light({ x: 7.5, y: 1.2, radius: 3.6, color: EXTRA.fire, always: 0.8 });
    return;
  }
  if (est === 'station') {
    // window onto space
    const stars = [];
    for (let i = 0; i < 18; i++) {
      const h = hash(`ventanal${i}`);
      stars.push({ x: 5.0 + (h % 500) / 100, y: 0.38, z: 0.4 + ((h >>> 9) % 100) / 100, w: 0.04, d: 0.02, h: 0.04, color: '#FFFFFF', edge: 0, emits: true });
    }
    L.group(7.5, 0.4, [
      { x: 4.8, y: 0.25, z: 0, w: 5.4, d: 0.14, h: 0.25, color: C.metal },
      { x: 4.8, y: 0.25, z: 0.25, w: 5.4, d: 0.14, h: 1.4, color: C.white, faces: { '+y': EXTRA.space, emits: ['+y'] } },
      ...stars,
      { x: 8.4, y: 0.38, z: 0.9, w: 0.55, d: 0.02, h: 0.42, color: C.warmSofa, edge: 0, emits: true },
      { x: 4.8, y: 0.25, z: 1.65, w: 5.4, d: 0.16, h: 0.05, color: C.coldLight, edge: 0, emits: true },
    ], { blocks: { x: 4.8, y: 0.25, w: 5.4, d: 0.14 } });
    L.light({ x: 7.5, y: 1.3, radius: 3.2, color: C.coldLight, always: 0.6 });
    return;
  }
  const face = est === 'headquarters' ? '#15261C' : merge(area.color, '#0B1020', 0.55);
  L.group(7.5, 0.4, [{ x: 4.8, y: 0.25, z: 0.3, w: 5.4, d: 0.14, h: 1.3, color: '#1F2833', faces: { '+y': face, emits: ['+y'] } }], { blocks: { x: 4.8, y: 0.25, w: 5.4, d: 0.14 } });
  if (est === 'headquarters') {
    // outlines of a map on the screen and flags on each side
    L.group(7.5, 0.4, [
      { x: 5.4, y: 0.39, z: 0.7, w: 1.2, d: 0.02, h: 0.5, color: '#2E6B45', edge: 0, emits: true },
      { x: 7.0, y: 0.39, z: 0.5, w: 1.6, d: 0.02, h: 0.7, color: '#2E6B45', edge: 0, emits: true },
      { x: 8.9, y: 0.39, z: 0.8, w: 0.9, d: 0.02, h: 0.4, color: '#2E6B45', edge: 0, emits: true },
      { x: 7.6, y: 0.4, z: 0.9, w: 0.12, d: 0.02, h: 0.12, color: EXTRA.yellow, edge: 0, emits: true },
    ]);
    for (const [fx, col] of [[4.1, area.color], [10.5, C.warmSofa]]) {
      L.group(fx, 0.5, [
        { x: fx - 0.15, y: 0.35, z: 0, w: 0.3, d: 0.3, h: 0.08, color: C.metal },
        { x: fx - 0.03, y: 0.47, z: 0.08, w: 0.06, d: 0.06, h: 1.9, color: C.metal, edge: 0 },
        { x: fx + 0.03, y: 0.48, z: 1.35, w: 0.7, d: 0.04, h: 0.5, color: col, edge: 0.7 },
      ], { blocks: { x: fx - 0.15, y: 0.35, w: 0.3, d: 0.3 } });
    }
  }
  L.light({ x: 7.5, y: 1.3, radius: 3.2, color: area.color, always: 0.5 });
}

function leadershipRoom(e, { ox, oy, exterior, doors, area, director, others, office }) {
  const est = SCENE.style;
  const L = local(e, { ox, oy });
  walls(L, { exterior, doors });
  L.room({ x0: 0, y0: 0, w: BW, d: BD, floor: 'wood', name: director ? TEXTS.office_of.replace('{name}', director.name) : area.name, main: true, color: area.color, area: area.id });
  if (est !== 'academy') L.strip({ x: 0.3, y: BD - 0.21, w: BW - 0.6, d: 0.07 }, area.color);

  // the general director's desk, facing the plaza
  if (director) {
    const workstation = L.desk({ x: 6.3, y: 3.2, w: 2.4, d: 1.0, person: 'up', agent: director.id, color: area.color, sideMonitor: 'left', top: COLORS.darkWood });
    e.workstations.set(director.id, { ...workstation, type: 'office' });
  }
  L.rug({ x: 5.4, y: 1.6, w: 4.2, d: 4.4, color: est === 'academy' ? merge(area.color, '#3A2A1A', 0.35) : est === 'headquarters' ? merge(area.color, EXTRA.black, 0.4) : est === 'station' ? merge(area.color, EXTRA.space, 0.55) : merge(area.color, '#ffffff', 0.62) });
  L.chair(7.0, 4.95, area.color, 'down');
  L.chair(8.0, 4.95, area.color, 'down');
  leadershipBackground(L, area);
  // corner with a sofa on one side and a meeting table on the other
  L.sofa({ x: 0.7, y: 1.0, w: 3.0, d: 1.0, backrest: 'up', color: COLORS.sofa });
  L.table({ x: 1.4, y: 2.6, w: 1.6, d: 0.8, h: 0.36 }, COLORS.darkWood);
  L.sofa({ x: 3.8, y: 2.0, w: 0.9, d: 1.4, backrest: 'right', color: COLORS.warmSofa });
  L.table({ x: 11.4, y: 2.2, w: 1.8, d: 1.8, h: 0.74 }, COLORS.white);
  for (const [sx, sy, r] of [
    [12.3, 1.65, 'up'],
    [12.3, 4.55, 'down'],
    [10.85, 3.1, 'left'],
    [13.75, 3.1, 'right'],
  ]) {
    L.chair(sx, sy, area.color, r);
  }
  L.shelf({ x: 14.45, y: 0.5, w: 0.42, d: 3.4, h: 1.6 });
  L.plant(0.3, 6.9, true);
  L.plant(14.2, 6.9, true);
  L.light({ x: 2.2, y: 2.0, radius: 2.2, color: est === 'station' ? COLORS.coldLight : COLORS.warmLight, always: 0.55 });
  // the area's assistants, if any
  others.slice(0, 2).forEach((a, i) => {
    const workstation = L.desk({ x: 1.0 + i * 2.2, y: 5.2, agent: a.id, color: area.color, person: 'down' });
    e.workstations.set(a.id, { ...workstation, type: 'desk' });
  });
  void office;
}

const MARK = () => {
  const est = SCENE.style;
  const C = COLORS;
  if (est === 'academy') return { wall: '#4A4038', cap: '#5A4E44', edge: C.warmLight, letter: '#F2D79A', sub: '#D9C08A', font: 'Georgia, "Times New Roman", serif', weight: 700 };
  if (est === 'station') return { wall: '#142033', cap: '#1E2C44', edge: C.coldLight, letter: '#E8FAFF', sub: C.coldLight, font: FONT, weight: 600 };
  if (est === 'headquarters') return { wall: '#2F353D', cap: EXTRA.yellow, edge: EXTRA.yellow, letter: EXTRA.yellow, sub: '#D9DEE5', font: 'Impact, "Arial Black", "Helvetica Neue", sans-serif', weight: 800 };
  return { wall: '#2B3445', cap: '#3A4456', edge: '#8FB5FF', letter: '#F4F6FA', sub: '#8FB5FF', font: FONT, weight: 700 };
};

function receptionRoom(e, { ox, oy, office }) {
  const est = SCENE.style;
  const C = COLORS;
  const L = local(e, { ox, oy });
  // open towards the plaza; in front, the façade with the entrance
  L.wall(0, BD, BW, BD, 'glass', [[6.0, 9.0]]);
  L.wall(0, 0, 0, BD, 'glass', [[0.6, 2.0]]);
  L.wall(BW, 0, BW, BD, 'glass', [[0.6, 2.0]]);
  L.room({ x0: 0, y0: 0, w: BW, d: BD, floor: 'stone', name: TEXTS.reception });
  if (est === 'headquarters') {
    // hazard stripes at the entrance
    for (let i = 0; i < 6; i++) L.rug({ x: 6.0 + i * 0.5, y: 6.9, w: 0.5, d: 0.9, color: i % 2 ? EXTRA.black : EXTRA.yellow });
  } else if (est === 'station') {
    L.rug({ x: 6.0, y: 6.6, w: 3.0, d: 1.4, color: '#1A2434' });
    L.strip({ x: 6.0, y: 7.75, w: 3.0, d: 0.06 }, C.coldLight);
  } else {
    L.rug({ x: 6.0, y: 6.6, w: 3.0, d: 1.4, color: est === 'academy' ? C.sofa : '#B9C0CA' });
  }

  // brand wall with the office's name
  L.piece(7.5, 4.2, (c, p, world) => {
    const m = MARK();
    const k = { x: L.X(4.5, 6.0), y: L.Y(4.05), z: 0, w: 6.0, d: 0.3, h: 1.6, color: m.wall, faces: { top: m.cap } };
    box(c, p, k);
    box(c, p, { x: k.x, y: k.y - 0.02, z: 1.48, w: 6.0, d: 0.02, h: 0.06, color: m.edge, edge: 0, emits: true });
    if (SCENE.style === 'headquarters') for (let i = 0; i < 12; i++) box(c, p, { x: k.x + i * 0.5, y: k.y - 0.01, z: 0, w: 0.5, d: 0.32, h: 0.14, color: i % 2 ? EXTRA.black : EXTRA.yellow, edge: 0 });
    for (const [ny, yy] of [
      [-1, k.y],
      [1, k.y + k.d],
    ]) {
      faceText(c, p, world, { x: k.x, y: yy, axis: [1, 0], normal: [0, ny], long: 6.0, z0: 0.2, height: 1.2 }, (cx, width, height) => {
        cx.textAlign = 'center';
        cx.textBaseline = 'middle';
        cx.fillStyle = m.letter;
        cx.font = `${m.weight} 46px ${m.font}`;
        cx.fillText(office.name, width / 2, height * 0.42);
        cx.fillStyle = m.sub;
        cx.font = `500 26px ${m.font}`;
        cx.fillText(office.company, width / 2, height * 0.78);
      });
    }
  }, { x: 4.5, y: 4.05, w: 6.0, d: 0.3 });
  const receptionLight = est === 'academy' || est === 'headquarters' ? C.warmLight : C.coldLight;
  L.light({ x: 7.5, y: 3.4, radius: 3.0, color: receptionLight, always: 0.45 });
  L.light({ x: 7.5, y: 5.0, radius: 3.0, color: receptionLight, always: 0.45 });

  // front desk
  const blocks = { x: 5.5, y: 2.05, w: 4.0, d: 0.8 };
  if (est === 'academy') {
    L.group(7.5, 2.4, [
      { x: 5.6, y: 2.1, z: 0, w: 3.8, d: 0.7, h: 0.95, color: C.darkWood },
      { x: 5.5, y: 2.05, z: 0.95, w: 4.0, d: 0.8, h: 0.07, color: C.wood },
      { x: 6.2, y: 2.2, z: 1.02, w: 0.9, d: 0.55, h: 0.08, color: EXTRA.parchment, edge: 0.6 },
      { x: 6.62, y: 2.2, z: 1.02, w: 0.06, d: 0.55, h: 0.1, color: C.sofa, edge: 0 },
      ...[8.4, 8.9].flatMap((vx) => [
        { x: vx, y: 2.35, z: 1.02, w: 0.07, d: 0.07, h: 0.2, color: C.white, edge: 0.7 },
        { x: vx + 0.015, y: 2.365, z: 1.22, w: 0.04, d: 0.04, h: 0.06, color: EXTRA.fire, edge: 0, emits: true },
      ]),
    ], { blocks });
    // columns on each side of the entrance
    for (const cx of [5.4, 9.2]) {
      L.group(cx + 0.2, 7.45, [
        { x: cx - 0.05, y: 7.2, z: 0, w: 0.5, d: 0.5, h: 0.2, color: merge(C.concrete, '#000000', 0.15) },
        { x: cx, y: 7.25, z: 0.2, w: 0.4, d: 0.4, h: 1.6, color: C.concrete },
        { x: cx - 0.05, y: 7.2, z: 1.8, w: 0.5, d: 0.5, h: 0.12, color: merge(C.concrete, '#000000', 0.15) },
        { x: cx + 0.08, y: 7.33, z: 1.92, w: 0.24, d: 0.24, h: 0.2, color: C.warmLight, edge: 0.5, emits: true },
      ], { blocks: { x: cx - 0.05, y: 7.2, w: 0.5, d: 0.5 } });
    }
  } else if (est === 'station') {
    L.group(7.5, 2.4, [
      { x: 5.6, y: 2.1, z: 0, w: 3.8, d: 0.7, h: 0.95, color: C.white },
      { x: 5.58, y: 2.08, z: 0.1, w: 3.84, d: 0.74, h: 0.03, color: C.coldLight, edge: 0, emits: true },
      { x: 5.5, y: 2.05, z: 0.95, w: 4.0, d: 0.8, h: 0.06, color: C.frontDesk },
      { x: 6.9, y: 2.3, z: 1.01, w: 1.2, d: 0.04, h: 0.36, color: C.coldLight, alpha: 0.45, edge: 0.9, emits: true },
    ], { blocks });
    // airlock frame at the entrance
    L.group(7.5, 7.9, [
      { x: 5.7, y: 7.75, z: 0, w: 0.3, d: 0.3, h: 1.7, color: C.white },
      { x: 9.0, y: 7.75, z: 0, w: 0.3, d: 0.3, h: 1.7, color: C.white },
      { x: 5.7, y: 7.75, z: 1.7, w: 3.6, d: 0.3, h: 0.2, color: C.white },
      { x: 6.0, y: 7.74, z: 1.62, w: 3.0, d: 0.32, h: 0.05, color: C.coldLight, edge: 0, emits: true },
      { x: 5.72, y: 7.74, z: 0.2, w: 0.05, d: 0.32, h: 1.3, color: C.warmSofa, edge: 0, emits: true },
      { x: 9.23, y: 7.74, z: 0.2, w: 0.05, d: 0.32, h: 1.3, color: C.warmSofa, edge: 0, emits: true },
    ]);
  } else if (est === 'headquarters') {
    L.group(7.5, 2.4, [
      { x: 5.6, y: 2.1, z: 0, w: 3.8, d: 0.7, h: 0.95, color: C.metal },
      ...Array.from({ length: 8 }, (_, i) => ({ x: 5.6 + i * 0.475, y: 2.09, z: 0.1, w: 0.475, d: 0.72, h: 0.12, color: i % 2 ? EXTRA.black : EXTRA.yellow, edge: 0 })),
      { x: 5.5, y: 2.05, z: 0.95, w: 4.0, d: 0.8, h: 0.06, color: C.concrete },
      { x: 6.4, y: 2.15, z: 1.01, w: 0.7, d: 0.1, h: 0.42, color: '#2A2F36', faces: { '+y': '#15261C', emits: ['+y'] } },
      { x: 7.9, y: 2.15, z: 1.01, w: 0.7, d: 0.1, h: 0.42, color: '#2A2F36', faces: { '+y': '#15261C', emits: ['+y'] } },
    ], { blocks });
    // guard booth next to the entrance
    L.group(11.0, 6.7, [
      { x: 10.4, y: 6.2, z: 0, w: 1.3, d: 1.0, h: 0.5, color: C.concrete },
      { x: 10.4, y: 6.2, z: 0.5, w: 1.3, d: 1.0, h: 0.55, color: C.glass, alpha: 0.45 },
      { x: 10.3, y: 6.1, z: 1.05, w: 1.5, d: 1.2, h: 0.1, color: C.metal },
      { x: 10.3, y: 6.1, z: 1.15, w: 1.5, d: 0.12, h: 0.08, color: EXTRA.yellow, edge: 0 },
      { x: 11.3, y: 6.3, z: 1.15, w: 0.12, d: 0.12, h: 0.1, color: '#E74C3C', edge: 0, emits: true },
    ], { blocks: { x: 10.3, y: 6.1, w: 1.5, d: 1.2 } });
  } else {
    L.group(7.5, 2.4, [
      { x: 5.6, y: 2.1, z: 0, w: 3.8, d: 0.7, h: 0.95, color: C.frontDesk, faces: { '-y': '#D8DDE3', '+y': '#D8DDE3' } },
      { x: 5.5, y: 2.05, z: 0.95, w: 4.0, d: 0.8, h: 0.06, color: C.wood },
    ], { blocks });
  }
  // waiting areas on the sides
  for (const [x, r] of [
    [1.0, 'left'],
    [12.2, 'right'],
  ]) {
    const xs = r === 'left' ? x : x + 1.0;
    L.sofa({ x: xs, y: 4.2, w: 0.9, d: 2.6, backrest: r, color: C.sofa });
    L.table({ x: r === 'left' ? x + 1.3 : x + 0.1, y: 5.0, w: 0.8, d: 0.8, h: 0.36 }, C.darkWood);
  }
  L.plant(0.4, 7.1, true);
  L.plant(14.1, 7.1, true);
  L.plant(5.0, 7.3);
  L.plant(9.6, 7.3);
}

/** The piece in the middle of the plaza: a tree, a banner, a crystal or a hologram. */
function plazaCenter(e, { cx, cy, jx, jy, jw }) {
  const blocks = { x: jx, y: jy, w: jw, d: jw };
  const base = { x: jx, y: jy, z: 0, w: jw, d: jw, h: 0.42, color: COLORS.concrete, faces: { top: COLORS.wood } };
  const center = SCENE.center;
  if (center === 'flag') {
    // The base's insignia: pedestal, mast and a banner with a glowing chevron.
    e.group(cx, cy, [
      { ...base, faces: { top: COLORS.metal } },
      { x: cx - 0.9, y: cy - 0.9, z: 0.42, w: 1.8, d: 1.8, h: 0.12, color: COLORS.frame },
      { x: cx - 0.16, y: cy - 0.16, z: 0.54, w: 0.32, d: 0.32, h: 2.9, color: COLORS.metal, edge: 0.7 },
      { x: cx - 0.75, y: cy - 0.05, z: 1.6, w: 1.5, d: 0.1, h: 1.5, color: COLORS.warmSofa, edge: 0.75 },
      { x: cx - 0.35, y: cy + 0.06, z: 2.25, w: 0.7, d: 0.02, h: 0.14, color: COLORS.warmLight, edge: 0, emits: true },
      { x: cx - 0.22, y: cy + 0.06, z: 2.0, w: 0.44, d: 0.02, h: 0.14, color: COLORS.warmLight, edge: 0, emits: true },
      { x: cx - 0.12, y: cy - 0.12, z: 3.44, w: 0.24, d: 0.24, h: 0.2, color: COLORS.coldLight, edge: 0, emits: true },
    ], { blocks });
    e.lights.push({ x: cx, y: cy, radius: 3.6, color: COLORS.warmLight, always: 0.85 });
  } else if (center === 'crystal') {
    // Crystal floating over a stone pedestal.
    const layers = [[1.15, 0.28, 0.3], [1.45, 0.3, 0.62], [1.77, 0.38, 0.9], [2.17, 0.32, 0.66], [2.5, 0.28, 0.32]];
    e.group(cx, cy, [
      { ...base, faces: { top: COLORS.stoneFloor } },
      { x: cx - 0.55, y: cy - 0.55, z: 0.42, w: 1.1, d: 1.1, h: 0.45, color: COLORS.concrete, edge: 0.7 },
      { x: cx - 0.4, y: cy - 0.4, z: 0.87, w: 0.8, d: 0.8, h: 0.06, color: COLORS.coldLight, edge: 0, emits: true },
      ...layers.map(([z, h, side]) => ({ x: cx - side / 2, y: cy - side / 2, z, w: side, d: side, h, color: COLORS.coldLight, edge: 0.5, emits: true, alpha: 0.85 })),
    ], { blocks });
    e.lights.push({ x: cx, y: cy, radius: 4.2, color: COLORS.coldLight, always: 0.95 });
  } else if (center === 'hologram') {
    // Platform with a ring of light and a planet in a hologram.
    const layers = [[1.1, 0.22, 0.55], [1.32, 0.22, 0.9], [1.54, 0.3, 1.05], [1.84, 0.22, 0.9], [2.06, 0.22, 0.55]];
    e.group(cx, cy, [
      { ...base, faces: { top: COLORS.technicalFloor } },
      { x: cx - 1.1, y: cy - 1.1, z: 0.42, w: 2.2, d: 2.2, h: 0.08, color: COLORS.coldLight, edge: 0, emits: true },
      { x: cx - 0.95, y: cy - 0.95, z: 0.5, w: 1.9, d: 1.9, h: 0.1, color: COLORS.metal },
      ...layers.map(([z, h, side]) => ({ x: cx - side / 2, y: cy - side / 2, z, w: side, d: side, h, color: COLORS.coldLight, edge: 0.4, emits: true, alpha: 0.55 })),
      { x: cx - 0.8, y: cy - 0.03, z: 1.62, w: 1.6, d: 0.06, h: 0.05, color: COLORS.warmLight, edge: 0, emits: true },
    ], { blocks });
    e.lights.push({ x: cx, y: cy, radius: 4.0, color: COLORS.coldLight, always: 0.95 });
  } else {
    // Planter with a tree.
    e.group(cx, cy, [
      base,
      { x: jx + 0.35, y: jy + 0.35, z: 0.42, w: jw - 0.7, d: jw - 0.7, h: 0.04, color: '#6B5A45', edge: 0 },
      { x: cx - 0.18, y: cy - 0.18, z: 0.46, w: 0.36, d: 0.36, h: 1.5, color: COLORS.darkWood, edge: 0.7 },
      { x: cx - 1.15, y: cy - 1.15, z: 1.7, w: 2.3, d: 2.3, h: 0.7, color: merge(COLORS.plant, '#000000', 0.12), edge: 0.75 },
      { x: cx - 0.85, y: cy - 0.85, z: 2.4, w: 1.7, d: 1.7, h: 0.6, color: COLORS.plant, edge: 0.75 },
      { x: cx - 0.5, y: cy - 0.5, z: 3.0, w: 1.0, d: 1.0, h: 0.45, color: COLORS.clearPlant, edge: 0.75 },
    ], { blocks });
    e.lights.push({ x: cx, y: cy, radius: 3.6, color: COLORS.warmLight, always: 0.85 });
  }
}

// The plaza's coffee bar (or tavern, or mess hall).
function coffeeBar(e, bx, by) {
  const est = SCENE.style;
  const C = COLORS;
  const blocks = { x: bx - 0.05, y: by - 0.05, w: 4.5, d: 0.9 };
  let light = '#FFB870';
  if (est === 'academy') {
    const barrel = (x0) => [
      { x: x0, y: by + 0.15, z: 1.08, w: 0.55, d: 0.5, h: 0.45, color: '#7A5233' },
      { x: x0 + 0.1, y: by + 0.14, z: 1.08, w: 0.05, d: 0.52, h: 0.45, color: EXTRA.iron, edge: 0 },
      { x: x0 + 0.4, y: by + 0.14, z: 1.08, w: 0.05, d: 0.52, h: 0.45, color: EXTRA.iron, edge: 0 },
    ];
    e.group(bx + 2.2, by + 0.4, [
      { x: bx, y: by, z: 0, w: 4.4, d: 0.8, h: 1.0, color: C.darkWood },
      { x: bx - 0.05, y: by - 0.05, z: 1.0, w: 4.5, d: 0.9, h: 0.08, color: C.wood },
      ...barrel(bx + 0.25),
      ...barrel(bx + 0.95),
      ...[2.0, 2.35, 2.7].map((dx) => ({ x: bx + dx, y: by + 0.35, z: 1.08, w: 0.14, d: 0.14, h: 0.16, color: EXTRA.parchment, edge: 0.7 })),
      { x: bx + 3.7, y: by + 0.3, z: 1.08, w: 0.2, d: 0.2, h: 0.24, color: EXTRA.iron },
      { x: bx + 3.74, y: by + 0.34, z: 1.12, w: 0.12, d: 0.12, h: 0.14, color: EXTRA.fire, edge: 0, emits: true },
    ], { blocks });
    light = C.warmLight;
  } else if (est === 'station') {
    e.group(bx + 2.2, by + 0.4, [
      { x: bx, y: by, z: 0, w: 4.4, d: 0.8, h: 1.0, color: C.white, faces: { '+y': merge(C.white, C.metal, 0.2) } },
      { x: bx - 0.02, y: by + 0.78, z: 0.5, w: 4.44, d: 0.04, h: 0.04, color: C.coldLight, edge: 0, emits: true },
      { x: bx - 0.05, y: by - 0.05, z: 1.0, w: 4.5, d: 0.9, h: 0.06, color: C.frontDesk },
      { x: bx + 0.3, y: by + 0.1, z: 1.06, w: 0.8, d: 0.5, h: 0.7, color: '#2A3442', faces: { '+y': C.coldLight, emits: ['+y'] } },
      { x: bx + 1.3, y: by + 0.1, z: 1.06, w: 0.8, d: 0.5, h: 0.7, color: '#2A3442', faces: { '+y': C.warmSofa, emits: ['+y'] } },
      { x: bx + 2.6, y: by + 0.25, z: 1.06, w: 1.2, d: 0.4, h: 0.04, color: C.metal },
    ], { blocks });
    light = C.coldLight;
  } else if (est === 'headquarters') {
    e.group(bx + 2.2, by + 0.4, [
      { x: bx, y: by, z: 0, w: 4.4, d: 0.8, h: 1.0, color: C.metal },
      { x: bx, y: by + 0.79, z: 0.08, w: 4.4, d: 0.02, h: 0.1, color: EXTRA.yellow, edge: 0 },
      { x: bx - 0.05, y: by - 0.05, z: 1.0, w: 4.5, d: 0.9, h: 0.06, color: C.concrete },
      { x: bx + 0.3, y: by + 0.15, z: 1.06, w: 0.45, d: 0.45, h: 0.6, color: merge(C.metal, '#ffffff', 0.3) },
      { x: bx + 0.42, y: by + 0.6, z: 1.3, w: 0.2, d: 0.02, h: 0.08, color: '#FF7A59', edge: 0, emits: true },
      ...[1.3, 2.1, 2.9].map((dx) => ({ x: bx + dx, y: by + 0.2, z: 1.06, w: 0.6, d: 0.45, h: 0.04, color: EXTRA.olive })),
    ], { blocks });
    light = C.warmLight;
  } else {
    e.group(bx + 2.2, by + 0.4, [
      { x: bx, y: by, z: 0, w: 4.4, d: 0.8, h: 1.0, color: '#2F3848', faces: { '+y': '#3A4456' } },
      { x: bx - 0.05, y: by - 0.05, z: 1.0, w: 4.5, d: 0.9, h: 0.06, color: C.wood },
      { x: bx + 0.4, y: by + 0.12, z: 1.06, w: 0.5, d: 0.45, h: 0.55, color: '#C7CED8', faces: { '+y': '#2A3442' } },
      { x: bx + 0.55, y: by + 0.56, z: 1.3, w: 0.2, d: 0.02, h: 0.08, color: '#FF7A59', edge: 0, emits: true },
      { x: bx + 1.4, y: by + 0.2, z: 1.06, w: 0.3, d: 0.3, h: 0.2, color: '#FFFFFF' },
      { x: bx, y: by + 0.78, z: 0.08, w: 4.4, d: 0.03, h: 0.05, color: '#FFB870', edge: 0, emits: true },
    ], { blocks });
  }
  e.lights.push({ x: bx + 2.2, y: by + 1.3, radius: 2.6, color: light, always: 0.6 });
  for (let k = 0; k < 4; k++) {
    const sx = bx + 0.6 + k * 1.05;
    const seat =
      est === 'academy'
        ? [{ x: sx - 0.08, y: by + 1.27, z: 0, w: 0.16, d: 0.16, h: 0.6, color: C.darkWood, edge: 0 }, { x: sx - 0.2, y: by + 1.15, z: 0.6, w: 0.4, d: 0.4, h: 0.08, color: C.darkWood }]
        : est === 'station'
          ? [{ x: sx - 0.05, y: by + 1.3, z: 0, w: 0.1, d: 0.1, h: 0.6, color: C.metal, edge: 0 }, { x: sx - 0.2, y: by + 1.15, z: 0.58, w: 0.4, d: 0.4, h: 0.02, color: C.coldLight, edge: 0, emits: true }, { x: sx - 0.22, y: by + 1.13, z: 0.6, w: 0.44, d: 0.44, h: 0.07, color: C.white }]
          : est === 'headquarters'
            ? [{ x: sx - 0.05, y: by + 1.3, z: 0, w: 0.1, d: 0.1, h: 0.62, color: C.metal, edge: 0 }, { x: sx - 0.2, y: by + 1.15, z: 0.62, w: 0.4, d: 0.4, h: 0.06, color: EXTRA.olive }]
            : [{ x: sx - 0.05, y: by + 1.3, z: 0, w: 0.1, d: 0.1, h: 0.62, color: C.metal, edge: 0 }, { x: sx - 0.2, y: by + 1.15, z: 0.62, w: 0.4, d: 0.4, h: 0.06, color: '#C9532F' }];
    e.group(sx, by + 1.35, seat);
    e.rest.push({ x: sx, y: by + 1.75, seated: false, place: 'en la cafetería', looks: [0, -1] });
  }
}

// Benches with planters (or hydroponic beds, or crates) along the plaza.
function bench(e, bx, by) {
  const est = SCENE.style;
  const C = COLORS;
  const blocks = { x: bx, y: by, w: 1.2, d: 2.0 };
  let boxes;
  if (est === 'academy') {
    boxes = [
      { x: bx, y: by, z: 0, w: 1.2, d: 2.0, h: 0.42, color: C.concrete, faces: { top: C.stoneFloor } },
      { x: bx + 0.25, y: by + 0.25, z: 0.42, w: 0.7, d: 1.5, h: 0.35, color: C.plant, edge: 0.75 },
      ...[[0.35, 0.4], [0.6, 0.9], [0.4, 1.3], [0.7, 1.55]].map(([fx, fy], i) => ({ x: bx + fx, y: by + fy, z: 0.77, w: 0.14, d: 0.14, h: 0.08, color: i % 2 ? C.warmLight : C.warmSofa, edge: 0.6 })),
    ];
  } else if (est === 'station') {
    boxes = [
      { x: bx, y: by, z: 0, w: 1.2, d: 2.0, h: 0.42, color: C.white },
      { x: bx + 0.15, y: by + 0.15, z: 0.42, w: 0.9, d: 1.7, h: 0.3, color: C.plant, edge: 0.75 },
      { x: bx + 0.1, y: by + 0.1, z: 0.42, w: 1.0, d: 1.8, h: 0.45, color: C.glass, alpha: 0.22, edge: 0.9 },
      { x: bx + 0.55, y: by + 0.05, z: 0.42, w: 0.06, d: 0.06, h: 0.6, color: C.metal, edge: 0 },
      { x: bx + 0.55, y: by + 1.89, z: 0.42, w: 0.06, d: 0.06, h: 0.6, color: C.metal, edge: 0 },
      { x: bx + 0.5, y: by + 0.05, z: 1.02, w: 0.16, d: 1.9, h: 0.04, color: '#D58CFF', edge: 0, emits: true },
    ];
    e.lights.push({ x: bx + 0.6, y: by + 1.0, radius: 1.6, color: '#D58CFF', always: 0.5 });
  } else if (est === 'headquarters') {
    boxes = [
      { x: bx, y: by, z: 0, w: 1.2, d: 2.0, h: 0.42, color: EXTRA.olive },
      { x: bx - 0.005, y: by + 0.6, z: 0, w: 1.21, d: 0.06, h: 0.42, color: EXTRA.darkOlive, edge: 0 },
      { x: bx - 0.005, y: by + 1.35, z: 0, w: 1.21, d: 0.06, h: 0.42, color: EXTRA.darkOlive, edge: 0 },
      { x: bx + 0.1, y: by + 0.1, z: 0.42, w: 1.0, d: 0.8, h: 0.22, color: '#B5A47E', edge: 0.7 },
      { x: bx + 0.1, y: by + 1.1, z: 0.42, w: 1.0, d: 0.8, h: 0.22, color: '#B5A47E', edge: 0.7 },
    ];
  } else {
    boxes = [
      { x: bx, y: by, z: 0, w: 1.2, d: 2.0, h: 0.42, color: C.concrete, faces: { top: C.wood } },
      { x: bx + 0.3, y: by + 0.3, z: 0.42, w: 0.6, d: 1.4, h: 0.5, color: C.plant, edge: 0.75 },
    ];
  }
  e.group(bx + 0.6, by + 1.0, boxes, { blocks });
}

function plaza(e, { x0, y0, w, d, data }) {
  const est = SCENE.style;
  const C = COLORS;
  e.rooms.push({ x0, y0, w, d, floor: 'deck', name: TEXTS.plaza, main: true, color: C.darkWood });
  const cx = x0 + w / 2;
  const cy = y0 + d / 2;

  // central piece (depending on the theme); its edge works as a bench
  const jw = 3.0;
  const jx = cx - jw / 2;
  const jy = cy - jw / 2;
  plazaCenter(e, { cx, cy, jx, jy, jw });
  for (const [px, py, m] of [
    [cx, jy - 0.3, [0, -1]],
    [cx, jy + jw + 0.3, [0, 1]],
    [jx - 0.3, cy, [-1, 0]],
    [jx + jw + 0.3, cy, [1, 0]],
  ]) {
    e.rest.push({ x: px, y: py, seated: false, place: 'en la plaza', looks: m });
  }

  // coffee bar at the top left of the plaza
  const bx = x0 + 3.0;
  const by = y0 + 2.6;
  if (est !== 'academy') e.rugs.push({ x: bx - 0.4, y: by + 1.0, w: 5.2, d: 1.4, color: est === 'station' ? '#1A2434' : merge(C.deck, '#000000', 0.08) });
  coffeeBar(e, bx, by);

  // lounge at the bottom right of the plaza
  const lx = x0 + w - 7.6;
  const ly = y0 + d - 4.6;
  e.rugs.push({ x: lx - 0.4, y: ly + 0.6, w: 3.8, d: 2.4, color: est === 'academy' ? merge(C.sofa, '#000000', 0.15) : est === 'station' ? '#1A2434' : est === 'headquarters' ? '#2E4A6B' : '#B8A88E' });
  const a1 = e.sofa({ x: lx, y: ly, w: 3.0, d: 0.95, backrest: 'up', color: C.warmSofa });
  const a2 = e.sofa({ x: lx, y: ly + 2.6, w: 3.0, d: 0.95, backrest: 'down', color: C.warmSofa });
  e.table({ x: lx + 0.7, y: ly + 1.4, w: 1.6, d: 0.8, h: 0.34 }, C.darkWood);
  for (const a of [...a1, ...a2]) e.rest.push({ ...a, seated: true, place: 'en la sala de estar' });
  e.lamp(lx + 3.35, ly + 0.05);
  e.lights.push({ x: lx + 1.6, y: ly + 1.6, radius: 2.8, color: est === 'station' ? C.coldLight : est === 'academy' ? EXTRA.fire : C.warmLight, always: 0.7 });

  // screen (or notice board) with what is happening now (real data)
  const px = x0 + w - 3.0;
  const py = y0 + 2.0;
  e.pieces.push({
    x: px + 0.15,
    y: py + 1.4,
    draw: (c, p, world) => {
      const T = COLORS;
      const plank = est === 'academy';
      box(c, p, { x: px + 0.1, y: py + 0.6, z: 0, w: 0.2, d: 1.6, h: 0.5, color: plank ? T.darkWood : T.metal, edge: 0 });
      const faceColor = plank ? EXTRA.parchment : est === 'station' ? '#0B1730' : est === 'headquarters' ? '#14201A' : '#0F1724';
      const k = { x: px, y: py, z: 0.5, w: 0.3, d: 2.8, h: 1.7, color: plank ? T.darkWood : est === 'station' ? T.white : '#1B2230', faces: { '-x': faceColor, '+x': faceColor, emits: plank ? [] : ['-x', '+x'] } };
      box(c, p, k);
      if (est === 'station') box(c, p, { x: px - 0.01, y: py, z: 2.2, w: 0.32, d: 2.8, h: 0.04, color: T.coldLight, edge: 0, emits: true });
      const info = world.plaza();
      for (const [nx, xx] of [
        [-1, px],
        [1, px + k.w],
      ]) {
        faceText(c, p, world, { x: xx, y: py, axis: [0, 1], normal: [nx, 0], long: k.d, z0: k.z, height: k.h }, (cx2, width, height) => {
          const rows = info.length;
          info.forEach((f, i) => {
            const y = (height / rows) * (i + 0.5);
            cx2.textBaseline = 'middle';
            cx2.textAlign = 'right';
            cx2.fillStyle = plank ? merge(f.color, EXTRA.ink, 0.35) : f.color;
            cx2.font = `700 52px ${plank ? 'Georgia, serif' : FONT}`;
            cx2.fillText(String(f.n), width * 0.34, y);
            cx2.textAlign = 'left';
            cx2.fillStyle = plank ? EXTRA.ink : est === 'station' ? '#BFF3FF' : est === 'headquarters' ? '#CFE8D5' : '#C9D4E3';
            cx2.font = `500 26px ${plank ? 'Georgia, serif' : FONT}`;
            cx2.fillText(f.text, width * 0.4, y);
          });
        });
      }
    },
  });
  e.blocks.push({ x: px, y: py, w: 0.3, d: 2.8 });
  e.lights.push({ x: px - 0.6, y: py + 1.4, radius: 2.2, color: est === 'academy' ? C.warmLight : C.coldLight, always: 0.5 });
  void data;

  // benches along the plaza
  bench(e, x0 + 1.0, y0 + d - 3.4);
  bench(e, x0 + w - 2.2, y0 + 5.8);

  // low planters in the corners
  e.plant(x0 + 0.6, y0 + 0.6, true);
  e.plant(x0 + w - 1.1, y0 + d - 1.1, true);
  e.plant(x0 + 0.6, y0 + d - 1.1);
}

// ----------------------------------------------------------------- around the building
// None of this gets in the way when walking: the agents do not leave the building.

function exterior(e, { width, background, input }) {
  const est = SCENE.style;
  const C = COLORS;
  const ce = (input[0] + input[1]) / 2;
  if (est === 'academy') {
    const tree = (x, y, s) =>
      e.group(x, y, [
        { x: x - 0.15, y: y - 0.15, z: 0, w: 0.3, d: 0.3, h: 1.1 * s, color: C.darkWood, edge: 0.7 },
        { x: x - 1.0 * s, y: y - 1.0 * s, z: 1.0 * s, w: 2.0 * s, d: 2.0 * s, h: 0.8 * s, color: merge(C.plant, '#000000', 0.15), edge: 0.75 },
        { x: x - 0.75 * s, y: y - 0.75 * s, z: 1.8 * s, w: 1.5 * s, d: 1.5 * s, h: 0.7 * s, color: C.plant, edge: 0.75 },
        { x: x - 0.4 * s, y: y - 0.4 * s, z: 2.5 * s, w: 0.8 * s, d: 0.8 * s, h: 0.5 * s, color: C.clearPlant, edge: 0.75 },
      ]);
    const tower = (tx, ty) => {
      const boxes = [
        { x: tx - 1.3, y: ty - 1.3, z: -0.6, w: 2.6, d: 2.6, h: 0.6, color: merge(C.concrete, '#000000', 0.2) },
        { x: tx - 1.2, y: ty - 1.2, z: 0, w: 2.4, d: 2.4, h: 2.8, color: C.wall },
        { x: tx - 0.12, y: ty - 1.22, z: 1.7, w: 0.24, d: 2.44, h: 0.55, color: C.warmLight, edge: 0.5, emits: true },
        { x: tx - 1.22, y: ty - 0.12, z: 1.7, w: 2.44, d: 0.24, h: 0.55, color: C.warmLight, edge: 0.5, emits: true },
        { x: tx - 1.35, y: ty - 1.35, z: 2.8, w: 2.7, d: 2.7, h: 0.16, color: C.concrete },
      ];
      [2.6, 2.1, 1.6, 1.1, 0.6, 0.2].forEach((side, i) => boxes.push({ x: tx - side / 2, y: ty - side / 2, z: 2.96 + i * 0.36, w: side, d: side, h: 0.36, color: i % 2 ? merge(C.sofa, '#000000', 0.15) : C.sofa, edge: 0.7 }));
      e.group(tx, ty, boxes, { skew: 0.5 });
      e.lights.push({ x: tx, y: ty, radius: 3.0, color: C.warmLight, always: 0.5 });
    };
    tower(-0.6, -0.6);
    tower(width + 0.6, -0.6);
    tower(-0.6, background + 0.6);
    for (let x = 6; x < width - 3; x += 7) tree(x + (hash(`a${x}`) % 20) / 10, -3.6, 0.9 + (hash(`b${x}`) % 4) / 10);
    for (let y = 6; y < background - 3; y += 7) {
      tree(-3.6, y + (hash(`c${y}`) % 20) / 10, 0.9 + (hash(`d${y}`) % 4) / 10);
      tree(width + 3.6, y + (hash(`e${y}`) % 20) / 10, 0.9 + (hash(`f${y}`) % 4) / 10);
    }
    for (let x = 5; x < width - 3; x += 6.5) if (Math.abs(x - ce) > 4) tree(x, background + 3.6, 0.9 + (hash(`g${x}`) % 4) / 10);
    // lamp posts along the entrance path
    for (const side of [input[0] - 0.8, input[1] + 0.5]) {
      for (let k = 0; k < 3; k++) {
        const y = background + 1.6 + k * 2.6;
        e.group(side + 0.15, y, [
          { x: side + 0.1, y: y - 0.05, z: -0.45, w: 0.1, d: 0.1, h: 1.6, color: EXTRA.iron, edge: 0 },
          { x: side, y: y - 0.15, z: 1.15, w: 0.3, d: 0.3, h: 0.28, color: C.warmLight, edge: 0.5, emits: true },
        ]);
        e.lights.push({ x: side + 0.15, y, radius: 1.8, color: C.warmLight, always: 0.8 });
      }
    }
    return;
  }
  if (est === 'station') {
    // solar panel wings on the sides
    for (const side of [-1, 1]) {
      const x0 = side < 0 ? -9 : width;
      e.group(x0 + 4.5, background / 2, [{ x: x0, y: background / 2 - 0.2, z: -0.4, w: 9, d: 0.4, h: 0.2, color: C.metal }]);
      for (let k = 0; k < 3; k++) {
        const px = side < 0 ? -2.7 - k * 2.3 : width + 0.5 + k * 2.3;
        const boxes = [{ x: px, y: background / 2 - 3.2, z: -0.25, w: 2.1, d: 6.4, h: 0.05, color: EXTRA.solar, edge: 0.6 }];
        for (let j = 1; j < 4; j++) boxes.push({ x: px, y: background / 2 - 3.2 + j * 1.6 - 0.02, z: -0.2, w: 2.1, d: 0.04, h: 0.005, color: C.metal, edge: 0 });
        boxes.push({ x: px + 1.03, y: background / 2 - 3.2, z: -0.2, w: 0.04, d: 6.4, h: 0.005, color: C.metal, edge: 0 });
        e.group(px + 1.05, background / 2, boxes, { skew: -2 });
      }
    }
    // antenna with a blinking light
    e.pieces.push({
      x: width - 3,
      y: -1.4,
      draw: (c, p, world) => {
        box(c, p, { x: width - 3.3, y: -1.7, z: -0.45, w: 0.6, d: 0.6, h: 0.5, color: COLORS.metal });
        box(c, p, { x: width - 3.06, y: -1.46, z: 0.05, w: 0.12, d: 0.12, h: 4.4, color: COLORS.metal, edge: 0 });
        box(c, p, { x: width - 3.5, y: -1.43, z: 3.2, w: 1.0, d: 0.06, h: 0.05, color: COLORS.metal, edge: 0 });
        const on = Math.sin(world.time * 3) > 0.3;
        box(c, p, { x: width - 3.1, y: -1.5, z: 4.45, w: 0.2, d: 0.2, h: 0.2, color: on ? '#FF5A4E' : '#5A2A2A', edge: 0, emits: on });
      },
    });
    // shuttle docked at the entrance
    const sx = ce - 1.8;
    const sy = background + 2.4;
    e.group(ce, background + 1.2, [{ x: ce - 0.9, y: background - 0.1, z: 0, w: 1.8, d: 2.5, h: 1.0, color: C.white }, { x: ce - 0.92, y: background + 0.6, z: 0.3, w: 1.84, d: 1.2, h: 0.05, color: C.coldLight, edge: 0, emits: true }], { skew: 0.4 });
    e.group(ce, sy + 1.6, [
      { x: sx, y: sy, z: -0.2, w: 3.6, d: 3.4, h: 1.5, color: C.white },
      { x: sx + 0.3, y: sy + 0.3, z: 1.3, w: 3.0, d: 2.4, h: 0.4, color: C.wall },
      { x: sx + 0.8, y: sy - 0.02, z: 0.9, w: 2.0, d: 0.04, h: 0.35, color: '#0E1734', edge: 0, emits: true },
      { x: sx - 0.02, y: sy + 1.2, z: 0.2, w: 3.64, d: 0.3, h: 0.12, color: C.warmSofa, edge: 0 },
      { x: sx + 0.4, y: sy + 3.4, z: 0.1, w: 0.9, d: 0.3, h: 0.7, color: C.metal },
      { x: sx + 2.3, y: sy + 3.4, z: 0.1, w: 0.9, d: 0.3, h: 0.7, color: C.metal },
      { x: sx + 0.5, y: sy + 3.7, z: 0.2, w: 0.7, d: 0.04, h: 0.5, color: C.warmSofa, edge: 0, emits: true },
      { x: sx + 2.4, y: sy + 3.7, z: 0.2, w: 0.7, d: 0.04, h: 0.5, color: C.warmSofa, edge: 0, emits: true },
    ], { skew: 0.4 });
    return;
  }
  if (est === 'headquarters') {
    // light towers at the corners
    for (const [tx, ty] of [[-2.2, -2.2], [width + 2.2, -2.2], [-2.2, background + 2.2], [width + 2.2, background + 2.2]]) {
      e.group(tx, ty, [
        { x: tx - 0.4, y: ty - 0.4, z: -0.45, w: 0.8, d: 0.8, h: 0.3, color: C.concrete },
        { x: tx - 0.1, y: ty - 0.1, z: -0.15, w: 0.2, d: 0.2, h: 3.8, color: C.metal, edge: 0 },
        { x: tx - 0.6, y: ty - 0.15, z: 3.65, w: 1.2, d: 0.3, h: 0.4, color: '#2A2F36' },
        { x: tx - 0.55, y: ty - 0.1, z: 4.05, w: 1.1, d: 0.2, h: 0.03, color: C.warmLight, edge: 0, emits: true },
      ], { skew: 0.5 });
      e.lights.push({ x: tx, y: ty, radius: 4.5, color: C.warmLight, always: 0.8 });
    }
    // containers stacked on one side
    const container = (x, y, z, col) => {
      const boxes = [{ x, y, z, w: 1.3, d: 3.2, h: 1.1, color: col, edge: 0.7 }];
      for (let i = 1; i < 8; i++) boxes.push({ x: x - 0.01, y: y + i * 0.4 - 0.02, z, w: 1.32, d: 0.04, h: 1.1, color: merge(col, '#000000', 0.25), edge: 0 });
      return boxes;
    };
    const cy = background / 2;
    e.group(-5.2, cy, [...container(-6.0, cy - 3.4, -0.45, EXTRA.olive), ...container(-6.0, cy + 0.2, -0.45, '#8A3B2E'), ...container(-6.0, cy - 1.6, 0.65, '#3A5A7A')]);
    // vehicle next to the entrance
    const vx = input[1] + 2.4;
    const vy = background + 2.2;
    e.group(vx + 0.7, vy + 1.6, [
      ...[[0, 0.3], [1.15, 0.3], [0, 2.4], [1.15, 2.4]].map(([dx, dy]) => ({ x: vx + dx - 0.05, y: vy + dy, z: -0.45, w: 0.3, d: 0.6, h: 0.5, color: EXTRA.black })),
      { x: vx, y: vy, z: -0.2, w: 1.4, d: 3.2, h: 0.35, color: EXTRA.darkOlive },
      { x: vx, y: vy + 1.1, z: 0.15, w: 1.4, d: 2.1, h: 0.85, color: EXTRA.olive },
      { x: vx + 0.05, y: vy, z: 0.15, w: 1.3, d: 1.1, h: 0.6, color: EXTRA.olive },
      { x: vx + 0.1, y: vy - 0.01, z: 0.42, w: 1.2, d: 0.03, h: 0.25, color: '#1C2128', edge: 0 },
      { x: vx + 0.1, y: vy - 0.02, z: 0.0, w: 0.25, d: 0.03, h: 0.1, color: C.warmLight, edge: 0, emits: true },
      { x: vx + 1.05, y: vy - 0.02, z: 0.0, w: 0.25, d: 0.03, h: 0.1, color: C.warmLight, edge: 0, emits: true },
    ]);
    // antenna
    e.pieces.push({
      x: width + 3,
      y: background / 2 - 4,
      draw: (c, p, world) => {
        const ax = width + 3;
        const ay = background / 2 - 4;
        box(c, p, { x: ax - 0.3, y: ay - 0.3, z: -0.45, w: 0.6, d: 0.6, h: 0.3, color: COLORS.concrete });
        box(c, p, { x: ax - 0.06, y: ay - 0.06, z: -0.15, w: 0.12, d: 0.12, h: 4.6, color: COLORS.metal, edge: 0 });
        for (const z of [1.2, 2.4, 3.4]) box(c, p, { x: ax - 0.4, y: ay - 0.03, z, w: 0.8, d: 0.06, h: 0.04, color: COLORS.metal, edge: 0 });
        const on = Math.sin(world.time * 2.5) > 0.2;
        box(c, p, { x: ax - 0.1, y: ay - 0.1, z: 4.45, w: 0.2, d: 0.2, h: 0.18, color: on ? '#FF5A4E' : '#5A2A2A', edge: 0, emits: on });
      },
    });
  }
}

// ----------------------------------------------------------------- full plan

export function buildScene({ areas, agents, defaultCoordinator, office = { name: 'Agent Workspace', company: '' } }) {
  const e = createBuilder();
  const width = MARGIN * 2 + BW * 3 + HALLWAY * 2;
  const background = MARGIN * 2 + BD * 3 + HALLWAY * 2;
  const source = (col, row) => ({ ox: MARGIN + col * (BW + HALLWAY), oy: MARGIN + row * (BD + HALLWAY) });

  // Where each thing goes. In local coordinates the open area and the door
  // are on the plaza side, and the right side faces outside the building.
  const places = [
    { col: 0, row: 1, mirror: true, exterior: ['right'], doors: { left: [[5.2, 6.6]] } },
    { col: 2, row: 1, mirror: false, exterior: ['right'], doors: { left: [[5.2, 6.6]] } },
    { col: 0, row: 2, mirror: true, exterior: ['right', 'down'], doors: { up: [[6.9, 8.3]] } },
    { col: 2, row: 2, mirror: false, exterior: ['right', 'down'], doors: { up: [[6.9, 8.3]] } },
    { col: 0, row: 0, mirror: true, exterior: ['right', 'up'], doors: { down: [[6.9, 8.3]] } },
    { col: 2, row: 0, mirror: false, exterior: ['right', 'up'], doors: { down: [[6.9, 8.3]] } },
  ];

  const inArea = (id) => agents.filter((a) => a.area === id);
  const depts = areas.filter((a) => a.type === 'department');
  const operations = areas.filter((a) => a.type === 'operations');
  const leadership = areas.filter((a) => a.type === 'leadership');
  const withoutDesk = [];
  let free = 0;

  for (const area of depts.slice(0, places.length)) {
    const l = places[free++];
    const all = inArea(area.id);
    const director = all.find((a) => a.coordinator) ?? null;
    const team = all.filter((a) => a !== director);
    if (team.length > 6) withoutDesk.push(...team.slice(6));
    departmentRoom(e, { ...source(l.col, l.row), ...l, area, agents: team.slice(0, 6), director });
  }
  for (const area of operations.slice(0, Math.max(0, places.length - free))) {
    const l = places[free++];
    const all = inArea(area.id);
    operationsRoom(e, { ...source(l.col, l.row), ...l, area, agents: all, autoDesk: all.find((a) => a.type === 'automaton') ?? null });
  }
  while (free < places.length) {
    const l = places[free++];
    meetingsRoom(e, { ...source(l.col, l.row), ...l });
  }

  const dir = leadership[0];
  if (dir) {
    const all = inArea(dir.id);
    const director = all.find((a) => a.id === defaultCoordinator) ?? all.find((a) => a.coordinator) ?? null;
    leadershipRoom(e, { ...source(1, 0), exterior: ['up'], doors: { down: [[6.6, 8.4]] }, area: dir, director, others: all.filter((a) => a !== director), office });
  } else {
    meetingsRoom(e, { ...source(1, 0), exterior: ['up'], doors: { down: [[6.6, 8.4]] } });
  }
  receptionRoom(e, { ...source(1, 2), office });

  const center = source(1, 1);
  plaza(e, { x0: center.ox - HALLWAY, y0: center.oy - HALLWAY, w: BW + HALLWAY * 2, d: BD + HALLWAY * 2 });

  // low railing around the building, open at the entrance
  const ent = source(1, 2);
  const input = [ent.ox + 6.0, ent.ox + 9.0];
  e.wall(0.3, 0.3, width - 0.3, 0.3, 'railing');
  e.wall(0.3, background - 0.3, width - 0.3, background - 0.3, 'railing', [input]);
  e.wall(0.3, 0.3, 0.3, background - 0.3, 'railing');
  e.wall(width - 0.3, 0.3, width - 0.3, background - 0.3, 'railing');

  // what surrounds the building (not in the way: it is outside the grid)
  const buildingBlocks = e.blocks.length;
  exterior(e, { width, background, input });
  e.blocks.length = buildingBlocks;

  // Whoever is left without a workstation waits standing in the plaza.
  for (const a of agents) if (!e.workstations.has(a.id) && !withoutDesk.includes(a)) withoutDesk.push(a);
  withoutDesk.forEach((a, i) => {
    const x = center.ox + 1 + (i % 6) * 1.2;
    const y = center.oy + BD - 0.6 - Math.floor(i / 6) * 0.9;
    e.workstations.set(a.id, { seat: { x, y }, monitor: { x, y, z: 1.6 }, type: 'standing', looks: [0, -1] });
  });

  const grid = buildGrid(width, background, e.blocks);
  return {
    width,
    background,
    style: SCENE.style,
    input: { x0: input[0], x1: input[1], y: background },
    centerPlaza: { x: center.ox + BW / 2, y: center.oy + BD / 2 },
    pieces: e.pieces,
    rooms: e.rooms,
    rugs: e.rugs,
    strips: e.strips,
    lights: e.lights,
    workstations: e.workstations,
    rest: e.rest,
    grid,
    path: (since, until) => findPath(grid, since, until),
  };
}

// ----------------------------------------------------------------- floor

function floorCircle(ctx, p, cx, cy, r, z = 0) {
  ctx.beginPath();
  for (let k = 0; k <= 56; k++) {
    const a = (k / 56) * Math.PI * 2;
    const [sx, sy] = p.a(cx + r * Math.cos(a), cy + r * Math.sin(a), z);
    if (k) ctx.lineTo(sx, sy);
    else ctx.moveTo(sx, sy);
  }
}

function line(ctx, p, x1, y1, x2, y2, z = 0) {
  const [a, b] = p.a(x1, y1, z);
  const [c, d] = p.a(x2, y2, z);
  ctx.moveTo(a, b);
  ctx.lineTo(c, d);
}

/** Floor joints: lines every `stepX` and `stepY`; with `locked`, the short joints alternate by row. */
function joints(ctx, p, s, { stepX = 0, stepY = 0, locked = 0, color, alpha = 0.45, z = 0 }) {
  ctx.strokeStyle = tone(color, ambience.night ? 0.45 : 1, alpha);
  ctx.lineWidth = Math.max(0.4, 0.6 * p.zoom);
  ctx.beginPath();
  if (stepX) for (let i = stepX; i < s.w - 0.01; i += stepX) line(ctx, p, s.x0 + i, s.y0, s.x0 + i, s.y0 + s.d, z);
  if (stepY) {
    let row = 0;
    for (let j = 0; j < s.d - 0.01; j += stepY, row++) {
      if (j > 0) line(ctx, p, s.x0, s.y0 + j, s.x0 + s.w, s.y0 + j, z);
      if (locked) for (let i = (row % 2) * (locked / 2) + locked / 2; i < s.w - 0.01; i += locked) line(ctx, p, s.x0 + i, s.y0 + j, s.x0 + i, s.y0 + Math.min(s.d, j + stepY), z);
    }
  }
  ctx.stroke();
}

function floorColor(est, s) {
  const C = COLORS;
  if (s.floor === 'area') {
    if (est === 'academy') return merge(C.woodFloor, s.color, 0.12);
    if (est === 'headquarters') return merge(C.concrete, s.color, 0.12);
    return merge(s.color, '#ffffff', 0.84);
  }
  if (s.floor === 'wood') return C.woodFloor;
  if (s.floor === 'deck') return C.deck;
  if (s.floor === 'technical') return est === 'station' ? merge(C.technicalFloor, EXTRA.space, 0.45) : C.technicalFloor;
  if (s.floor === 'stone') return C.stoneFloor;
  return s.color ?? C.grayRug;
}

function drawRoom(ctx, p, est, s, scene) {
  const C = COLORS;
  const color = floorColor(est, s);
  slab(ctx, p, { x: s.x0, y: s.y0, w: s.w, d: s.d, color });
  // at night each area's floor keeps a tint of its color
  if (s.floor === 'area' && ambience.night > 0.02) slab(ctx, p, { x: s.x0, y: s.y0, w: s.w, d: s.d, color: tone(s.color, 1, 0.13 * ambience.night), emits: true });
  const dark = (k) => merge(color, '#000000', k);

  if (est === 'academy') {
    if (s.floor === 'area' || s.floor === 'wood' || s.floor === 'technical') joints(ctx, p, s, { stepY: 0.5, locked: 2, color: dark(0.3), alpha: 0.5 });
    else if (s.floor === 'stone') {
      // marble checkerboard
      for (let i = 0; i < s.w; i++) for (let j = 0; j < s.d; j++) if ((i + j) % 2) slab(ctx, p, { x: s.x0 + i, y: s.y0 + j, z: 0.002, w: 1, d: 1, color: merge(color, EXTRA.ink, 0.45) });
    } else if (s.floor === 'deck') {
      // cloister: stone slabs and four lawns with paths
      joints(ctx, p, s, { stepY: 1.5, locked: 1.5, color: dark(0.25), alpha: 0.5 });
      const cx = s.x0 + s.w / 2;
      const cy = s.y0 + s.d / 2;
      const route = 1.1;
      for (const [qx, qy] of [[s.x0 + 1, s.y0 + 1], [cx + route, s.y0 + 1], [s.x0 + 1, cy + route], [cx + route, cy + route]]) {
        const w = s.w / 2 - 1 - route;
        const d = s.d / 2 - 1 - route;
        slab(ctx, p, { x: qx, y: qy, z: 0.003, w, d, color: EXTRA.grass, stroke: tone(merge(EXTRA.grass, '#000000', 0.3), ambience.night ? 0.5 : 1, 0.9) });
        ctx.strokeStyle = tone(merge(EXTRA.grass, '#ffffff', 0.15), ambience.night ? 0.5 : 1, 0.5);
        ctx.lineWidth = Math.max(1, 3 * p.zoom);
        ctx.beginPath();
        for (let k = 0.7; k < w; k += 1.4) line(ctx, p, qx + k, qy, qx + k, qy + d, 0.004);
        ctx.stroke();
      }
    } else if (s.floor === 'rug') {
      slab(ctx, p, { x: s.x0 + 0.5, y: s.y0 + 0.5, z: 0.002, w: s.w - 1, d: s.d - 1, color: dark(0.18), stroke: tone(C.warmLight, ambience.night ? 0.6 : 1, 0.8) });
      slab(ctx, p, { x: s.x0 + 1.0, y: s.y0 + 1.0, z: 0.003, w: s.w - 2, d: s.d - 2, color, stroke: tone(C.warmLight, ambience.night ? 0.6 : 1, 0.6) });
    }
    return;
  }
  if (est === 'station') {
    if (s.floor === 'deck') {
      joints(ctx, p, s, { stepX: 0.5, stepY: 0.5, color: dark(0.2), alpha: 0.35 });
      const { x, y } = scene.centerPlaza;
      ctx.lineWidth = Math.max(1, 2.5 * p.zoom);
      for (const [r, a] of [[2.4, 0.9], [3.4, 0.45]]) {
        floorCircle(ctx, p, x, y, r, 0.004);
        ctx.strokeStyle = tone(C.coldLight, 1, a * (0.6 + 0.4 * ambience.night));
        ctx.stroke();
      }
    } else if (s.floor === 'technical') {
      joints(ctx, p, s, { stepX: 1, stepY: 1, color: C.coldLight, alpha: 0.35 + 0.3 * ambience.night });
    } else if (s.floor === 'stone') {
      joints(ctx, p, s, { stepX: 2, stepY: 2, color: dark(0.22), alpha: 0.5 });
    } else {
      joints(ctx, p, s, { stepX: 1, stepY: 1, color: dark(0.18), alpha: 0.55 });
      if (s.floor === 'area') {
        ctx.strokeStyle = tone(s.color, 1.1, 0.35 + 0.4 * ambience.night);
        ctx.lineWidth = Math.max(0.8, 1.6 * p.zoom);
        ctx.beginPath();
        for (let i = 3; i < s.w; i += 4) line(ctx, p, s.x0 + i, s.y0 + 0.4, s.x0 + i, s.y0 + s.d - 0.4, 0.004);
        ctx.stroke();
      }
    }
    return;
  }
  if (est === 'headquarters') {
    if (s.floor === 'technical') {
      // ridged plate
      ctx.strokeStyle = tone(dark(0.3), ambience.night ? 0.5 : 1, 0.6);
      ctx.lineWidth = Math.max(0.6, 1.2 * p.zoom);
      ctx.beginPath();
      for (let i = 0.25; i < s.w; i += 0.5) {
        for (let j = 0.25; j < s.d; j += 0.5) {
          const v = (Math.round(i * 2) + Math.round(j * 2)) % 2;
          if (v) line(ctx, p, s.x0 + i - 0.12, s.y0 + j, s.x0 + i + 0.12, s.y0 + j, 0.003);
          else line(ctx, p, s.x0 + i, s.y0 + j - 0.12, s.x0 + i, s.y0 + j + 0.12, 0.003);
        }
      }
      ctx.stroke();
    } else if (s.floor === 'deck') {
      // parade ground: large slabs, a painted circle and striped corners
      joints(ctx, p, s, { stepX: 3, stepY: 3, color: dark(0.25), alpha: 0.6 });
      const { x, y } = scene.centerPlaza;
      ctx.lineWidth = Math.max(1.2, 3 * p.zoom);
      floorCircle(ctx, p, x, y, 3.6, 0.004);
      ctx.strokeStyle = tone('#F2F2EE', ambience.night ? 0.55 : 1, 0.85);
      ctx.stroke();
      ctx.strokeStyle = tone(EXTRA.yellow, ambience.night ? 0.6 : 1, 0.9);
      ctx.beginPath();
      for (const [ex, ey, sx, sy] of [[s.x0, s.y0, 1, 1], [s.x0 + s.w, s.y0, -1, 1], [s.x0, s.y0 + s.d, 1, -1], [s.x0 + s.w, s.y0 + s.d, -1, -1]]) {
        for (let k = 0.4; k < 2.2; k += 0.45) line(ctx, p, ex + sx * k, ey + sy * 0.15, ex + sx * 0.15, ey + sy * k, 0.004);
      }
      ctx.stroke();
    } else if (s.floor !== 'rug') {
      joints(ctx, p, s, { stepX: 2, stepY: 2, color: dark(0.22), alpha: 0.55 });
      if (s.main && s.floor === 'area') {
        // painted lane next to the walls
        ctx.strokeStyle = tone(EXTRA.yellow, ambience.night ? 0.6 : 1, 0.85);
        ctx.lineWidth = Math.max(1, 2.2 * p.zoom);
        ctx.beginPath();
        const m = 0.45;
        line(ctx, p, s.x0 + m, s.y0 + m, s.x0 + s.w - m, s.y0 + m, 0.004);
        line(ctx, p, s.x0 + s.w - m, s.y0 + m, s.x0 + s.w - m, s.y0 + s.d - m, 0.004);
        line(ctx, p, s.x0 + s.w - m, s.y0 + s.d - m, s.x0 + m, s.y0 + s.d - m, 0.004);
        line(ctx, p, s.x0 + m, s.y0 + s.d - m, s.x0 + m, s.y0 + m, 0.004);
        ctx.stroke();
      }
    }
    return;
  }
  if (s.floor === 'area' || s.floor === 'technical' || s.floor === 'wood' || s.floor === 'deck' || s.floor === 'stone') {
    const l = s.floor === 'area' ? merge(s.color, '#ffffff', 0.62) : s.floor === 'wood' ? '#D6C3A3' : s.floor === 'deck' ? '#C7AE86' : s.floor === 'stone' ? '#D3D7DC' : '#B9C3CF';
    // deck boards and wood in one direction; tiles in two
    const planks = s.floor === 'wood' || s.floor === 'deck';
    const step = s.floor === 'stone' ? 2 : 1;
    joints(ctx, p, s, { stepX: planks ? 0 : step, stepY: planks ? 0.5 : step, color: l, alpha: s.floor === 'technical' ? 0.7 : 0.45 });
  }
}

// The ground outside: lawn, asphalt or stars.
function drawTerrain(ctx, p, scene) {
  const est = scene.style;
  const M = 40;
  const { width, background, input } = scene;
  if (est === 'academy') {
    slab(ctx, p, { x: -M, y: -M, z: -0.6, w: width + M * 2, d: background + M * 2, color: merge(EXTRA.grass, '#000000', 0.08) });
    slab(ctx, p, { x: input.x0 - 0.3, y: background, z: -0.598, w: input.x1 - input.x0 + 0.6, d: 14, color: COLORS.stoneFloor });
    joints(ctx, p, { x0: input.x0 - 0.3, y0: background, w: input.x1 - input.x0 + 0.6, d: 14 }, { stepY: 0.8, locked: 1.2, color: merge(COLORS.stoneFloor, '#000000', 0.3), alpha: 0.6, z: -0.597 });
  } else if (est === 'headquarters') {
    slab(ctx, p, { x: -M, y: -M, z: -0.45, w: width + M * 2, d: background + M * 2, color: EXTRA.asphalt });
    // entrance path with a dashed line
    slab(ctx, p, { x: input.x0 - 1, y: background, z: -0.449, w: input.x1 - input.x0 + 2, d: M, color: merge(EXTRA.asphalt, '#000000', 0.15) });
    ctx.strokeStyle = tone('#F2F2EE', ambience.night ? 0.5 : 1, 0.8);
    ctx.lineWidth = Math.max(1, 2.5 * p.zoom);
    ctx.beginPath();
    const ce = (input.x0 + input.x1) / 2;
    for (let y = background + 1; y < background + M; y += 1.6) line(ctx, p, ce, y, ce, y + 0.8, -0.448);
    ctx.stroke();
    // yellow line around the building
    ctx.strokeStyle = tone(EXTRA.yellow, ambience.night ? 0.6 : 1, 0.9);
    ctx.beginPath();
    line(ctx, p, -0.8, -0.8, width + 0.8, -0.8, -0.448);
    line(ctx, p, width + 0.8, -0.8, width + 0.8, background + 0.8, -0.448);
    line(ctx, p, -0.8, background + 0.8, -0.8, -0.8, -0.448);
    line(ctx, p, -0.8, background + 0.8, input.x0 - 1, background + 0.8, -0.448);
    line(ctx, p, input.x1 + 1, background + 0.8, width + 0.8, background + 0.8, -0.448);
    ctx.stroke();
    // helipad
    const hx = width + 7.5;
    const hy = background / 2 + 2;
    floorCircle(ctx, p, hx, hy, 3.2, -0.448);
    ctx.fillStyle = tone(merge(EXTRA.asphalt, '#000000', 0.2), ambience.night ? 0.45 : 1, 1);
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, 4 * p.zoom);
    ctx.strokeStyle = tone(EXTRA.yellow, ambience.night ? 0.6 : 1, 0.95);
    ctx.stroke();
    for (const [x, y, w, d] of [[hx - 1.0, hy - 1.2, 0.35, 2.4], [hx + 0.65, hy - 1.2, 0.35, 2.4], [hx - 0.65, hy - 0.17, 1.3, 0.34]]) slab(ctx, p, { x, y, z: -0.447, w, d, color: '#F2F2EE' });
  } else if (est === 'station') {
    // stars fixed on the screen
    for (let i = 0; i < 260; i++) {
      const h = hash(`estrella${i}`);
      const x = ((h % 10000) / 10000) * p.width;
      const y = (((h >>> 14) % 10000) / 10000) * p.height;
      const t = 1 + ((h >>> 7) % 3);
      ctx.fillStyle = `rgba(${h % 2 ? '255,255,255' : '190,230,255'},${0.35 + ((h >>> 3) % 60) / 100})`;
      ctx.fillRect(x, y, t * 0.8, t * 0.8);
    }
  }
}

export function drawFloor(ctx, p, scene) {
  const est = scene.style ?? 'office';
  drawTerrain(ctx, p, scene);
  const C = COLORS;
  if (est === 'station') {
    // floating platform with an edge of light
    box(ctx, p, { x: 0, y: 0, z: -1.1, w: scene.width, d: scene.background, h: 1.1, color: C.sideBase, faces: { top: C.hallway }, edge: 0.8 });
    const f = 0.05;
    for (const k of [
      { x: -f, y: -f, w: scene.width + 2 * f, d: f },
      { x: -f, y: scene.background, w: scene.width + 2 * f, d: f },
      { x: -f, y: 0, w: f, d: scene.background },
      { x: scene.width, y: 0, w: f, d: scene.background },
    ]) {
      box(ctx, p, { ...k, z: -0.32, h: 0.07, color: C.coldLight, edge: 0, emits: true });
    }
  } else if (est === 'academy') {
    box(ctx, p, { x: 0, y: 0, z: -0.6, w: scene.width, d: scene.background, h: 0.6, color: merge(C.concrete, '#000000', 0.15), faces: { top: C.hallway }, edge: 0.8 });
  } else {
    box(ctx, p, { x: 0, y: 0, z: -0.45, w: scene.width, d: scene.background, h: 0.45, color: C.sideBase, faces: { top: C.hallway }, edge: 0.8 });
  }
  for (const s of scene.rooms) drawRoom(ctx, p, est, s, scene);
  for (const a of scene.rugs) slab(ctx, p, { x: a.x, y: a.y, z: 0.005, w: a.w, d: a.d, color: a.color });
  for (const t of scene.strips) slab(ctx, p, { x: t.x, y: t.y, z: 0.01, w: t.w, d: t.d, color: tone(t.color, 1.15, 0.55 + 0.45 * ambience.night), emits: true });
}

/** Pools of light on the floor. Only at night. */
export function drawLights(ctx, p, scene, world) {
  const n = ambience.night;
  if (n < 0.02) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const l of scene.lights) {
    let strength = l.always ?? 0;
    if (l.agent) {
      const e = world.statusOf(l.agent);
      strength = e === 'working' ? 0.9 : e === 'waiting' || e === 'query' ? 0.45 : 0.08;
    }
    if (strength <= 0) continue;
    const [sx, sy] = p.a(l.x, l.y, 0);
    const r = (l.radius * 64 * p.zoom) / Math.SQRT2;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.scale(1, 0.5);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, tone(l.color, 1, 0.7 * strength * n));
    g.addColorStop(0.5, tone(l.color, 1, 0.26 * strength * n));
    g.addColorStop(1, tone(l.color, 1, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}
