// Themes: how the office looks and talks, separate from the engine and the team.
//
// A theme lives in themes/<id>/theme.json. The «office» theme has every value;
// any other theme may give only what changes, and the rest comes from «office».
// A theme never touches permissions, agents or the process: only looks and words.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fromLegacy } from './legacy.mjs';

export const THEME_BASE = 'office';
// What the people drawing knows how to paint: a theme can only choose among these.
export const HAIRSTYLES = ['short', 'quiff', 'bangs', 'curly', 'long', 'ponytail', 'bun'];
export const ACCESSORIES = ['none', 'glasses', 'headphones', 'badge', 'beard'];
export const OUTFITS = ['blazer', 'sweater', 'shirt'];
// The piece in the middle of the plaza that the scene knows how to draw.
export const CENTERS = ['tree', 'flag', 'crystal', 'hologram'];
// The set styles the scene knows how to draw (walls, floors, furniture and outside).
export const STYLES = ['office', 'headquarters', 'academy', 'station'];
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
const SECTIONS = ['vocabulary', 'texts', 'palette', 'characters', 'scene'];

/** Checks a theme already read. Returns the list of errors (empty if it is fine). */
export function validateTheme(t, { base = null } = {}) {
  const errors = [];
  if (!t || typeof t !== 'object' || Array.isArray(t)) return ['El tema debe ser un objeto JSON'];
  if (!ID.test(t.id ?? '')) errors.push('id: solo minúsculas, números y guiones (máximo 40)');
  if (typeof t.name !== 'string' || !t.name.trim()) errors.push('nombre: falta');
  for (const s of ['vocabulary', 'texts']) {
    for (const [k, v] of Object.entries(t[s] ?? {})) {
      if (typeof v !== 'string' || !v.trim() || v.length > 60) errors.push(`${s}.${k}: debe ser un texto de 1 a 60 caracteres`);
      if (base && !(k in (base[s] ?? {}))) errors.push(`${s}.${k}: no existe en el tema base`);
    }
  }
  if (t.texts?.office_of && !t.texts.office_of.includes('{name}')) errors.push('texts.office_of: debe incluir {name}');
  for (const [k, v] of Object.entries(t.palette ?? {})) {
    if (!HEX.test(v ?? '')) errors.push(`palette.${k}: debe ser un color #RRGGBB`);
    if (base && !(k in (base.palette ?? {}))) errors.push(`palette.${k}: no existe en el tema base`);
  }
  const p = t.characters ?? {};
  for (const k of ['skins', 'hairs']) {
    if (p[k] !== undefined && !(Array.isArray(p[k]) && p[k].length && p[k].every((c) => HEX.test(c)))) errors.push(`characters.${k}: lista de colores #RRGGBB`);
  }
  if (p.hairstyles !== undefined && !(Array.isArray(p.hairstyles) && p.hairstyles.length && p.hairstyles.every((x) => HAIRSTYLES.includes(x)))) {
    errors.push(`characters.hairstyles: solo ${HAIRSTYLES.join(', ')}`);
  }
  if (p.accessories !== undefined && !(Array.isArray(p.accessories) && p.accessories.length && p.accessories.every((x) => ACCESSORIES.includes(x)))) {
    errors.push(`characters.accessories: solo ${ACCESSORIES.join(', ')}`);
  }
  if (p.outfits !== undefined && !(Array.isArray(p.outfits) && p.outfits.length && p.outfits.every((x) => OUTFITS.includes(x)))) errors.push(`characters.outfits: solo ${OUTFITS.join(', ')}`);
  if (p.blazer !== undefined && !HEX.test(p.blazer)) errors.push('characters.blazer: debe ser un color #RRGGBB');
  for (const k of Object.keys(p)) if (!['skins', 'hairs', 'hairstyles', 'accessories', 'outfits', 'blazer'].includes(k)) errors.push(`characters.${k}: clave desconocida`);
  if (t.scene !== undefined) {
    if (t.scene.center !== undefined && !CENTERS.includes(t.scene.center)) errors.push(`scene.center: solo ${CENTERS.join(', ')}`);
    if (t.scene.style !== undefined && !STYLES.includes(t.scene.style)) errors.push(`scene.style: solo ${STYLES.join(', ')}`);
    for (const k of Object.keys(t.scene)) if (!['center', 'style'].includes(k)) errors.push(`scene.${k}: clave desconocida`);
  }
  for (const k of Object.keys(t)) {
    if (!['id', 'name', 'description', 'version', 'author', 'license', ...SECTIONS].includes(k)) errors.push(`${k}: clave desconocida`);
  }
  return errors;
}

/** The full base theme with what the chosen theme changes on top. */
export function mergeTheme(base, theme) {
  const r = { ...base, ...theme };
  for (const s of SECTIONS) r[s] = { ...(base[s] ?? {}), ...(theme[s] ?? {}) };
  return r;
}

async function readTheme(dir, id) {
  let filePath = path.join(dir, id, 'theme.json');
  let text;
  try {
    text = await readFile(filePath, 'utf8');
  } catch {
    // A theme made for 0.2 (tema.json, Spanish fields) still loads.
    filePath = path.join(dir, id, 'tema.json');
    text = await readFile(filePath, 'utf8').catch(() => null);
    if (text === null) return null;
  }
  try {
    return fromLegacy(JSON.parse(text));
  } catch (e) {
    throw new Error(`El tema ${id} no es un JSON válido (${filePath}): ${e.message}`);
  }
}

/** Ids of the themes installed in `dir`. */
export async function availableThemes(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const ids = [];
  for (const e of entries) if (e.isDirectory() && ID.test(e.name) && (await readTheme(dir, e.name).catch(() => null))) ids.push(e.name);
  return ids.sort();
}

/** Loads, validates and completes the theme `id`. An error says what to fix. */
export async function loadTheme(dir, id = THEME_BASE) {
  const base = await readTheme(dir, THEME_BASE);
  if (!base) throw new Error(`Falta el tema base: ${path.join(dir, THEME_BASE, 'theme.json')}`);
  const errBase = validateTheme(base);
  if (errBase.length) throw new Error(`El tema base tiene errores:\n - ${errBase.join('\n - ')}`);
  if (!id || id === THEME_BASE) return base;
  const theme = await readTheme(dir, id);
  if (!theme) throw new Error(`No existe el tema «${id}». Temas instalados: ${(await availableThemes(dir)).join(', ')}.`);
  const errors = validateTheme(theme, { base });
  if (theme.id !== id) errors.push(`id: dice «${theme.id}» pero la carpeta es «${id}»`);
  if (errors.length) throw new Error(`El tema «${id}» tiene errores:\n - ${errors.join('\n - ')}`);
  return mergeTheme(base, theme);
}
