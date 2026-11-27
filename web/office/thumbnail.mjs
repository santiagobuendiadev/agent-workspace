// Thumbnail of a theme: the same team scene, drawn small and without
// people, to choose a theme seeing how it looks. Applies the theme only while it
// draws and leaves the one that was there.
import { Projection, TW, TH, ZH, ambience } from './iso-engine.mjs';
import { COLORS, applySceneTheme, buildScene, drawFloor } from './scene.mjs';

/**
 * Draws on `canvas` (`width` × `height` CSS px) the team scene with `theme`.
 * `currentTheme` is the one left applied at the end.
 */
export function drawThumbnail(canvas, { theme, currentTheme, areas, agents, default_coordinator, office, width = 320, height = 170 }) {
  const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const ctx = canvas.getContext('2d');
  const night = ambience.night;
  try {
    applySceneTheme(theme);
    ambience.night = 0;
    const scene = buildScene({ areas, agents, defaultCoordinator: default_coordinator, office });
    const p = new Projection();
    p.width = width;
    p.height = height;
    p.cx = scene.width / 2;
    p.cy = scene.background / 2;
    p.update();
    const diagonal = scene.width + scene.background;
    p.zoom = Math.min(width / ((diagonal * TW) / 2), height / ((diagonal * TH) / 2 + 3 * ZH)) * 1.08;
    p.panY = 2 * ZH * p.zoom * 0.5;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = theme?.scene?.style === 'station' ? '#0D1328' : theme?.scene?.style === 'headquarters' ? '#565B63' : theme?.scene?.style === 'academy' ? '#7E9C58' : '#E3E8EE';
    ctx.fillRect(0, 0, width, height);
    const world = { time: 0, dpr, statusOf: () => 'free', plaza: () => [], screenColor: () => COLORS.offScreen };
    drawFloor(ctx, p, scene);
    const list = scene.pieces.map((piece) => ({ k: p.depth(piece.x, piece.y) + (piece.skew ?? 0), piece }));
    list.sort((a, b) => a.k - b.k);
    for (const { piece } of list) piece.draw(ctx, p, world);
  } finally {
    ambience.night = night;
    applySceneTheme(currentTheme);
  }
}
