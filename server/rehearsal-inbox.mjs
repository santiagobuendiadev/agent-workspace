// Rehearsal inbox.
//
// Every .json file that appears in data/pending-rehearsals/ becomes a
// rehearsal request: {"text": "...", "agent": "director-mesa", "priority": "normal"}.
// Everything that comes in here runs as a rehearsal (read-only), even if the
// file says otherwise: this way tests can be launched from outside the
// interface (from Claude in the app, for example) with no risk of producing or
// publishing anything.
//
// When taken, the file is moved to pending-rehearsals/taken/ with the folio
// it received (or the error).
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fromLegacy } from './legacy.mjs';

export class RehearsalInbox {
  constructor({ data, orchestrator, everyMs = 5000, onNotice = () => {} }) {
    this.folder = path.join(data, 'pending-rehearsals');
    this.taken = path.join(this.folder, 'taken');
    this.orch = orchestrator;
    this.everyMs = everyMs;
    this.onNotice = onNotice;
    this.clock = null;
    this.checking = false;
  }

  async start() {
    await mkdir(this.taken, { recursive: true });
    await this.check();
    this.clock = setInterval(() => this.check(), this.everyMs);
    this.clock.unref?.();
  }

  stop() {
    clearInterval(this.clock);
  }

  async check() {
    if (this.checking) return [];
    this.checking = true;
    const done = [];
    try {
      const names = (await readdir(this.folder).catch(() => [])).filter((n) => n.endsWith('.json')).sort();
      for (const name of names) {
        const filePath = path.join(this.folder, name);
        let received;
        try {
          const requested = fromLegacy(JSON.parse(await readFile(filePath, 'utf8')));
          if (typeof requested.text !== 'string' || !requested.text.trim()) throw new Error('Falta "text".');
          const t = this.orch.createRequest({ text: requested.text, agent: requested.agent || undefined, priority: requested.priority ?? 'normal', rehearsal: true });
          received = { ok: true, folio: t.folio, id: t.id, agent: t.agent, taken: new Date().toISOString() };
          this.onNotice(`Ensayo ${t.folio} recibido por el buzón (${name}).`);
        } catch (e) {
          received = { ok: false, error: e.message, taken: new Date().toISOString() };
          this.onNotice(`No se pudo tomar ${name} del buzón de ensayos: ${e.message}`);
        }
        const base = name.replace(/\.json$/, '');
        await writeFile(path.join(this.taken, `${base}.receipt.json`), `${JSON.stringify(received, null, 2)}\n`);
        await rename(filePath, path.join(this.taken, name));
        done.push(received);
      }
    } finally {
      this.checking = false;
    }
    return done;
  }
}
