// Archivo de peticiones cerradas. Cada petición archivada (con todos sus
// encargos y su registro) es una línea de datos/historial/AAAA-MM.jsonl, y
// un índice pequeño permite buscarlas sin abrir los archivos.
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export class Historial {
  constructor(directorio) {
    this.dir = path.join(directorio, 'historial');
    this.archivoIndice = path.join(this.dir, 'indice.json');
    this.indice = new Map();
    this._cola = Promise.resolve();
  }

  async cargar() {
    await mkdir(this.dir, { recursive: true });
    try {
      for (const e of JSON.parse(await readFile(this.archivoIndice, 'utf8')).peticiones ?? []) this.indice.set(e.id, e);
    } catch (e) {
      if (e.code !== 'ENOENT') console.warn('[historial] no se pudo leer el índice; se reconstruye al archivar.');
    }
  }

  _enOrden(fn) {
    this._cola = this._cola.then(fn, fn);
    return this._cola;
  }

  async _guardarIndice() {
    const temporal = `${this.archivoIndice}.tmp`;
    await writeFile(temporal, JSON.stringify({ version: 1, peticiones: [...this.indice.values()] }));
    await rename(temporal, this.archivoIndice);
  }

  /** `tareas`: la petición raíz primero y luego todos sus encargos. */
  archivar(tareas, agentes = '') {
    return this._enOrden(async () => {
      const raiz = tareas[0];
      const f = new Date(raiz.terminada ?? raiz.creada);
      const mes = `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}`;
      await appendFile(path.join(this.dir, `${mes}.jsonl`), `${JSON.stringify({ raiz: raiz.id, tareas })}\n`);
      this.indice.set(raiz.id, {
        id: raiz.id,
        folio: raiz.folio,
        titulo: raiz.titulo,
        agente: raiz.agente,
        tipo: raiz.tipo,
        estado: raiz.estado,
        revision: raiz.revision ?? null,
        creada: raiz.creada,
        terminada: raiz.terminada,
        ronda: raiz.ronda ?? 1,
        encargos: tareas.length - 1,
        mes,
        texto: `${raiz.folio} ${raiz.titulo} ${raiz.instrucciones} ${agentes}`.toLowerCase().slice(0, 1500),
      });
      await this._guardarIndice();
    });
  }

  async _lineas(mes) {
    const texto = await readFile(path.join(this.dir, `${mes}.jsonl`), 'utf8').catch(() => '');
    return texto.split('\n').filter(Boolean);
  }

  async leer(id) {
    const e = this.indice.get(id);
    if (!e) return null;
    for (const linea of await this._lineas(e.mes)) {
      if (!linea.includes(`"raiz":"${id}"`)) continue;
      try {
        return JSON.parse(linea).tareas;
      } catch {
        return null;
      }
    }
    return null;
  }

  eliminar(id) {
    return this._enOrden(async () => {
      const e = this.indice.get(id);
      if (!e) return false;
      const archivo = path.join(this.dir, `${e.mes}.jsonl`);
      const quedan = (await this._lineas(e.mes)).filter((l) => !l.includes(`"raiz":"${id}"`));
      const temporal = `${archivo}.tmp`;
      await writeFile(temporal, quedan.length ? `${quedan.join('\n')}\n` : '');
      await rename(temporal, archivo);
      this.indice.delete(id);
      await this._guardarIndice();
      return true;
    });
  }
}
