import os from 'node:os';
import path from 'node:path';
import { normalizarConfig } from '../../servidor/config.mjs';

export function configDePrueba(dir = path.join(os.tmpdir(), 'aw-pruebas')) {
  return normalizarConfig(
    {
      oficina: { nombre: 'Oficina de prueba', empresa: 'Pruebas' },
      concurrencia: { global: 3 },
      raices_permitidas: [dir],
      carpeta_trabajo_base: path.join(dir, 'espacios'),
      areas: [
        { id: 'recepcion', nombre: 'Recepción', color: '#5B6CFF' },
        { id: 'equipo', nombre: 'Equipo', color: '#E8613C' },
      ],
      agentes: [
        { id: 'jefa', nombre: 'Jefa', rol: 'Coordina', area: 'recepcion', coordinador: true, delega_a: '*' },
        { id: 'lider', nombre: 'Líder', rol: 'Lidera', area: 'equipo', coordinador: true, delega_a: ['a', 'b'] },
        { id: 'a', nombre: 'Ana', rol: 'Hace A', area: 'equipo', skill: 'skill-a' },
        { id: 'b', nombre: 'Beto', rol: 'Hace B', area: 'equipo' },
        { id: 'robot', nombre: 'Robot', rol: 'Automatiza', area: 'recepcion', tipo: 'automata' },
      ],
      comandos: [
        { id: 'eco', nombre: 'Eco', comando: ['node', '-e', 'console.log("hola desde el comando")'], carpeta: dir },
        { id: 'falla', nombre: 'Falla', comando: ['node', '-e', 'process.exit(3)'], carpeta: dir },
        { id: 'lento', nombre: 'Lento', comando: ['node', '-e', 'setTimeout(()=>{}, 60000)'], carpeta: dir, tiempo_max_seg: 1 },
      ],
      programaciones: [{ id: 'semilla', nombre: 'Semilla', tipo: 'recordatorio', horario: '0 9 * * 1', texto: 'Hola' }],
    },
    { raizProyecto: dir },
  );
}

/** Motor guionado: cada agente responde lo que diga `guion[agenteId]` (texto o función). */
export function motorGuionado(guion, { demora = 5 } = {}) {
  const llamadas = [];
  return {
    nombre: 'guionado',
    llamadas,
    async ejecutar({ agente, tarea, prompt, sistema, senal, alEvento, directoriosExtra, soloLectura = false, prohibidas = [] }) {
      llamadas.push({ agente: agente.id, tarea: tarea.id, tipo: tarea.tipo, prompt, sistema, directoriosExtra, soloLectura, prohibidas, herramientas: agente.herramientas });
      alEvento({ tipo: 'herramienta', herramienta: 'Read', texto: 'x.md' });
      await new Promise((resolve, reject) => {
        const t = setTimeout(resolve, demora);
        senal.addEventListener('abort', () => {
          clearTimeout(t);
          const e = new Error('Cancelada');
          e.name = 'AbortError';
          reject(e);
        });
      });
      const r = guion[agente.id];
      const texto = typeof r === 'function' ? r(tarea, prompt) : r ?? `Resultado de ${agente.id}`;
      if (texto instanceof Error) throw texto;
      return { texto: await texto, sesion: null, costo: 0.01, turnos: 3, tokens: { entrada: 10, salida: 20, cache_leida: 100, cache_creada: 5 } };
    },
  };
}

export function esperarA(condicion, { maximo = 3000, cada = 10 } = {}) {
  return new Promise((resolve, reject) => {
    const inicio = Date.now();
    const revisar = () => {
      if (condicion()) return resolve();
      if (Date.now() - inicio > maximo) return reject(new Error('Se agotó el tiempo esperando la condición'));
      setTimeout(revisar, cada);
    };
    revisar();
  });
}
