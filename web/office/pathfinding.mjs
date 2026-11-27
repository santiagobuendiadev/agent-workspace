// Paths inside the office: a half-meter grid with whatever is in the way
// (walls, furniture) and A* search with straight-line shortcuts.

export const RES = 2; // cells per tile
const RADIUS = 0.2; // half an agent's body

export function buildGrid(width, background, blocks) {
  const gw = width * RES;
  const gd = background * RES;
  const free = new Uint8Array(gw * gd).fill(1);
  const edge = 0.35;
  for (let j = 0; j < gd; j++) {
    for (let i = 0; i < gw; i++) {
      const x = (i + 0.5) / RES;
      const y = (j + 0.5) / RES;
      if (x < edge || y < edge || x > width - edge || y > background - edge) free[j * gw + i] = 0;
    }
  }
  for (const b of blocks) {
    const x0 = b.x - RADIUS;
    const y0 = b.y - RADIUS;
    const x1 = b.x + b.w + RADIUS;
    const y1 = b.y + b.d + RADIUS;
    for (let j = Math.max(0, Math.floor(y0 * RES)); j < Math.min(gd, Math.ceil(y1 * RES)); j++) {
      for (let i = Math.max(0, Math.floor(x0 * RES)); i < Math.min(gw, Math.ceil(x1 * RES)); i++) {
        const x = (i + 0.5) / RES;
        const y = (j + 0.5) / RES;
        if (x > x0 && x < x1 && y > y0 && y < y1) free[j * gw + i] = 0;
      }
    }
  }
  return { gw, gd, free };
}

const inside = (g, i, j) => i >= 0 && j >= 0 && i < g.gw && j < g.gd;
const isFree = (g, i, j) => inside(g, i, j) && g.free[j * g.gw + i] === 1;
const cell = (g, x, y) => [Math.min(g.gw - 1, Math.max(0, Math.floor(x * RES))), Math.min(g.gd - 1, Math.max(0, Math.floor(y * RES)))];
const center = (i, j) => ({ x: (i + 0.5) / RES, y: (j + 0.5) / RES });

function nearestFree(g, i0, j0) {
  if (isFree(g, i0, j0)) return [i0, j0];
  for (let r = 1; r < 16; r++) {
    let best = null;
    let bestD = Infinity;
    for (let dj = -r; dj <= r; dj++) {
      for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        if (!isFree(g, i0 + di, j0 + dj)) continue;
        const d = di * di + dj * dj;
        if (d < bestD) {
          bestD = d;
          best = [i0 + di, j0 + dj];
        }
      }
    }
    if (best) return best;
  }
  return [i0, j0];
}

class Heap {
  constructor() {
    this.a = [];
  }
  get empty() {
    return this.a.length === 0;
  }
  set(n, f) {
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
  pop() {
    const a = this.a;
    const cap = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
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
    return cap[1];
  }
}

function aStar(g, [confirm, sj], [ti, tj]) {
  const total = g.gw * g.gd;
  const cost = new Float32Array(total).fill(Infinity);
  const before = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const start = sj * g.gw + confirm;
  const meta = tj * g.gw + ti;
  const h = (i, j) => {
    const dx = Math.abs(i - ti);
    const dy = Math.abs(j - tj);
    return Math.max(dx, dy) + 0.4142 * Math.min(dx, dy);
  };
  const open = new Heap();
  cost[start] = 0;
  open.set(start, h(confirm, sj));
  const neighbors = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, Math.SQRT2],
    [1, -1, Math.SQRT2],
    [-1, 1, Math.SQRT2],
    [-1, -1, Math.SQRT2],
  ];
  while (!open.empty) {
    const n = open.pop();
    if (n === meta) break;
    if (closed[n]) continue;
    closed[n] = 1;
    const i = n % g.gw;
    const j = (n - i) / g.gw;
    for (const [di, dj, c] of neighbors) {
      const ni = i + di;
      const nj = j + dj;
      if (!isFree(g, ni, nj)) continue;
      if (di && dj && (!isFree(g, i + di, j) || !isFree(g, i, j + dj))) continue; // without cutting corners
      const m = nj * g.gw + ni;
      const updated = cost[n] + c;
      if (updated < cost[m]) {
        cost[m] = updated;
        before[m] = n;
        open.set(m, updated + h(ni, nj));
      }
    }
  }
  if (before[meta] === -1 && meta !== start) return null;
  const route = [];
  for (let n = meta; n !== -1; n = before[n]) route.push(n);
  return route.reverse().map((n) => center(n % g.gw, Math.floor(n / g.gw)));
}

function freeLine(g, a, b) {
  // Conservative: brushing the corner of an occupied cell also counts as a collision.
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(1, Math.ceil(dist / 0.05));
  const m = 0.03;
  for (let k = 0; k <= steps; k++) {
    const x = a.x + ((b.x - a.x) * k) / steps;
    const y = a.y + ((b.y - a.y) * k) / steps;
    for (const [dx, dy] of [
      [-m, -m],
      [m, -m],
      [-m, m],
      [m, m],
    ]) {
      const [i, j] = cell(g, x + dx, y + dy);
      if (!isFree(g, i, j)) return false;
    }
  }
  return true;
}

/** Points an agent walks through to go from `since` to `until`. */
/** Can one walk from one point to another without going through anything? */
export function hasRoute(g, since, until) {
  const a = nearestFree(g, ...cell(g, since.x, since.y));
  const b = nearestFree(g, ...cell(g, until.x, until.y));
  return Boolean(aStar(g, a, b));
}

export function findPath(g, since, until) {
  const a = nearestFree(g, ...cell(g, since.x, since.y));
  const b = nearestFree(g, ...cell(g, until.x, until.y));
  const cells = aStar(g, a, b);
  if (!cells) return [{ x: until.x, y: until.y }];
  // shortcuts: from each point, jump to the farthest one visible in a straight line
  const soft = [];
  let i = 0;
  while (i < cells.length) {
    soft.push(cells[i]);
    let j = cells.length - 1;
    while (j > i + 1 && !freeLine(g, cells[i], cells[j])) j--;
    i = j === i ? i + 1 : j;
    if (i === cells.length - 1) {
      soft.push(cells[i]);
      break;
    }
  }
  return [...soft, { x: until.x, y: until.y }];
}
