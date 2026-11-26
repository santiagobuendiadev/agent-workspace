// El plano de la oficina: un solo edificio con una plaza al centro.
//
//   ┌───────────┬───────────┬───────────┐
//   │ libre /   │ Dirección │ libre /   │   fila de arriba
//   │ operación │  general  │ reuniones │
//   ├───────────┼───────────┼───────────┤
//   │ depto 1   │   PLAZA   │ depto 2   │   fila del medio
//   ├───────────┼───────────┼───────────┤
//   │ depto 3   │ Recepción │ depto 4   │   fila de abajo (entrada)
//   └───────────┴───────────┴───────────┘
//
// Cada sala ocupa 15 × 8 baldosas y abre hacia la plaza. Los pasillos que
// rodean la plaza son parte de ella. Las salas de la columna izquierda se
// arman en espejo, así su zona abierta siempre queda del lado de la plaza.
// Devuelve piezas para dibujar, lo que estorba al caminar, los puestos de
// cada agente, los lugares de descanso y las luces que se encienden de noche.
//
// El plano es el mismo en todos los temas; lo que cambia con el estilo del
// tema (escena.estilo) es cómo se ve cada cosa: muros, pisos, muebles, la
// decoración de cada sala y lo que rodea al edificio.
import { caja, losa, mezclar, tono, ambiente } from './motor-iso.mjs';
import { buscarRuta, construirGrilla } from './rutas.mjs';

const BW = 15;
const BD = 8;
const PASILLO = 2;
const MARGEN = 1.5;
const GROSOR = 0.14;
const ALTO_MURO = 0.62;
const ALTO_VIDRIO = 1.3;

export const COLORES = {
  baseLado: '#9AA6B4',
  pasillo: '#E9EDF1',
  muro: '#F7F8FA',
  vidrio: '#BFD9EC',
  marco: '#6F8195',
  madera: '#D9C3A0',
  maderaOscura: '#9A774F',
  pisoMadera: '#E7D8BF',
  deck: '#DCC7A4',
  mostrador: '#EEF1F4',
  metal: '#7D8896',
  silla: '#3F4958',
  pantallaApagada: '#26303C',
  planta: '#4F9D69',
  plantaClara: '#6DB784',
  maceta: '#C8B8A6',
  concreto: '#C9CFD6',
  estante: '#E3D6C2',
  sofa: '#56657F',
  sofaCalido: '#B97A57',
  blanco: '#F7F8FA',
  rack: '#323B49',
  pisoTecnico: '#D3DAE2',
  pisoPiedra: '#E6E8EB',
  alfombraGris: '#C9CED8',
  luzCalida: '#FFD49A',
  luzFria: '#8FB5FF',
  sillaReunion: '#5B6CFF',
};

// Nombres de las salas; el tema los cambia (aplicarTemaEscena).
export const TEXTOS = {
  recepcion: 'Recepción',
  plaza: 'Plaza',
  reuniones: 'Sala de reuniones',
  servidores: 'Sala de servidores',
  oficina: 'Oficina',
  oficina_de: 'Oficina de {nombre}',
};
// Lo que cambia la forma de la escena según el tema: la pieza del centro de
// la plaza y el estilo de todo lo demás.
export const CENTROS = ['arbol', 'estandarte', 'cristal', 'holograma'];
export const ESTILOS = ['oficina', 'cuartel', 'academia', 'estacion'];
export const ESCENA = { centro: 'arbol', estilo: 'oficina' };
const COLORES_BASE = { ...COLORES };
const TEXTOS_BASE = { ...TEXTOS };
const ESCENA_BASE = { ...ESCENA };

/** Aplica la paleta, los textos y la escena de un tema (lo que no traiga queda como en «oficina»). */
export function aplicarTemaEscena(tema) {
  Object.assign(COLORES, COLORES_BASE, tema?.paleta ?? {});
  Object.assign(TEXTOS, TEXTOS_BASE, tema?.textos ?? {});
  Object.assign(ESCENA, ESCENA_BASE, tema?.escena ?? {});
  if (!CENTROS.includes(ESCENA.centro)) ESCENA.centro = ESCENA_BASE.centro;
  if (!ESTILOS.includes(ESCENA.estilo)) ESCENA.estilo = ESCENA_BASE.estilo;
}

// Colores propios de cada estilo que no vienen en la paleta.
const EXTRA = {
  amarillo: '#E2B42B',
  negro: '#2A2D33',
  oliva: '#5E6A48',
  olivaOscuro: '#454E36',
  corcho: '#B89868',
  manila: '#C9A85C',
  asfalto: '#5B6068',
  libros: ['#7A2E3B', '#2E4A7A', '#4F6B2E', '#8B6A2E', '#4A2E6E', '#2E5E5A'],
  pergamino: '#E8DCC0',
  tinta: '#3A2A1A',
  hierro: '#3A3532',
  fuego: '#FF8A3D',
  cesped: '#86A35E',
  espacio: '#0A1024',
  solar: '#1E3A6E',
};

function hash(texto) {
  let h = 2166136261;
  for (let i = 0; i < texto.length; i++) h = Math.imul(h ^ texto.charCodeAt(i), 16777619);
  return h >>> 0;
}

// Un trozo de un tramo de muro: `desde` y `largo` a lo largo del muro y
// `ext` de más a cada lado del grosor.
function parte(r, horizontal, desde, largo, ext = 0) {
  return horizontal ? { x: r.x + desde, y: r.y - ext, w: largo, d: r.d + ext * 2 } : { x: r.x - ext, y: r.y + desde, w: r.w + ext * 2, d: largo };
}

// ----------------------------------------------------------------- muros por estilo

function cajasMuro(e, r, horizontal, k, tipo) {
  const est = ESCENA.estilo;
  const c = COLORES;
  const L = horizontal ? r.w : r.d;
  const todo = (ext, z, h, extra) => ({ ...parte(r, horizontal, 0, L, ext), z, h, ...extra });
  const inicio = horizontal ? { x: r.x + 0.08, y: r.y + r.d / 2 } : { x: r.x + r.w / 2, y: r.y + 0.08 };

  if (tipo === 'baranda') {
    if (est === 'academia') {
      const cajas = [todo(0, 0, 0.42, { color: c.concreto, borde: 0.75 }), todo(0.03, 0.42, 0.06, { color: mezclar(c.concreto, '#000000', 0.18), borde: 0.7 })];
      if (k % 5 === 0) {
        cajas.push({ ...parte(r, horizontal, 0.02, 0.12, 0), z: 0.48, h: 0.55, color: EXTRA.hierro, borde: 0 }, { ...parte(r, horizontal, -0.03, 0.22, 0.05), z: 1.03, h: 0.2, color: c.luzCalida, borde: 0.5, emite: true });
        e.luces.push({ ...inicio, radio: 1.6, color: c.luzCalida, siempre: 0.7 });
      }
      return cajas;
    }
    if (est === 'estacion') {
      return [
        todo(0, 0, 0.16, { color: c.metal, borde: 0.75 }),
        todo(0.01, 0.16, 0.03, { color: c.luzFria, borde: 0, emite: true }),
        ...(k % 2 === 0 ? [{ ...parte(r, horizontal, 0, 0.08, 0), z: 0.19, h: 0.42, color: c.metal, borde: 0 }] : []),
        todo(0, 0.61, 0.04, { color: c.luzFria, borde: 0, emite: true }),
      ];
    }
    if (est === 'cuartel') {
      const cajas = [
        todo(0.04, 0, 0.12, { color: c.concreto, borde: 0.75 }),
        todo(0, 0.12, 0.2, { color: c.concreto, borde: 0.75 }),
        { ...parte(r, horizontal, 0, L / 2, 0.005), z: 0.32, h: 0.1, color: EXTRA.amarillo, borde: 0 },
        { ...parte(r, horizontal, L / 2, L / 2, 0.005), z: 0.32, h: 0.1, color: EXTRA.negro, borde: 0 },
      ];
      if (k % 8 === 0) {
        cajas.push({ ...parte(r, horizontal, 0.02, 0.1, 0), z: 0.42, h: 1.3, color: c.metal, borde: 0 }, { ...parte(r, horizontal, -0.1, 0.32, 0.12), z: 1.72, h: 0.16, color: '#2A2F36', borde: 0.6 }, { ...parte(r, horizontal, -0.06, 0.24, 0.08), z: 1.88, h: 0.02, color: c.luzCalida, borde: 0, emite: true });
        e.luces.push({ ...inicio, radio: 2.2, color: c.luzCalida, siempre: 0.6 });
      }
      return cajas;
    }
    return [
      { ...r, z: 0, h: 0.22, color: c.concreto, borde: 0.75 },
      { ...r, z: 0.22, h: 0.04, color: '#8FB5FF', borde: 0, emite: true },
    ];
  }

  if (tipo === 'vidrio') {
    if (est === 'academia') {
      // claustro: antepecho de piedra, columnas y viga de madera
      return [
        todo(0, 0, 0.36, { color: c.concreto, borde: 0.75 }),
        todo(0.03, 0.36, 0.05, { color: mezclar(c.concreto, '#000000', 0.15), borde: 0.7 }),
        ...(k % 2 === 0 ? [{ ...parte(r, horizontal, 0, 0.22, 0.05), z: 0, h: ALTO_VIDRIO - 0.14, color: c.muro, borde: 0.75 }] : []),
        todo(0.01, ALTO_VIDRIO - 0.14, 0.14, { color: c.marco, borde: 0.7 }),
      ];
    }
    if (est === 'estacion') {
      // tabique de energía: rieles con luz y un campo casi transparente
      return [
        todo(0, 0, 0.08, { color: c.metal, borde: 0.7 }),
        todo(0.01, 0.08, 0.03, { color: c.luzFria, borde: 0, emite: true }),
        todo(0, 0.11, ALTO_VIDRIO - 0.2, { color: c.luzFria, alfa: 0.16, borde: 0.9 }),
        ...(k % 2 === 0 ? [{ ...parte(r, horizontal, 0, 0.1, 0.03), z: 0, h: ALTO_VIDRIO, color: c.blanco, borde: 0.7 }] : []),
        todo(0.01, ALTO_VIDRIO - 0.09, 0.03, { color: c.luzFria, borde: 0, emite: true }),
        todo(0, ALTO_VIDRIO - 0.06, 0.06, { color: c.metal, borde: 0 }),
      ];
    }
    if (est === 'cuartel') {
      // reja de acero
      return [
        todo(0, 0, 0.1, { color: c.concreto, borde: 0.75 }),
        todo(0, 0.1, ALTO_VIDRIO - 0.16, { color: c.marco, alfa: 0.2, borde: 0.6 }),
        ...(k % 2 === 0 ? [{ ...parte(r, horizontal, 0, 0.1, 0.02), z: 0, h: ALTO_VIDRIO, color: c.metal, borde: 0.7 }] : []),
        todo(0.01, 0.62, 0.04, { color: c.metal, borde: 0 }),
        todo(0.01, ALTO_VIDRIO - 0.06, 0.06, { color: c.metal, borde: 0 }),
      ];
    }
    return [
      { ...r, z: 0, h: 0.1, color: c.marco, borde: 0.7 },
      { ...r, z: 0.1, h: ALTO_VIDRIO - 0.16, color: c.vidrio, alfa: 0.3, borde: 0.8 },
      { ...r, z: ALTO_VIDRIO - 0.06, h: 0.06, color: c.marco, borde: 0 },
    ];
  }

  // muro macizo
  if (est === 'academia') {
    // piedra con zócalo, cornisa, vitrales y contrafuertes
    return [
      todo(0, 0, 0.2, { color: mezclar(c.muro, '#000000', 0.22), borde: 0.75 }),
      todo(0, 0.2, 0.72, { color: c.muro, borde: 0.8 }),
      ...(k % 2 === 0 && L > 0.6 ? [{ ...parte(r, horizontal, L / 2 - 0.17, 0.34, 0.015), z: 0.36, h: 0.44, color: c.vidrio, borde: 0.6, emite: true }] : []),
      ...(k % 3 === 0 ? [{ ...parte(r, horizontal, 0, 0.24, 0.06), z: 0, h: 1.04, color: c.concreto, borde: 0.75 }] : []),
      todo(0.03, 0.92, 0.08, { color: c.concreto, borde: 0.75 }),
    ];
  }
  if (est === 'estacion') {
    // casco blanco con franja de luz y escotillas redondas
    return [
      todo(0, 0, 0.12, { color: c.marco, borde: 0.7 }),
      todo(0.005, 0.12, 0.03, { color: c.luzFria, borde: 0, emite: true }),
      todo(0, 0.15, 0.8, { color: c.muro, borde: 0.85 }),
      ...(k % 2 === 1 && L > 0.6
        ? [
            { ...parte(r, horizontal, L / 2 - 0.23, 0.46, 0.008), z: 0.36, h: 0.42, color: c.metal, borde: 0.6 },
            { ...parte(r, horizontal, L / 2 - 0.17, 0.34, 0.015), z: 0.41, h: 0.32, color: '#0E1734', borde: 0.5, emite: true },
          ]
        : []),
      todo(0, 0.95, 0.05, { color: c.metal, borde: 0.7 }),
    ];
  }
  if (est === 'cuartel') {
    // concreto reforzado con franja de peligro y columnas de acero
    const cajas = [todo(0, 0, 0.85, { color: c.muro, borde: 0.8 })];
    for (let i = 0; i < 4; i++) cajas.push({ ...parte(r, horizontal, (L * i) / 4, L / 4, 0.008), z: 0.1, h: 0.12, color: i % 2 ? EXTRA.negro : EXTRA.amarillo, borde: 0 });
    if (k % 4 === 0) cajas.push({ ...parte(r, horizontal, 0, 0.22, 0.05), z: 0, h: 0.95, color: c.marco, borde: 0.7 });
    cajas.push(todo(0.02, 0.85, 0.06, { color: c.metal, borde: 0.7 }));
    return cajas;
  }
  return [{ ...r, z: 0, h: ALTO_MURO, color: c.muro, borde: 0.82 }];
}

// ----------------------------------------------------------------- constructor

function crearConstructor() {
  const e = { piezas: [], bloqueos: [], salas: [], alfombras: [], tiras: [], luces: [], puestos: new Map(), descanso: [] };

  /** Una o varias cajas que se dibujan juntas y se ordenan por (cx, cy). */
  e.grupo = (cx, cy, cajas, { bloquea = null, sesgo = 0 } = {}) => {
    e.piezas.push({ x: cx, y: cy, sesgo, dibujar: (c, p) => cajas.forEach((k) => caja(c, p, k)) });
    if (bloquea) e.bloqueos.push(bloquea);
  };
  e.mueble = (k, { bloquea = true, sesgo = 0 } = {}) => e.grupo(k.x + k.w / 2, k.y + k.d / 2, [k], { bloquea: bloquea ? { x: k.x, y: k.y, w: k.w, d: k.d } : null, sesgo });

  /** Muro recto (horizontal o vertical) con huecos de puerta [[a, b], …]. */
  e.muro = (x1, y1, x2, y2, tipo = 'muro', puertas = []) => {
    const horizontal = y1 === y2;
    const desde = horizontal ? Math.min(x1, x2) : Math.min(y1, y2);
    const hasta = horizontal ? Math.max(x1, x2) : Math.max(y1, y2);
    const cortes = [[desde, hasta]];
    for (const [a, b] of puertas) {
      for (let k = cortes.length - 1; k >= 0; k--) {
        const [c0, c1] = cortes[k];
        if (b <= c0 || a >= c1) continue;
        cortes.splice(k, 1, ...[[c0, a], [b, c1]].filter(([u, v]) => v - u > 0.02));
      }
    }
    for (const [c0, c1] of cortes) {
      for (let s = c0; s < c1 - 0.001; s += 1) {
        const t = Math.min(c1, s + 1);
        const r = horizontal ? { x: s, y: y1 - GROSOR / 2, w: t - s, d: GROSOR } : { x: x1 - GROSOR / 2, y: s, w: GROSOR, d: t - s };
        e.grupo(r.x + r.w / 2, r.y + r.d / 2, cajasMuro(e, r, horizontal, Math.floor(s), tipo), { bloquea: r });
      }
    }
  };

  e.planta = (x, y, alta = false) => {
    const est = ESCENA.estilo;
    const h = hash(`${x},${y}`);
    const alto = alta ? 1.25 : 0.7 + (h % 4) / 10;
    const bloquea = { x, y, w: 0.5, d: 0.5 };
    const c = COLORES;
    if (est === 'academia' && h % 3 === 0) {
      // candelabro de hierro
      e.grupo(x + 0.25, y + 0.25, [
        { x: x + 0.1, y: y + 0.1, z: 0, w: 0.3, d: 0.3, h: 0.06, color: EXTRA.hierro, borde: 0 },
        { x: x + 0.21, y: y + 0.21, z: 0.06, w: 0.08, d: 0.08, h: 1.2, color: EXTRA.hierro, borde: 0 },
        { x: x + 0.02, y: y + 0.22, z: 1.22, w: 0.46, d: 0.06, h: 0.04, color: EXTRA.hierro, borde: 0 },
        ...[0.03, 0.22, 0.41].flatMap((dx) => [
          { x: x + dx, y: y + 0.22, z: 1.26, w: 0.06, d: 0.06, h: 0.14, color: c.blanco, borde: 0.7 },
          { x: x + dx + 0.01, y: y + 0.23, z: 1.4, w: 0.04, d: 0.04, h: 0.07, color: EXTRA.fuego, borde: 0, emite: true },
        ]),
      ], { bloquea });
      e.luces.push({ x: x + 0.25, y: y + 0.25, radio: 1.6, color: c.luzCalida, siempre: 0.75 });
      return;
    }
    if (est === 'academia') {
      // planta en una urna de barro
      e.grupo(x + 0.25, y + 0.25, [
        { x: x + 0.1, y: y + 0.1, z: 0, w: 0.3, d: 0.3, h: 0.12, color: mezclar(c.maceta, '#000000', 0.2) },
        { x, y, z: 0.12, w: 0.5, d: 0.5, h: 0.32, color: c.maceta },
        { x: x - 0.06, y: y - 0.06, z: 0.44, w: 0.62, d: 0.62, h: alto * 0.6, color: c.planta, borde: 0.75 },
        { x: x + 0.06, y: y + 0.06, z: 0.44 + alto * 0.6, w: 0.38, d: 0.38, h: alto * 0.35, color: c.plantaClara, borde: 0.75 },
      ], { bloquea });
      return;
    }
    if (est === 'estacion') {
      // columna hidropónica con luz de cultivo
      e.grupo(x + 0.25, y + 0.25, [
        { x, y, z: 0, w: 0.5, d: 0.5, h: 0.2, color: c.metal },
        { x: x + 0.01, y: y + 0.01, z: 0.2, w: 0.48, d: 0.48, h: 0.03, color: c.luzFria, borde: 0, emite: true },
        { x: x + 0.1, y: y + 0.1, z: 0.23, w: 0.3, d: 0.3, h: alto, color: c.planta, borde: 0.75 },
        { x: x + 0.15, y: y + 0.15, z: 0.23 + alto, w: 0.2, d: 0.2, h: 0.14, color: c.plantaClara, borde: 0.75 },
        { x: x + 0.04, y: y + 0.04, z: 0.23, w: 0.42, d: 0.42, h: alto + 0.2, color: c.vidrio, alfa: 0.22, borde: 0.9 },
        { x: x + 0.02, y: y + 0.02, z: 0.43 + alto, w: 0.46, d: 0.46, h: 0.07, color: c.blanco, borde: 0.7 },
      ], { bloquea });
      return;
    }
    if (est === 'cuartel') {
      // cajas de suministros apiladas
      const cajaSum = (bx, by, z, lado, alto2) => [
        { x: bx, y: by, z, w: lado, d: lado, h: alto2, color: EXTRA.oliva, borde: 0.7 },
        { x: bx + lado * 0.2, y: by - 0.005, z, w: 0.04, d: lado + 0.01, h: alto2, color: EXTRA.olivaOscuro, borde: 0 },
        { x: bx + lado * 0.76, y: by - 0.005, z, w: 0.04, d: lado + 0.01, h: alto2, color: EXTRA.olivaOscuro, borde: 0 },
      ];
      e.grupo(x + 0.25, y + 0.25, [...cajaSum(x, y, 0, 0.5, 0.42), ...cajaSum(x + 0.08, y + 0.06, 0.42, 0.36, 0.3), ...(alta ? cajaSum(x + 0.12, y + 0.1, 0.72, 0.28, 0.26) : [])], { bloquea });
      return;
    }
    e.grupo(
      x + 0.25,
      y + 0.25,
      [
        { x, y, z: 0, w: 0.5, d: 0.5, h: 0.4, color: c.maceta },
        { x: x + 0.05, y: y + 0.05, z: 0.4, w: 0.4, d: 0.4, h: alto, color: c.planta, borde: 0.75 },
        { x: x + 0.12, y: y + 0.12, z: 0.4 + alto, w: 0.26, d: 0.26, h: 0.16, color: c.plantaClara, borde: 0.75 },
      ],
      { bloquea },
    );
  };

  /** Silla suelta. `respaldo`: lado donde queda el respaldo. */
  e.silla = (cx, cy, color = COLORES.silla, respaldo = 'abajo', alto = 0.42) => {
    const est = ESCENA.estilo;
    const c = COLORES;
    const s = 0.5;
    const r = {
      abajo: { x: cx - s / 2, y: cy + s / 2 - 0.07, w: s, d: 0.07 },
      arriba: { x: cx - s / 2, y: cy - s / 2, w: s, d: 0.07 },
      izq: { x: cx - s / 2, y: cy - s / 2, w: 0.07, d: s },
      der: { x: cx + s / 2 - 0.07, y: cy - s / 2, w: 0.07, d: s },
    }[respaldo];
    const patas = (color2, g) => [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([i, j]) => ({ x: cx + i * 0.19 - g / 2, y: cy + j * 0.19 - g / 2, z: 0, w: g, d: g, h: alto - 0.07, color: color2, borde: 0 }));
    if (est === 'academia') {
      e.grupo(cx, cy, [...patas(c.maderaOscura, 0.08), { x: cx - s / 2, y: cy - s / 2, z: alto - 0.08, w: s, d: s, h: 0.08, color: c.maderaOscura }, { x: cx - s / 2 + 0.05, y: cy - s / 2 + 0.05, z: alto, w: s - 0.1, d: s - 0.1, h: 0.05, color }], { sesgo: -0.05 });
      if (r) e.grupo(r.x + r.w / 2, r.y + r.d / 2, [{ ...r, z: alto, h: 0.72, color: c.maderaOscura }, { ...r, z: alto + 0.72, h: 0.06, color: c.madera }]);
      return;
    }
    if (est === 'estacion') {
      e.grupo(cx, cy, [
        { x: cx - 0.2, y: cy - 0.2, z: 0, w: 0.4, d: 0.4, h: 0.04, color: c.metal, borde: 0 },
        { x: cx - 0.05, y: cy - 0.05, z: 0.04, w: 0.1, d: 0.1, h: alto - 0.14, color: c.metal, borde: 0 },
        { x: cx - 0.25, y: cy - 0.25, z: alto - 0.12, w: 0.5, d: 0.5, h: 0.02, color: c.luzFria, borde: 0, emite: true },
        { x: cx - 0.28, y: cy - 0.28, z: alto - 0.1, w: 0.56, d: 0.56, h: 0.1, color },
      ], { sesgo: -0.05 });
      if (r) e.grupo(r.x + r.w / 2, r.y + r.d / 2, [{ ...r, z: alto, h: 0.48, color }, { ...r, z: alto + 0.48, h: 0.03, color: c.luzFria, borde: 0, emite: true }]);
      return;
    }
    if (est === 'cuartel') {
      e.grupo(cx, cy, [...patas(c.metal, 0.05), { x: cx - s / 2, y: cy - s / 2, z: alto - 0.06, w: s, d: s, h: 0.06, color }], { sesgo: -0.05 });
      if (r) e.grupo(r.x + r.w / 2, r.y + r.d / 2, [{ ...r, z: alto, h: 0.34, color: c.metal }]);
      return;
    }
    const asiento = { x: cx - s / 2, y: cy - s / 2, z: alto - 0.07, w: s, d: s, h: 0.07, color };
    const pata = { x: cx - 0.04, y: cy - 0.04, z: 0, w: 0.08, d: 0.08, h: alto - 0.07, color: c.metal, borde: 0 };
    e.grupo(cx, cy, [pata, asiento], { sesgo: -0.05 });
    if (r) e.grupo(r.x + r.w / 2, r.y + r.d / 2, [{ ...r, z: alto, h: 0.45, color }]);
  };

  /** Escritorio con su pantalla (o libro, o holograma); devuelve el puesto (asiento y pantalla). */
  e.escritorio = ({ x, y, w = 1.8, d = 0.9, persona = 'abajo', agente, color, monitorLado = 'centro', sup = COLORES.madera, conSilla = true }) => {
    const est = ESCENA.estilo;
    const alto = 0.72;
    const abajo = persona === 'abajo';
    const asiento = { x: x + w / 2, y: abajo ? y + d + 0.55 : y - 0.55 };
    const mx = monitorLado === 'izq' ? x + 0.15 : monitorLado === 'der' ? x + w - 0.85 : x + w / 2 - 0.35;
    const my = abajo ? y + 0.15 : y + d - 0.25;
    const pantalla = abajo ? '+y' : '-y';
    const atras = abajo ? '-y' : '+y';
    // lo de al lado de la pantalla (vela, radio)
    const lx = monitorLado === 'izq' ? x + w - 0.42 : x + 0.12;
    const ly = y + d / 2 - 0.1;
    const papel = { x: x + w / 2 - 0.28, y: abajo ? y + d - 0.38 : y + 0.2 };
    if (est === 'academia') e.luces.push({ x: lx + 0.1, y: ly + 0.1, radio: 1.0, color: COLORES.luzCalida, siempre: 0.45 });
    e.piezas.push({
      x: x + w / 2,
      y: y + d / 2,
      agente,
      dibujar: (c, p, mundo) => {
        const C = COLORES;
        const brillo = mundo.colorPantalla(agente, color);
        const estado = mundo.estadoDe(agente);
        const encendida = ['trabajando', 'esperando', 'consulta'].includes(estado);
        const patas = (col, g) => {
          for (const [px, py] of [
            [x + 0.06, y + 0.06],
            [x + w - 0.06 - g, y + 0.06],
            [x + 0.06, y + d - 0.06 - g],
            [x + w - 0.06 - g, y + d - 0.06 - g],
          ]) {
            caja(c, p, { x: px, y: py, z: 0, w: g, d: g, h: alto - 0.06, color: col, borde: 0 });
          }
        };
        let zTexto = alto + 0.46;
        if (est === 'academia') {
          patas(C.maderaOscura, 0.12);
          caja(c, p, { x, y, z: alto - 0.08, w, d, h: 0.08, color: sup });
          // atril con un libro abierto que brilla cuando trabaja
          caja(c, p, { x: mx + 0.22, y: my + 0.01, z: alto, w: 0.26, d: 0.08, h: 0.1, color: C.maderaOscura, borde: 0 });
          caja(c, p, { x: mx + 0.04, y: my, z: alto + 0.1, w: 0.62, d: 0.07, h: 0.3, color: C.maderaOscura, caras: { [pantalla]: encendida ? brillo : EXTRA.pergamino, [atras]: C.maderaOscura, emite: encendida ? [pantalla] : [] } });
          // vela
          caja(c, p, { x: lx, y: ly, z: alto, w: 0.2, d: 0.2, h: 0.03, color: EXTRA.hierro, borde: 0 });
          caja(c, p, { x: lx + 0.07, y: ly + 0.07, z: alto + 0.03, w: 0.06, d: 0.06, h: 0.16, color: C.blanco, borde: 0.7 });
          caja(c, p, { x: lx + 0.08, y: ly + 0.08, z: alto + 0.19, w: 0.04, d: 0.04, h: 0.05 + 0.015 * Math.sin(mundo.tiempo * 9 + x), color: EXTRA.fuego, borde: 0, emite: true });
          // pergamino y pluma
          caja(c, p, { ...papel, z: alto, w: 0.56, d: 0.2, h: 0.012, color: EXTRA.pergamino, borde: 0.7 });
          caja(c, p, { x: papel.x + 0.44, y: papel.y + 0.02, z: alto + 0.012, w: 0.03, d: 0.16, h: 0.02, color: EXTRA.tinta, borde: 0 });
          zTexto = alto + 0.34;
        } else if (est === 'estacion') {
          caja(c, p, { x: x + w / 2 - 0.4, y: y + d / 2 - 0.3, z: 0, w: 0.8, d: 0.6, h: 0.04, color: C.metal, borde: 0 });
          caja(c, p, { x: x + w / 2 - 0.15, y: y + d / 2 - 0.15, z: 0.04, w: 0.3, d: 0.3, h: alto - 0.1, color: C.metal, borde: 0 });
          caja(c, p, { x, y, z: alto - 0.06, w, d, h: 0.06, color: mezclar(sup, C.blanco, 0.6) });
          caja(c, p, { x, y: abajo ? y + d - 0.03 : y, z: alto - 0.05, w, d: 0.035, h: 0.03, color: C.luzFria, borde: 0, emite: true });
          // emisor y pantalla holográfica
          caja(c, p, { x: mx + 0.05, y: my, z: alto, w: 0.6, d: 0.08, h: 0.03, color: C.metal, borde: 0 });
          caja(c, p, { x: mx, y: my + 0.025, z: alto + 0.08, w: 0.7, d: 0.03, h: 0.4, color: encendida ? brillo : C.luzFria, alfa: encendida ? 0.72 : 0.2, borde: 0.9, emite: true });
          caja(c, p, { ...papel, z: alto, w: 0.56, d: 0.18, h: 0.01, color: C.luzFria, alfa: 0.5, borde: 0, emite: true });
          zTexto = alto + 0.42;
        } else if (est === 'cuartel') {
          caja(c, p, { x, y, z: 0, w: 0.06, d, h: alto - 0.06, color: C.maderaOscura, borde: 0.7 });
          caja(c, p, { x: x + w - 0.06, y, z: 0, w: 0.06, d, h: alto - 0.06, color: C.maderaOscura, borde: 0.7 });
          caja(c, p, { x: x + 0.06, y: abajo ? y + 0.02 : y + d - 0.06, z: 0.25, w: w - 0.12, d: 0.04, h: alto - 0.31, color: C.maderaOscura, borde: 0.7 });
          caja(c, p, { x, y, z: alto - 0.06, w, d, h: 0.06, color: sup });
          // monitor robusto
          caja(c, p, { x: mx + 0.28, y: my + 0.02, z: alto, w: 0.14, d: 0.1, h: 0.12, color: '#23272E', borde: 0 });
          caja(c, p, { x: mx - 0.03, y: my, z: alto + 0.1, w: 0.76, d: 0.1, h: 0.46, color: '#2A2F36' });
          caja(c, p, { x: mx + 0.03, y: abajo ? my + 0.1 : my - 0.006, z: alto + 0.15, w: 0.64, d: 0.006, h: 0.36, color: brillo, borde: 0, emite: encendida });
          // radio de campaña y carpeta
          caja(c, p, { x: lx, y: ly, z: alto, w: 0.3, d: 0.2, h: 0.16, color: EXTRA.oliva });
          caja(c, p, { x: lx + 0.04, y: ly - 0.005, z: alto + 0.1, w: 0.05, d: 0.21, h: 0.03, color: encendida ? '#5BE38A' : EXTRA.amarillo, borde: 0, emite: true });
          caja(c, p, { ...papel, z: alto, w: 0.5, d: 0.22, h: 0.02, color: EXTRA.manila, borde: 0.7 });
          zTexto = alto + 0.5;
        } else {
          patas(C.metal, 0.08);
          caja(c, p, { x, y, z: alto - 0.06, w, d, h: 0.06, color: sup });
          caja(c, p, { x: mx + 0.3, y: my + 0.02, z: alto, w: 0.1, d: 0.08, h: 0.12, color: C.metal, borde: 0 });
          caja(c, p, { x: mx, y: my, z: alto + 0.12, w: 0.7, d: 0.08, h: 0.42, color: '#3B4452', caras: { [pantalla]: brillo, [atras]: '#3B4452', emite: encendida ? [pantalla] : [] } });
        }
        if (estado === 'trabajando') {
          c.strokeStyle = tono(brillo, 1.55, 0.85);
          c.lineWidth = Math.max(0.6, 1.1 * p.zoom);
          const yy = abajo ? my + (est === 'cuartel' ? 0.11 : 0.09) : my - 0.01;
          for (let k = 0; k < 3; k++) {
            const largo = 0.16 + 0.32 * ((Math.sin((mundo.tiempo + k) * 2.3 + (hash(agente) % 7)) + 1) / 2);
            const zz = zTexto - k * 0.1;
            const [a1, b1] = p.a(mx + 0.1, yy, zz);
            const [a2, b2] = p.a(mx + 0.1 + largo, yy, zz);
            c.beginPath();
            c.moveTo(a1, b1);
            c.lineTo(a2, b2);
            c.stroke();
          }
        }
        if (est === 'oficina') caja(c, p, { ...papel, z: alto, w: 0.56, d: 0.18, h: 0.03, color: '#E7EBF0', borde: 0.7 });
        if (est === 'cuartel') caja(c, p, { x: papel.x + 0.06, y: abajo ? papel.y - 0.24 : papel.y + 0.24, z: alto, w: 0.44, d: 0.16, h: 0.03, color: '#3A3F47', borde: 0.7 });
      },
    });
    e.bloqueos.push({ x, y, w, d });
    if (conSilla) e.silla(asiento.x, asiento.y, COLORES.silla, abajo ? 'abajo' : 'arriba');
    const monitor = { x: mx + 0.35, y: my, z: alto + 0.35 };
    if (agente) e.luces.push({ x: monitor.x, y: abajo ? my + 0.9 : my - 0.6, radio: 1.5, color, agente });
    return { asiento, monitor, mira: abajo ? [0, -1] : [0, 1] };
  };

  /** Sofá con respaldo en un lado; devuelve los puntos donde sentarse. */
  e.sofa = ({ x, y, w, d, respaldo = 'arriba', color = COLORES.sofa }) => {
    const est = ESCENA.estilo;
    const C = COLORES;
    const g = 0.26;
    const r = {
      arriba: { x, y, w, d: g },
      abajo: { x, y: y + d - g, w, d: g },
      izq: { x, y, w: g, d },
      der: { x: x + w - g, y, w: g, d },
    }[respaldo];
    const horizontal = respaldo === 'arriba' || respaldo === 'abajo';
    const sesgoRespaldo = respaldo === 'arriba' || respaldo === 'izq' ? -0.2 : 0.3;
    const bloquea = { x, y, w, d };
    if (est === 'academia') {
      const brazos = horizontal
        ? [{ x, y, w: 0.16, d, z: 0, h: 0.62, color: C.maderaOscura }, { x: x + w - 0.16, y, w: 0.16, d, z: 0, h: 0.62, color: C.maderaOscura }]
        : [{ x, y, w, d: 0.16, z: 0, h: 0.62, color: C.maderaOscura }, { x, y: y + d - 0.16, w, d: 0.16, z: 0, h: 0.62, color: C.maderaOscura }];
      e.grupo(x + w / 2, y + d / 2, [{ x, y, z: 0, w, d, h: 0.42, color }, ...brazos], { bloquea, sesgo: -0.1 });
      e.grupo(r.x + r.w / 2, r.y + r.d / 2, [{ ...r, z: 0.42, h: 0.5, color }, { ...r, z: 0.92, h: 0.07, color: C.maderaOscura }], { sesgo: sesgoRespaldo });
    } else if (est === 'estacion') {
      e.grupo(x + w / 2, y + d / 2, [
        { x: x + 0.06, y: y + 0.06, z: 0, w: w - 0.12, d: d - 0.12, h: 0.12, color: C.metal },
        { x: x + 0.04, y: y + 0.04, z: 0.12, w: w - 0.08, d: d - 0.08, h: 0.02, color: C.luzFria, borde: 0, emite: true },
        { x, y, z: 0.14, w, d, h: 0.28, color },
      ], { bloquea, sesgo: -0.1 });
      e.grupo(r.x + r.w / 2, r.y + r.d / 2, [{ ...r, z: 0.42, h: 0.34, color }], { sesgo: sesgoRespaldo });
    } else if (est === 'cuartel') {
      e.grupo(x + w / 2, y + d / 2, [{ x: x + 0.08, y: y + 0.08, z: 0, w: w - 0.16, d: d - 0.16, h: 0.26, color: C.metal }, { x, y, z: 0.26, w, d, h: 0.12, color }], { bloquea, sesgo: -0.1 });
      e.grupo(r.x + r.w / 2, r.y + r.d / 2, [{ ...r, z: 0.38, h: 0.3, color: C.metal }], { sesgo: sesgoRespaldo });
    } else {
      e.grupo(x + w / 2, y + d / 2, [{ x, y, z: 0, w, d, h: 0.42, color }], { bloquea, sesgo: -0.1 });
      e.grupo(r.x + r.w / 2, r.y + r.d / 2, [{ ...r, z: 0.42, h: 0.42, color }], { sesgo: sesgoRespaldo });
    }
    const asientos = [];
    const largo = horizontal ? w : d;
    const n = Math.max(1, Math.floor(largo / 0.9));
    const mira = { arriba: [0, 1], abajo: [0, -1], izq: [1, 0], der: [-1, 0] }[respaldo];
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      if (horizontal) asientos.push({ x: x + w * t, y: respaldo === 'arriba' ? y + g + (d - g) / 2 : y + (d - g) / 2, mira });
      else asientos.push({ x: respaldo === 'izq' ? x + g + (w - g) / 2 : x + (w - g) / 2, y: y + d * t, mira });
    }
    return asientos;
  };

  /** Estante, librero o casilleros, según el estilo. */
  e.estante = (k) => {
    const est = ESCENA.estilo;
    const C = COLORES;
    const largoX = k.w >= k.d;
    const largo = largoX ? k.w : k.d;
    const fondo = largoX ? k.d : k.w;
    const tramo = (a, l, ext) => (largoX ? { x: k.x + a, y: k.y - ext, w: l, d: fondo + ext * 2 } : { x: k.x - ext, y: k.y + a, w: fondo + ext * 2, d: l });
    const centro = [k.x + k.w / 2, k.y + k.d / 2];
    if (est === 'academia') {
      const cajas = [{ ...k, z: 0, color: C.maderaOscura, borde: 0.75 }];
      const niveles = Math.max(2, Math.floor(k.h / 0.38));
      for (let n = 0; n < niveles; n++) {
        let a = 0.06;
        let i = 0;
        while (a < largo - 0.12) {
          const hv = hash(`${k.x.toFixed(2)},${k.y.toFixed(2)},${n},${i}`);
          const ancho = Math.min(0.1 + (hv % 5) * 0.03, largo - 0.06 - a);
          cajas.push({ ...tramo(a, ancho, 0.02), z: 0.08 + (n * (k.h - 0.12)) / niveles, h: 0.18 + ((hv >>> 4) % 4) * 0.03, color: EXTRA.libros[hv % EXTRA.libros.length], borde: 0.6 });
          a += ancho + 0.012;
          i++;
        }
      }
      e.grupo(...centro, cajas, { bloquea: { x: k.x, y: k.y, w: k.w, d: k.d } });
      return;
    }
    if (est === 'estacion' || est === 'cuartel') {
      const cuerpo = est === 'estacion' ? C.blanco : EXTRA.oliva;
      const junta = est === 'estacion' ? C.marco : EXTRA.olivaOscuro;
      const cajas = [{ ...k, z: 0, color: cuerpo, borde: 0.75 }];
      const n = Math.max(1, Math.round(largo / 0.5));
      for (let i = 0; i < n; i++) {
        const a = (largo * i) / n;
        if (i) cajas.push({ ...tramo(a - 0.015, 0.03, 0.008), z: 0.04, h: k.h - 0.08, color: junta, borde: 0 });
        if (est === 'estacion') cajas.push({ ...tramo(a + largo / n / 2 - 0.05, 0.1, 0.012), z: k.h - 0.32, h: 0.06, color: C.luzFria, borde: 0, emite: true });
        else cajas.push({ ...tramo(a + largo / n / 2 - 0.1, 0.2, 0.012), z: k.h - 0.34, h: 0.12, color: EXTRA.olivaOscuro, borde: 0 });
      }
      if (est === 'cuartel') cajas.push({ ...tramo(0, largo, 0.01), z: k.h - 0.1, h: 0.06, color: EXTRA.amarillo, borde: 0 });
      e.grupo(...centro, cajas, { bloquea: { x: k.x, y: k.y, w: k.w, d: k.d } });
      return;
    }
    e.mueble({ ...k, color: C.estante });
  };

  /** Lámpara de pie (o candelabro, columna de luz, reflector). Ocupa 0.5 × 0.5. */
  e.lampara = (x0, y0, siempre = 0.7) => {
    const est = ESCENA.estilo;
    const C = COLORES;
    const cx = x0 + 0.25;
    const cy = y0 + 0.25;
    let cajas;
    let color = C.luzCalida;
    if (est === 'academia') {
      cajas = [
        { x: x0 + 0.1, y: y0 + 0.1, z: 0, w: 0.3, d: 0.3, h: 0.06, color: EXTRA.hierro, borde: 0 },
        { x: cx - 0.04, y: cy - 0.04, z: 0.06, w: 0.08, d: 0.08, h: 1.25, color: EXTRA.hierro, borde: 0 },
        { x: x0 + 0.02, y: cy - 0.03, z: 1.28, w: 0.46, d: 0.06, h: 0.04, color: EXTRA.hierro, borde: 0 },
        ...[0.03, 0.22, 0.41].flatMap((dx) => [
          { x: x0 + dx, y: cy - 0.03, z: 1.32, w: 0.06, d: 0.06, h: 0.14, color: C.blanco, borde: 0.7 },
          { x: x0 + dx + 0.01, y: cy - 0.02, z: 1.46, w: 0.04, d: 0.04, h: 0.07, color: EXTRA.fuego, borde: 0, emite: true },
        ]),
      ];
    } else if (est === 'estacion') {
      color = C.luzFria;
      cajas = [
        { x: x0 + 0.05, y: y0 + 0.05, z: 0, w: 0.4, d: 0.4, h: 0.1, color: C.metal },
        { x: cx - 0.08, y: cy - 0.08, z: 0.1, w: 0.16, d: 0.16, h: 1.4, color: C.luzFria, alfa: 0.75, borde: 0, emite: true },
        { x: x0 + 0.1, y: y0 + 0.1, z: 1.5, w: 0.3, d: 0.3, h: 0.06, color: C.blanco },
      ];
    } else if (est === 'cuartel') {
      cajas = [
        { x: x0 + 0.05, y: y0 + 0.05, z: 0, w: 0.4, d: 0.4, h: 0.05, color: C.metal, borde: 0 },
        { x: cx - 0.04, y: cy - 0.04, z: 0.05, w: 0.08, d: 0.08, h: 1.35, color: C.metal, borde: 0 },
        { x: x0 + 0.04, y: cy - 0.12, z: 1.4, w: 0.42, d: 0.24, h: 0.26, color: '#2A2F36' },
        { x: x0 + 0.08, y: cy - 0.08, z: 1.66, w: 0.34, d: 0.16, h: 0.02, color: C.luzCalida, borde: 0, emite: true },
      ];
    } else {
      cajas = [
        { x: cx - 0.1, y: cy - 0.1, z: 0, w: 0.2, d: 0.2, h: 1.3, color: C.metal, borde: 0 },
        { x: x0, y: y0, z: 1.3, w: 0.5, d: 0.5, h: 0.22, color: C.luzCalida, borde: 0, emite: true },
      ];
    }
    e.grupo(cx, cy, cajas, { bloquea: { x: x0, y: y0, w: 0.5, d: 0.5 } });
    e.luces.push({ x: cx, y: cy + 0.2, radio: 2.2, color, siempre });
  };

  /** Mesa: madera con patas, blanca con luz, de acero o una caja de madera si es baja. */
  e.mesa = (k, color) => {
    const est = ESCENA.estilo;
    const C = COLORES;
    const pata = (px, py, col, g = 0.1) => ({ x: px, y: py, z: 0, w: g, d: g, h: k.h - 0.06, color: col, borde: 0 });
    const esquinas = (col, g) => [pata(k.x + 0.05, k.y + 0.05, col, g), pata(k.x + k.w - 0.05 - g, k.y + 0.05, col, g), pata(k.x + 0.05, k.y + k.d - 0.05 - g, col, g), pata(k.x + k.w - 0.05 - g, k.y + k.d - 0.05 - g, col, g)];
    const bloquea = { x: k.x, y: k.y, w: k.w, d: k.d };
    const centro = [k.x + k.w / 2, k.y + k.d / 2];
    if (est === 'academia') e.grupo(...centro, [...esquinas(C.maderaOscura, 0.12), { ...k, z: k.h - 0.08, h: 0.08, color: C.madera }], { bloquea });
    else if (est === 'estacion')
      e.grupo(...centro, [
        { x: centro[0] - 0.15, y: centro[1] - 0.15, z: 0, w: 0.3, d: 0.3, h: k.h - 0.06, color: C.metal, borde: 0 },
        { x: k.x - 0.02, y: k.y - 0.02, z: k.h - 0.05, w: k.w + 0.04, d: k.d + 0.04, h: 0.02, color: C.luzFria, borde: 0, emite: true },
        { ...k, z: k.h - 0.06, h: 0.06, color: C.blanco },
      ], { bloquea });
    else if (est === 'cuartel' && k.h < 0.5)
      e.grupo(...centro, [{ ...k, z: 0, color: EXTRA.oliva }, { x: k.x + k.w * 0.25, y: k.y - 0.005, z: 0, w: 0.05, d: k.d + 0.01, h: k.h, color: EXTRA.olivaOscuro, borde: 0 }, { x: k.x + k.w * 0.72, y: k.y - 0.005, z: 0, w: 0.05, d: k.d + 0.01, h: k.h, color: EXTRA.olivaOscuro, borde: 0 }], { bloquea });
    else if (est === 'cuartel') e.grupo(...centro, [...esquinas(C.metal, 0.06), { ...k, z: k.h - 0.05, h: 0.05, color: C.madera }], { bloquea });
    else e.mueble({ ...k, color });
  };

  return e;
}

// Coordenadas locales de una sala (0..15 × 0..8). Con `espejo`, la x se
// refleja: lo que en local queda a la izquierda queda a la derecha del plano.
function local(e, { ox, oy, espejo = false }) {
  const X = (x, w = 0) => (espejo ? ox + BW - x - w : ox + x);
  const Y = (y) => oy + y;
  const lado = (r) => (espejo ? ({ izq: 'der', der: 'izq' }[r] ?? r) : r);
  const mira = (m) => (m && espejo ? [-m[0], m[1]] : m);
  const rect = (k) => ({ ...k, x: X(k.x, k.w), y: Y(k.y) });
  const sala = (s) => ({ ...s, x0: X(s.x0, s.w), y0: Y(s.y0) });
  return {
    X,
    Y,
    rect,
    espejo,
    muro(x1, y1, x2, y2, tipo, puertas = []) {
      const horizontal = y1 === y2;
      e.muro(X(x1), Y(y1), X(x2), Y(y2), tipo, puertas.map(([a, b]) => (horizontal ? [X(b), X(a)].sort((m, n) => m - n) : [Y(a), Y(b)])));
    },
    mueble: (k, o) => e.mueble(rect(k), o),
    grupo: (cx, cy, cajas, o = {}) => e.grupo(X(cx), Y(cy), cajas.map(rect), { ...o, bloquea: o.bloquea ? rect(o.bloquea) : null }),
    planta: (x, y, alta) => e.planta(X(x, 0.5), Y(y), alta),
    silla: (cx, cy, color, respaldo, alto) => e.silla(X(cx), Y(cy), color, lado(respaldo), alto),
    escritorio: (o) => e.escritorio({ ...o, x: X(o.x, o.w ?? 1.8), y: Y(o.y), monitorLado: espejo ? ({ izq: 'der', der: 'izq' }[o.monitorLado] ?? o.monitorLado) : o.monitorLado }),
    sofa: (o) => e.sofa({ ...o, x: X(o.x, o.w), y: Y(o.y), respaldo: lado(o.respaldo) }),
    estante: (k) => e.estante(rect(k)),
    lampara: (x, y, siempre) => e.lampara(X(x, 0.5), Y(y), siempre),
    mesa: (k, color) => e.mesa(rect(k), color),
    alfombra: (k) => e.alfombras.push(rect(k)),
    tira: (k, color) => e.tiras.push({ ...rect(k), color }),
    sala: (s) => e.salas.push({ ...sala(s), rotulo: s.rotulo ? sala(s.rotulo) : undefined }),
    descanso: (pt) => e.descanso.push({ ...pt, x: X(pt.x), y: Y(pt.y), mira: mira(pt.mira) }),
    luz: (l) => e.luces.push({ ...l, x: X(l.x), y: Y(l.y) }),
    puesto: (id, p) => e.puestos.set(id, { ...p, asiento: { x: X(p.asiento.x), y: Y(p.asiento.y) }, monitor: { ...p.monitor, x: X(p.monitor.x), y: Y(p.monitor.y) }, mira: mira(p.mira) }),
    pieza: (x, y, dibujar, bloquea = null) => {
      e.piezas.push({ x: X(x), y: Y(y), dibujar });
      if (bloquea) e.bloqueos.push(rect(bloquea));
    },
  };
}

// Paredes de una sala: hacia afuera del edificio, muro; hacia adentro, vidrio.
// `exterior` dice qué lados (en coordenadas locales) dan afuera.
function paredes(L, { exterior, puertas }) {
  const tipo = (lado) => (exterior.includes(lado) ? 'muro' : 'vidrio');
  L.muro(0, 0, BW, 0, tipo('arriba'), puertas.arriba ?? []);
  L.muro(0, BD, BW, BD, tipo('abajo'), puertas.abajo ?? []);
  L.muro(0, 0, 0, BD, tipo('izq'), puertas.izq ?? []);
  L.muro(BW, 0, BW, BD, tipo('der'), puertas.der ?? []);
}

/** Texto pintado sobre una cara vertical (una pantalla, una pared de marca). */
function textoEnCara(c, p, mundo, { x, y, eje, normal, largo, z0, alto }, dibujar) {
  const [nx, ny] = p.girarVector(normal[0], normal[1]);
  if (nx + ny <= 0.0001) return;
  let sx = x;
  let sy = y;
  let ex = eje[0];
  let ey = eje[1];
  if (p.a(x + ex * largo, y + ey * largo)[0] < p.a(x, y)[0]) {
    sx = x + ex * largo;
    sy = y + ey * largo;
    ex = -ex;
    ey = -ey;
  }
  const o = p.a(sx, sy, z0 + alto);
  const u = p.a(sx + ex, sy + ey, z0 + alto);
  const v = p.a(sx, sy, z0 + alto - 1);
  const d = mundo.dpr;
  c.save();
  c.setTransform((d * (u[0] - o[0])) / 100, (d * (u[1] - o[1])) / 100, (d * (v[0] - o[0])) / 100, (d * (v[1] - o[1])) / 100, d * o[0], d * o[1]);
  dibujar(c, largo * 100, alto * 100);
  c.restore();
}

const FUENTE = '"Avenir Next", Avenir, "Segoe UI", system-ui, sans-serif';

// ----------------------------------------------------------------- piezas por estilo

// Pizarra de una sala de departamento (en local: 9.45, 0.7; 0.2 × 1.8).
function pizarra(L) {
  const est = ESCENA.estilo;
  const C = COLORES;
  const bloquea = { x: 9.45, y: 0.7, w: 0.2, d: 1.8 };
  const patas = (col) => [
    { x: 9.5, y: 0.8, z: 0, w: 0.06, d: 0.06, h: 0.5, color: col, borde: 0 },
    { x: 9.5, y: 2.3, z: 0, w: 0.06, d: 0.06, h: 0.5, color: col, borde: 0 },
  ];
  if (est === 'academia') {
    L.grupo(9.55, 1.6, [
      ...patas(C.maderaOscura),
      { x: 9.43, y: 0.66, z: 0.46, w: 0.16, d: 1.88, h: 1.08, color: C.maderaOscura },
      { x: 9.42, y: 0.72, z: 0.52, w: 0.18, d: 1.76, h: 0.96, color: '#2F4A3A', borde: 0.6 },
      ...[[0.8, 1.2], [1.0, 0.8], [1.2, 1.4]].map(([dy, l]) => ({ x: 9.41, y: 0.85 + dy * 0.2, z: 0.62 + dy * 0.4, w: 0.2, d: l, h: 0.03, color: '#E8E4D8', alfa: 0.8, borde: 0 })),
    ], { bloquea });
  } else if (est === 'estacion') {
    L.grupo(9.55, 1.6, [
      { x: 9.45, y: 0.7, z: 0, w: 0.2, d: 1.8, h: 0.08, color: C.metal },
      { x: 9.47, y: 0.72, z: 0.08, w: 0.16, d: 1.76, h: 0.03, color: C.luzFria, borde: 0, emite: true },
      { x: 9.5, y: 0.7, z: 0.4, w: 0.08, d: 1.8, h: 1.1, color: C.luzFria, alfa: 0.3, borde: 0.9, emite: true },
      { x: 9.48, y: 0.7, z: 1.48, w: 0.12, d: 1.8, h: 0.03, color: C.luzFria, borde: 0, emite: true },
    ], { bloquea });
  } else if (est === 'cuartel') {
    const alfileres = [[0.9, 0.8], [1.3, 1.1], [1.7, 0.7], [2.1, 1.25], [1.1, 1.35]];
    L.grupo(9.55, 1.6, [
      ...patas(C.metal),
      { x: 9.45, y: 0.7, z: 0.5, w: 0.12, d: 1.8, h: 1.0, color: C.metal },
      { x: 9.44, y: 0.76, z: 0.56, w: 0.14, d: 1.68, h: 0.88, color: EXTRA.corcho, borde: 0.6 },
      ...alfileres.map(([py, pz], i) => ({ x: 9.42, y: py, z: pz, w: 0.18, d: 0.06, h: 0.06, color: i % 2 ? EXTRA.amarillo : '#C0392B', borde: 0 })),
    ], { bloquea });
  } else {
    L.grupo(9.55, 1.6, [...patas(C.metal), { x: 9.45, y: 0.7, z: 0.5, w: 0.12, d: 1.8, h: 1.0, color: '#FFFFFF' }], { bloquea });
  }
}

// Mesa alta de un departamento (en local: 7.2, 3.0; 1.6 × 1.2).
function mesaAlta(L, color) {
  const est = ESCENA.estilo;
  const C = COLORES;
  const bloquea = { x: 7.2, y: 3.0, w: 1.6, d: 1.2 };
  if (est === 'academia') {
    // globo sobre un pie de madera
    const mar = mezclar('#2E4A7A', color, 0.25);
    L.grupo(8.0, 3.6, [
      { x: 7.6, y: 3.2, z: 0, w: 0.8, d: 0.8, h: 0.1, color: C.maderaOscura },
      { x: 7.92, y: 3.52, z: 0.1, w: 0.16, d: 0.16, h: 0.7, color: C.maderaOscura, borde: 0 },
      { x: 7.65, y: 3.25, z: 0.8, w: 0.7, d: 0.7, h: 0.18, color: mar },
      { x: 7.55, y: 3.15, z: 0.98, w: 0.9, d: 0.9, h: 0.32, color: mar },
      { x: 7.7, y: 3.3, z: 1.0, w: 0.4, d: 0.92, h: 0.22, color: mezclar(C.planta, '#C9B48A', 0.4), borde: 0.6 },
      { x: 7.65, y: 3.25, z: 1.3, w: 0.7, d: 0.7, h: 0.18, color: mar },
      { x: 7.97, y: 3.08, z: 0.9, w: 0.06, d: 1.04, h: 0.04, color: C.luzCalida, borde: 0 },
    ], { bloquea });
  } else if (est === 'estacion') {
    L.grupo(8.0, 3.6, [
      { x: 7.75, y: 3.35, z: 0, w: 0.5, d: 0.5, h: 0.9, color: C.metal, borde: 0 },
      { x: 7.2, y: 3.0, z: 0.9, w: 1.6, d: 1.2, h: 0.06, color: C.blanco },
      { x: 7.25, y: 3.05, z: 0.96, w: 1.5, d: 1.1, h: 0.02, color: C.luzFria, alfa: 0.8, borde: 0, emite: true },
      { x: 7.6, y: 3.3, z: 1.0, w: 0.8, d: 0.6, h: 0.45, color: C.luzFria, alfa: 0.3, borde: 0.9, emite: true },
      { x: 7.75, y: 3.4, z: 1.45, w: 0.5, d: 0.4, h: 0.18, color: color, alfa: 0.5, borde: 0.9, emite: true },
    ], { bloquea });
  } else if (est === 'cuartel') {
    L.grupo(8.0, 3.6, [
      { x: 7.2, y: 3.0, z: 0, w: 1.6, d: 1.2, h: 0.9, color: EXTRA.oliva },
      { x: 7.5, y: 2.995, z: 0, w: 0.06, d: 1.21, h: 0.9, color: EXTRA.olivaOscuro, borde: 0 },
      { x: 8.45, y: 2.995, z: 0, w: 0.06, d: 1.21, h: 0.9, color: EXTRA.olivaOscuro, borde: 0 },
      { x: 7.32, y: 3.12, z: 0.9, w: 1.36, d: 0.96, h: 0.01, color: EXTRA.manila, borde: 0.7 },
      { x: 7.6, y: 3.4, z: 0.91, w: 0.06, d: 0.06, h: 0.08, color: '#C0392B', borde: 0 },
      { x: 8.2, y: 3.7, z: 0.91, w: 0.06, d: 0.06, h: 0.08, color: color, borde: 0 },
    ], { bloquea });
  } else {
    L.grupo(8.0, 3.6, [
      { x: 7.75, y: 3.35, z: 0, w: 0.5, d: 0.5, h: 1.0, color: C.metal, borde: 0 },
      { x: 7.2, y: 3.0, z: 1.0, w: 1.6, d: 1.2, h: 0.06, color: C.blanco },
    ], { bloquea });
  }
}

// Pantalla (o estandarte) del rincón de equipo (en local: 14.55, 5.5; 0.2 × 1.9).
function pantallaRincon(L, color) {
  const est = ESCENA.estilo;
  const C = COLORES;
  const bloquea = { x: 14.55, y: 5.5, w: 0.2, d: 1.9 };
  const patas = (col) => [
    { x: 14.62, y: 5.6, z: 0, w: 0.06, d: 0.06, h: 0.5, color: col, borde: 0 },
    { x: 14.62, y: 7.3, z: 0, w: 0.06, d: 0.06, h: 0.5, color: col, borde: 0 },
  ];
  if (est === 'academia') {
    L.grupo(14.7, 6.5, [
      { x: 14.62, y: 5.5, z: 0, w: 0.06, d: 0.06, h: 1.7, color: C.maderaOscura, borde: 0 },
      { x: 14.62, y: 7.34, z: 0, w: 0.06, d: 0.06, h: 1.7, color: C.maderaOscura, borde: 0 },
      { x: 14.58, y: 5.45, z: 1.62, w: 0.14, d: 2.0, h: 0.06, color: C.maderaOscura },
      { x: 14.62, y: 5.62, z: 0.42, w: 0.06, d: 1.66, h: 1.2, color, borde: 0.7 },
      { x: 14.6, y: 6.25, z: 0.86, w: 0.1, d: 0.4, h: 0.4, color: C.luzCalida, borde: 0.6 },
      { x: 14.61, y: 5.62, z: 0.42, w: 0.08, d: 1.66, h: 0.06, color: C.luzCalida, borde: 0 },
    ], { bloquea });
  } else {
    const cara = est === 'estacion' ? mezclar(color, C.luzFria, 0.5) : est === 'cuartel' ? mezclar(color, '#1F3A2A', 0.55) : mezclar(color, '#ffffff', 0.25);
    const bisel = est === 'estacion' ? C.blanco : est === 'cuartel' ? '#2A2F36' : '#2A3442';
    L.grupo(14.7, 6.5, [...patas(C.metal), { x: 14.6, y: 5.5, z: 0.5, w: 0.1, d: 1.9, h: 1.0, color: bisel, caras: { '-x': cara, '+x': cara, emite: ['-x', '+x'] } }], { bloquea });
  }
}

const COLORES_ESTADO = () => {
  const est = ESCENA.estilo;
  if (est === 'academia') return { muro: COLORES.maderaOscura, cara: '#2A2238', barras: [COLORES.luzFria, COLORES.luzCalida] };
  if (est === 'estacion') return { muro: COLORES.blanco, cara: '#0E1A2E', barras: [COLORES.luzFria, COLORES.sofaCalido] };
  if (est === 'cuartel') return { muro: '#2A2F36', cara: '#15261C', barras: ['#5BE38A', EXTRA.amarillo] };
  return { muro: '#1F2833', cara: '#1E3550', barras: ['#3DDC97', '#59B7FF'] };
};

// Un rack de servidores, un librero del archivo o un núcleo de datos.
function rack(L, rx, ry) {
  const est = ESCENA.estilo;
  L.pieza(rx + 0.4, ry + 0.5, (c, p, mundo) => {
    const C = COLORES;
    const x = L.X(rx, 0.8);
    const y = L.Y(ry);
    const t = mundo.tiempo;
    if (est === 'academia') {
      caja(c, p, { x, y, z: 0, w: 0.8, d: 1.0, h: 2.0, color: C.rack, caras: { top: mezclar(C.rack, '#000000', 0.2) } });
      for (let n = 0; n < 4; n++) {
        for (let i = 0; i < 4; i++) {
          const hv = hash(`${rx},${ry},${n},${i}`);
          const brilla = Math.sin(t * 1.3 + hv % 13 + n) > 0.82;
          caja(c, p, { x: x + 0.06 + i * 0.18, y: y - 0.03, z: 0.1 + n * 0.47, w: 0.15, d: 1.06, h: 0.26 + (hv % 3) * 0.04, color: brilla ? C.luzFria : EXTRA.libros[hv % EXTRA.libros.length], borde: 0.6, emite: brilla });
        }
      }
      return;
    }
    if (est === 'estacion') {
      const pulso = (Math.sin(t * 2 + rx + ry) + 1) / 2;
      caja(c, p, { x, y, z: 0, w: 0.8, d: 1.0, h: 0.2, color: C.metal });
      caja(c, p, { x: x + 0.2, y: y + 0.25, z: 0.2, w: 0.4, d: 0.5, h: 1.7, color: C.luzFria, alfa: 0.35 + 0.3 * pulso, borde: 0.5, emite: true });
      const anillo = ((t * 0.5 + rx * 0.3) % 1) * 1.6;
      caja(c, p, { x: x + 0.14, y: y + 0.19, z: 0.2 + anillo, w: 0.52, d: 0.62, h: 0.05, color: C.luzFria, borde: 0, emite: true });
      for (const [px, py] of [[0, 0], [0.68, 0], [0, 0.88], [0.68, 0.88]]) caja(c, p, { x: x + px, y: y + py, z: 0.2, w: 0.12, d: 0.12, h: 1.7, color: C.blanco });
      caja(c, p, { x, y, z: 1.9, w: 0.8, d: 1.0, h: 0.1, color: C.metal });
      return;
    }
    const { barras } = COLORES_ESTADO();
    caja(c, p, { x, y, z: 0, w: 0.8, d: 1.0, h: 2.0, color: C.rack, caras: { top: est === 'cuartel' ? EXTRA.amarillo : '#4A5566' } });
    if (est === 'cuartel') {
      for (let i = 0; i < 4; i++) caja(c, p, { x: x + i * 0.2, y: y - 0.01, z: 0.05, w: 0.2, d: 1.02, h: 0.1, color: i % 2 ? EXTRA.negro : EXTRA.amarillo, borde: 0 });
    }
    for (let k = 0; k < 6; k++) {
      const on = Math.sin(t * (2 + k) + rx * 3 + ry) > -0.2;
      for (const cara of [0, 1]) {
        caja(c, p, { x: x + 0.12 + (k % 3) * 0.2, y: cara ? y + 1.0 : y - 0.03, z: 0.4 + Math.floor(k / 3) * 0.7, w: 0.08, d: 0.03, h: 0.06, color: on ? barras[k % 2] : '#26303C', borde: 0, emite: on });
      }
    }
  }, { x: rx, y: ry, w: 0.8, d: 1.0 });
}

// ----------------------------------------------------------------- salas

function salaDepartamento(e, { ox, oy, espejo, exterior, puertas, area, agentes, director }) {
  const est = ESCENA.estilo;
  const L = local(e, { ox, oy, espejo });
  const color = area.color;
  paredes(L, { exterior, puertas });
  // oficina privada del director, con paredes de vidrio
  L.muro(10, 0, 10, 5, 'vidrio', [[3.6, 4.8]]);
  L.muro(10, 5, BW, 5, 'vidrio');

  L.sala({ x0: 0, y0: 0, w: BW, d: BD, piso: 'area', color, nombre: area.nombre, principal: true, area: area.id, rotulo: { x0: 0, y0: 0, w: 10, d: BD } });
  L.sala({ x0: 10, y0: 0, w: 5, d: 5, piso: 'madera', nombre: director ? TEXTOS.oficina_de.replace('{nombre}', director.nombre) : TEXTOS.oficina });
  // tira de luz del color del área al pie de los vidrios que dan a la oficina
  for (const lado of ['arriba', 'abajo', 'izq']) {
    if (exterior.includes(lado) || est === 'academia') continue;
    if (lado === 'izq') L.tira({ x: 0.14, y: 0.3, w: 0.07, d: BD - 0.6 }, color);
    else L.tira({ x: 0.3, y: lado === 'arriba' ? 0.14 : BD - 0.21, w: 9.4, d: 0.07 }, color);
  }
  if (est === 'academia') L.alfombra({ x: 0.5, y: 1.2, w: 6.2, d: 3.8, color: mezclar(color, '#3A2A1A', 0.45) });
  if (est === 'estacion') {
    L.tira({ x: 0.6, y: 1.1, w: 6.0, d: 0.05 }, color);
    L.tira({ x: 0.6, y: 5.05, w: 6.0, d: 0.05 }, color);
  }

  // dos bancadas enfrentadas con un separador del color del área: seis puestos
  const xs = [0.9, 2.7, 4.5];
  const slots = [...xs.map((x) => ({ x, y: 2.2, persona: 'arriba' })), ...xs.map((x) => ({ x, y: 3.1, persona: 'abajo' }))];
  slots.forEach((s, i) => {
    const a = agentes[i] ?? null;
    const puesto = L.escritorio({ x: s.x, y: s.y, agente: a?.id ?? null, color, persona: s.persona });
    if (a) e.puestos.set(a.id, { ...puesto, tipo: 'escritorio' });
  });
  const separador =
    est === 'academia'
      ? { color: COLORES.maderaOscura, h: 0.2 }
      : est === 'estacion'
        ? { color: COLORES.luzFria, h: 0.32, alfa: 0.4, emite: true, borde: 0 }
        : est === 'cuartel'
          ? { color: COLORES.metal, h: 0.36 }
          : { color: mezclar(color, '#ffffff', 0.35), h: 0.32 };
  L.grupo(3.6, 3.1, [{ x: 0.9, y: 3.06, z: 0.72, w: 5.4, d: 0.08, borde: 0.7, ...separador }]);

  // mesa alta para reuniones de pie y pizarra
  mesaAlta(L, color);
  pizarra(L);
  L.planta(0.25, 0.25, true);
  L.planta(9.3, 7.25);
  L.planta(0.25, 7.25);

  // oficina del director
  if (director) {
    const puesto = L.escritorio({ x: 11.4, y: 2.0, w: 2.1, d: 0.95, persona: 'arriba', agente: director.id, color, monitorLado: 'izq', sup: COLORES.maderaOscura });
    e.puestos.set(director.id, { ...puesto, tipo: 'oficina' });
  }
  L.alfombra({ x: 11.0, y: 1.0, w: 3.0, d: 3.6, color: est === 'academia' ? mezclar(color, '#3A2A1A', 0.3) : est === 'cuartel' ? mezclar(color, EXTRA.negro, 0.45) : est === 'estacion' ? mezclar(color, EXTRA.espacio, 0.5) : mezclar(color, '#ffffff', 0.55) });
  L.silla(12.0, 3.75, color, 'abajo');
  L.silla(13.0, 3.75, color, 'abajo');
  L.estante({ x: 14.45, y: 0.5, w: 0.42, d: 2.8, h: 1.5 });
  L.lampara(10.35, 0.35);

  // rincón de equipo
  L.mesa({ x: 11.4, y: 6.0, w: 1.7, d: 1.0, h: 0.74 }, COLORES.blanco);
  for (const [sx, sy, r] of [
    [11.8, 5.55, 'arriba'],
    [12.7, 5.55, 'arriba'],
    [11.8, 7.45, 'abajo'],
    [12.7, 7.45, 'abajo'],
  ]) {
    L.silla(sx, sy, color, r, 0.5);
  }
  pantallaRincon(L, color);
  L.luz({ x: 12.3, y: 6.5, radio: 1.8, color: est === 'estacion' ? COLORES.luzFria : COLORES.luzCalida, siempre: 0.35 });
}

function salaOperaciones(e, { ox, oy, espejo, exterior, puertas, area, agentes, puestoAuto }) {
  const est = ESCENA.estilo;
  const L = local(e, { ox, oy, espejo });
  // la puerta va a la zona de trabajo, no a la de servidores
  const pu = { ...puertas };
  for (const k of ['arriba', 'abajo']) if (pu[k]) pu[k] = [[5.4, 6.8]];
  paredes(L, { exterior, puertas: pu });
  L.muro(8, 0, 8, BD, 'vidrio', [[3.2, 4.6]]);
  L.sala({ x0: 0, y0: 0, w: 8, d: BD, piso: 'area', color: area.color, nombre: area.nombre, principal: true, area: area.id });
  L.sala({ x0: 8, y0: 0, w: 7, d: BD, piso: 'tecnico', nombre: TEXTOS.servidores });

  // consola de automatización frente a una pared de monitoreo
  const consola = L.escritorio({ x: 2.6, y: 3.0, w: 2.2, d: 0.9, persona: 'abajo', agente: puestoAuto?.id ?? null, color: area.color, sup: est === 'academia' ? COLORES.madera : '#C7CED8', conSilla: false });
  if (puestoAuto) e.puestos.set(puestoAuto.id, { ...consola, tipo: 'consola' });
  L.pieza(3.7, 0.4, (c, p, mundo) => {
    const tonos = COLORES_ESTADO();
    caja(c, p, { x: L.X(1.6, 4.2), y: L.Y(0.25), z: 0.35, w: 4.2, d: 0.14, h: 1.1, color: tonos.muro, caras: { '+y': tonos.cara, emite: ['+y'] } });
    // barras de estado de la pared: se mueven cuando el autómata trabaja
    const activo = mundo.estadoDe(puestoAuto?.id) === 'trabajando';
    for (let k = 0; k < 6; k++) {
      const alto = activo ? 0.25 + 0.5 * ((Math.sin(mundo.tiempo * 1.7 + k * 1.3) + 1) / 2) : 0.2 + (k % 3) * 0.1;
      const bx = L.X(1.9 + k * 0.62, 0.36);
      caja(c, p, { x: bx, y: L.Y(0.39), z: 0.45, w: 0.36, d: 0.02, h: alto, color: tonos.barras[k % 2], borde: 0, emite: true });
    }
  }, { x: 1.6, y: 0.25, w: 4.2, d: 0.14 });
  L.luz({ x: 3.7, y: 1.4, radio: 2.6, color: COLORES.luzFria, siempre: 0.55 });
  // otros agentes del área, en escritorios junto a la consola
  agentes
    .filter((a) => a !== puestoAuto)
    .slice(0, 2)
    .forEach((a, i) => {
      const puesto = L.escritorio({ x: 1.0 + i * 3.2, y: 5.4, agente: a.id, color: area.color, persona: 'abajo' });
      e.puestos.set(a.id, { ...puesto, tipo: 'escritorio' });
    });
  L.planta(0.25, 0.25, true);
  L.planta(7.25, 7.25);

  // servidores (o libreros, o núcleos de datos): dos filas
  for (const ry of [1.0, 4.4]) for (const rx of [9.4, 10.8, 12.2, 13.6]) rack(L, rx, ry);
  L.luz({ x: 11.5, y: 3.4, radio: 3.2, color: est === 'oficina' ? '#59B7FF' : COLORES.luzFria, siempre: 0.45 });
}

function salaReuniones(e, { ox, oy, espejo, exterior, puertas }) {
  const est = ESCENA.estilo;
  const C = COLORES;
  const L = local(e, { ox, oy, espejo });
  paredes(L, { exterior, puertas });
  L.sala({ x0: 0, y0: 0, w: BW, d: BD, piso: 'alfombra', color: C.alfombraGris, nombre: TEXTOS.reuniones });
  const bloquea = { x: 4.0, y: 3.0, w: 6.4, d: 1.8 };
  if (est === 'academia') {
    // mesa larga del consejo con camino de mesa y candelabros
    const pata = (px, py) => ({ x: px, y: py, z: 0, w: 0.14, d: 0.14, h: 0.66, color: C.maderaOscura, borde: 0 });
    L.grupo(7.2, 3.9, [pata(4.1, 3.1), pata(10.16, 3.1), pata(4.1, 4.56), pata(10.16, 4.56), pata(7.1, 3.1), pata(7.1, 4.56), { x: 4.0, y: 3.0, z: 0.66, w: 6.4, d: 1.8, h: 0.08, color: C.madera }, { x: 4.4, y: 3.65, z: 0.74, w: 5.6, d: 0.5, h: 0.01, color: C.sofa, borde: 0 }], { bloquea });
    for (const cx of [5.6, 8.8]) {
      L.grupo(cx, 3.9, [
        { x: cx - 0.12, y: 3.78, z: 0.74, w: 0.24, d: 0.24, h: 0.04, color: EXTRA.hierro, borde: 0 },
        ...[-0.18, 0, 0.18].flatMap((dx) => [
          { x: cx + dx - 0.03, y: 3.87, z: 0.78, w: 0.06, d: 0.06, h: 0.16, color: C.blanco, borde: 0.7 },
          { x: cx + dx - 0.02, y: 3.88, z: 0.94, w: 0.04, d: 0.04, h: 0.06, color: EXTRA.fuego, borde: 0, emite: true },
        ]),
      ]);
      L.luz({ x: cx, y: 3.9, radio: 1.8, color: C.luzCalida, siempre: 0.6 });
    }
  } else if (est === 'estacion') {
    L.grupo(7.2, 3.9, [
      { x: 5.0, y: 3.6, z: 0, w: 0.5, d: 0.6, h: 0.68, color: C.metal, borde: 0 },
      { x: 8.9, y: 3.6, z: 0, w: 0.5, d: 0.6, h: 0.68, color: C.metal, borde: 0 },
      { x: 3.98, y: 2.98, z: 0.69, w: 6.44, d: 1.84, h: 0.02, color: C.luzFria, borde: 0, emite: true },
      { x: 4.0, y: 3.0, z: 0.68, w: 6.4, d: 1.8, h: 0.06, color: C.blanco },
      { x: 6.2, y: 3.4, z: 0.74, w: 2.0, d: 1.0, h: 0.02, color: C.luzFria, alfa: 0.7, borde: 0, emite: true },
      { x: 6.6, y: 3.6, z: 0.76, w: 1.2, d: 0.6, h: 0.55, color: C.luzFria, alfa: 0.28, borde: 0.9, emite: true },
      { x: 6.9, y: 3.75, z: 1.31, w: 0.6, d: 0.3, h: 0.22, color: C.sofaCalido, alfa: 0.5, borde: 0.9, emite: true },
    ], { bloquea });
  } else if (est === 'cuartel') {
    // mesa de mapa táctico con cuadrícula luminosa
    const lineas = [];
    for (let gx = 4.4; gx < 10.4; gx += 0.8) lineas.push({ x: gx, y: 3.05, z: 0.755, w: 0.02, d: 1.7, h: 0.006, color: '#5BE38A', alfa: 0.7, borde: 0, emite: true });
    for (const gy of [3.45, 3.9, 4.35]) lineas.push({ x: 4.05, y: gy, z: 0.755, w: 6.3, d: 0.02, h: 0.006, color: '#5BE38A', alfa: 0.7, borde: 0, emite: true });
    L.grupo(7.2, 3.9, [
      { x: 4.0, y: 3.0, z: 0, w: 6.4, d: 1.8, h: 0.74, color: C.maderaOscura },
      { x: 4.05, y: 3.05, z: 0.74, w: 6.3, d: 1.7, h: 0.015, color: '#1F4A30', borde: 0, emite: true },
      ...lineas,
      { x: 5.7, y: 3.6, z: 0.76, w: 0.14, d: 0.14, h: 0.12, color: EXTRA.amarillo, borde: 0 },
      { x: 8.3, y: 4.1, z: 0.76, w: 0.14, d: 0.14, h: 0.12, color: '#C0392B', borde: 0 },
      { x: 7.0, y: 3.3, z: 0.76, w: 0.14, d: 0.14, h: 0.12, color: C.luzFria, borde: 0 },
    ], { bloquea });
    L.luz({ x: 7.2, y: 3.9, radio: 3.0, color: '#5BE38A', siempre: 0.35 });
  } else {
    L.mueble({ x: 4.0, y: 3.0, w: 6.4, d: 1.8, h: 0.74, color: C.blanco, caras: { top: '#FFFFFF' } });
  }
  for (const sx of [4.6, 5.8, 7.0, 8.2, 9.4]) {
    L.silla(sx, 2.45, C.sillaReunion, 'arriba');
    L.silla(sx, 5.35, C.sillaReunion, 'abajo');
  }
  // pantalla (o mapa en atril)
  const pantalla =
    est === 'academia'
      ? [{ x: 12.0, y: 2.6, z: 0, w: 0.5, d: 2.6, h: 0.5, color: C.maderaOscura }, { x: 12.18, y: 2.66, z: 0.5, w: 0.14, d: 2.48, h: 1.3, color: C.maderaOscura }, { x: 12.16, y: 2.76, z: 0.6, w: 0.18, d: 2.28, h: 1.1, color: EXTRA.pergamino, borde: 0.6 }]
      : est === 'estacion'
        ? [{ x: 12.0, y: 2.6, z: 0, w: 0.5, d: 2.6, h: 0.12, color: C.metal }, { x: 12.02, y: 2.62, z: 0.12, w: 0.46, d: 2.56, h: 0.03, color: C.luzFria, borde: 0, emite: true }, { x: 12.2, y: 2.7, z: 0.5, w: 0.08, d: 2.4, h: 1.2, color: C.luzFria, alfa: 0.3, borde: 0.9, emite: true }]
        : [{ x: 12.0, y: 2.6, z: 0, w: 0.5, d: 2.6, h: 0.5, color: C.maderaOscura }, { x: 12.2, y: 2.7, z: 0.5, w: 0.08, d: 2.4, h: 1.2, color: '#2A3442', caras: { '-x': est === 'cuartel' ? '#1F4A30' : '#2E3F8F', emite: ['-x'] } }];
  L.grupo(12.3, 3.9, pantalla, { bloquea: { x: 12.0, y: 2.6, w: 0.5, d: 2.6 } });
  L.estante({ x: 0.4, y: 0.4, w: 0.42, d: 3.0, h: 1.6 });
  L.planta(14.25, 0.25, true);
  L.planta(14.25, 7.25);
  L.planta(0.4, 7.2);
  L.luz({ x: 7.2, y: 3.9, radio: 3.2, color: est === 'estacion' ? C.luzFria : C.luzCalida, siempre: 0.4 });
}

// Lo que va detrás del escritorio del director general.
function fondoDireccion(L, area) {
  const est = ESCENA.estilo;
  const C = COLORES;
  if (est === 'academia') {
    // chimenea de piedra con estandartes a los lados
    L.grupo(7.5, 0.5, [
      { x: 6.3, y: 0.2, z: 0, w: 2.4, d: 0.55, h: 1.5, color: C.concreto },
      { x: 6.8, y: 0.5, z: 0, w: 1.4, d: 0.26, h: 0.8, color: '#1E1612' },
      { x: 6.95, y: 0.55, z: 0.05, w: 1.1, d: 0.2, h: 0.32, color: EXTRA.fuego, borde: 0.4, emite: true },
      { x: 7.1, y: 0.58, z: 0.37, w: 0.8, d: 0.16, h: 0.14, color: C.luzCalida, borde: 0, emite: true },
      { x: 6.15, y: 0.15, z: 1.5, w: 2.7, d: 0.7, h: 0.1, color: C.maderaOscura },
      { x: 6.7, y: 0.2, z: 1.6, w: 1.6, d: 0.4, h: 0.8, color: C.concreto },
    ], { bloquea: { x: 6.15, y: 0.15, w: 2.7, d: 0.7 } });
    for (const bx of [5.0, 9.2]) {
      L.grupo(bx + 0.4, 0.3, [
        { x: bx - 0.05, y: 0.22, z: 1.66, w: 0.9, d: 0.08, h: 0.05, color: C.maderaOscura },
        { x: bx, y: 0.25, z: 0.4, w: 0.8, d: 0.05, h: 1.26, color: area.color, borde: 0.7 },
        { x: bx + 0.25, y: 0.24, z: 0.9, w: 0.3, d: 0.07, h: 0.3, color: C.luzCalida, borde: 0.6 },
      ]);
    }
    L.luz({ x: 7.5, y: 1.2, radio: 3.6, color: EXTRA.fuego, siempre: 0.8 });
    return;
  }
  if (est === 'estacion') {
    // ventanal al espacio
    const estrellas = [];
    for (let i = 0; i < 18; i++) {
      const h = hash(`ventanal${i}`);
      estrellas.push({ x: 5.0 + (h % 500) / 100, y: 0.38, z: 0.4 + ((h >>> 9) % 100) / 100, w: 0.04, d: 0.02, h: 0.04, color: '#FFFFFF', borde: 0, emite: true });
    }
    L.grupo(7.5, 0.4, [
      { x: 4.8, y: 0.25, z: 0, w: 5.4, d: 0.14, h: 0.25, color: C.metal },
      { x: 4.8, y: 0.25, z: 0.25, w: 5.4, d: 0.14, h: 1.4, color: C.blanco, caras: { '+y': EXTRA.espacio, emite: ['+y'] } },
      ...estrellas,
      { x: 8.4, y: 0.38, z: 0.9, w: 0.55, d: 0.02, h: 0.42, color: C.sofaCalido, borde: 0, emite: true },
      { x: 4.8, y: 0.25, z: 1.65, w: 5.4, d: 0.16, h: 0.05, color: C.luzFria, borde: 0, emite: true },
    ], { bloquea: { x: 4.8, y: 0.25, w: 5.4, d: 0.14 } });
    L.luz({ x: 7.5, y: 1.3, radio: 3.2, color: C.luzFria, siempre: 0.6 });
    return;
  }
  const cara = est === 'cuartel' ? '#15261C' : mezclar(area.color, '#0B1020', 0.55);
  L.grupo(7.5, 0.4, [{ x: 4.8, y: 0.25, z: 0.3, w: 5.4, d: 0.14, h: 1.3, color: '#1F2833', caras: { '+y': cara, emite: ['+y'] } }], { bloquea: { x: 4.8, y: 0.25, w: 5.4, d: 0.14 } });
  if (est === 'cuartel') {
    // contornos de un mapa en la pantalla y banderas a los lados
    L.grupo(7.5, 0.4, [
      { x: 5.4, y: 0.39, z: 0.7, w: 1.2, d: 0.02, h: 0.5, color: '#2E6B45', borde: 0, emite: true },
      { x: 7.0, y: 0.39, z: 0.5, w: 1.6, d: 0.02, h: 0.7, color: '#2E6B45', borde: 0, emite: true },
      { x: 8.9, y: 0.39, z: 0.8, w: 0.9, d: 0.02, h: 0.4, color: '#2E6B45', borde: 0, emite: true },
      { x: 7.6, y: 0.4, z: 0.9, w: 0.12, d: 0.02, h: 0.12, color: EXTRA.amarillo, borde: 0, emite: true },
    ]);
    for (const [fx, col] of [[4.1, area.color], [10.5, C.sofaCalido]]) {
      L.grupo(fx, 0.5, [
        { x: fx - 0.15, y: 0.35, z: 0, w: 0.3, d: 0.3, h: 0.08, color: C.metal },
        { x: fx - 0.03, y: 0.47, z: 0.08, w: 0.06, d: 0.06, h: 1.9, color: C.metal, borde: 0 },
        { x: fx + 0.03, y: 0.48, z: 1.35, w: 0.7, d: 0.04, h: 0.5, color: col, borde: 0.7 },
      ], { bloquea: { x: fx - 0.15, y: 0.35, w: 0.3, d: 0.3 } });
    }
  }
  L.luz({ x: 7.5, y: 1.3, radio: 3.2, color: area.color, siempre: 0.5 });
}

function salaDireccion(e, { ox, oy, exterior, puertas, area, director, otros, oficina }) {
  const est = ESCENA.estilo;
  const L = local(e, { ox, oy });
  paredes(L, { exterior, puertas });
  L.sala({ x0: 0, y0: 0, w: BW, d: BD, piso: 'madera', nombre: director ? TEXTOS.oficina_de.replace('{nombre}', director.nombre) : area.nombre, principal: true, color: area.color, area: area.id });
  if (est !== 'academia') L.tira({ x: 0.3, y: BD - 0.21, w: BW - 0.6, d: 0.07 }, area.color);

  // escritorio del director general, mirando a la plaza
  if (director) {
    const puesto = L.escritorio({ x: 6.3, y: 3.2, w: 2.4, d: 1.0, persona: 'arriba', agente: director.id, color: area.color, monitorLado: 'izq', sup: COLORES.maderaOscura });
    e.puestos.set(director.id, { ...puesto, tipo: 'oficina' });
  }
  L.alfombra({ x: 5.4, y: 1.6, w: 4.2, d: 4.4, color: est === 'academia' ? mezclar(area.color, '#3A2A1A', 0.35) : est === 'cuartel' ? mezclar(area.color, EXTRA.negro, 0.4) : est === 'estacion' ? mezclar(area.color, EXTRA.espacio, 0.55) : mezclar(area.color, '#ffffff', 0.62) });
  L.silla(7.0, 4.95, area.color, 'abajo');
  L.silla(8.0, 4.95, area.color, 'abajo');
  fondoDireccion(L, area);
  // rincón con sofá a un lado y mesa de juntas al otro
  L.sofa({ x: 0.7, y: 1.0, w: 3.0, d: 1.0, respaldo: 'arriba', color: COLORES.sofa });
  L.mesa({ x: 1.4, y: 2.6, w: 1.6, d: 0.8, h: 0.36 }, COLORES.maderaOscura);
  L.sofa({ x: 3.8, y: 2.0, w: 0.9, d: 1.4, respaldo: 'der', color: COLORES.sofaCalido });
  L.mesa({ x: 11.4, y: 2.2, w: 1.8, d: 1.8, h: 0.74 }, COLORES.blanco);
  for (const [sx, sy, r] of [
    [12.3, 1.65, 'arriba'],
    [12.3, 4.55, 'abajo'],
    [10.85, 3.1, 'izq'],
    [13.75, 3.1, 'der'],
  ]) {
    L.silla(sx, sy, area.color, r);
  }
  L.estante({ x: 14.45, y: 0.5, w: 0.42, d: 3.4, h: 1.6 });
  L.planta(0.3, 6.9, true);
  L.planta(14.2, 6.9, true);
  L.luz({ x: 2.2, y: 2.0, radio: 2.2, color: est === 'estacion' ? COLORES.luzFria : COLORES.luzCalida, siempre: 0.55 });
  // asistentes del área, si los hay
  otros.slice(0, 2).forEach((a, i) => {
    const puesto = L.escritorio({ x: 1.0 + i * 2.2, y: 5.2, agente: a.id, color: area.color, persona: 'abajo' });
    e.puestos.set(a.id, { ...puesto, tipo: 'escritorio' });
  });
  void oficina;
}

const MARCA = () => {
  const est = ESCENA.estilo;
  const C = COLORES;
  if (est === 'academia') return { muro: '#4A4038', tope: '#5A4E44', filo: C.luzCalida, letra: '#F2D79A', sub: '#D9C08A', fuente: 'Georgia, "Times New Roman", serif', peso: 700 };
  if (est === 'estacion') return { muro: '#142033', tope: '#1E2C44', filo: C.luzFria, letra: '#E8FAFF', sub: C.luzFria, fuente: FUENTE, peso: 600 };
  if (est === 'cuartel') return { muro: '#2F353D', tope: EXTRA.amarillo, filo: EXTRA.amarillo, letra: EXTRA.amarillo, sub: '#D9DEE5', fuente: 'Impact, "Arial Black", "Helvetica Neue", sans-serif', peso: 800 };
  return { muro: '#2B3445', tope: '#3A4456', filo: '#8FB5FF', letra: '#F4F6FA', sub: '#8FB5FF', fuente: FUENTE, peso: 700 };
};

function salaRecepcion(e, { ox, oy, oficina }) {
  const est = ESCENA.estilo;
  const C = COLORES;
  const L = local(e, { ox, oy });
  // abierta hacia la plaza; al frente, la fachada con la entrada
  L.muro(0, BD, BW, BD, 'vidrio', [[6.0, 9.0]]);
  L.muro(0, 0, 0, BD, 'vidrio', [[0.6, 2.0]]);
  L.muro(BW, 0, BW, BD, 'vidrio', [[0.6, 2.0]]);
  L.sala({ x0: 0, y0: 0, w: BW, d: BD, piso: 'piedra', nombre: TEXTOS.recepcion });
  if (est === 'cuartel') {
    // franjas de peligro en la entrada
    for (let i = 0; i < 6; i++) L.alfombra({ x: 6.0 + i * 0.5, y: 6.9, w: 0.5, d: 0.9, color: i % 2 ? EXTRA.negro : EXTRA.amarillo });
  } else if (est === 'estacion') {
    L.alfombra({ x: 6.0, y: 6.6, w: 3.0, d: 1.4, color: '#1A2434' });
    L.tira({ x: 6.0, y: 7.75, w: 3.0, d: 0.06 }, C.luzFria);
  } else {
    L.alfombra({ x: 6.0, y: 6.6, w: 3.0, d: 1.4, color: est === 'academia' ? C.sofa : '#B9C0CA' });
  }

  // pared de marca con el nombre de la oficina
  L.pieza(7.5, 4.2, (c, p, mundo) => {
    const m = MARCA();
    const k = { x: L.X(4.5, 6.0), y: L.Y(4.05), z: 0, w: 6.0, d: 0.3, h: 1.6, color: m.muro, caras: { top: m.tope } };
    caja(c, p, k);
    caja(c, p, { x: k.x, y: k.y - 0.02, z: 1.48, w: 6.0, d: 0.02, h: 0.06, color: m.filo, borde: 0, emite: true });
    if (ESCENA.estilo === 'cuartel') for (let i = 0; i < 12; i++) caja(c, p, { x: k.x + i * 0.5, y: k.y - 0.01, z: 0, w: 0.5, d: 0.32, h: 0.14, color: i % 2 ? EXTRA.negro : EXTRA.amarillo, borde: 0 });
    for (const [ny, yy] of [
      [-1, k.y],
      [1, k.y + k.d],
    ]) {
      textoEnCara(c, p, mundo, { x: k.x, y: yy, eje: [1, 0], normal: [0, ny], largo: 6.0, z0: 0.2, alto: 1.2 }, (cx, ancho, alto) => {
        cx.textAlign = 'center';
        cx.textBaseline = 'middle';
        cx.fillStyle = m.letra;
        cx.font = `${m.peso} 46px ${m.fuente}`;
        cx.fillText(oficina.nombre, ancho / 2, alto * 0.42);
        cx.fillStyle = m.sub;
        cx.font = `500 26px ${m.fuente}`;
        cx.fillText(oficina.empresa, ancho / 2, alto * 0.78);
      });
    }
  }, { x: 4.5, y: 4.05, w: 6.0, d: 0.3 });
  const luzRecepcion = est === 'academia' || est === 'cuartel' ? C.luzCalida : C.luzFria;
  L.luz({ x: 7.5, y: 3.4, radio: 3.0, color: luzRecepcion, siempre: 0.45 });
  L.luz({ x: 7.5, y: 5.0, radio: 3.0, color: luzRecepcion, siempre: 0.45 });

  // mostrador
  const bloquea = { x: 5.5, y: 2.05, w: 4.0, d: 0.8 };
  if (est === 'academia') {
    L.grupo(7.5, 2.4, [
      { x: 5.6, y: 2.1, z: 0, w: 3.8, d: 0.7, h: 0.95, color: C.maderaOscura },
      { x: 5.5, y: 2.05, z: 0.95, w: 4.0, d: 0.8, h: 0.07, color: C.madera },
      { x: 6.2, y: 2.2, z: 1.02, w: 0.9, d: 0.55, h: 0.08, color: EXTRA.pergamino, borde: 0.6 },
      { x: 6.62, y: 2.2, z: 1.02, w: 0.06, d: 0.55, h: 0.1, color: C.sofa, borde: 0 },
      ...[8.4, 8.9].flatMap((vx) => [
        { x: vx, y: 2.35, z: 1.02, w: 0.07, d: 0.07, h: 0.2, color: C.blanco, borde: 0.7 },
        { x: vx + 0.015, y: 2.365, z: 1.22, w: 0.04, d: 0.04, h: 0.06, color: EXTRA.fuego, borde: 0, emite: true },
      ]),
    ], { bloquea });
    // columnas a los lados de la entrada
    for (const cx of [5.4, 9.2]) {
      L.grupo(cx + 0.2, 7.45, [
        { x: cx - 0.05, y: 7.2, z: 0, w: 0.5, d: 0.5, h: 0.2, color: mezclar(C.concreto, '#000000', 0.15) },
        { x: cx, y: 7.25, z: 0.2, w: 0.4, d: 0.4, h: 1.6, color: C.concreto },
        { x: cx - 0.05, y: 7.2, z: 1.8, w: 0.5, d: 0.5, h: 0.12, color: mezclar(C.concreto, '#000000', 0.15) },
        { x: cx + 0.08, y: 7.33, z: 1.92, w: 0.24, d: 0.24, h: 0.2, color: C.luzCalida, borde: 0.5, emite: true },
      ], { bloquea: { x: cx - 0.05, y: 7.2, w: 0.5, d: 0.5 } });
    }
  } else if (est === 'estacion') {
    L.grupo(7.5, 2.4, [
      { x: 5.6, y: 2.1, z: 0, w: 3.8, d: 0.7, h: 0.95, color: C.blanco },
      { x: 5.58, y: 2.08, z: 0.1, w: 3.84, d: 0.74, h: 0.03, color: C.luzFria, borde: 0, emite: true },
      { x: 5.5, y: 2.05, z: 0.95, w: 4.0, d: 0.8, h: 0.06, color: C.mostrador },
      { x: 6.9, y: 2.3, z: 1.01, w: 1.2, d: 0.04, h: 0.36, color: C.luzFria, alfa: 0.45, borde: 0.9, emite: true },
    ], { bloquea });
    // marco de la esclusa en la entrada
    L.grupo(7.5, 7.9, [
      { x: 5.7, y: 7.75, z: 0, w: 0.3, d: 0.3, h: 1.7, color: C.blanco },
      { x: 9.0, y: 7.75, z: 0, w: 0.3, d: 0.3, h: 1.7, color: C.blanco },
      { x: 5.7, y: 7.75, z: 1.7, w: 3.6, d: 0.3, h: 0.2, color: C.blanco },
      { x: 6.0, y: 7.74, z: 1.62, w: 3.0, d: 0.32, h: 0.05, color: C.luzFria, borde: 0, emite: true },
      { x: 5.72, y: 7.74, z: 0.2, w: 0.05, d: 0.32, h: 1.3, color: C.sofaCalido, borde: 0, emite: true },
      { x: 9.23, y: 7.74, z: 0.2, w: 0.05, d: 0.32, h: 1.3, color: C.sofaCalido, borde: 0, emite: true },
    ]);
  } else if (est === 'cuartel') {
    L.grupo(7.5, 2.4, [
      { x: 5.6, y: 2.1, z: 0, w: 3.8, d: 0.7, h: 0.95, color: C.metal },
      ...Array.from({ length: 8 }, (_, i) => ({ x: 5.6 + i * 0.475, y: 2.09, z: 0.1, w: 0.475, d: 0.72, h: 0.12, color: i % 2 ? EXTRA.negro : EXTRA.amarillo, borde: 0 })),
      { x: 5.5, y: 2.05, z: 0.95, w: 4.0, d: 0.8, h: 0.06, color: C.concreto },
      { x: 6.4, y: 2.15, z: 1.01, w: 0.7, d: 0.1, h: 0.42, color: '#2A2F36', caras: { '+y': '#15261C', emite: ['+y'] } },
      { x: 7.9, y: 2.15, z: 1.01, w: 0.7, d: 0.1, h: 0.42, color: '#2A2F36', caras: { '+y': '#15261C', emite: ['+y'] } },
    ], { bloquea });
    // garita junto a la entrada
    L.grupo(11.0, 6.7, [
      { x: 10.4, y: 6.2, z: 0, w: 1.3, d: 1.0, h: 0.5, color: C.concreto },
      { x: 10.4, y: 6.2, z: 0.5, w: 1.3, d: 1.0, h: 0.55, color: C.vidrio, alfa: 0.45 },
      { x: 10.3, y: 6.1, z: 1.05, w: 1.5, d: 1.2, h: 0.1, color: C.metal },
      { x: 10.3, y: 6.1, z: 1.15, w: 1.5, d: 0.12, h: 0.08, color: EXTRA.amarillo, borde: 0 },
      { x: 11.3, y: 6.3, z: 1.15, w: 0.12, d: 0.12, h: 0.1, color: '#E74C3C', borde: 0, emite: true },
    ], { bloquea: { x: 10.3, y: 6.1, w: 1.5, d: 1.2 } });
  } else {
    L.grupo(7.5, 2.4, [
      { x: 5.6, y: 2.1, z: 0, w: 3.8, d: 0.7, h: 0.95, color: C.mostrador, caras: { '-y': '#D8DDE3', '+y': '#D8DDE3' } },
      { x: 5.5, y: 2.05, z: 0.95, w: 4.0, d: 0.8, h: 0.06, color: C.madera },
    ], { bloquea });
  }
  // salas de espera a los lados
  for (const [x, r] of [
    [1.0, 'izq'],
    [12.2, 'der'],
  ]) {
    const xs = r === 'izq' ? x : x + 1.0;
    L.sofa({ x: xs, y: 4.2, w: 0.9, d: 2.6, respaldo: r, color: C.sofa });
    L.mesa({ x: r === 'izq' ? x + 1.3 : x + 0.1, y: 5.0, w: 0.8, d: 0.8, h: 0.36 }, C.maderaOscura);
  }
  L.planta(0.4, 7.1, true);
  L.planta(14.1, 7.1, true);
  L.planta(5.0, 7.3);
  L.planta(9.6, 7.3);
}

/** La pieza del centro de la plaza: un árbol, un estandarte, un cristal o un holograma. */
function centroDePlaza(e, { cx, cy, jx, jy, jw }) {
  const bloquea = { x: jx, y: jy, w: jw, d: jw };
  const base = { x: jx, y: jy, z: 0, w: jw, d: jw, h: 0.42, color: COLORES.concreto, caras: { top: COLORES.madera } };
  const centro = ESCENA.centro;
  if (centro === 'estandarte') {
    // Insignia de la base: pedestal, mástil y un estandarte con un chevrón luminoso.
    e.grupo(cx, cy, [
      { ...base, caras: { top: COLORES.metal } },
      { x: cx - 0.9, y: cy - 0.9, z: 0.42, w: 1.8, d: 1.8, h: 0.12, color: COLORES.marco },
      { x: cx - 0.16, y: cy - 0.16, z: 0.54, w: 0.32, d: 0.32, h: 2.9, color: COLORES.metal, borde: 0.7 },
      { x: cx - 0.75, y: cy - 0.05, z: 1.6, w: 1.5, d: 0.1, h: 1.5, color: COLORES.sofaCalido, borde: 0.75 },
      { x: cx - 0.35, y: cy + 0.06, z: 2.25, w: 0.7, d: 0.02, h: 0.14, color: COLORES.luzCalida, borde: 0, emite: true },
      { x: cx - 0.22, y: cy + 0.06, z: 2.0, w: 0.44, d: 0.02, h: 0.14, color: COLORES.luzCalida, borde: 0, emite: true },
      { x: cx - 0.12, y: cy - 0.12, z: 3.44, w: 0.24, d: 0.24, h: 0.2, color: COLORES.luzFria, borde: 0, emite: true },
    ], { bloquea });
    e.luces.push({ x: cx, y: cy, radio: 3.6, color: COLORES.luzCalida, siempre: 0.85 });
  } else if (centro === 'cristal') {
    // Cristal que flota sobre un pedestal de piedra.
    const capas = [[1.15, 0.28, 0.3], [1.45, 0.3, 0.62], [1.77, 0.38, 0.9], [2.17, 0.32, 0.66], [2.5, 0.28, 0.32]];
    e.grupo(cx, cy, [
      { ...base, caras: { top: COLORES.pisoPiedra } },
      { x: cx - 0.55, y: cy - 0.55, z: 0.42, w: 1.1, d: 1.1, h: 0.45, color: COLORES.concreto, borde: 0.7 },
      { x: cx - 0.4, y: cy - 0.4, z: 0.87, w: 0.8, d: 0.8, h: 0.06, color: COLORES.luzFria, borde: 0, emite: true },
      ...capas.map(([z, h, lado]) => ({ x: cx - lado / 2, y: cy - lado / 2, z, w: lado, d: lado, h, color: COLORES.luzFria, borde: 0.5, emite: true, alfa: 0.85 })),
    ], { bloquea });
    e.luces.push({ x: cx, y: cy, radio: 4.2, color: COLORES.luzFria, siempre: 0.95 });
  } else if (centro === 'holograma') {
    // Plataforma con anillo de luz y un planeta en holograma.
    const capas = [[1.1, 0.22, 0.55], [1.32, 0.22, 0.9], [1.54, 0.3, 1.05], [1.84, 0.22, 0.9], [2.06, 0.22, 0.55]];
    e.grupo(cx, cy, [
      { ...base, caras: { top: COLORES.pisoTecnico } },
      { x: cx - 1.1, y: cy - 1.1, z: 0.42, w: 2.2, d: 2.2, h: 0.08, color: COLORES.luzFria, borde: 0, emite: true },
      { x: cx - 0.95, y: cy - 0.95, z: 0.5, w: 1.9, d: 1.9, h: 0.1, color: COLORES.metal },
      ...capas.map(([z, h, lado]) => ({ x: cx - lado / 2, y: cy - lado / 2, z, w: lado, d: lado, h, color: COLORES.luzFria, borde: 0.4, emite: true, alfa: 0.55 })),
      { x: cx - 0.8, y: cy - 0.03, z: 1.62, w: 1.6, d: 0.06, h: 0.05, color: COLORES.luzCalida, borde: 0, emite: true },
    ], { bloquea });
    e.luces.push({ x: cx, y: cy, radio: 4.0, color: COLORES.luzFria, siempre: 0.95 });
  } else {
    // Jardinera con árbol.
    e.grupo(cx, cy, [
      base,
      { x: jx + 0.35, y: jy + 0.35, z: 0.42, w: jw - 0.7, d: jw - 0.7, h: 0.04, color: '#6B5A45', borde: 0 },
      { x: cx - 0.18, y: cy - 0.18, z: 0.46, w: 0.36, d: 0.36, h: 1.5, color: COLORES.maderaOscura, borde: 0.7 },
      { x: cx - 1.15, y: cy - 1.15, z: 1.7, w: 2.3, d: 2.3, h: 0.7, color: mezclar(COLORES.planta, '#000000', 0.12), borde: 0.75 },
      { x: cx - 0.85, y: cy - 0.85, z: 2.4, w: 1.7, d: 1.7, h: 0.6, color: COLORES.planta, borde: 0.75 },
      { x: cx - 0.5, y: cy - 0.5, z: 3.0, w: 1.0, d: 1.0, h: 0.45, color: COLORES.plantaClara, borde: 0.75 },
    ], { bloquea });
    e.luces.push({ x: cx, y: cy, radio: 3.6, color: COLORES.luzCalida, siempre: 0.85 });
  }
}

// La barra de la cafetería (o taberna, o comedor) de la plaza.
function barraCafe(e, bx, by) {
  const est = ESCENA.estilo;
  const C = COLORES;
  const bloquea = { x: bx - 0.05, y: by - 0.05, w: 4.5, d: 0.9 };
  let luz = '#FFB870';
  if (est === 'academia') {
    const barril = (x0) => [
      { x: x0, y: by + 0.15, z: 1.08, w: 0.55, d: 0.5, h: 0.45, color: '#7A5233' },
      { x: x0 + 0.1, y: by + 0.14, z: 1.08, w: 0.05, d: 0.52, h: 0.45, color: EXTRA.hierro, borde: 0 },
      { x: x0 + 0.4, y: by + 0.14, z: 1.08, w: 0.05, d: 0.52, h: 0.45, color: EXTRA.hierro, borde: 0 },
    ];
    e.grupo(bx + 2.2, by + 0.4, [
      { x: bx, y: by, z: 0, w: 4.4, d: 0.8, h: 1.0, color: C.maderaOscura },
      { x: bx - 0.05, y: by - 0.05, z: 1.0, w: 4.5, d: 0.9, h: 0.08, color: C.madera },
      ...barril(bx + 0.25),
      ...barril(bx + 0.95),
      ...[2.0, 2.35, 2.7].map((dx) => ({ x: bx + dx, y: by + 0.35, z: 1.08, w: 0.14, d: 0.14, h: 0.16, color: EXTRA.pergamino, borde: 0.7 })),
      { x: bx + 3.7, y: by + 0.3, z: 1.08, w: 0.2, d: 0.2, h: 0.24, color: EXTRA.hierro },
      { x: bx + 3.74, y: by + 0.34, z: 1.12, w: 0.12, d: 0.12, h: 0.14, color: EXTRA.fuego, borde: 0, emite: true },
    ], { bloquea });
    luz = C.luzCalida;
  } else if (est === 'estacion') {
    e.grupo(bx + 2.2, by + 0.4, [
      { x: bx, y: by, z: 0, w: 4.4, d: 0.8, h: 1.0, color: C.blanco, caras: { '+y': mezclar(C.blanco, C.metal, 0.2) } },
      { x: bx - 0.02, y: by + 0.78, z: 0.5, w: 4.44, d: 0.04, h: 0.04, color: C.luzFria, borde: 0, emite: true },
      { x: bx - 0.05, y: by - 0.05, z: 1.0, w: 4.5, d: 0.9, h: 0.06, color: C.mostrador },
      { x: bx + 0.3, y: by + 0.1, z: 1.06, w: 0.8, d: 0.5, h: 0.7, color: '#2A3442', caras: { '+y': C.luzFria, emite: ['+y'] } },
      { x: bx + 1.3, y: by + 0.1, z: 1.06, w: 0.8, d: 0.5, h: 0.7, color: '#2A3442', caras: { '+y': C.sofaCalido, emite: ['+y'] } },
      { x: bx + 2.6, y: by + 0.25, z: 1.06, w: 1.2, d: 0.4, h: 0.04, color: C.metal },
    ], { bloquea });
    luz = C.luzFria;
  } else if (est === 'cuartel') {
    e.grupo(bx + 2.2, by + 0.4, [
      { x: bx, y: by, z: 0, w: 4.4, d: 0.8, h: 1.0, color: C.metal },
      { x: bx, y: by + 0.79, z: 0.08, w: 4.4, d: 0.02, h: 0.1, color: EXTRA.amarillo, borde: 0 },
      { x: bx - 0.05, y: by - 0.05, z: 1.0, w: 4.5, d: 0.9, h: 0.06, color: C.concreto },
      { x: bx + 0.3, y: by + 0.15, z: 1.06, w: 0.45, d: 0.45, h: 0.6, color: mezclar(C.metal, '#ffffff', 0.3) },
      { x: bx + 0.42, y: by + 0.6, z: 1.3, w: 0.2, d: 0.02, h: 0.08, color: '#FF7A59', borde: 0, emite: true },
      ...[1.3, 2.1, 2.9].map((dx) => ({ x: bx + dx, y: by + 0.2, z: 1.06, w: 0.6, d: 0.45, h: 0.04, color: EXTRA.oliva })),
    ], { bloquea });
    luz = C.luzCalida;
  } else {
    e.grupo(bx + 2.2, by + 0.4, [
      { x: bx, y: by, z: 0, w: 4.4, d: 0.8, h: 1.0, color: '#2F3848', caras: { '+y': '#3A4456' } },
      { x: bx - 0.05, y: by - 0.05, z: 1.0, w: 4.5, d: 0.9, h: 0.06, color: C.madera },
      { x: bx + 0.4, y: by + 0.12, z: 1.06, w: 0.5, d: 0.45, h: 0.55, color: '#C7CED8', caras: { '+y': '#2A3442' } },
      { x: bx + 0.55, y: by + 0.56, z: 1.3, w: 0.2, d: 0.02, h: 0.08, color: '#FF7A59', borde: 0, emite: true },
      { x: bx + 1.4, y: by + 0.2, z: 1.06, w: 0.3, d: 0.3, h: 0.2, color: '#FFFFFF' },
      { x: bx, y: by + 0.78, z: 0.08, w: 4.4, d: 0.03, h: 0.05, color: '#FFB870', borde: 0, emite: true },
    ], { bloquea });
  }
  e.luces.push({ x: bx + 2.2, y: by + 1.3, radio: 2.6, color: luz, siempre: 0.6 });
  for (let k = 0; k < 4; k++) {
    const sx = bx + 0.6 + k * 1.05;
    const asiento =
      est === 'academia'
        ? [{ x: sx - 0.08, y: by + 1.27, z: 0, w: 0.16, d: 0.16, h: 0.6, color: C.maderaOscura, borde: 0 }, { x: sx - 0.2, y: by + 1.15, z: 0.6, w: 0.4, d: 0.4, h: 0.08, color: C.maderaOscura }]
        : est === 'estacion'
          ? [{ x: sx - 0.05, y: by + 1.3, z: 0, w: 0.1, d: 0.1, h: 0.6, color: C.metal, borde: 0 }, { x: sx - 0.2, y: by + 1.15, z: 0.58, w: 0.4, d: 0.4, h: 0.02, color: C.luzFria, borde: 0, emite: true }, { x: sx - 0.22, y: by + 1.13, z: 0.6, w: 0.44, d: 0.44, h: 0.07, color: C.blanco }]
          : est === 'cuartel'
            ? [{ x: sx - 0.05, y: by + 1.3, z: 0, w: 0.1, d: 0.1, h: 0.62, color: C.metal, borde: 0 }, { x: sx - 0.2, y: by + 1.15, z: 0.62, w: 0.4, d: 0.4, h: 0.06, color: EXTRA.oliva }]
            : [{ x: sx - 0.05, y: by + 1.3, z: 0, w: 0.1, d: 0.1, h: 0.62, color: C.metal, borde: 0 }, { x: sx - 0.2, y: by + 1.15, z: 0.62, w: 0.4, d: 0.4, h: 0.06, color: '#C9532F' }];
    e.grupo(sx, by + 1.35, asiento);
    e.descanso.push({ x: sx, y: by + 1.75, sentado: false, lugar: 'en la cafetería', mira: [0, -1] });
  }
}

// Bancas con jardinera (o lecho hidropónico, o cajas) a lo largo de la plaza.
function banca(e, bx, by) {
  const est = ESCENA.estilo;
  const C = COLORES;
  const bloquea = { x: bx, y: by, w: 1.2, d: 2.0 };
  let cajas;
  if (est === 'academia') {
    cajas = [
      { x: bx, y: by, z: 0, w: 1.2, d: 2.0, h: 0.42, color: C.concreto, caras: { top: C.pisoPiedra } },
      { x: bx + 0.25, y: by + 0.25, z: 0.42, w: 0.7, d: 1.5, h: 0.35, color: C.planta, borde: 0.75 },
      ...[[0.35, 0.4], [0.6, 0.9], [0.4, 1.3], [0.7, 1.55]].map(([fx, fy], i) => ({ x: bx + fx, y: by + fy, z: 0.77, w: 0.14, d: 0.14, h: 0.08, color: i % 2 ? C.luzCalida : C.sofaCalido, borde: 0.6 })),
    ];
  } else if (est === 'estacion') {
    cajas = [
      { x: bx, y: by, z: 0, w: 1.2, d: 2.0, h: 0.42, color: C.blanco },
      { x: bx + 0.15, y: by + 0.15, z: 0.42, w: 0.9, d: 1.7, h: 0.3, color: C.planta, borde: 0.75 },
      { x: bx + 0.1, y: by + 0.1, z: 0.42, w: 1.0, d: 1.8, h: 0.45, color: C.vidrio, alfa: 0.22, borde: 0.9 },
      { x: bx + 0.55, y: by + 0.05, z: 0.42, w: 0.06, d: 0.06, h: 0.6, color: C.metal, borde: 0 },
      { x: bx + 0.55, y: by + 1.89, z: 0.42, w: 0.06, d: 0.06, h: 0.6, color: C.metal, borde: 0 },
      { x: bx + 0.5, y: by + 0.05, z: 1.02, w: 0.16, d: 1.9, h: 0.04, color: '#D58CFF', borde: 0, emite: true },
    ];
    e.luces.push({ x: bx + 0.6, y: by + 1.0, radio: 1.6, color: '#D58CFF', siempre: 0.5 });
  } else if (est === 'cuartel') {
    cajas = [
      { x: bx, y: by, z: 0, w: 1.2, d: 2.0, h: 0.42, color: EXTRA.oliva },
      { x: bx - 0.005, y: by + 0.6, z: 0, w: 1.21, d: 0.06, h: 0.42, color: EXTRA.olivaOscuro, borde: 0 },
      { x: bx - 0.005, y: by + 1.35, z: 0, w: 1.21, d: 0.06, h: 0.42, color: EXTRA.olivaOscuro, borde: 0 },
      { x: bx + 0.1, y: by + 0.1, z: 0.42, w: 1.0, d: 0.8, h: 0.22, color: '#B5A47E', borde: 0.7 },
      { x: bx + 0.1, y: by + 1.1, z: 0.42, w: 1.0, d: 0.8, h: 0.22, color: '#B5A47E', borde: 0.7 },
    ];
  } else {
    cajas = [
      { x: bx, y: by, z: 0, w: 1.2, d: 2.0, h: 0.42, color: C.concreto, caras: { top: C.madera } },
      { x: bx + 0.3, y: by + 0.3, z: 0.42, w: 0.6, d: 1.4, h: 0.5, color: C.planta, borde: 0.75 },
    ];
  }
  e.grupo(bx + 0.6, by + 1.0, cajas, { bloquea });
}

function plaza(e, { x0, y0, w, d, datos }) {
  const est = ESCENA.estilo;
  const C = COLORES;
  e.salas.push({ x0, y0, w, d, piso: 'deck', nombre: TEXTOS.plaza, principal: true, color: C.maderaOscura });
  const cx = x0 + w / 2;
  const cy = y0 + d / 2;

  // pieza central (según el tema); su borde sirve de banca
  const jw = 3.0;
  const jx = cx - jw / 2;
  const jy = cy - jw / 2;
  centroDePlaza(e, { cx, cy, jx, jy, jw });
  for (const [px, py, m] of [
    [cx, jy - 0.3, [0, -1]],
    [cx, jy + jw + 0.3, [0, 1]],
    [jx - 0.3, cy, [-1, 0]],
    [jx + jw + 0.3, cy, [1, 0]],
  ]) {
    e.descanso.push({ x: px, y: py, sentado: false, lugar: 'en la plaza', mira: m });
  }

  // barra de café arriba a la izquierda de la plaza
  const bx = x0 + 3.0;
  const by = y0 + 2.6;
  if (est !== 'academia') e.alfombras.push({ x: bx - 0.4, y: by + 1.0, w: 5.2, d: 1.4, color: est === 'estacion' ? '#1A2434' : mezclar(C.deck, '#000000', 0.08) });
  barraCafe(e, bx, by);

  // sala de estar abajo a la derecha de la plaza
  const lx = x0 + w - 7.6;
  const ly = y0 + d - 4.6;
  e.alfombras.push({ x: lx - 0.4, y: ly + 0.6, w: 3.8, d: 2.4, color: est === 'academia' ? mezclar(C.sofa, '#000000', 0.15) : est === 'estacion' ? '#1A2434' : est === 'cuartel' ? '#2E4A6B' : '#B8A88E' });
  const a1 = e.sofa({ x: lx, y: ly, w: 3.0, d: 0.95, respaldo: 'arriba', color: C.sofaCalido });
  const a2 = e.sofa({ x: lx, y: ly + 2.6, w: 3.0, d: 0.95, respaldo: 'abajo', color: C.sofaCalido });
  e.mesa({ x: lx + 0.7, y: ly + 1.4, w: 1.6, d: 0.8, h: 0.34 }, C.maderaOscura);
  for (const a of [...a1, ...a2]) e.descanso.push({ ...a, sentado: true, lugar: 'en la sala de estar' });
  e.lampara(lx + 3.35, ly + 0.05);
  e.luces.push({ x: lx + 1.6, y: ly + 1.6, radio: 2.8, color: est === 'estacion' ? C.luzFria : est === 'academia' ? EXTRA.fuego : C.luzCalida, siempre: 0.7 });

  // pantalla (o tablón de anuncios) con lo que pasa ahora (datos reales)
  const px = x0 + w - 3.0;
  const py = y0 + 2.0;
  e.piezas.push({
    x: px + 0.15,
    y: py + 1.4,
    dibujar: (c, p, mundo) => {
      const T = COLORES;
      const tablon = est === 'academia';
      caja(c, p, { x: px + 0.1, y: py + 0.6, z: 0, w: 0.2, d: 1.6, h: 0.5, color: tablon ? T.maderaOscura : T.metal, borde: 0 });
      const caraColor = tablon ? EXTRA.pergamino : est === 'estacion' ? '#0B1730' : est === 'cuartel' ? '#14201A' : '#0F1724';
      const k = { x: px, y: py, z: 0.5, w: 0.3, d: 2.8, h: 1.7, color: tablon ? T.maderaOscura : est === 'estacion' ? T.blanco : '#1B2230', caras: { '-x': caraColor, '+x': caraColor, emite: tablon ? [] : ['-x', '+x'] } };
      caja(c, p, k);
      if (est === 'estacion') caja(c, p, { x: px - 0.01, y: py, z: 2.2, w: 0.32, d: 2.8, h: 0.04, color: T.luzFria, borde: 0, emite: true });
      const info = mundo.plaza();
      for (const [nx, xx] of [
        [-1, px],
        [1, px + k.w],
      ]) {
        textoEnCara(c, p, mundo, { x: xx, y: py, eje: [0, 1], normal: [nx, 0], largo: k.d, z0: k.z, alto: k.h }, (cx2, ancho, alto) => {
          const filas = info.length;
          info.forEach((f, i) => {
            const y = (alto / filas) * (i + 0.5);
            cx2.textBaseline = 'middle';
            cx2.textAlign = 'right';
            cx2.fillStyle = tablon ? mezclar(f.color, EXTRA.tinta, 0.35) : f.color;
            cx2.font = `700 52px ${tablon ? 'Georgia, serif' : FUENTE}`;
            cx2.fillText(String(f.n), ancho * 0.34, y);
            cx2.textAlign = 'left';
            cx2.fillStyle = tablon ? EXTRA.tinta : est === 'estacion' ? '#BFF3FF' : est === 'cuartel' ? '#CFE8D5' : '#C9D4E3';
            cx2.font = `500 26px ${tablon ? 'Georgia, serif' : FUENTE}`;
            cx2.fillText(f.texto, ancho * 0.4, y);
          });
        });
      }
    },
  });
  e.bloqueos.push({ x: px, y: py, w: 0.3, d: 2.8 });
  e.luces.push({ x: px - 0.6, y: py + 1.4, radio: 2.2, color: est === 'academia' ? C.luzCalida : C.luzFria, siempre: 0.5 });
  void datos;

  // bancas a lo largo de la plaza
  banca(e, x0 + 1.0, y0 + d - 3.4);
  banca(e, x0 + w - 2.2, y0 + 5.8);

  // jardineras bajas en las esquinas
  e.planta(x0 + 0.6, y0 + 0.6, true);
  e.planta(x0 + w - 1.1, y0 + d - 1.1, true);
  e.planta(x0 + 0.6, y0 + d - 1.1);
}

// ----------------------------------------------------------------- alrededor del edificio
// Nada de esto estorba al caminar: los agentes no salen del edificio.

function exterior(e, { ancho, fondo, entrada }) {
  const est = ESCENA.estilo;
  const C = COLORES;
  const ce = (entrada[0] + entrada[1]) / 2;
  if (est === 'academia') {
    const arbol = (x, y, s) =>
      e.grupo(x, y, [
        { x: x - 0.15, y: y - 0.15, z: 0, w: 0.3, d: 0.3, h: 1.1 * s, color: C.maderaOscura, borde: 0.7 },
        { x: x - 1.0 * s, y: y - 1.0 * s, z: 1.0 * s, w: 2.0 * s, d: 2.0 * s, h: 0.8 * s, color: mezclar(C.planta, '#000000', 0.15), borde: 0.75 },
        { x: x - 0.75 * s, y: y - 0.75 * s, z: 1.8 * s, w: 1.5 * s, d: 1.5 * s, h: 0.7 * s, color: C.planta, borde: 0.75 },
        { x: x - 0.4 * s, y: y - 0.4 * s, z: 2.5 * s, w: 0.8 * s, d: 0.8 * s, h: 0.5 * s, color: C.plantaClara, borde: 0.75 },
      ]);
    const torre = (tx, ty) => {
      const cajas = [
        { x: tx - 1.3, y: ty - 1.3, z: -0.6, w: 2.6, d: 2.6, h: 0.6, color: mezclar(C.concreto, '#000000', 0.2) },
        { x: tx - 1.2, y: ty - 1.2, z: 0, w: 2.4, d: 2.4, h: 2.8, color: C.muro },
        { x: tx - 0.12, y: ty - 1.22, z: 1.7, w: 0.24, d: 2.44, h: 0.55, color: C.luzCalida, borde: 0.5, emite: true },
        { x: tx - 1.22, y: ty - 0.12, z: 1.7, w: 2.44, d: 0.24, h: 0.55, color: C.luzCalida, borde: 0.5, emite: true },
        { x: tx - 1.35, y: ty - 1.35, z: 2.8, w: 2.7, d: 2.7, h: 0.16, color: C.concreto },
      ];
      [2.6, 2.1, 1.6, 1.1, 0.6, 0.2].forEach((lado, i) => cajas.push({ x: tx - lado / 2, y: ty - lado / 2, z: 2.96 + i * 0.36, w: lado, d: lado, h: 0.36, color: i % 2 ? mezclar(C.sofa, '#000000', 0.15) : C.sofa, borde: 0.7 }));
      e.grupo(tx, ty, cajas, { sesgo: 0.5 });
      e.luces.push({ x: tx, y: ty, radio: 3.0, color: C.luzCalida, siempre: 0.5 });
    };
    torre(-0.6, -0.6);
    torre(ancho + 0.6, -0.6);
    torre(-0.6, fondo + 0.6);
    for (let x = 6; x < ancho - 3; x += 7) arbol(x + (hash(`a${x}`) % 20) / 10, -3.6, 0.9 + (hash(`b${x}`) % 4) / 10);
    for (let y = 6; y < fondo - 3; y += 7) {
      arbol(-3.6, y + (hash(`c${y}`) % 20) / 10, 0.9 + (hash(`d${y}`) % 4) / 10);
      arbol(ancho + 3.6, y + (hash(`e${y}`) % 20) / 10, 0.9 + (hash(`f${y}`) % 4) / 10);
    }
    for (let x = 5; x < ancho - 3; x += 6.5) if (Math.abs(x - ce) > 4) arbol(x, fondo + 3.6, 0.9 + (hash(`g${x}`) % 4) / 10);
    // faroles a lo largo del camino de entrada
    for (const lado of [entrada[0] - 0.8, entrada[1] + 0.5]) {
      for (let k = 0; k < 3; k++) {
        const y = fondo + 1.6 + k * 2.6;
        e.grupo(lado + 0.15, y, [
          { x: lado + 0.1, y: y - 0.05, z: -0.45, w: 0.1, d: 0.1, h: 1.6, color: EXTRA.hierro, borde: 0 },
          { x: lado, y: y - 0.15, z: 1.15, w: 0.3, d: 0.3, h: 0.28, color: C.luzCalida, borde: 0.5, emite: true },
        ]);
        e.luces.push({ x: lado + 0.15, y, radio: 1.8, color: C.luzCalida, siempre: 0.8 });
      }
    }
    return;
  }
  if (est === 'estacion') {
    // alas de paneles solares a los lados
    for (const lado of [-1, 1]) {
      const x0 = lado < 0 ? -9 : ancho;
      e.grupo(x0 + 4.5, fondo / 2, [{ x: x0, y: fondo / 2 - 0.2, z: -0.4, w: 9, d: 0.4, h: 0.2, color: C.metal }]);
      for (let k = 0; k < 3; k++) {
        const px = lado < 0 ? -2.7 - k * 2.3 : ancho + 0.5 + k * 2.3;
        const cajas = [{ x: px, y: fondo / 2 - 3.2, z: -0.25, w: 2.1, d: 6.4, h: 0.05, color: EXTRA.solar, borde: 0.6 }];
        for (let j = 1; j < 4; j++) cajas.push({ x: px, y: fondo / 2 - 3.2 + j * 1.6 - 0.02, z: -0.2, w: 2.1, d: 0.04, h: 0.005, color: C.metal, borde: 0 });
        cajas.push({ x: px + 1.03, y: fondo / 2 - 3.2, z: -0.2, w: 0.04, d: 6.4, h: 0.005, color: C.metal, borde: 0 });
        e.grupo(px + 1.05, fondo / 2, cajas, { sesgo: -2 });
      }
    }
    // antena con luz que parpadea
    e.piezas.push({
      x: ancho - 3,
      y: -1.4,
      dibujar: (c, p, mundo) => {
        caja(c, p, { x: ancho - 3.3, y: -1.7, z: -0.45, w: 0.6, d: 0.6, h: 0.5, color: COLORES.metal });
        caja(c, p, { x: ancho - 3.06, y: -1.46, z: 0.05, w: 0.12, d: 0.12, h: 4.4, color: COLORES.metal, borde: 0 });
        caja(c, p, { x: ancho - 3.5, y: -1.43, z: 3.2, w: 1.0, d: 0.06, h: 0.05, color: COLORES.metal, borde: 0 });
        const on = Math.sin(mundo.tiempo * 3) > 0.3;
        caja(c, p, { x: ancho - 3.1, y: -1.5, z: 4.45, w: 0.2, d: 0.2, h: 0.2, color: on ? '#FF5A4E' : '#5A2A2A', borde: 0, emite: on });
      },
    });
    // lanzadera acoplada en la entrada
    const sx = ce - 1.8;
    const sy = fondo + 2.4;
    e.grupo(ce, fondo + 1.2, [{ x: ce - 0.9, y: fondo - 0.1, z: 0, w: 1.8, d: 2.5, h: 1.0, color: C.blanco }, { x: ce - 0.92, y: fondo + 0.6, z: 0.3, w: 1.84, d: 1.2, h: 0.05, color: C.luzFria, borde: 0, emite: true }], { sesgo: 0.4 });
    e.grupo(ce, sy + 1.6, [
      { x: sx, y: sy, z: -0.2, w: 3.6, d: 3.4, h: 1.5, color: C.blanco },
      { x: sx + 0.3, y: sy + 0.3, z: 1.3, w: 3.0, d: 2.4, h: 0.4, color: C.muro },
      { x: sx + 0.8, y: sy - 0.02, z: 0.9, w: 2.0, d: 0.04, h: 0.35, color: '#0E1734', borde: 0, emite: true },
      { x: sx - 0.02, y: sy + 1.2, z: 0.2, w: 3.64, d: 0.3, h: 0.12, color: C.sofaCalido, borde: 0 },
      { x: sx + 0.4, y: sy + 3.4, z: 0.1, w: 0.9, d: 0.3, h: 0.7, color: C.metal },
      { x: sx + 2.3, y: sy + 3.4, z: 0.1, w: 0.9, d: 0.3, h: 0.7, color: C.metal },
      { x: sx + 0.5, y: sy + 3.7, z: 0.2, w: 0.7, d: 0.04, h: 0.5, color: C.sofaCalido, borde: 0, emite: true },
      { x: sx + 2.4, y: sy + 3.7, z: 0.2, w: 0.7, d: 0.04, h: 0.5, color: C.sofaCalido, borde: 0, emite: true },
    ], { sesgo: 0.4 });
    return;
  }
  if (est === 'cuartel') {
    // torres de luz en las esquinas
    for (const [tx, ty] of [[-2.2, -2.2], [ancho + 2.2, -2.2], [-2.2, fondo + 2.2], [ancho + 2.2, fondo + 2.2]]) {
      e.grupo(tx, ty, [
        { x: tx - 0.4, y: ty - 0.4, z: -0.45, w: 0.8, d: 0.8, h: 0.3, color: C.concreto },
        { x: tx - 0.1, y: ty - 0.1, z: -0.15, w: 0.2, d: 0.2, h: 3.8, color: C.metal, borde: 0 },
        { x: tx - 0.6, y: ty - 0.15, z: 3.65, w: 1.2, d: 0.3, h: 0.4, color: '#2A2F36' },
        { x: tx - 0.55, y: ty - 0.1, z: 4.05, w: 1.1, d: 0.2, h: 0.03, color: C.luzCalida, borde: 0, emite: true },
      ], { sesgo: 0.5 });
      e.luces.push({ x: tx, y: ty, radio: 4.5, color: C.luzCalida, siempre: 0.8 });
    }
    // contenedores apilados a un lado
    const contenedor = (x, y, z, col) => {
      const cajas = [{ x, y, z, w: 1.3, d: 3.2, h: 1.1, color: col, borde: 0.7 }];
      for (let i = 1; i < 8; i++) cajas.push({ x: x - 0.01, y: y + i * 0.4 - 0.02, z, w: 1.32, d: 0.04, h: 1.1, color: mezclar(col, '#000000', 0.25), borde: 0 });
      return cajas;
    };
    const cy = fondo / 2;
    e.grupo(-5.2, cy, [...contenedor(-6.0, cy - 3.4, -0.45, EXTRA.oliva), ...contenedor(-6.0, cy + 0.2, -0.45, '#8A3B2E'), ...contenedor(-6.0, cy - 1.6, 0.65, '#3A5A7A')]);
    // vehículo junto a la entrada
    const vx = entrada[1] + 2.4;
    const vy = fondo + 2.2;
    e.grupo(vx + 0.7, vy + 1.6, [
      ...[[0, 0.3], [1.15, 0.3], [0, 2.4], [1.15, 2.4]].map(([dx, dy]) => ({ x: vx + dx - 0.05, y: vy + dy, z: -0.45, w: 0.3, d: 0.6, h: 0.5, color: EXTRA.negro })),
      { x: vx, y: vy, z: -0.2, w: 1.4, d: 3.2, h: 0.35, color: EXTRA.olivaOscuro },
      { x: vx, y: vy + 1.1, z: 0.15, w: 1.4, d: 2.1, h: 0.85, color: EXTRA.oliva },
      { x: vx + 0.05, y: vy, z: 0.15, w: 1.3, d: 1.1, h: 0.6, color: EXTRA.oliva },
      { x: vx + 0.1, y: vy - 0.01, z: 0.42, w: 1.2, d: 0.03, h: 0.25, color: '#1C2128', borde: 0 },
      { x: vx + 0.1, y: vy - 0.02, z: 0.0, w: 0.25, d: 0.03, h: 0.1, color: C.luzCalida, borde: 0, emite: true },
      { x: vx + 1.05, y: vy - 0.02, z: 0.0, w: 0.25, d: 0.03, h: 0.1, color: C.luzCalida, borde: 0, emite: true },
    ]);
    // antena
    e.piezas.push({
      x: ancho + 3,
      y: fondo / 2 - 4,
      dibujar: (c, p, mundo) => {
        const ax = ancho + 3;
        const ay = fondo / 2 - 4;
        caja(c, p, { x: ax - 0.3, y: ay - 0.3, z: -0.45, w: 0.6, d: 0.6, h: 0.3, color: COLORES.concreto });
        caja(c, p, { x: ax - 0.06, y: ay - 0.06, z: -0.15, w: 0.12, d: 0.12, h: 4.6, color: COLORES.metal, borde: 0 });
        for (const z of [1.2, 2.4, 3.4]) caja(c, p, { x: ax - 0.4, y: ay - 0.03, z, w: 0.8, d: 0.06, h: 0.04, color: COLORES.metal, borde: 0 });
        const on = Math.sin(mundo.tiempo * 2.5) > 0.2;
        caja(c, p, { x: ax - 0.1, y: ay - 0.1, z: 4.45, w: 0.2, d: 0.2, h: 0.18, color: on ? '#FF5A4E' : '#5A2A2A', borde: 0, emite: on });
      },
    });
  }
}

// ----------------------------------------------------------------- plano completo

export function construirEscena({ areas, agentes, coordinadorPorDefecto, oficina = { nombre: 'Agent Workspace', empresa: '' } }) {
  const e = crearConstructor();
  const ancho = MARGEN * 2 + BW * 3 + PASILLO * 2;
  const fondo = MARGEN * 2 + BD * 3 + PASILLO * 2;
  const origen = (col, fila) => ({ ox: MARGEN + col * (BW + PASILLO), oy: MARGEN + fila * (BD + PASILLO) });

  // Dónde va cada cosa. En coordenadas locales la zona abierta y la puerta
  // quedan del lado de la plaza, y el lado derecho da afuera del edificio.
  const lugares = [
    { col: 0, fila: 1, espejo: true, exterior: ['der'], puertas: { izq: [[5.2, 6.6]] } },
    { col: 2, fila: 1, espejo: false, exterior: ['der'], puertas: { izq: [[5.2, 6.6]] } },
    { col: 0, fila: 2, espejo: true, exterior: ['der', 'abajo'], puertas: { arriba: [[6.9, 8.3]] } },
    { col: 2, fila: 2, espejo: false, exterior: ['der', 'abajo'], puertas: { arriba: [[6.9, 8.3]] } },
    { col: 0, fila: 0, espejo: true, exterior: ['der', 'arriba'], puertas: { abajo: [[6.9, 8.3]] } },
    { col: 2, fila: 0, espejo: false, exterior: ['der', 'arriba'], puertas: { abajo: [[6.9, 8.3]] } },
  ];

  const deArea = (id) => agentes.filter((a) => a.area === id);
  const deptos = areas.filter((a) => a.tipo === 'departamento');
  const operaciones = areas.filter((a) => a.tipo === 'operaciones');
  const direccion = areas.filter((a) => a.tipo === 'direccion');
  const sinPuesto = [];
  let libre = 0;

  for (const area of deptos.slice(0, lugares.length)) {
    const l = lugares[libre++];
    const todos = deArea(area.id);
    const director = todos.find((a) => a.coordinador) ?? null;
    const equipo = todos.filter((a) => a !== director);
    if (equipo.length > 6) sinPuesto.push(...equipo.slice(6));
    salaDepartamento(e, { ...origen(l.col, l.fila), ...l, area, agentes: equipo.slice(0, 6), director });
  }
  for (const area of operaciones.slice(0, Math.max(0, lugares.length - libre))) {
    const l = lugares[libre++];
    const todos = deArea(area.id);
    salaOperaciones(e, { ...origen(l.col, l.fila), ...l, area, agentes: todos, puestoAuto: todos.find((a) => a.tipo === 'automata') ?? null });
  }
  while (libre < lugares.length) {
    const l = lugares[libre++];
    salaReuniones(e, { ...origen(l.col, l.fila), ...l });
  }

  const dir = direccion[0];
  if (dir) {
    const todos = deArea(dir.id);
    const director = todos.find((a) => a.id === coordinadorPorDefecto) ?? todos.find((a) => a.coordinador) ?? null;
    salaDireccion(e, { ...origen(1, 0), exterior: ['arriba'], puertas: { abajo: [[6.6, 8.4]] }, area: dir, director, otros: todos.filter((a) => a !== director), oficina });
  } else {
    salaReuniones(e, { ...origen(1, 0), exterior: ['arriba'], puertas: { abajo: [[6.6, 8.4]] } });
  }
  salaRecepcion(e, { ...origen(1, 2), oficina });

  const centro = origen(1, 1);
  plaza(e, { x0: centro.ox - PASILLO, y0: centro.oy - PASILLO, w: BW + PASILLO * 2, d: BD + PASILLO * 2 });

  // baranda baja alrededor del edificio, abierta en la entrada
  const ent = origen(1, 2);
  const entrada = [ent.ox + 6.0, ent.ox + 9.0];
  e.muro(0.3, 0.3, ancho - 0.3, 0.3, 'baranda');
  e.muro(0.3, fondo - 0.3, ancho - 0.3, fondo - 0.3, 'baranda', [entrada]);
  e.muro(0.3, 0.3, 0.3, fondo - 0.3, 'baranda');
  e.muro(ancho - 0.3, 0.3, ancho - 0.3, fondo - 0.3, 'baranda');

  // lo que rodea al edificio (no estorba: queda fuera de la grilla)
  const bloqueosEdificio = e.bloqueos.length;
  exterior(e, { ancho, fondo, entrada });
  e.bloqueos.length = bloqueosEdificio;

  // Quien quede sin puesto espera de pie en la plaza.
  for (const a of agentes) if (!e.puestos.has(a.id) && !sinPuesto.includes(a)) sinPuesto.push(a);
  sinPuesto.forEach((a, i) => {
    const x = centro.ox + 1 + (i % 6) * 1.2;
    const y = centro.oy + BD - 0.6 - Math.floor(i / 6) * 0.9;
    e.puestos.set(a.id, { asiento: { x, y }, monitor: { x, y, z: 1.6 }, tipo: 'pie', mira: [0, -1] });
  });

  const grilla = construirGrilla(ancho, fondo, e.bloqueos);
  return {
    ancho,
    fondo,
    estilo: ESCENA.estilo,
    entrada: { x0: entrada[0], x1: entrada[1], y: fondo },
    plazaCentro: { x: centro.ox + BW / 2, y: centro.oy + BD / 2 },
    piezas: e.piezas,
    salas: e.salas,
    alfombras: e.alfombras,
    tiras: e.tiras,
    luces: e.luces,
    puestos: e.puestos,
    descanso: e.descanso,
    grilla,
    ruta: (desde, hasta) => buscarRuta(grilla, desde, hasta),
  };
}

// ----------------------------------------------------------------- piso

function circuloPiso(ctx, p, cx, cy, r, z = 0) {
  ctx.beginPath();
  for (let k = 0; k <= 56; k++) {
    const a = (k / 56) * Math.PI * 2;
    const [sx, sy] = p.a(cx + r * Math.cos(a), cy + r * Math.sin(a), z);
    if (k) ctx.lineTo(sx, sy);
    else ctx.moveTo(sx, sy);
  }
}

function linea(ctx, p, x1, y1, x2, y2, z = 0) {
  const [a, b] = p.a(x1, y1, z);
  const [c, d] = p.a(x2, y2, z);
  ctx.moveTo(a, b);
  ctx.lineTo(c, d);
}

/** Juntas del piso: líneas cada `pasoX` y `pasoY`; con `trabado`, las juntas cortas se alternan por fila. */
function juntas(ctx, p, s, { pasoX = 0, pasoY = 0, trabado = 0, color, alfa = 0.45, z = 0 }) {
  ctx.strokeStyle = tono(color, ambiente.noche ? 0.45 : 1, alfa);
  ctx.lineWidth = Math.max(0.4, 0.6 * p.zoom);
  ctx.beginPath();
  if (pasoX) for (let i = pasoX; i < s.w - 0.01; i += pasoX) linea(ctx, p, s.x0 + i, s.y0, s.x0 + i, s.y0 + s.d, z);
  if (pasoY) {
    let fila = 0;
    for (let j = 0; j < s.d - 0.01; j += pasoY, fila++) {
      if (j > 0) linea(ctx, p, s.x0, s.y0 + j, s.x0 + s.w, s.y0 + j, z);
      if (trabado) for (let i = (fila % 2) * (trabado / 2) + trabado / 2; i < s.w - 0.01; i += trabado) linea(ctx, p, s.x0 + i, s.y0 + j, s.x0 + i, s.y0 + Math.min(s.d, j + pasoY), z);
    }
  }
  ctx.stroke();
}

function colorDelPiso(est, s) {
  const C = COLORES;
  if (s.piso === 'area') {
    if (est === 'academia') return mezclar(C.pisoMadera, s.color, 0.12);
    if (est === 'cuartel') return mezclar(C.concreto, s.color, 0.12);
    return mezclar(s.color, '#ffffff', 0.84);
  }
  if (s.piso === 'madera') return C.pisoMadera;
  if (s.piso === 'deck') return C.deck;
  if (s.piso === 'tecnico') return est === 'estacion' ? mezclar(C.pisoTecnico, EXTRA.espacio, 0.45) : C.pisoTecnico;
  if (s.piso === 'piedra') return C.pisoPiedra;
  return s.color ?? C.alfombraGris;
}

function dibujarSala(ctx, p, est, s, escena) {
  const C = COLORES;
  const color = colorDelPiso(est, s);
  losa(ctx, p, { x: s.x0, y: s.y0, w: s.w, d: s.d, color });
  // de noche el piso de cada área conserva un tinte de su color
  if (s.piso === 'area' && ambiente.noche > 0.02) losa(ctx, p, { x: s.x0, y: s.y0, w: s.w, d: s.d, color: tono(s.color, 1, 0.13 * ambiente.noche), emite: true });
  const oscuro = (k) => mezclar(color, '#000000', k);

  if (est === 'academia') {
    if (s.piso === 'area' || s.piso === 'madera' || s.piso === 'tecnico') juntas(ctx, p, s, { pasoY: 0.5, trabado: 2, color: oscuro(0.3), alfa: 0.5 });
    else if (s.piso === 'piedra') {
      // damero de mármol
      for (let i = 0; i < s.w; i++) for (let j = 0; j < s.d; j++) if ((i + j) % 2) losa(ctx, p, { x: s.x0 + i, y: s.y0 + j, z: 0.002, w: 1, d: 1, color: mezclar(color, EXTRA.tinta, 0.45) });
    } else if (s.piso === 'deck') {
      // claustro: losas de piedra y cuatro prados con caminos
      juntas(ctx, p, s, { pasoY: 1.5, trabado: 1.5, color: oscuro(0.25), alfa: 0.5 });
      const cx = s.x0 + s.w / 2;
      const cy = s.y0 + s.d / 2;
      const camino = 1.1;
      for (const [qx, qy] of [[s.x0 + 1, s.y0 + 1], [cx + camino, s.y0 + 1], [s.x0 + 1, cy + camino], [cx + camino, cy + camino]]) {
        const w = s.w / 2 - 1 - camino;
        const d = s.d / 2 - 1 - camino;
        losa(ctx, p, { x: qx, y: qy, z: 0.003, w, d, color: EXTRA.cesped, trazo: tono(mezclar(EXTRA.cesped, '#000000', 0.3), ambiente.noche ? 0.5 : 1, 0.9) });
        ctx.strokeStyle = tono(mezclar(EXTRA.cesped, '#ffffff', 0.15), ambiente.noche ? 0.5 : 1, 0.5);
        ctx.lineWidth = Math.max(1, 3 * p.zoom);
        ctx.beginPath();
        for (let k = 0.7; k < w; k += 1.4) linea(ctx, p, qx + k, qy, qx + k, qy + d, 0.004);
        ctx.stroke();
      }
    } else if (s.piso === 'alfombra') {
      losa(ctx, p, { x: s.x0 + 0.5, y: s.y0 + 0.5, z: 0.002, w: s.w - 1, d: s.d - 1, color: oscuro(0.18), trazo: tono(C.luzCalida, ambiente.noche ? 0.6 : 1, 0.8) });
      losa(ctx, p, { x: s.x0 + 1.0, y: s.y0 + 1.0, z: 0.003, w: s.w - 2, d: s.d - 2, color, trazo: tono(C.luzCalida, ambiente.noche ? 0.6 : 1, 0.6) });
    }
    return;
  }
  if (est === 'estacion') {
    if (s.piso === 'deck') {
      juntas(ctx, p, s, { pasoX: 0.5, pasoY: 0.5, color: oscuro(0.2), alfa: 0.35 });
      const { x, y } = escena.plazaCentro;
      ctx.lineWidth = Math.max(1, 2.5 * p.zoom);
      for (const [r, a] of [[2.4, 0.9], [3.4, 0.45]]) {
        circuloPiso(ctx, p, x, y, r, 0.004);
        ctx.strokeStyle = tono(C.luzFria, 1, a * (0.6 + 0.4 * ambiente.noche));
        ctx.stroke();
      }
    } else if (s.piso === 'tecnico') {
      juntas(ctx, p, s, { pasoX: 1, pasoY: 1, color: C.luzFria, alfa: 0.35 + 0.3 * ambiente.noche });
    } else if (s.piso === 'piedra') {
      juntas(ctx, p, s, { pasoX: 2, pasoY: 2, color: oscuro(0.22), alfa: 0.5 });
    } else {
      juntas(ctx, p, s, { pasoX: 1, pasoY: 1, color: oscuro(0.18), alfa: 0.55 });
      if (s.piso === 'area') {
        ctx.strokeStyle = tono(s.color, 1.1, 0.35 + 0.4 * ambiente.noche);
        ctx.lineWidth = Math.max(0.8, 1.6 * p.zoom);
        ctx.beginPath();
        for (let i = 3; i < s.w; i += 4) linea(ctx, p, s.x0 + i, s.y0 + 0.4, s.x0 + i, s.y0 + s.d - 0.4, 0.004);
        ctx.stroke();
      }
    }
    return;
  }
  if (est === 'cuartel') {
    if (s.piso === 'tecnico') {
      // chapa estriada
      ctx.strokeStyle = tono(oscuro(0.3), ambiente.noche ? 0.5 : 1, 0.6);
      ctx.lineWidth = Math.max(0.6, 1.2 * p.zoom);
      ctx.beginPath();
      for (let i = 0.25; i < s.w; i += 0.5) {
        for (let j = 0.25; j < s.d; j += 0.5) {
          const v = (Math.round(i * 2) + Math.round(j * 2)) % 2;
          if (v) linea(ctx, p, s.x0 + i - 0.12, s.y0 + j, s.x0 + i + 0.12, s.y0 + j, 0.003);
          else linea(ctx, p, s.x0 + i, s.y0 + j - 0.12, s.x0 + i, s.y0 + j + 0.12, 0.003);
        }
      }
      ctx.stroke();
    } else if (s.piso === 'deck') {
      // patio de formación: losas grandes, un círculo pintado y esquinas rayadas
      juntas(ctx, p, s, { pasoX: 3, pasoY: 3, color: oscuro(0.25), alfa: 0.6 });
      const { x, y } = escena.plazaCentro;
      ctx.lineWidth = Math.max(1.2, 3 * p.zoom);
      circuloPiso(ctx, p, x, y, 3.6, 0.004);
      ctx.strokeStyle = tono('#F2F2EE', ambiente.noche ? 0.55 : 1, 0.85);
      ctx.stroke();
      ctx.strokeStyle = tono(EXTRA.amarillo, ambiente.noche ? 0.6 : 1, 0.9);
      ctx.beginPath();
      for (const [ex, ey, sx, sy] of [[s.x0, s.y0, 1, 1], [s.x0 + s.w, s.y0, -1, 1], [s.x0, s.y0 + s.d, 1, -1], [s.x0 + s.w, s.y0 + s.d, -1, -1]]) {
        for (let k = 0.4; k < 2.2; k += 0.45) linea(ctx, p, ex + sx * k, ey + sy * 0.15, ex + sx * 0.15, ey + sy * k, 0.004);
      }
      ctx.stroke();
    } else if (s.piso !== 'alfombra') {
      juntas(ctx, p, s, { pasoX: 2, pasoY: 2, color: oscuro(0.22), alfa: 0.55 });
      if (s.principal && s.piso === 'area') {
        // carril pintado junto a los muros
        ctx.strokeStyle = tono(EXTRA.amarillo, ambiente.noche ? 0.6 : 1, 0.85);
        ctx.lineWidth = Math.max(1, 2.2 * p.zoom);
        ctx.beginPath();
        const m = 0.45;
        linea(ctx, p, s.x0 + m, s.y0 + m, s.x0 + s.w - m, s.y0 + m, 0.004);
        linea(ctx, p, s.x0 + s.w - m, s.y0 + m, s.x0 + s.w - m, s.y0 + s.d - m, 0.004);
        linea(ctx, p, s.x0 + s.w - m, s.y0 + s.d - m, s.x0 + m, s.y0 + s.d - m, 0.004);
        linea(ctx, p, s.x0 + m, s.y0 + s.d - m, s.x0 + m, s.y0 + m, 0.004);
        ctx.stroke();
      }
    }
    return;
  }
  if (s.piso === 'area' || s.piso === 'tecnico' || s.piso === 'madera' || s.piso === 'deck' || s.piso === 'piedra') {
    const l = s.piso === 'area' ? mezclar(s.color, '#ffffff', 0.62) : s.piso === 'madera' ? '#D6C3A3' : s.piso === 'deck' ? '#C7AE86' : s.piso === 'piedra' ? '#D3D7DC' : '#B9C3CF';
    // tablas del deck y la madera en una dirección; baldosas en dos
    const tablas = s.piso === 'madera' || s.piso === 'deck';
    const paso = s.piso === 'piedra' ? 2 : 1;
    juntas(ctx, p, s, { pasoX: tablas ? 0 : paso, pasoY: tablas ? 0.5 : paso, color: l, alfa: s.piso === 'tecnico' ? 0.7 : 0.45 });
  }
}

// El suelo de afuera: prado, asfalto o estrellas.
function dibujarTerreno(ctx, p, escena) {
  const est = escena.estilo;
  const M = 40;
  const { ancho, fondo, entrada } = escena;
  if (est === 'academia') {
    losa(ctx, p, { x: -M, y: -M, z: -0.6, w: ancho + M * 2, d: fondo + M * 2, color: mezclar(EXTRA.cesped, '#000000', 0.08) });
    losa(ctx, p, { x: entrada.x0 - 0.3, y: fondo, z: -0.598, w: entrada.x1 - entrada.x0 + 0.6, d: 14, color: COLORES.pisoPiedra });
    juntas(ctx, p, { x0: entrada.x0 - 0.3, y0: fondo, w: entrada.x1 - entrada.x0 + 0.6, d: 14 }, { pasoY: 0.8, trabado: 1.2, color: mezclar(COLORES.pisoPiedra, '#000000', 0.3), alfa: 0.6, z: -0.597 });
  } else if (est === 'cuartel') {
    losa(ctx, p, { x: -M, y: -M, z: -0.45, w: ancho + M * 2, d: fondo + M * 2, color: EXTRA.asfalto });
    // camino de entrada con línea discontinua
    losa(ctx, p, { x: entrada.x0 - 1, y: fondo, z: -0.449, w: entrada.x1 - entrada.x0 + 2, d: M, color: mezclar(EXTRA.asfalto, '#000000', 0.15) });
    ctx.strokeStyle = tono('#F2F2EE', ambiente.noche ? 0.5 : 1, 0.8);
    ctx.lineWidth = Math.max(1, 2.5 * p.zoom);
    ctx.beginPath();
    const ce = (entrada.x0 + entrada.x1) / 2;
    for (let y = fondo + 1; y < fondo + M; y += 1.6) linea(ctx, p, ce, y, ce, y + 0.8, -0.448);
    ctx.stroke();
    // línea amarilla alrededor del edificio
    ctx.strokeStyle = tono(EXTRA.amarillo, ambiente.noche ? 0.6 : 1, 0.9);
    ctx.beginPath();
    linea(ctx, p, -0.8, -0.8, ancho + 0.8, -0.8, -0.448);
    linea(ctx, p, ancho + 0.8, -0.8, ancho + 0.8, fondo + 0.8, -0.448);
    linea(ctx, p, -0.8, fondo + 0.8, -0.8, -0.8, -0.448);
    linea(ctx, p, -0.8, fondo + 0.8, entrada.x0 - 1, fondo + 0.8, -0.448);
    linea(ctx, p, entrada.x1 + 1, fondo + 0.8, ancho + 0.8, fondo + 0.8, -0.448);
    ctx.stroke();
    // helipuerto
    const hx = ancho + 7.5;
    const hy = fondo / 2 + 2;
    circuloPiso(ctx, p, hx, hy, 3.2, -0.448);
    ctx.fillStyle = tono(mezclar(EXTRA.asfalto, '#000000', 0.2), ambiente.noche ? 0.45 : 1, 1);
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, 4 * p.zoom);
    ctx.strokeStyle = tono(EXTRA.amarillo, ambiente.noche ? 0.6 : 1, 0.95);
    ctx.stroke();
    for (const [x, y, w, d] of [[hx - 1.0, hy - 1.2, 0.35, 2.4], [hx + 0.65, hy - 1.2, 0.35, 2.4], [hx - 0.65, hy - 0.17, 1.3, 0.34]]) losa(ctx, p, { x, y, z: -0.447, w, d, color: '#F2F2EE' });
  } else if (est === 'estacion') {
    // estrellas fijas en la pantalla
    for (let i = 0; i < 260; i++) {
      const h = hash(`estrella${i}`);
      const x = ((h % 10000) / 10000) * p.ancho;
      const y = (((h >>> 14) % 10000) / 10000) * p.alto;
      const t = 1 + ((h >>> 7) % 3);
      ctx.fillStyle = `rgba(${h % 2 ? '255,255,255' : '190,230,255'},${0.35 + ((h >>> 3) % 60) / 100})`;
      ctx.fillRect(x, y, t * 0.8, t * 0.8);
    }
  }
}

export function dibujarPiso(ctx, p, escena) {
  const est = escena.estilo ?? 'oficina';
  dibujarTerreno(ctx, p, escena);
  const C = COLORES;
  if (est === 'estacion') {
    // plataforma flotante con un filo de luz
    caja(ctx, p, { x: 0, y: 0, z: -1.1, w: escena.ancho, d: escena.fondo, h: 1.1, color: C.baseLado, caras: { top: C.pasillo }, borde: 0.8 });
    const f = 0.05;
    for (const k of [
      { x: -f, y: -f, w: escena.ancho + 2 * f, d: f },
      { x: -f, y: escena.fondo, w: escena.ancho + 2 * f, d: f },
      { x: -f, y: 0, w: f, d: escena.fondo },
      { x: escena.ancho, y: 0, w: f, d: escena.fondo },
    ]) {
      caja(ctx, p, { ...k, z: -0.32, h: 0.07, color: C.luzFria, borde: 0, emite: true });
    }
  } else if (est === 'academia') {
    caja(ctx, p, { x: 0, y: 0, z: -0.6, w: escena.ancho, d: escena.fondo, h: 0.6, color: mezclar(C.concreto, '#000000', 0.15), caras: { top: C.pasillo }, borde: 0.8 });
  } else {
    caja(ctx, p, { x: 0, y: 0, z: -0.45, w: escena.ancho, d: escena.fondo, h: 0.45, color: C.baseLado, caras: { top: C.pasillo }, borde: 0.8 });
  }
  for (const s of escena.salas) dibujarSala(ctx, p, est, s, escena);
  for (const a of escena.alfombras) losa(ctx, p, { x: a.x, y: a.y, z: 0.005, w: a.w, d: a.d, color: a.color });
  for (const t of escena.tiras) losa(ctx, p, { x: t.x, y: t.y, z: 0.01, w: t.w, d: t.d, color: tono(t.color, 1.15, 0.55 + 0.45 * ambiente.noche), emite: true });
}

/** Charcos de luz sobre el piso. Solo de noche. */
export function dibujarLuces(ctx, p, escena, mundo) {
  const n = ambiente.noche;
  if (n < 0.02) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const l of escena.luces) {
    let fuerza = l.siempre ?? 0;
    if (l.agente) {
      const e = mundo.estadoDe(l.agente);
      fuerza = e === 'trabajando' ? 0.9 : e === 'esperando' || e === 'consulta' ? 0.45 : 0.08;
    }
    if (fuerza <= 0) continue;
    const [sx, sy] = p.a(l.x, l.y, 0);
    const r = (l.radio * 64 * p.zoom) / Math.SQRT2;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.scale(1, 0.5);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, tono(l.color, 1, 0.7 * fuerza * n));
    g.addColorStop(0.5, tono(l.color, 1, 0.26 * fuerza * n));
    g.addColorStop(1, tono(l.color, 1, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}
