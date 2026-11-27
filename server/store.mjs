// Keeps the tasks in a local JSON file. It is one person on one computer, so
// a file is enough; it is written to a temporary file and renamed so the file
// is never left half-written if the process is cut off.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fromLegacy } from './legacy.mjs';

export class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'state.json');
    this.tasks = new Map();
    this.meta = { folio: 0 };
    this._timer = null;
    this._queue = Promise.resolve();
  }

  async load() {
    await mkdir(this.dir, { recursive: true });
    let text;
    try {
      text = await readFile(this.file, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return;
      throw e;
    }
    try {
      const data = fromLegacy(JSON.parse(text));
      for (const t of data.tasks ?? []) this.tasks.set(t.id, t);
      if (data.meta && typeof data.meta.folio === 'number') this.meta = data.meta;
    } catch {
      // Damaged file: set aside to be checked, and it starts clean.
      const quarantined = `${this.file}.damaged-${Date.now()}`;
      await rename(this.file, quarantined).catch(() => {});
      console.warn(`[almacén] state.json estaba dañado; se movió a ${quarantined}`);
    }
  }

  saveSoon() {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.save(), 250);
    this._timer.unref?.();
  }

  save() {
    clearTimeout(this._timer);
    const content = JSON.stringify({ version: 2, saved: Date.now(), meta: this.meta, tasks: [...this.tasks.values()] });
    const temp = `${this.file}.tmp`;
    this._queue = this._queue
      .then(async () => {
        await writeFile(temp, content);
        await rename(temp, this.file);
      })
      .catch((err) => console.error('[almacén] no se pudo guardar:', err.message));
    return this._queue;
  }
}
