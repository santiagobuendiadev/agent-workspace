// Guarda las tareas en un JSON local. Es una sola persona en local, así que
// un archivo basta; se escribe a un temporal y se renombra para no dejar el
// archivo a medias si el proceso se corta.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export class Almacen {
  constructor(directorio) {
    this.directorio = directorio;
    this.archivo = path.join(directorio, 'estado.json');
    this.tareas = new Map();
    this.meta = { folio: 0 };
    this._temporizador = null;
    this._cola = Promise.resolve();
  }

  async cargar() {
    await mkdir(this.directorio, { recursive: true });
    let texto;
    try {
      texto = await readFile(this.archivo, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return;
      throw e;
    }
    try {
      const datos = JSON.parse(texto);
      for (const t of datos.tareas ?? []) this.tareas.set(t.id, t);
      if (datos.meta && typeof datos.meta.folio === 'number') this.meta = datos.meta;
    } catch {
      // Archivo dañado: se aparta para revisarlo y se empieza limpio.
      const apartado = `${this.archivo}.danado-${Date.now()}`;
      await rename(this.archivo, apartado).catch(() => {});
      console.warn(`[almacén] estado.json estaba dañado; se movió a ${apartado}`);
    }
  }

  guardarPronto() {
    clearTimeout(this._temporizador);
    this._temporizador = setTimeout(() => this.guardar(), 250);
    this._temporizador.unref?.();
  }

  guardar() {
    clearTimeout(this._temporizador);
    const contenido = JSON.stringify({ version: 2, guardado: Date.now(), meta: this.meta, tareas: [...this.tareas.values()] });
    const temporal = `${this.archivo}.tmp`;
    this._cola = this._cola
      .then(async () => {
        await writeFile(temporal, contenido);
        await rename(temporal, this.archivo);
      })
      .catch((err) => console.error('[almacén] no se pudo guardar:', err.message));
    return this._cola;
  }
}
