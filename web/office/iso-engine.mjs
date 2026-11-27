// Minimal isometric engine: projection with free camera rotation, shaded
// boxes and drawing order by depth. Everything in the office is
// drawn with these pieces.

export const TW = 64; // width of a tile on screen (px, zoom 1)
export const TH = 32; // height of a tile on screen
export const ZH = 38; // px per unit of height

export class Projection {
  constructor() {
    this.width = 0;
    this.height = 0;
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.angle = 0; // radians, rotation around the center of the plane
    this.cx = 0;
    this.cy = 0;
    this._c = 1;
    this._s = 0;
  }

  /** Call every frame after changing the angle. */
  update() {
    this._c = Math.cos(this.angle);
    this._s = Math.sin(this.angle);
  }

  rotate(x, y) {
    const dx = x - this.cx;
    const dy = y - this.cy;
    return [dx * this._c - dy * this._s, dx * this._s + dy * this._c];
  }

  rotateVector(nx, ny) {
    return [nx * this._c - ny * this._s, nx * this._s + ny * this._c];
  }

  a(x, y, z = 0) {
    const [rx, ry] = this.rotate(x, y);
    return [
      this.width / 2 + this.panX + ((rx - ry) * TW) / 2 * this.zoom,
      this.height / 2 + this.panY + (((rx + ry) * TH) / 2 - z * ZH) * this.zoom,
    ];
  }

  depth(x, y) {
    const [rx, ry] = this.rotate(x, y);
    return rx + ry;
  }

  /** Screen → plane (z = 0). */
  since(sx, sy) {
    const X = (sx - this.width / 2 - this.panX) / this.zoom;
    const Y = (sy - this.height / 2 - this.panY) / this.zoom;
    const a = X / (TW / 2);
    const b = Y / (TH / 2);
    const rx = (a + b) / 2;
    const ry = (b - a) / 2;
    return [rx * this._c + ry * this._s + this.cx, -rx * this._s + ry * this._c + this.cy];
  }
}

// ------------------------------------------------------------------ color

const cacheRgb = new Map();
export function rgb(hex) {
  let v = cacheRgb.get(hex);
  if (!v) {
    const h = hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16);
    v = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    cacheRgb.set(hex, v);
  }
  return v;
}

export function tone(hex, factor, alpha = 1) {
  const [r, g, b] = rgb(hex);
  const f = (c) => Math.max(0, Math.min(255, Math.round(factor >= 1 ? c + (255 - c) * (factor - 1) : c * factor)));
  return alpha === 1 ? `rgb(${f(r)},${f(g)},${f(b)})` : `rgba(${f(r)},${f(g)},${f(b)},${alpha})`;
}

export function merge(hexA, hexB, t) {
  const a = rgb(hexA);
  const b = rgb(hexB);
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

// ------------------------------------------------------------------ ambience

// By day colors are drawn as they are. At night (night = 1) everything that does not
// emit light gets darker and cooler; screens, lamps and light strips are
// drawn with `emits` and keep their color.
export const ambience = { night: 0 };
const viewCache = new Map();
export function view(hex) {
  const level = Math.round(ambience.night * 12);
  if (!level || typeof hex !== 'string' || hex[0] !== '#') return hex;
  const key = hex + level;
  let v = viewCache.get(key);
  if (!v) {
    const n = level / 12;
    const [r0, g0, b0] = rgb(hex);
    const c = [r0 + (r0 * 0.2 + 14 - r0) * n, g0 + (g0 * 0.23 + 20 - g0) * n, b0 + (b0 * 0.3 + 36 - b0) * n];
    v = `#${c.map((x) => Math.round(x).toString(16).padStart(2, '0')).join('')}`;
    viewCache.set(key, v);
  }
  return v;
}

// ------------------------------------------------------------------ drawing

// Light fixed relative to the viewer, so the shading does not change when rotating.
const LIGHT = (() => {
  const l = [0.92, 0.38];
  const m = Math.hypot(...l);
  return [l[0] / m, l[1] / m];
})();

const FACES = [
  // [name, start corner, end corner, normal]
  ['-y', 0, 1, [0, -1]],
  ['+x', 1, 2, [1, 0]],
  ['+y', 2, 3, [0, 1]],
  ['-x', 3, 0, [-1, 0]],
];

function polygon(ctx, points) {
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
  ctx.closePath();
}

/**
 * Box aligned with the plane. `faces` lets you color a specific face
 * (the screen of a monitor on '+y', for example).
 */
export function box(ctx, p, { x, y, z = 0, w, d, h, color: colorBase, faces: facesBase = null, edge = 0.55, alpha = 1, emits = false }) {
  const color = emits ? colorBase : view(colorBase);
  let faces = facesBase;
  if (faces && !emits && ambience.night) {
    faces = {};
    // Faces with their own color and `emits: [..]` (a screen) are not dimmed.
    for (const k of Object.keys(facesBase)) faces[k] = facesBase.emits?.includes(k) ? facesBase[k] : view(facesBase[k]);
  }
  const base = [
    [x, y],
    [x + w, y],
    [x + w, y + d],
    [x, y + d],
  ];
  const down = base.map(([bx, by]) => p.a(bx, by, z));
  const up = base.map(([bx, by]) => p.a(bx, by, z + h));
  ctx.lineWidth = Math.max(0.5, 0.8 * p.zoom);
  ctx.lineJoin = 'round';

  if (h > 0.001) {
    for (const [name, i, j, normal] of FACES) {
      const [nx, ny] = p.rotateVector(normal[0], normal[1]);
      if (nx + ny <= 0.0001) continue;
      const light = 0.66 + 0.26 * Math.max(0, nx * LIGHT[0] + ny * LIGHT[1]);
      const c = faces?.[name] ?? color;
      polygon(ctx, [down[i], down[j], up[j], up[i]]);
      ctx.fillStyle = tone(c, light, alpha);
      ctx.fill();
      if (edge) {
        ctx.strokeStyle = tone(c, edge, alpha * 0.9);
        ctx.stroke();
      }
    }
  }
  polygon(ctx, up);
  ctx.fillStyle = tone(faces?.top ?? color, 1, alpha);
  ctx.fill();
  if (edge) {
    ctx.strokeStyle = tone(faces?.top ?? color, edge + 0.1, alpha * 0.9);
    ctx.stroke();
  }
}

/** Flat rectangle on the floor (or at height z). */
export function slab(ctx, p, { x, y, z = 0, w, d, color: colorBase, alpha = 1, stroke = null, emits = false }) {
  const color = emits ? colorBase : view(colorBase);
  polygon(ctx, [p.a(x, y, z), p.a(x + w, y, z), p.a(x + w, y + d, z), p.a(x, y + d, z)]);
  ctx.fillStyle = alpha === 1 ? color : tone(color, 1, alpha);
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(0.5, p.zoom);
    ctx.stroke();
  }
}

/** Ellipse on the floor (selection rings, shadows). */
export function floorEllipse(ctx, p, x, y, radius, z = 0) {
  const [cx, cy] = p.a(x, y, z);
  ctx.beginPath();
  ctx.ellipse(cx, cy, (radius * TW * p.zoom) / Math.SQRT2, (radius * TH * p.zoom) / Math.SQRT2, 0, 0, Math.PI * 2);
}

export function roundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
