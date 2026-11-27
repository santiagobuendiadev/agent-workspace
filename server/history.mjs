// Archive of closed requests. Each archived request (with all its
// assignments and its log) is one line of data/history/YYYY-MM.jsonl, and
// a small index lets you search them without opening the files.
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fromLegacy } from './legacy.mjs';

// Lines from earlier versions use «raiz» instead of «root».
const isLine = (line, id) => line.includes(`"root":"${id}"`) || line.includes(`"raiz":"${id}"`);

export class History {
  constructor(dir) {
    this.dir = path.join(dir, 'history');
    this.indexFile = path.join(this.dir, 'index.json');
    this.index = new Map();
    this._queue = Promise.resolve();
  }

  async load() {
    await mkdir(this.dir, { recursive: true });
    try {
      for (const e of fromLegacy(JSON.parse(await readFile(this.indexFile, 'utf8'))).requests ?? []) this.index.set(e.id, e);
    } catch (e) {
      if (e.code !== 'ENOENT') console.warn('[historial] no se pudo leer el índice; se reconstruye al archivar.');
    }
  }

  _inOrder(fn) {
    this._queue = this._queue.then(fn, fn);
    return this._queue;
  }

  async _saveIndex() {
    const temp = `${this.indexFile}.tmp`;
    await writeFile(temp, JSON.stringify({ version: 1, requests: [...this.index.values()] }));
    await rename(temp, this.indexFile);
  }

  /** `tasks`: the root request first and then all its assignments. */
  archive(tasks, agents = '') {
    return this._inOrder(async () => {
      const root = tasks[0];
      const f = new Date(root.finished ?? root.created);
      const month = `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}`;
      await appendFile(path.join(this.dir, `${month}.jsonl`), `${JSON.stringify({ root: root.id, tasks })}\n`);
      this.index.set(root.id, {
        id: root.id,
        folio: root.folio,
        title: root.title,
        agent: root.agent,
        type: root.type,
        status: root.status,
        review: root.review ?? null,
        created: root.created,
        finished: root.finished,
        round: root.round ?? 1,
        assignments: tasks.length - 1,
        month,
        text: `${root.folio} ${root.title} ${root.instructions} ${agents}`.toLowerCase().slice(0, 1500),
      });
      await this._saveIndex();
    });
  }

  async _lines(month) {
    const text = await readFile(path.join(this.dir, `${month}.jsonl`), 'utf8').catch(() => '');
    return text.split('\n').filter(Boolean);
  }

  async read(id) {
    const e = this.index.get(id);
    if (!e) return null;
    for (const line of await this._lines(e.month)) {
      if (!isLine(line, id)) continue;
      try {
        return fromLegacy(JSON.parse(line)).tasks;
      } catch {
        return null;
      }
    }
    return null;
  }

  remove(id) {
    return this._inOrder(async () => {
      const e = this.index.get(id);
      if (!e) return false;
      const file = path.join(this.dir, `${e.month}.jsonl`);
      const remaining = (await this._lines(e.month)).filter((l) => !isLine(l, id));
      const temp = `${file}.tmp`;
      await writeFile(temp, remaining.length ? `${remaining.join('\n')}\n` : '');
      await rename(temp, file);
      this.index.delete(id);
      await this._saveIndex();
      return true;
    });
  }
}
