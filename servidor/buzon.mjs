// Buzón de ensayos.
//
// Cada archivo .json que aparece en datos/ensayos-pendientes/ se vuelve una
// petición de ensayo: {"texto": "...", "agente": "director-mesa", "prioridad": "normal"}.
// Todo lo que entra por aquí corre como ensayo (solo lectura), aunque el
// archivo diga otra cosa: así se pueden lanzar pruebas desde fuera de la
// interfaz (por ejemplo, desde Claude en la app) sin riesgo de producir ni
// publicar nada.
//
// Al tomarlo, el archivo se mueve a ensayos-pendientes/tomados/ con el folio
// que recibió (o el error).
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export class BuzonEnsayos {
  constructor({ datos, orquestador, cadaMs = 5000, alAviso = () => {} }) {
    this.carpeta = path.join(datos, 'ensayos-pendientes');
    this.tomados = path.join(this.carpeta, 'tomados');
    this.orq = orquestador;
    this.cadaMs = cadaMs;
    this.alAviso = alAviso;
    this.reloj = null;
    this.revisando = false;
  }

  async iniciar() {
    await mkdir(this.tomados, { recursive: true });
    await this.revisar();
    this.reloj = setInterval(() => this.revisar(), this.cadaMs);
    this.reloj.unref?.();
  }

  detener() {
    clearInterval(this.reloj);
  }

  async revisar() {
    if (this.revisando) return [];
    this.revisando = true;
    const hechos = [];
    try {
      const nombres = (await readdir(this.carpeta).catch(() => [])).filter((n) => n.endsWith('.json')).sort();
      for (const nombre of nombres) {
        const ruta = path.join(this.carpeta, nombre);
        let recibo;
        try {
          const pedido = JSON.parse(await readFile(ruta, 'utf8'));
          if (typeof pedido.texto !== 'string' || !pedido.texto.trim()) throw new Error('Falta "texto".');
          const t = this.orq.crearPeticion({ texto: pedido.texto, agente: pedido.agente || undefined, prioridad: pedido.prioridad ?? 'normal', ensayo: true });
          recibo = { ok: true, folio: t.folio, id: t.id, agente: t.agente, tomado: new Date().toISOString() };
          this.alAviso(`Ensayo ${t.folio} recibido por el buzón (${nombre}).`);
        } catch (e) {
          recibo = { ok: false, error: e.message, tomado: new Date().toISOString() };
          this.alAviso(`No se pudo tomar ${nombre} del buzón de ensayos: ${e.message}`);
        }
        const base = nombre.replace(/\.json$/, '');
        await writeFile(path.join(this.tomados, `${base}.recibo.json`), `${JSON.stringify(recibo, null, 2)}\n`);
        await rename(ruta, path.join(this.tomados, nombre));
        hechos.push(recibo);
      }
    } finally {
      this.revisando = false;
    }
    return hechos;
  }
}
