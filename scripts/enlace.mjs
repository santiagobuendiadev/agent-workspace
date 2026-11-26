#!/usr/bin/env node
// npm run enlace: vuelve a mostrar el enlace privado de la oficina.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargarConfig, rutaDelEquipo } from '../servidor/config.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const datos = path.resolve(process.env.DATOS ?? path.join(RAIZ, 'datos'));
try {
  const token = (await readFile(path.join(datos, 'acceso.token'), 'utf8')).trim();
  const { ruta } = await rutaDelEquipo(RAIZ, process.env);
  const config = await cargarConfig(ruta, { raizProyecto: RAIZ });
  const puerto = Number(process.env.PUERTO ?? config.servidor.puerto);
  console.log(`\n  Abre la oficina: http://127.0.0.1:${puerto}/?acceso=${token}\n  (Solo funciona mientras la oficina está abierta: npm start.)\n`);
} catch (e) {
  console.log(e.code === 'ENOENT' ? '\n  Todavía no hay enlace: arranca la oficina una vez con «npm start».\n' : `\n  No se pudo leer el enlace: ${e.message}\n`);
  process.exitCode = 1;
}
