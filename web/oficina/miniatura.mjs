// Miniatura de un tema: la misma escena del equipo, dibujada chica y sin
// personas, para elegir tema viendo cómo queda. Aplica el tema solo mientras
// dibuja y deja el que estaba.
import { Proyeccion, TW, TH, ZH, ambiente } from './motor-iso.mjs';
import { COLORES, aplicarTemaEscena, construirEscena, dibujarPiso } from './escena.mjs';

/**
 * Dibuja en `lienzo` (de `ancho` × `alto` px de CSS) la escena del equipo con `tema`.
 * `temaActual` es el que queda aplicado al terminar.
 */
export function dibujarMiniatura(lienzo, { tema, temaActual, areas, agentes, coordinador_por_defecto, oficina, ancho = 320, alto = 170 }) {
  const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
  lienzo.width = Math.round(ancho * dpr);
  lienzo.height = Math.round(alto * dpr);
  lienzo.style.width = `${ancho}px`;
  lienzo.style.height = `${alto}px`;
  const ctx = lienzo.getContext('2d');
  const noche = ambiente.noche;
  try {
    aplicarTemaEscena(tema);
    ambiente.noche = 0;
    const escena = construirEscena({ areas, agentes, coordinadorPorDefecto: coordinador_por_defecto, oficina });
    const p = new Proyeccion();
    p.ancho = ancho;
    p.alto = alto;
    p.cx = escena.ancho / 2;
    p.cy = escena.fondo / 2;
    p.actualizar();
    const diagonal = escena.ancho + escena.fondo;
    p.zoom = Math.min(ancho / ((diagonal * TW) / 2), alto / ((diagonal * TH) / 2 + 3 * ZH)) * 1.08;
    p.panY = 2 * ZH * p.zoom * 0.5;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = tema?.escena?.estilo === 'estacion' ? '#0D1328' : tema?.escena?.estilo === 'cuartel' ? '#565B63' : tema?.escena?.estilo === 'academia' ? '#7E9C58' : '#E3E8EE';
    ctx.fillRect(0, 0, ancho, alto);
    const mundo = { tiempo: 0, dpr, estadoDe: () => 'libre', plaza: () => [], colorPantalla: () => COLORES.pantallaApagada };
    dibujarPiso(ctx, p, escena);
    const lista = escena.piezas.map((pieza) => ({ k: p.profundidad(pieza.x, pieza.y) + (pieza.sesgo ?? 0), pieza }));
    lista.sort((a, b) => a.k - b.k);
    for (const { pieza } of lista) pieza.dibujar(ctx, p, mundo);
  } finally {
    ambiente.noche = noche;
    aplicarTemaEscena(temaActual);
  }
}
