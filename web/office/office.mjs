// The living office: camera, agents that move according to their state,
// handoffs that fly between desks and selection with the mouse.
import { TH, Projection, ambience, box, floorEllipse, merge, roundedRect, tone } from './iso-engine.mjs';
import { COLORS, applySceneTheme, buildScene, drawLights, drawFloor } from './scene.mjs';

const SPEED = 2.4; // tiles per second
const FONT = '"Avenir Next", Avenir, "Segoe UI", system-ui, sans-serif';
// What each person is built with when their appearance does not say; the theme can change it.
const CHARACTERS_BASE = {
  skins: ['#F1C9A5', '#E0AC83', '#C68A62', '#9C6B4B', '#F5D3B8', '#D79F7A'],
  hairs: ['#2B2420', '#5A3A28', '#1E1B1A', '#7A5537', '#3B3A3F', '#A0703F'],
  hairstyles: ['short', 'quiff', 'bangs', 'curly', 'long', 'ponytail', 'bun'],
  accessories: ['none', 'glasses', 'headphones', 'badge', 'none', 'beard'],
  outfits: ['sweater', 'shirt'],
  blazer: '#2F3848',
};
let SKINS = CHARACTERS_BASE.skins;
let HAIRS = CHARACTERS_BASE.hairs;
let HAIRSTYLES = CHARACTERS_BASE.hairstyles;
let ACCESSORIES = CHARACTERS_BASE.accessories;
let OUTFITS = CHARACTERS_BASE.outfits;
let BLAZER = CHARACTERS_BASE.blazer;

/** Applies a theme to the scene and the people. Whatever it does not bring stays as in «office». */
export function applyTheme(theme) {
  const p = { ...CHARACTERS_BASE, ...(theme?.characters ?? {}) };
  SKINS = p.skins;
  HAIRS = p.hairs;
  HAIRSTYLES = p.hairstyles;
  ACCESSORIES = p.accessories;
  OUTFITS = p.outfits;
  BLAZER = p.blazer;
  applySceneTheme(theme);
}

// A person's appearance: what the configuration says and, for whatever is missing,
// chosen from the id (always the same for the same agent).
function resolveAppearance(a, colorArea) {
  const h = hash(a.id);
  const ap = a.appearance ?? {};
  const director = Boolean(a.coordinator);
  const outfit = ap.outfit ?? (director ? 'blazer' : OUTFITS[(h >>> 3) % OUTFITS.length]);
  return {
    skin: ap.skin ?? SKINS[h % SKINS.length],
    hair: ap.hair ?? HAIRS[(h >>> 4) % HAIRS.length],
    hairstyle: ap.hairstyle ?? HAIRSTYLES[(h >>> 9) % HAIRSTYLES.length],
    outfit,
    clothes: ap.clothes ?? (outfit === 'blazer' ? BLAZER : outfit === 'shirt' ? merge(colorArea, '#ffffff', 0.82) : merge(colorArea, BLAZER, 0.25)),
    shirt: ap.shirt ?? '#F4F6F8',
    pants: ap.pants ?? (outfit === 'blazer' ? '#2B3240' : '#3A4250'),
    accessory: ap.accessory ?? (director ? 'tie' : ACCESSORIES[(h >>> 13) % ACCESSORIES.length]),
  };
}

const VERBS = {
  Read: 'Leyendo',
  Grep: 'Buscando',
  Glob: 'Buscando archivos',
  Write: 'Escribiendo',
  Edit: 'Editando',
  MultiEdit: 'Editando',
  WebSearch: 'Buscando en la web',
  WebFetch: 'Consultando',
  Skill: 'Cargando su skill',
  Bash: 'En la terminal',
  TodoWrite: 'Planeando',
  Task: 'Con un ayudante',
};
const WITH_OBJECT = new Set(['Read', 'Write', 'Edit', 'MultiEdit', 'WebFetch']);

// One color per state, the same in the office, in the legend and in the panel.
// The area's color only says which department each one belongs to.
export const STATES = {
  query: { color: '#C2412D', soft: '#FFF1EC', line: '#EFB7A9', name: 'Te espera', order: 0 },
  working: { color: '#3D4BE0', soft: '#FFFFFF', line: '#C6CBF6', name: 'Trabajando', order: 1 },
  waiting: { color: '#B7791F', soft: '#FFF9EC', line: '#EBD3A2', name: 'Espera a su equipo', order: 2 },
  rest: { color: '#6E6A9E', soft: 'rgba(255,255,255,0.86)', line: 'rgba(110,106,158,0.35)', name: 'En descanso', order: 3 },
  free: { color: '#8A95A5', soft: 'rgba(255,255,255,0.78)', line: 'rgba(31,42,58,0.10)', name: 'Libre', order: 4 },
};
const BUSY = new Set(['working', 'query', 'waiting']);

/** What an agent is doing, in a few words. `long` limits the object (file, site). */
export function detailText(agent, long = 40) {
  if (agent.status === 'waiting') return 'Esperando a su equipo';
  if (agent.status === 'query') return 'Te hizo una pregunta';
  if (agent.status === 'rest') return null;
  if (agent.status !== 'working') return null;
  const d = agent.detail ?? '';
  if (d === 'thinking') return 'Pensando';
  if (d === 'writing') return 'Redactando';
  if (d.startsWith('auto:')) return d.slice(5);
  if (d.startsWith('herramienta:')) {
    const [h, object = ''] = d.slice('herramienta:'.length).split('|');
    const verb = VERBS[h] ?? h.replace(/^mcp__[^_]+__/, '');
    if (!WITH_OBJECT.has(h) || !object) return verb;
    return `${verb} ${object.length > long ? `${object.slice(0, long - 1)}…` : object}`;
  }
  return 'Trabajando';
}

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

const CAMERA_THRESHOLD = { angle: 0.002, zoom: 0.002, panX: 0.4, panY: 0.4 };
const smooth = (current, target, k, dt) => current + (target - current) * (1 - Math.exp(-k * dt));

// «Ana Torres» → «Ana»; «M. Luisa Pérez» → «Pérez».
function shortName(name) {
  const parts = String(name).split(' ');
  if (parts.length === 1 || name.length <= 9) return name;
  return parts[0].replace('.', '').length <= 2 ? parts.at(-1) : parts[0];
}

export class Office {
  constructor(canvas, { onSelect = () => {}, rightMargin = () => 0, lowerMargin = () => 0, plazaData = () => [] } = {}) {
    this.plazaData = plazaData;
    this.nightTarget = 0;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.p = new Projection();
    this.onSelect = onSelect;
    this.rightMargin = rightMargin;
    this.lowerMargin = lowerMargin;
    this.scene = null;
    this.actors = new Map();
    this.agents = new Map();
    this.areas = new Map();
    this.tokens = [];
    this.pulses = [];
    this.selection = null;
    this.above = null;
    this.time = 0;
    this.camera = { angle: 0, zoom: 1, panX: 0, panY: 0 };
    this.target = { angle: 0, zoom: 1, panX: 0, panY: 0 };
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this._last = performance.now();
    this._boxesActor = [];
    this._installInput();
    this._resize = this._resize.bind(this);
    new ResizeObserver(this._resize).observe(canvas);
    this._resize();
    requestAnimationFrame((t) => this._loop(t));
  }

  // ------------------------------------------------------------- data

  load({ areas, agents, default_coordinator, office, theme = null }) {
    this._data = { areas, agents, default_coordinator, office, theme };
    applyTheme(theme);
    this.areas = new Map(areas.map((a) => [a.id, a]));
    this.agents = new Map(agents.map((a) => [a.id, a]));
    const first = !this.scene;
    this.scene = buildScene({ areas, agents, defaultCoordinator: default_coordinator, office });
    this.p.cx = this.scene.width / 2;
    this.p.cy = this.scene.background / 2;
    const previous = this.actors;
    this.actors = new Map();
    for (const a of agents) {
      const workstation = this.scene.workstations.get(a.id);
      const before = previous.get(a.id);
      const h = hash(a.id);
      this.actors.set(a.id, {
        id: a.id,
        x: before?.x ?? workstation.seat.x,
        y: before?.y ?? workstation.seat.y,
        route: [],
        target: 'workstation',
        freeSince: performance.now(),
        coffeeThreshold: 40_000 + (h % 40) * 1000,
        coffeeUntil: 0,
        ap: resolveAppearance(a, this.areas.get(a.area)?.color ?? '#7A869A'),
        phase: (h % 100) / 16,
        looks: before?.looks ?? workstation.looks ?? [0, 1],
      });
    }
    // When the team reloads (after editing an agent, for example) the camera you moved is respected.
    if (first || !this.moved) this.frame(first);
  }

  /** The data the scene was built with (to draw thumbnails of other themes). */
  sceneData() {
    return this._data ?? null;
  }

  /** Preview of a theme without saving it; null goes back to the saved theme. */
  previewTheme(theme = null) {
    const d = this._data;
    if (!d) return;
    this.load({ ...d, theme: theme ?? d.theme });
    this._data = d;
  }

  /** Preview of an appearance while it is edited; null goes back to the saved one. */
  previewAppearance(id, appearance = null) {
    const actor = this.actors.get(id);
    const a = this.agents.get(id);
    if (!actor || !a) return;
    actor.ap = resolveAppearance(appearance ? { ...a, appearance } : a, this.areas.get(a.area)?.color ?? '#7A869A');
  }

  updateAgent(a) {
    const before = this.agents.get(a.id);
    this.agents.set(a.id, a);
    const actor = this.actors.get(a.id);
    if (!actor) return;
    if (a.status === 'free' && before?.status !== 'free') actor.freeSince = performance.now();
  }

  /** An envelope that flies from one desk to another (or from/to the request box). */
  handoff({ from, to, type, title }) {
    if (!this.scene) return;
    const color = type === 'question' ? '#E9A93A' : this.areas.get(this.agents.get(type === 'delivery' ? from : to)?.area)?.color ?? '#3D4BE0';
    this.tokens.push({ from, to, type, title, color, start: this.time, duration: this.reduceMotion ? 0.35 : 1.7, trail: [] });
  }

  /** Where a free agent is, for the profile ("en la cocina"). */
  placeOf(id) {
    const actor = this.actors.get(id);
    if (!actor) return null;
    if (actor.walking) return actor.target === 'rest' ? 'va a tomarse una pausa' : 'vuelve a su puesto';
    if (actor.target === 'rest') return this.scene.rest[actor.restPoint]?.place ?? 'en la plaza';
    return 'en su puesto';
  }

  select(id) {
    this.selection = id;
  }

  // ------------------------------------------------------------- camera

  rotate(direction) {
    this.target.angle += (direction * Math.PI) / 2;
  }

  zoom(factor, sx = null, sy = null) {
    this.moved = true;
    const updated = Math.min(2.6, Math.max(0.15, this.target.zoom * factor));
    if (sx !== null) {
      // keep the point under the cursor fixed
      const cx = this.p.width / 2 + this.target.panX;
      const cy = this.p.height / 2 + this.target.panY;
      const f = updated / this.target.zoom;
      this.target.panX += (sx - cx) * (1 - f);
      this.target.panY += (sy - cy) * (1 - f);
    }
    this.target.zoom = updated;
  }

  move(dx, dy) {
    this.moved = true;
    this.target.panX += dx;
    this.target.panY += dy;
  }

  /** Reframes only if the camera is still where the last framing left it. */
  reframeIfIntact() {
    if (!this.moved) this.frame();
  }

  frame(immediate = false) {
    if (!this.scene || !this.p.width) return;
    this.moved = false;
    const freeW = this.p.width - this.rightMargin() - 40;
    const freeH = this.p.height - this.lowerMargin() - 60;
    const mapW = ((this.scene.width + this.scene.background) * 64) / 2;
    const mapH = ((this.scene.width + this.scene.background) * TH) / 2 + 90;
    const zoom = Math.max(0.12, Math.min(1.6, Math.min(freeW / mapW, freeH / mapH)));
    this.target.zoom = zoom;
    this.target.panX = -this.rightMargin() / 2;
    this.target.panY = -this.lowerMargin() / 2 + 28; // the header takes the top strip
    if (immediate) Object.assign(this.camera, this.target);
  }

  // ------------------------------------------------------------- loop

  _resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    this.dpr = dpr;
    const first = !this.p.width;
    this.p.width = r.width;
    this.p.height = r.height;
    if (first) this.frame(true);
  }

  _loop(now) {
    const dt = Math.min(0.05, (now - this._last) / 1000);
    this._last = now;
    this.time += dt;
    if (this.scene) {
      try {
        this._animateCamera(dt);
        this._animateAmbience(dt);
        this._moveActors(dt, now);
        this._draw();
      } catch (err) {
        // A broken frame must not freeze the office; it is reported once.
        if (!this._reportedError) console.error('[oficina]', err);
        this._reportedError = true;
      }
    }
    requestAnimationFrame((t) => this._loop(t));
  }

  /** Day (false) or night (true). The light changes in one second. */
  setNight(night, immediate = false) {
    this.nightTarget = night ? 1 : 0;
    if (immediate || this.reduceMotion) ambience.night = this.nightTarget;
  }

  _animateAmbience(dt) {
    const v = smooth(ambience.night, this.nightTarget, 4, dt);
    ambience.night = Math.abs(v - this.nightTarget) < 0.01 ? this.nightTarget : v;
  }

  _animateCamera(dt) {
    const k = this.reduceMotion ? 60 : 9;
    for (const key of ['angle', 'zoom', 'panX', 'panY']) {
      const v = smooth(this.camera[key], this.target[key], k, dt);
      // When it is a hair away from the target it settles: otherwise the camera keeps
      // moving by fractions of a pixel and the floors and signs flicker.
      this.camera[key] = Math.abs(this.target[key] - v) < CAMERA_THRESHOLD[key] ? this.target[key] : v;
    }
    Object.assign(this.p, { zoom: this.camera.zoom, panX: this.camera.panX, panY: this.camera.panY, angle: this.camera.angle });
    this.p.update();
  }

  _moveActors(dt, now) {
    const busy = new Set([...this.actors.values()].filter((a) => a.target === 'rest').map((a) => a.restPoint));
    for (const actor of this.actors.values()) {
      const agent = this.agents.get(actor.id);
      const workstation = this.scene.workstations.get(actor.id);
      const inDesk = actor.target === 'workstation';
      const canRest = agent.type !== 'automaton' && !this.reduceMotion && this.scene.rest.length;

      const rests = agent.status === 'rest';
      if (agent.status !== 'free' && !rests && !inDesk) {
        this._goTo(actor, 'workstation', workstation.seat);
      } else if ((agent.status === 'free' || rests) && inDesk && !actor.route.length && canRest) {
        // With a rest order they leave at once; on their own, only after being free for a while.
        if (rests || now - actor.freeSince > actor.coffeeThreshold) {
          const free = this.scene.rest.map((_, i) => i).filter((i) => !busy.has(i));
          if (free.length) {
            const chosen = free[(hash(actor.id) + Math.floor(now / 1000)) % free.length];
            busy.add(chosen);
            actor.restPoint = chosen;
            actor.coffeeUntil = now + 25_000 + (hash(actor.id) % 30) * 1000;
            this._goTo(actor, 'rest', this.scene.rest[chosen]);
          } else {
            actor.freeSince = now;
          }
        }
      } else if (actor.target === 'rest' && !rests && !actor.route.length && now > actor.coffeeUntil) {
        actor.freeSince = now;
        this._goTo(actor, 'workstation', workstation.seat);
      }

      let progress = SPEED * dt;
      while (actor.route.length && progress > 0) {
        const next = actor.route[0];
        const dx = next.x - actor.x;
        const dy = next.y - actor.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= progress) {
          actor.x = next.x;
          actor.y = next.y;
          actor.route.shift();
          progress -= dist;
        } else {
          actor.x += (dx / dist) * progress;
          actor.y += (dy / dist) * progress;
          progress = 0;
        }
        if (dist > 0.001) actor.looks = Math.abs(dx) > Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
      }
      actor.walking = actor.route.length > 0;
    }
  }

  _goTo(actor, target, point) {
    actor.target = target;
    if (target !== 'rest') actor.restPoint = null;
    if (this.reduceMotion) {
      actor.x = point.x;
      actor.y = point.y;
      actor.route = [];
      return;
    }
    actor.route = this.scene.path({ x: actor.x, y: actor.y }, point);
  }

  // ------------------------------------------------------------- drawing

  _world() {
    return {
      time: this.time,
      statusOf: (id) => this.agents.get(id)?.status,
      dpr: this.dpr,
      plaza: () => {
        try {
          return this.plazaData();
        } catch {
          return [];
        }
      },
      screenColor: (id, color) => {
        const e = this.agents.get(id)?.status;
        if (e === 'working') return merge(color, '#ffffff', 0.15 + 0.08 * Math.sin(this.time * 3 + hash(id)));
        if (e === 'waiting' || e === 'query') return '#E9A93A';
        return COLORS.offScreen;
      },
    };
  }

  _draw() {
    const { ctx, p } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, p.width, p.height);

    drawFloor(ctx, p, this.scene);
    const world = this._world();
    drawLights(ctx, p, this.scene, world);
    this._drawFloorSelection();

    const list = [];
    for (const piece of this.scene.pieces) list.push({ k: p.depth(piece.x, piece.y) + (piece.skew ?? 0), draw: () => piece.draw(ctx, p, world) });
    for (const actor of this.actors.values()) list.push({ k: p.depth(actor.x, actor.y), draw: () => this._drawActor(actor) });
    list.sort((a, b) => a.k - b.k);
    this._boxesActor = [];
    for (const item of list) item.draw();

    // Halos go over the furniture: when they sit, the desks would cover the floor.
    this._drawHalos();
    this._planCards();
    this._drawSigns();
    this._drawCards();
    this._drawTokens();
  }

  _drawFloorSelection() {
    const { ctx, p } = this;
    for (const id of [this.selection, this.above]) {
      const actor = id && this.actors.get(id);
      if (!actor) continue;
      const area = this.areas.get(this.agents.get(id)?.area);
      floorEllipse(ctx, p, actor.x, actor.y, 0.55);
      ctx.fillStyle = tone(area?.color ?? '#3D4BE0', 1, id === this.selection ? 0.28 : 0.14);
      ctx.fill();
      ctx.strokeStyle = tone(area?.color ?? '#3D4BE0', 0.8, 0.9);
      ctx.lineWidth = Math.max(1, 1.6 * p.zoom);
      ctx.stroke();
    }
    for (const pulse of this.pulses) {
      const u = (this.time - pulse.start) / 0.9;
      if (u > 1) continue;
      floorEllipse(ctx, p, pulse.x, pulse.y, 0.4 + u * 1.2);
      ctx.strokeStyle = tone(pulse.color, 0.9, 1 - u);
      ctx.lineWidth = Math.max(1, 2 * p.zoom);
      ctx.stroke();
    }
    this.pulses = this.pulses.filter((x) => this.time - x.start < 0.9);
  }

  _drawActor(actor) {
    const { ctx, p } = this;
    const agent = this.agents.get(actor.id);
    const area = this.areas.get(agent.area);
    const color = area?.color ?? '#888888';
    const workstation = this.scene.workstations.get(actor.id);
    const off = this._highlighted && this._highlighted !== agent.status && actor.id !== this.selection;
    ctx.save();
    if (off) ctx.globalAlpha = 0.3;
    try {
      if (agent.type === 'automaton') return this._drawRobot(actor, agent, color);
      // At night people get darker less than the furniture: they stay readable.
      const night = ambience.night;
      ambience.night = night * 0.5;
      try {
        this._drawPerson(actor, agent, color, workstation);
      } finally {
        ambience.night = night;
      }
    } finally {
      ctx.restore();
    }
  }

  _drawPerson(actor, agent, color, workstation) {
    const { ctx, p } = this;
    const ap = actor.ap;
    const t = this.time + actor.phase;
    const still = this.reduceMotion;
    const point = actor.target === 'rest' ? this.scene.rest[actor.restPoint] : null;
    const atSeat = actor.target === 'workstation' && !['console', 'footer'].includes(workstation.type) && Math.hypot(actor.x - workstation.seat.x, actor.y - workstation.seat.y) < 0.05;
    const seated = !actor.walking && (atSeat || Boolean(point?.seated));
    const isOnBreak = !actor.walking && Boolean(point);

    // Where it looks: when walking, where it goes; when still, towards its desk or the table.
    let [fx, fy] = actor.looks;
    if (!actor.walking) {
      const m = actor.target === 'workstation' ? workstation.looks : point?.looks;
      if (m) [fx, fy] = m;
    }
    const lx = -fy;
    const ly = fx;

    // Pose according to what it is really doing.
    const d = agent.detail ?? '';
    let pose = 'still';
    if (actor.walking) pose = 'walk';
    else if (isOnBreak) pose = 'coffee';
    else if (agent.status === 'query') pose = 'mano';
    else if (agent.status === 'working' && atSeat) pose = d === 'thinking' ? 'think' : /^herramienta:(Read|Grep|Glob|WebSearch|WebFetch|Skill)/.test(d) ? 'read' : 'type';

    const x = actor.x;
    const y = actor.y;
    const step = pose === 'walk' && !still ? Math.sin(t * 9) : 0;
    const bounce = pose === 'walk' && !still ? Math.abs(Math.sin(t * 9)) * 0.035 : 0;
    const breathes = still || pose === 'walk' ? 0 : Math.sin(t * 1.6) * 0.006;

    const parts = [];
    // a: forward, b: sideways (left +), in tiles.
    const piece = (a, b, long, width, z, h, c, extra = {}) => {
      const cx = x + fx * a + lx * b;
      const cy = y + fy * a + ly * b;
      const w = fx ? long : width;
      const dd = fx ? width : long;
      parts.push({ k: p.depth(cx, cy) + z * 0.02, c: { x: cx - w / 2, y: cy - dd / 2, z, w, d: dd, h, color: c, edge: 0.62, ...extra } });
    };

    const { skin, hair, clothes, shirt, pants, outfit, hairstyle, accessory } = ap;
    const shoe = '#262B33';
    let zT;
    let hT;
    if (seated) {
      for (const s of [-1, 1]) {
        piece(0.15, s * 0.1, 0.34, 0.14, 0.44, 0.12, pants, { edge: 0 });
        piece(0.29, s * 0.1, 0.12, 0.13, 0.06, 0.38, pants, { edge: 0 });
        piece(0.33, s * 0.1, 0.2, 0.13, 0, 0.06, shoe, { edge: 0 });
      }
      zT = 0.5;
      hT = 0.42;
    } else {
      for (const s of [-1, 1]) {
        piece(s * step * 0.1 + 0.03, s * 0.1, 0.2, 0.13, bounce * 0.3, 0.06, shoe, { edge: 0 });
        piece(s * step * 0.1, s * 0.1, 0.15, 0.13, 0.06, 0.34 + bounce, pants, { edge: 0 });
      }
      zT = 0.4 + bounce;
      hT = 0.46;
    }
    hT += breathes;
    // torso and garment
    piece(0, 0, 0.26, 0.42, zT, hT, clothes);
    const front = 0.131;
    if (outfit === 'blazer') {
      piece(front, 0, 0.012, 0.13, zT + 0.12, hT - 0.12, shirt, { edge: 0 });
      if (accessory === 'tie') piece(front + 0.006, 0, 0.012, 0.045, zT + 0.14, hT - 0.17, color, { edge: 0 });
    } else if (outfit === 'shirt') {
      for (const s of [-1, 1]) piece(front, s * 0.05, 0.012, 0.07, zT + hT - 0.06, 0.05, tone(clothes, 0.88), { edge: 0 });
      piece(front, 0, 0.012, 0.012, zT + 0.06, hT - 0.12, tone(clothes, 0.85), { edge: 0 });
    } else {
      piece(0.04, 0, 0.18, 0.22, zT + hT - 0.01, 0.025, shirt, { edge: 0 });
    }
    if (accessory === 'badge') {
      piece(front + 0.004, 0.1, 0.012, 0.09, zT + 0.16, 0.12, '#FFFFFF', { edge: 0.7 });
      piece(front + 0.01, 0.1, 0.012, 0.09, zT + 0.24, 0.03, color, { edge: 0 });
    }
    const shoulder = zT + hT;
    const sleeve = clothes;

    // arms
    const hanging = (s, forward = 0) => {
      piece(forward, s * 0.265, 0.12, 0.1, shoulder - 0.32, 0.3, sleeve, { edge: 0 });
      piece(forward, s * 0.265, 0.1, 0.09, shoulder - 0.41, 0.09, skin, { edge: 0 });
    };
    const onFront = (s, rises = 0) => {
      piece(0.2, s * 0.2, 0.3, 0.1, shoulder - 0.3 + rises, 0.09, sleeve, { edge: 0 });
      piece(0.39, s * 0.2, 0.09, 0.09, shoulder - 0.3 + rises, 0.08, skin, { edge: 0 });
    };
    if (pose === 'walk') {
      hanging(-1, step * 0.09);
      hanging(1, -step * 0.09);
    } else if (pose === 'type') {
      onFront(-1, still ? 0 : Math.abs(Math.sin(t * 17)) * 0.03);
      onFront(1, still ? 0 : Math.abs(Math.cos(t * 17)) * 0.03);
    } else if (pose === 'read') {
      onFront(-1);
      onFront(1);
    } else if (pose === 'think') {
      hanging(-1);
      piece(0.13, 0.13, 0.1, 0.1, shoulder - 0.2, 0.26, sleeve, { edge: 0 });
      piece(0.15, 0.1, 0.09, 0.09, shoulder + 0.06, 0.08, skin, { edge: 0 });
    } else if (pose === 'mano') {
      hanging(-1);
      const waves = still ? 0 : Math.sin(t * 5) * 0.035;
      piece(0, 0.265 + waves, 0.11, 0.1, shoulder - 0.06, 0.36, sleeve, { edge: 0 });
      piece(0, 0.265 + waves, 0.1, 0.09, shoulder + 0.3, 0.09, skin, { edge: 0 });
    } else if (pose === 'coffee') {
      hanging(-1);
      const sip = !still && Math.sin(t * 0.9) > 0.75 ? 0.2 : 0;
      piece(0.17, 0.2, 0.22, 0.1, shoulder - 0.3 + sip, 0.09, sleeve, { edge: 0 });
      piece(0.3, 0.2, 0.09, 0.09, shoulder - 0.24 + sip, 0.11, '#FFFFFF', { edge: 0.75 });
    } else {
      hanging(-1);
      hanging(1);
    }

    // neck, head and face
    const aH = pose === 'read' ? 0.03 : 0;
    piece(aH, 0, 0.12, 0.12, shoulder, 0.04, skin, { edge: 0 });
    const zH = shoulder + 0.03 + (pose === 'think' && !still ? Math.sin(t * 1.2) * 0.008 : 0);
    const C = 0.36; // side of the head
    const m = C / 2;
    piece(aH, 0, C, C, zH, 0.34, skin, { edge: 0.8 });
    const face = aH + m + 0.003;
    const blinks = !still && t % 4.3 < 0.13;
    if (!blinks) for (const s of [-1, 1]) piece(face, s * 0.08, 0.008, 0.05, zH + 0.15, 0.06, '#1F2A3A', { edge: 0 });
    for (const s of [-1, 1]) piece(face + 0.001, s * 0.08, 0.008, 0.07, zH + 0.235, 0.02, tone(hair, 0.85), { edge: 0 });
    if (accessory !== 'beard') piece(face, 0, 0.008, 0.08, zH + 0.07, 0.016, '#A95C52', { edge: 0 });

    // hair: there is always a cap, nape and sideburns; the hairstyle adds its own
    const layer = hairstyle === 'curly' ? 0.11 : 0.08;
    piece(aH - 0.01, 0, C + 0.02, C + 0.03, zH + 0.3, layer, hair, { edge: 0.75 });
    piece(aH - m - 0.015, 0, 0.03, C + 0.03, zH + 0.1, 0.22, hair, { edge: 0 });
    for (const s of [-1, 1]) piece(aH - 0.05, s * (m + 0.012), 0.26, 0.022, zH + 0.17, 0.15, hair, { edge: 0 });
    if (hairstyle === 'quiff') piece(aH + 0.08, 0, 0.18, C - 0.02, zH + 0.37, 0.08, hair, { edge: 0.75 });
    if (hairstyle === 'bangs') piece(face + 0.004, 0, 0.012, C - 0.04, zH + 0.25, 0.07, hair, { edge: 0 });
    if (hairstyle === 'curly') for (const [u, v] of [[-0.09, -0.09], [-0.09, 0.09], [0.07, -0.09], [0.07, 0.09]]) piece(aH + u, v, 0.15, 0.15, zH + 0.39, 0.07, hair, { edge: 0.75 });
    if (hairstyle === 'long') {
      piece(aH - m - 0.03, 0, 0.05, C + 0.04, zH - 0.18, 0.5, hair, { edge: 0 });
      for (const s of [-1, 1]) piece(aH - 0.04, s * (m + 0.016), 0.28, 0.026, zH - 0.08, 0.38, hair, { edge: 0 });
    }
    if (hairstyle === 'ponytail') {
      piece(aH - m - 0.07, 0, 0.1, 0.1, zH + 0.0, 0.28, hair, { edge: 0.7 });
      piece(aH - m - 0.04, 0, 0.05, 0.11, zH + 0.26, 0.04, color, { edge: 0 });
    }
    if (hairstyle === 'bun') piece(aH - 0.1, 0, 0.17, 0.17, zH + 0.38, 0.13, hair, { edge: 0.75 });

    // head accessories
    if (accessory === 'glasses') {
      const frame = '#2A2F38';
      for (const s of [-1, 1]) {
        piece(face + 0.006, s * 0.08, 0.008, 0.11, zH + 0.205, 0.014, frame, { edge: 0 });
        piece(face + 0.006, s * 0.08, 0.008, 0.11, zH + 0.12, 0.012, frame, { edge: 0 });
        piece(face + 0.006, s * 0.135, 0.008, 0.012, zH + 0.12, 0.1, frame, { edge: 0 });
      }
      piece(face + 0.006, 0, 0.008, 0.05, zH + 0.19, 0.012, frame, { edge: 0 });
    }
    if (accessory === 'headphones') {
      const black = '#2A2F38';
      piece(aH - 0.02, 0, 0.06, C + 0.08, zH + 0.39, 0.04, black, { edge: 0 });
      for (const s of [-1, 1]) {
        piece(aH - 0.02, s * (m + 0.03), 0.05, 0.03, zH + 0.22, 0.2, black, { edge: 0 });
        piece(aH - 0.02, s * (m + 0.03), 0.15, 0.05, zH + 0.1, 0.15, color, { edge: 0.7 });
      }
    }
    if (accessory === 'beard') {
      piece(aH + 0.05, 0, C - 0.08, C + 0.02, zH - 0.02, 0.1, hair, { edge: 0 });
      piece(face + 0.004, 0, 0.012, C - 0.06, zH - 0.01, 0.09, hair, { edge: 0 });
    }

    // shadow, and drawing from back to front
    floorEllipse(ctx, p, x, y, 0.32);
    ctx.fillStyle = 'rgba(31,42,58,0.16)';
    ctx.fill();
    parts.sort((a, b) => a.k - b.k);
    for (const part of parts) box(ctx, p, part.c);

    const [sx1, sy1] = p.a(x, y, 0);
    const [, sy2] = p.a(x, y, zH + 0.48);
    const middle = 0.3 * 64 * p.zoom;
    this._boxesActor.push({ id: actor.id, x: sx1 - middle, y: sy2, w: middle * 2, h: sy1 - sy2 + 6 * p.zoom, top: [sx1, sy2] });
  }

  _drawRobot(actor, agent, color) {
    const { ctx, p } = this;
    const x = actor.x;
    const y = actor.y;
    const working = agent.status === 'working';
    const floats = this.reduceMotion ? 0 : Math.sin(this.time * 3 + actor.phase) * 0.02;
    floorEllipse(ctx, p, x, y, 0.34);
    ctx.fillStyle = 'rgba(31,42,58,0.16)';
    ctx.fill();
    box(ctx, p, { x: x - 0.26, y: y - 0.22, z: 0, w: 0.52, d: 0.44, h: 0.14, color: '#3A4250', edge: 0 });
    box(ctx, p, { x: x - 0.22, y: y - 0.2, z: 0.16 + floats, w: 0.44, d: 0.4, h: 0.5, color: '#B8C2CE' });
    const zc = 0.68 + floats;
    const visor = working ? tone(color, 1.25 + 0.15 * Math.sin(this.time * 8)) : '#2A3442';
    box(ctx, p, { x: x - 0.18, y: y - 0.17, z: zc, w: 0.36, d: 0.34, h: 0.3, color: '#D3DAE3', faces: { '+y': visor, '+x': '#C3CBD6', emits: working ? ['+y'] : [] } });
    box(ctx, p, { x: x - 0.02, y: y - 0.02, z: zc + 0.3, w: 0.04, d: 0.04, h: 0.16, color: COLORS.metal, edge: 0 });
    box(ctx, p, { x: x - 0.05, y: y - 0.05, z: zc + 0.46, w: 0.1, d: 0.1, h: 0.08, color: working ? '#3DDC97' : '#8996A6', edge: 0, emits: working });
    const [sx1, sy1] = p.a(x, y, 0);
    const [, sy2] = p.a(x, y, zc + 0.6);
    const middle = 0.3 * 64 * p.zoom;
    this._boxesActor.push({ id: actor.id, x: sx1 - middle, y: sy2, w: middle * 2, h: sy1 - sy2 + 6 * p.zoom, top: [sx1, sy2] });
  }

  _drawSigns() {
    const { ctx, p } = this;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    const view = { x0: 10, x1: p.width - this.rightMargin() - 10, y0: 66, y1: p.height - this.lowerMargin() - 4 };
    for (const room of this.scene.rooms) {
      if (!room.main && p.zoom < 0.5) continue;
      const size = room.main ? Math.max(11, Math.min(18, 15 * p.zoom)) : Math.max(9.5, Math.min(13, 11 * p.zoom));
      ctx.font = `${room.main ? 600 : 500} ${size}px ${FONT}`;
      // The sign goes in the middle of the room's edge closest to the viewer,
      // a little inwards: so it stays inside the room at any rotation.
      const m = 0.8;
      const r = room.sign ?? room;
      const edges = [
        [r.x0 + r.w / 2, r.y0 + m],
        [r.x0 + r.w - m, r.y0 + r.d / 2],
        [r.x0 + r.w / 2, r.y0 + r.d - m],
        [r.x0 + m, r.y0 + r.d / 2],
      ];
      edges.sort((a, b) => p.depth(b[0], b[1]) - p.depth(a[0], a[1]));
      const textWidth = ctx.measureText(room.name).width;
      const freeOfLabels = (x, y) => ![...this._labels.values()].some((o) => x - textWidth / 2 < o.bx + o.w && o.bx < x + textWidth / 2 && y - size / 2 < o.by + o.h && o.by < y + size / 2);
      const best = edges.find((b) => freeOfLabels(...p.a(b[0], b[1], 0))) ?? edges[0];
      const [sx, sy] = p.a(best[0], best[1], 0);
      const width = textWidth;
      const fits = (x, y) => x - width / 2 >= view.x0 && x + width / 2 <= view.x1 && y - size / 2 >= view.y0 && y + size / 2 <= view.y1;
      let tx = sx;
      let ty = sy;
      if (!fits(tx, ty)) {
        // With the camera close the corner falls off the screen: the sign
        // moves to the visible point of the room closest to that corner.
        let smaller = Infinity;
        let found = null;
        for (let i = r.x0 + m; i <= r.x0 + r.w - m; i += 0.5) {
          for (let j = r.y0 + m; j <= r.y0 + r.d - m; j += 0.5) {
            const dist = (i - best[0]) ** 2 + (j - best[1]) ** 2;
            if (dist >= smaller) continue;
            const [qx, qy] = p.a(i, j, 0);
            if (fits(qx, qy)) {
              smaller = dist;
              found = [qx, qy];
            }
          }
        }
        if (!found) continue;
        [tx, ty] = found;
      }
      tx = Math.round(tx);
      ty = Math.round(ty);
      ctx.lineWidth = 3;
      const night = ambience.night > 0.5;
      ctx.strokeStyle = night ? 'rgba(12,17,30,0.85)' : 'rgba(247,249,251,0.85)';
      ctx.strokeText(room.name, tx, ty);
      ctx.fillStyle = night ? (room.main ? tone(room.color, 1.45) : '#AEB9C8') : room.main ? tone(room.color, 0.6) : '#6B7787';
      ctx.fillText(room.name, tx, ty);
    }
  }

  // Halo on the floor: from afar you see who is busy without reading anything.
  // Working: blue disk and wave. Waiting for you: faster red wave.
  // Waiting for its team: dotted amber ring that turns slowly. Free: nothing.
  _drawHalos() {
    const { ctx, p } = this;
    const still = this.reduceMotion;
    for (const actor of this.actors.values()) {
      const agent = this.agents.get(actor.id);
      const e = STATES[agent.status];
      if (!e || !BUSY.has(agent.status)) continue;
      const off = this._highlighted && this._highlighted !== agent.status;
      const a = off ? 0.25 : 1;
      const width = Math.max(1, 1.8 * p.zoom);
      floorEllipse(ctx, p, actor.x, actor.y, 0.5);
      ctx.fillStyle = tone(e.color, 1, (agent.status === 'waiting' ? 0.08 : 0.14) * a);
      ctx.fill();
      if (agent.status === 'waiting') {
        ctx.save();
        ctx.setLineDash([5 * p.zoom + 2, 4 * p.zoom + 2]);
        ctx.lineDashOffset = still ? 0 : -this.time * 8;
        floorEllipse(ctx, p, actor.x, actor.y, 0.56);
        ctx.strokeStyle = tone(e.color, 1, 0.85 * a);
        ctx.lineWidth = width;
        ctx.stroke();
        ctx.restore();
        continue;
      }
      floorEllipse(ctx, p, actor.x, actor.y, 0.5);
      ctx.strokeStyle = tone(e.color, 1, 0.75 * a);
      ctx.lineWidth = width;
      ctx.stroke();
      if (still) continue;
      const period = agent.status === 'query' ? 1.1 : 2.2;
      const u = ((this.time + hash(actor.id) % 10 / 10) % period) / period;
      floorEllipse(ctx, p, actor.x, actor.y, 0.5 + u * 0.55);
      ctx.strokeStyle = tone(e.color, 1, (1 - u) * 0.6 * a);
      ctx.lineWidth = width;
      ctx.stroke();
    }
  }

  /** Highlights the agents in a state (or nobody with null): the rest are dimmed. */
  highlight(status) {
    this._highlighted = status || null;
  }

  // One card per agent, over its head.
  // Busy: state icon, name and what it is doing, with a border in the state's color.
  // Free or resting: only the name, discreet; if it collides with another card it is hidden.
  _planCards() {
    const { ctx, p } = this;
    const completeNames = p.zoom > 0.62;
    const range = (id) => {
      const e = this.agents.get(id)?.status;
      if (e === 'query') return 0;
      if (id === this.selection || id === this.above) return 1;
      return 2 + (STATES[e]?.order ?? 5);
    };
    const order = [...this._boxesActor].sort((a, b) => range(a.id) - range(b.id));
    const placed = [];
    this._labels = new Map();
    for (const box of order) {
      const agent = this.agents.get(box.id);
      const status = STATES[agent.status] ? agent.status : 'free';
      const highlighted = box.id === this.selection || box.id === this.above;
      const busy = BUSY.has(status);
      if (this._highlighted && this._highlighted !== status && !highlighted) continue;
      const size = Math.max(11, Math.min(14, 12.5 * p.zoom));
      const name = completeNames || highlighted || busy ? agent.name : shortName(agent.name);
      const detail = busy ? detailText(agent, highlighted ? 34 : 22) : status === 'rest' ? 'En descanso' : null;
      let text = detail ?? '';
      if (detail === 'Pensando' && !this.reduceMotion) text += '.'.repeat(1 + (Math.floor(this.time * 2.5) % 3));
      ctx.font = `700 ${size}px ${FONT}`;
      const wName = ctx.measureText(name).width;
      ctx.font = `500 ${size - 1}px ${FONT}`;
      const wDetail = detail ? Math.max(ctx.measureText(text).width, detail === 'Pensando' ? ctx.measureText('Pensando...').width : 0) : 0;
      const icon = busy || status === 'rest' ? size * 1.45 : size * 0.55;
      const pad = size * 0.6;
      const w = Math.round(pad + icon + size * 0.5 + Math.max(wName, wDetail) + pad);
      const h = Math.round(detail ? size * 3.05 : size * 1.75);
      const bounce = status === 'query' && !this.reduceMotion ? Math.abs(Math.sin(this.time * 3.2)) * 3 : 0;
      let bx = Math.round(box.top[0] - w / 2);
      let by = Math.round(box.top[1] - h - 9 - bounce);
      const collides = (x, y) => placed.some((o) => x < o.bx + o.w + 2 && o.bx < x + w + 2 && y < o.by + o.h + 2 && o.by < y + h + 2);
      let run = false;
      if (collides(bx, by)) {
        if (busy || highlighted) {
          // Busy ones are never hidden: they move up until they find room.
          for (let i = 0; i < 6 && collides(bx, by); i++) by -= Math.round(h * 0.55);
        } else {
          // Discreet ones look for a gap nearby (above or to one side) with a line to their head;
          // they are hidden only if they fit nowhere.
          const rises = Math.round(h + 4);
          const side = Math.round(w / 2 + 6);
          const gap = [[0, -rises], [-side, 0], [side, 0], [-side, -rises], [side, -rises], [0, -2 * rises]].find(([dx, dy]) => !collides(bx + dx, by + dy));
          if (!gap) continue;
          bx += gap[0];
          by += gap[1];
          run = true;
        }
      }
      const et = { id: box.id, name, text, status, busy, highlighted, run, size, icon, pad, w, h, bx, by, top: box.top };
      placed.push(et);
      this._labels.set(box.id, et);
    }
  }

  _drawCards() {
    const { ctx } = this;
    // Discreet ones first, busy ones on top.
    const list = [...this._labels.values()].sort((a, b) => Number(a.busy || a.highlighted) - Number(b.busy || b.highlighted));
    for (const et of list) {
      const agent = this.agents.get(et.id);
      const area = this.areas.get(agent.area);
      const e = STATES[et.status];
      const { size, w, h, bx, by, pad, icon } = et;
      const off = this._highlighted && this._highlighted !== et.status && !et.highlighted;
      ctx.save();
      ctx.globalAlpha = off ? 0.28 : 1;
      const radius = Math.min(h / 2, size * 0.9);
      if (et.busy || et.highlighted) {
        ctx.shadowColor = 'rgba(31,42,58,0.22)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetY = 3;
      }
      if (et.run) {
        // A label moved so it does not cover another: a thin line joins it to its head.
        ctx.beginPath();
        ctx.moveTo(Math.max(bx + 4, Math.min(bx + w - 4, et.top[0])), by + h);
        ctx.lineTo(et.top[0], et.top[1] - 4);
        ctx.strokeStyle = e.line;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      roundedRect(ctx, bx, by, w, h, radius);
      ctx.fillStyle = et.highlighted && !et.busy ? '#FFFFFF' : e.soft;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = et.busy ? 1.5 : 1;
      ctx.strokeStyle = et.highlighted ? tone(area?.color ?? e.color, 0.85) : e.line;
      ctx.stroke();
      if (et.busy) {
        // Little beak towards the head: the card belongs to that person.
        const px = Math.max(bx + radius, Math.min(bx + w - radius, et.top[0]));
        ctx.beginPath();
        ctx.moveTo(px - 5, by + h - 0.5);
        ctx.lineTo(px, by + h + 6);
        ctx.lineTo(px + 5, by + h - 0.5);
        ctx.closePath();
        ctx.fillStyle = e.soft;
        ctx.fill();
        ctx.strokeStyle = e.line;
        ctx.stroke();
        ctx.fillRect(px - 4.5, by + h - 2.5, 9, 2.5);
      }
      // State icon.
      const ix = bx + pad + icon / 2;
      const iy = by + h / 2;
      if (et.busy || et.status === 'rest') this._statusIcon(et.status, ix, iy, icon / 2);
      else {
        ctx.beginPath();
        ctx.arc(ix, iy, icon / 2, 0, Math.PI * 2);
        ctx.fillStyle = area?.color ?? e.color;
        ctx.fill();
      }
      // Name (and what it is doing).
      const tx = bx + pad + icon + size * 0.5;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      if (et.text) {
        ctx.font = `700 ${size}px ${FONT}`;
        ctx.fillStyle = '#1F2A3A';
        ctx.fillText(et.name, tx, by + h * 0.34);
        ctx.font = `500 ${size - 1}px ${FONT}`;
        ctx.fillStyle = et.status === 'query' ? '#9E3020' : et.status === 'waiting' ? '#8A5A12' : '#4A5568';
        ctx.fillText(et.text, tx, by + h * 0.7);
      } else {
        ctx.font = `${et.highlighted ? 700 : 600} ${size}px ${FONT}`;
        ctx.fillStyle = et.highlighted ? '#1F2A3A' : '#5B6677';
        ctx.fillText(et.name, tx, by + h / 2 + 0.5);
      }
      ctx.restore();
    }
  }

  _statusIcon(status, x, y, r) {
    const { ctx } = this;
    const e = STATES[status];
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = e.color;
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.fillStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(1.4, r * 0.22);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (status === 'working') {
      // Spinning arc: it is working right now.
      const g = this.reduceMotion ? 0 : this.time * 4.2;
      ctx.beginPath();
      ctx.arc(x, y, r * 0.5, g, g + Math.PI * 1.35);
      ctx.stroke();
    } else if (status === 'query') {
      ctx.font = `800 ${r * 1.35}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', x, y + r * 0.06);
    } else if (status === 'waiting') {
      // Hourglass.
      const a = r * 0.42;
      ctx.beginPath();
      ctx.moveTo(x - a, y - a * 1.15);
      ctx.lineTo(x + a, y - a * 1.15);
      ctx.lineTo(x - a, y + a * 1.15);
      ctx.lineTo(x + a, y + a * 1.15);
      ctx.closePath();
      ctx.stroke();
    } else if (status === 'rest') {
      // Moon.
      ctx.beginPath();
      ctx.arc(x - r * 0.05, y, r * 0.48, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x + r * 0.22, y - r * 0.14, r * 0.42, 0, Math.PI * 2);
      ctx.fillStyle = e.color;
      ctx.fill();
    }
  }

  _screenPoint(agentId) {
    if (!agentId) return [this.p.width / 2 - this.rightMargin() / 2, this.p.height - this.lowerMargin() / 2];
    const workstation = this.scene.workstations.get(agentId);
    if (!workstation) return null;
    return this.p.a(workstation.monitor.x, workstation.monitor.y + 0.4, workstation.monitor.z);
  }

  _drawTokens() {
    const { ctx, p } = this;
    const alive = [];
    for (const tk of this.tokens) {
      const u = (this.time - tk.start) / tk.duration;
      const a = this._screenPoint(tk.from);
      const b = this._screenPoint(tk.to);
      if (!a || !b) continue;
      if (u >= 1) {
        if (tk.to) {
          const workstation = this.scene.workstations.get(tk.to);
          this.pulses.push({ x: workstation.seat.x, y: workstation.seat.y, color: tk.color, start: this.time });
        }
        continue;
      }
      alive.push(tk);
      const e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2; // soft
      const height = Math.min(220, Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.45 + 40) * Math.sin(Math.PI * e);
      const x = a[0] + (b[0] - a[0]) * e;
      const y = a[1] + (b[1] - a[1]) * e - height;
      tk.trail.push([x, y]);
      if (tk.trail.length > 18) tk.trail.shift();
      // dotted trail
      ctx.fillStyle = tone(tk.color, 1, 0.5);
      tk.trail.forEach(([rx, ry], i) => {
        if (i % 2) return;
        ctx.beginPath();
        ctx.arc(rx, ry, 1.2 + (i / tk.trail.length) * 1.6, 0, Math.PI * 2);
        ctx.fill();
      });
      // envelope
      const s = Math.max(0.8, Math.min(1.3, p.zoom)) * 1.1;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.sin(this.time * 6) * 0.12);
      ctx.shadowColor = 'rgba(31,42,58,0.25)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 3;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(-11 * s, -7.5 * s, 22 * s, 15 * s);
      ctx.restore();
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.sin(this.time * 6) * 0.12);
      ctx.strokeStyle = tk.color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-11 * s, -7.5 * s);
      ctx.lineTo(0, 1.5 * s);
      ctx.lineTo(11 * s, -7.5 * s);
      ctx.stroke();
      ctx.fillStyle = tk.color;
      ctx.fillRect(-11 * s, 5.5 * s, 22 * s, 2 * s);
      ctx.restore();
    }
    this.tokens = alive;
  }

  // ------------------------------------------------------------- input

  _actorAt(sx, sy) {
    let chosen = null;
    for (const c of this._boxesActor) {
      if (sx >= c.x && sx <= c.x + c.w && sy >= c.y && sy <= c.y + c.h) chosen = c.id; // the last one is the one in front
    }
    return chosen;
  }

  _installInput() {
    const c = this.canvas;
    let drag = null;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, y: e.clientY, moved: false };
    });
    c.addEventListener('pointermove', (e) => {
      const r = c.getBoundingClientRect();
      if (drag) {
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
        if (drag.moved) {
          this.move(dx, dy);
          this.camera.panX = this.target.panX;
          this.camera.panY = this.target.panY;
          drag.x = e.clientX;
          drag.y = e.clientY;
        }
      }
      this.above = this._actorAt(e.clientX - r.left, e.clientY - r.top);
      c.style.cursor = drag?.moved ? 'grabbing' : this.above ? 'pointer' : 'grab';
    });
    c.addEventListener('pointerup', (e) => {
      const r = c.getBoundingClientRect();
      if (drag && !drag.moved) {
        const id = this._actorAt(e.clientX - r.left, e.clientY - r.top);
        if (id) {
          this.selection = id;
          this.onSelect(id);
        }
      }
      drag = null;
    });
    c.addEventListener('pointerleave', () => {
      this.above = null;
    });
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const r = c.getBoundingClientRect();
        this.zoom(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
      },
      { passive: false },
    );
    // Safari does not send the trackpad pinch as a wheel: without this it zooms the
    // whole page instead of moving the camera closer.
    let previousScale = 1;
    c.addEventListener('gesturestart', (e) => {
      e.preventDefault();
      previousScale = 1;
    });
    c.addEventListener('gesturechange', (e) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      this.zoom(e.scale / previousScale, e.clientX - r.left, e.clientY - r.top);
      previousScale = e.scale;
    });
    c.addEventListener('keydown', (e) => {
      const step = 60;
      const actions = {
        ArrowLeft: () => this.move(step, 0),
        ArrowRight: () => this.move(-step, 0),
        ArrowUp: () => this.move(0, step),
        ArrowDown: () => this.move(0, -step),
        '+': () => this.zoom(1.2),
        '=': () => this.zoom(1.2),
        '-': () => this.zoom(1 / 1.2),
        q: () => this.rotate(-1),
        e: () => this.rotate(1),
        0: () => this.frame(),
      };
      const action = actions[e.key];
      if (action) {
        e.preventDefault();
        action();
      }
    });
  }
}
