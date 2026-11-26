// Caminos dentro de la oficina: una grilla de medio metro con lo que
// estorba (muros, muebles) y búsqueda A* con atajos en línea recta.

export const RES = 2; // celdas por baldosa
const RADIO = 0.2; // medio cuerpo de un agente

export function construirGrilla(ancho, fondo, bloqueos) {
  const gw = ancho * RES;
  const gd = fondo * RES;
  const libre = new Uint8Array(gw * gd).fill(1);
  const borde = 0.35;
  for (let j = 0; j < gd; j++) {
    for (let i = 0; i < gw; i++) {
      const x = (i + 0.5) / RES;
      const y = (j + 0.5) / RES;
      if (x < borde || y < borde || x > ancho - borde || y > fondo - borde) libre[j * gw + i] = 0;
    }
  }
  for (const b of bloqueos) {
    const x0 = b.x - RADIO;
    const y0 = b.y - RADIO;
    const x1 = b.x + b.w + RADIO;
    const y1 = b.y + b.d + RADIO;
    for (let j = Math.max(0, Math.floor(y0 * RES)); j < Math.min(gd, Math.ceil(y1 * RES)); j++) {
      for (let i = Math.max(0, Math.floor(x0 * RES)); i < Math.min(gw, Math.ceil(x1 * RES)); i++) {
        const x = (i + 0.5) / RES;
        const y = (j + 0.5) / RES;
        if (x > x0 && x < x1 && y > y0 && y < y1) libre[j * gw + i] = 0;
      }
    }
  }
  return { gw, gd, libre };
}

const dentro = (g, i, j) => i >= 0 && j >= 0 && i < g.gw && j < g.gd;
const esLibre = (g, i, j) => dentro(g, i, j) && g.libre[j * g.gw + i] === 1;
const celda = (g, x, y) => [Math.min(g.gw - 1, Math.max(0, Math.floor(x * RES))), Math.min(g.gd - 1, Math.max(0, Math.floor(y * RES)))];
const centro = (i, j) => ({ x: (i + 0.5) / RES, y: (j + 0.5) / RES });

function libreMasCercana(g, i0, j0) {
  if (esLibre(g, i0, j0)) return [i0, j0];
  for (let r = 1; r < 16; r++) {
    let mejor = null;
    let dMejor = Infinity;
    for (let dj = -r; dj <= r; dj++) {
      for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        if (!esLibre(g, i0 + di, j0 + dj)) continue;
        const d = di * di + dj * dj;
        if (d < dMejor) {
          dMejor = d;
          mejor = [i0 + di, j0 + dj];
        }
      }
    }
    if (mejor) return mejor;
  }
  return [i0, j0];
}

class Monticulo {
  constructor() {
    this.a = [];
  }
  get vacio() {
    return this.a.length === 0;
  }
  poner(n, f) {
    const a = this.a;
    a.push([f, n]);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  sacar() {
    const a = this.a;
    const tope = a[0];
    const ultimo = a.pop();
    if (a.length) {
      a[0] = ultimo;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return tope[1];
  }
}

function aEstrella(g, [si, sj], [ti, tj]) {
  const total = g.gw * g.gd;
  const costo = new Float32Array(total).fill(Infinity);
  const previo = new Int32Array(total).fill(-1);
  const cerrado = new Uint8Array(total);
  const inicio = sj * g.gw + si;
  const meta = tj * g.gw + ti;
  const h = (i, j) => {
    const dx = Math.abs(i - ti);
    const dy = Math.abs(j - tj);
    return Math.max(dx, dy) + 0.4142 * Math.min(dx, dy);
  };
  const abiertos = new Monticulo();
  costo[inicio] = 0;
  abiertos.poner(inicio, h(si, sj));
  const vecinos = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, Math.SQRT2],
    [1, -1, Math.SQRT2],
    [-1, 1, Math.SQRT2],
    [-1, -1, Math.SQRT2],
  ];
  while (!abiertos.vacio) {
    const n = abiertos.sacar();
    if (n === meta) break;
    if (cerrado[n]) continue;
    cerrado[n] = 1;
    const i = n % g.gw;
    const j = (n - i) / g.gw;
    for (const [di, dj, c] of vecinos) {
      const ni = i + di;
      const nj = j + dj;
      if (!esLibre(g, ni, nj)) continue;
      if (di && dj && (!esLibre(g, i + di, j) || !esLibre(g, i, j + dj))) continue; // sin cortar esquinas
      const m = nj * g.gw + ni;
      const nuevo = costo[n] + c;
      if (nuevo < costo[m]) {
        costo[m] = nuevo;
        previo[m] = n;
        abiertos.poner(m, nuevo + h(ni, nj));
      }
    }
  }
  if (previo[meta] === -1 && meta !== inicio) return null;
  const camino = [];
  for (let n = meta; n !== -1; n = previo[n]) camino.push(n);
  return camino.reverse().map((n) => centro(n % g.gw, Math.floor(n / g.gw)));
}

function lineaLibre(g, a, b) {
  // Conservador: también cuenta como choque rozar la esquina de una celda ocupada.
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const pasos = Math.max(1, Math.ceil(dist / 0.05));
  const m = 0.03;
  for (let k = 0; k <= pasos; k++) {
    const x = a.x + ((b.x - a.x) * k) / pasos;
    const y = a.y + ((b.y - a.y) * k) / pasos;
    for (const [dx, dy] of [
      [-m, -m],
      [m, -m],
      [-m, m],
      [m, m],
    ]) {
      const [i, j] = celda(g, x + dx, y + dy);
      if (!esLibre(g, i, j)) return false;
    }
  }
  return true;
}

/** Puntos por los que camina un agente para ir de `desde` a `hasta`. */
/** ¿Se puede ir caminando de un punto a otro sin atravesar nada? */
export function hayCamino(g, desde, hasta) {
  const a = libreMasCercana(g, ...celda(g, desde.x, desde.y));
  const b = libreMasCercana(g, ...celda(g, hasta.x, hasta.y));
  return Boolean(aEstrella(g, a, b));
}

export function buscarRuta(g, desde, hasta) {
  const a = libreMasCercana(g, ...celda(g, desde.x, desde.y));
  const b = libreMasCercana(g, ...celda(g, hasta.x, hasta.y));
  const celdas = aEstrella(g, a, b);
  if (!celdas) return [{ x: hasta.x, y: hasta.y }];
  // atajos: de cada punto, saltar al más lejano que se vea en línea recta
  const suaves = [];
  let i = 0;
  while (i < celdas.length) {
    suaves.push(celdas[i]);
    let j = celdas.length - 1;
    while (j > i + 1 && !lineaLibre(g, celdas[i], celdas[j])) j--;
    i = j === i ? i + 1 : j;
    if (i === celdas.length - 1) {
      suaves.push(celdas[i]);
      break;
    }
  }
  return [...suaves, { x: hasta.x, y: hasta.y }];
}
