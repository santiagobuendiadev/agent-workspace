// Motor isométrico mínimo: proyección con giro libre de cámara, cajas
// sombreadas y orden de dibujo por profundidad. Todo lo de la oficina se
// dibuja con estas piezas.

export const TW = 64; // ancho de una baldosa en pantalla (px, zoom 1)
export const TH = 32; // alto de una baldosa en pantalla
export const ZH = 38; // px por unidad de altura

export class Proyeccion {
  constructor() {
    this.ancho = 0;
    this.alto = 0;
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.angulo = 0; // radianes, giro sobre el centro del plano
    this.cx = 0;
    this.cy = 0;
    this._c = 1;
    this._s = 0;
  }

  /** Llamar cada cuadro tras cambiar el ángulo. */
  actualizar() {
    this._c = Math.cos(this.angulo);
    this._s = Math.sin(this.angulo);
  }

  girar(x, y) {
    const dx = x - this.cx;
    const dy = y - this.cy;
    return [dx * this._c - dy * this._s, dx * this._s + dy * this._c];
  }

  girarVector(nx, ny) {
    return [nx * this._c - ny * this._s, nx * this._s + ny * this._c];
  }

  a(x, y, z = 0) {
    const [rx, ry] = this.girar(x, y);
    return [
      this.ancho / 2 + this.panX + ((rx - ry) * TW) / 2 * this.zoom,
      this.alto / 2 + this.panY + (((rx + ry) * TH) / 2 - z * ZH) * this.zoom,
    ];
  }

  profundidad(x, y) {
    const [rx, ry] = this.girar(x, y);
    return rx + ry;
  }

  /** Pantalla → plano (z = 0). */
  desde(sx, sy) {
    const X = (sx - this.ancho / 2 - this.panX) / this.zoom;
    const Y = (sy - this.alto / 2 - this.panY) / this.zoom;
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

export function tono(hex, factor, alfa = 1) {
  const [r, g, b] = rgb(hex);
  const f = (c) => Math.max(0, Math.min(255, Math.round(factor >= 1 ? c + (255 - c) * (factor - 1) : c * factor)));
  return alfa === 1 ? `rgb(${f(r)},${f(g)},${f(b)})` : `rgba(${f(r)},${f(g)},${f(b)},${alfa})`;
}

export function mezclar(hexA, hexB, t) {
  const a = rgb(hexA);
  const b = rgb(hexB);
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

// ------------------------------------------------------------------ ambiente

// De día los colores se dibujan tal cual. De noche (noche = 1) todo lo que no
// emite luz se oscurece y se enfría; pantallas, lámparas y tiras de luz se
// dibujan con `emite` y conservan su color.
export const ambiente = { noche: 0 };
const cacheVer = new Map();
export function ver(hex) {
  const nivel = Math.round(ambiente.noche * 12);
  if (!nivel || typeof hex !== 'string' || hex[0] !== '#') return hex;
  const clave = hex + nivel;
  let v = cacheVer.get(clave);
  if (!v) {
    const n = nivel / 12;
    const [r0, g0, b0] = rgb(hex);
    const c = [r0 + (r0 * 0.2 + 14 - r0) * n, g0 + (g0 * 0.23 + 20 - g0) * n, b0 + (b0 * 0.3 + 36 - b0) * n];
    v = `#${c.map((x) => Math.round(x).toString(16).padStart(2, '0')).join('')}`;
    cacheVer.set(clave, v);
  }
  return v;
}

// ------------------------------------------------------------------ dibujo

// Luz fija respecto a quien mira, para que el sombreado no cambie al girar.
const LUZ = (() => {
  const l = [0.92, 0.38];
  const m = Math.hypot(...l);
  return [l[0] / m, l[1] / m];
})();

const CARAS = [
  // [nombre, esquina inicial, esquina final, normal]
  ['-y', 0, 1, [0, -1]],
  ['+x', 1, 2, [1, 0]],
  ['+y', 2, 3, [0, 1]],
  ['-x', 3, 0, [-1, 0]],
];

function poligono(ctx, puntos) {
  ctx.beginPath();
  ctx.moveTo(puntos[0][0], puntos[0][1]);
  for (let i = 1; i < puntos.length; i++) ctx.lineTo(puntos[i][0], puntos[i][1]);
  ctx.closePath();
}

/**
 * Caja alineada con el plano. `caras` permite colorear una cara concreta
 * (por ejemplo la pantalla de un monitor en '+y').
 */
export function caja(ctx, p, { x, y, z = 0, w, d, h, color: colorBase, caras: carasBase = null, borde = 0.55, alfa = 1, emite = false }) {
  const color = emite ? colorBase : ver(colorBase);
  let caras = carasBase;
  if (caras && !emite && ambiente.noche) {
    caras = {};
    // Las caras con color propio y `emite: [..]` (una pantalla) no se apagan.
    for (const k of Object.keys(carasBase)) caras[k] = carasBase.emite?.includes(k) ? carasBase[k] : ver(carasBase[k]);
  }
  const base = [
    [x, y],
    [x + w, y],
    [x + w, y + d],
    [x, y + d],
  ];
  const abajo = base.map(([bx, by]) => p.a(bx, by, z));
  const arriba = base.map(([bx, by]) => p.a(bx, by, z + h));
  ctx.lineWidth = Math.max(0.5, 0.8 * p.zoom);
  ctx.lineJoin = 'round';

  if (h > 0.001) {
    for (const [nombre, i, j, normal] of CARAS) {
      const [nx, ny] = p.girarVector(normal[0], normal[1]);
      if (nx + ny <= 0.0001) continue;
      const luz = 0.66 + 0.26 * Math.max(0, nx * LUZ[0] + ny * LUZ[1]);
      const c = caras?.[nombre] ?? color;
      poligono(ctx, [abajo[i], abajo[j], arriba[j], arriba[i]]);
      ctx.fillStyle = tono(c, luz, alfa);
      ctx.fill();
      if (borde) {
        ctx.strokeStyle = tono(c, borde, alfa * 0.9);
        ctx.stroke();
      }
    }
  }
  poligono(ctx, arriba);
  ctx.fillStyle = tono(caras?.top ?? color, 1, alfa);
  ctx.fill();
  if (borde) {
    ctx.strokeStyle = tono(caras?.top ?? color, borde + 0.1, alfa * 0.9);
    ctx.stroke();
  }
}

/** Rectángulo plano sobre el piso (o a la altura z). */
export function losa(ctx, p, { x, y, z = 0, w, d, color: colorBase, alfa = 1, trazo = null, emite = false }) {
  const color = emite ? colorBase : ver(colorBase);
  poligono(ctx, [p.a(x, y, z), p.a(x + w, y, z), p.a(x + w, y + d, z), p.a(x, y + d, z)]);
  ctx.fillStyle = alfa === 1 ? color : tono(color, 1, alfa);
  ctx.fill();
  if (trazo) {
    ctx.strokeStyle = trazo;
    ctx.lineWidth = Math.max(0.5, p.zoom);
    ctx.stroke();
  }
}

/** Elipse sobre el piso (anillos de selección, sombras). */
export function elipsePiso(ctx, p, x, y, radio, z = 0) {
  const [cx, cy] = p.a(x, y, z);
  ctx.beginPath();
  ctx.ellipse(cx, cy, (radio * TW * p.zoom) / Math.SQRT2, (radio * TH * p.zoom) / Math.SQRT2, 0, 0, Math.PI * 2);
}

export function rectRedondeado(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
