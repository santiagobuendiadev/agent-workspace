// Conversation attachments: images and files the person uploads, and folders
// on their Mac they point to so the agents can read them.
//
// - Images and files are saved in workspaces/attachments/<date>/ and the
//   agents open them with Read (Claude Code sees the images).
// - Folders are not copied: they are passed to the session with --add-dir. Only
//   folders inside the home folder are accepted, with no hidden parts
//   (no ~/.ssh, ~/.config…) and outside ~/Library.
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const MAX_ATTACHMENT = 20 * 1024 * 1024;
export const MAX_ATTACHMENTS = 10;

const TYPES = {
  'image/png': ['image', '.png'],
  'image/jpeg': ['image', '.jpg'],
  'image/gif': ['image', '.gif'],
  'image/webp': ['image', '.webp'],
  'application/pdf': ['file', '.pdf'],
  'text/plain': ['file', '.txt'],
  'text/markdown': ['file', '.md'],
  'text/csv': ['file', '.csv'],
  'application/json': ['file', '.json'],
};

export class AttachmentError extends Error {
  constructor(message, code = 400) {
    super(message);
    this.code = code;
  }
}

const safe = (name) =>
  String(name ?? '')
    .normalize('NFC')
    .replace(/[/\\\0:*?"<>|]+/g, '-')
    .replace(/^[.\s-]+/, '')
    .trim()
    .slice(0, 80) || 'attachment';

export function acceptedTypes() {
  return Object.keys(TYPES);
}

/** Saves an uploaded file and returns how it is attached. */
export async function saveAttachment({ base, name, type, data }) {
  const mime = String(type ?? '').split(';')[0].trim().toLowerCase();
  const known = TYPES[mime];
  if (!known) throw new AttachmentError('Ese tipo de archivo no se puede adjuntar. Sirven imágenes (PNG, JPG, GIF, WebP), PDF y texto.', 415);
  if (!data?.length) throw new AttachmentError('El archivo está vacío.');
  if (data.length > MAX_ATTACHMENT) throw new AttachmentError('El archivo pasa de 20 MB.', 413);
  const [cls, extension] = known;
  let clean = safe(name);
  if (path.extname(clean).toLowerCase() !== extension && !(extension === '.jpg' && /\.jpe?g$/i.test(clean))) clean += extension;
  const day = new Date().toISOString().slice(0, 10);
  const folder = path.join(base, day);
  await mkdir(folder, { recursive: true });
  const filePath = path.join(folder, `${randomUUID().slice(0, 8)}-${clean}`);
  await writeFile(filePath, data);
  return { type: cls, path: filePath, name: clean, bytes: data.length };
}

/**
 * The real path of a file the office saved in its attachments folder, or null.
 * Follows symbolic links before checking, so a link placed there cannot point outside.
 */
export async function attachmentFile(filePath, base) {
  try {
    const real = await realpath(path.resolve(String(filePath ?? '')));
    const realBase = await realpath(path.resolve(base));
    if (!inside(real, realBase) || real === realBase) return null;
    return (await stat(real)).isFile() ? real : null;
  } catch {
    return null;
  }
}

function inside(filePath, root) {
  const r = path.relative(root, filePath);
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
}

async function allowedFolder(filePath, home) {
  let real;
  try {
    real = await realpath(filePath.replace(/^~(?=$|\/)/, home));
  } catch {
    throw new AttachmentError(`No encontré la carpeta ${filePath}.`);
  }
  const realHome = await realpath(home).catch(() => home);
  if (!inside(real, realHome)) throw new AttachmentError('Solo se pueden adjuntar carpetas dentro de tu carpeta personal.');
  const parts = path.relative(realHome, real).split(path.sep).filter(Boolean);
  if (parts.some((p) => p.startsWith('.')) || parts[0] === 'Library') throw new AttachmentError('Esa carpeta es del sistema o está oculta: no se puede adjuntar.');
  const info = await stat(real);
  if (!info.isDirectory()) throw new AttachmentError(`${filePath} no es una carpeta.`);
  return real;
}

/**
 * Checks what comes from the browser: files must be in the office's
 * attachments folder, and folders where they are allowed.
 */
export async function validateAttachments(list, { base, home = os.homedir() }) {
  if (!list) return [];
  if (!Array.isArray(list)) throw new AttachmentError('Los adjuntos no son válidos.');
  if (list.length > MAX_ATTACHMENTS) throw new AttachmentError(`Máximo ${MAX_ATTACHMENTS} adjuntos por mensaje.`);
  const output = [];
  for (const a of list) {
    if (a?.type === 'folder') {
      const filePath = await allowedFolder(String(a.path ?? ''), home);
      output.push({ type: 'folder', path: filePath, name: path.basename(filePath) });
      continue;
    }
    if (a?.type !== 'image' && a?.type !== 'file') throw new AttachmentError('Adjunto de tipo desconocido.');
    const filePath = path.resolve(String(a.path ?? ''));
    if (!inside(filePath, path.resolve(base))) throw new AttachmentError('Ese archivo no se subió por la oficina.');
    if (!(await attachmentFile(filePath, base))) throw new AttachmentError(`Ya no existe el adjunto ${path.basename(filePath)}.`);
    output.push({ type: a.type, path: filePath, name: safe(a.name || path.basename(filePath)) });
  }
  return output;
}

/** For the folder picker: the visible subfolders of an allowed folder. */
export async function listFolders(filePath, home = os.homedir()) {
  const real = await allowedFolder(filePath || home, home);
  const realHome = await realpath(home).catch(() => home);
  const entries = await readdir(real, { withFileTypes: true }).catch(() => []);
  const folders = entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !(real === realHome && e.name === 'Library'))
    .map((e) => ({ name: e.name, path: path.join(real, e.name) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'))
    .slice(0, 300);
  return { path: real, short: real === realHome ? '~' : `~/${path.relative(realHome, real)}`, parent: real === realHome ? null : path.dirname(real), folders };
}

/** The folders an agent's session needs to see the attachments. */
export function foldersOfAttachments(attachments = []) {
  return [...new Set(attachments.map((a) => (a.type === 'folder' ? a.path : path.dirname(a.path))))];
}

/** How the attachments are described to an agent. */
export function attachmentsText(attachments = [], person = 'quien usa la oficina') {
  if (!attachments.length) return [];
  return [
    '',
    `## Adjuntos de ${person}`,
    ...attachments.map((a) =>
      a.type === 'image'
        ? `- Imagen «${a.name}»: ${a.path}. Ábrela con Read para verla antes de trabajar.`
        : a.type === 'folder'
          ? `- Carpeta «${a.name}»: ${a.path}. Puedes leer lo que hay dentro; es de solo lectura, así que si el pedido exige cambiar algo ahí, deja el cambio listo en tu carpeta y explica dónde va.`
          : `- Archivo «${a.name}»: ${a.path}. Léelo con Read.`,
    ),
  ];
}
