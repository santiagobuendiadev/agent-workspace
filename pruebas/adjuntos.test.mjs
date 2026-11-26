import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { carpetasDeAdjuntos, guardarAdjunto, listarCarpetas, textoAdjuntos, validarAdjuntos } from '../servidor/adjuntos.mjs';
import { Almacen } from '../servidor/almacen.mjs';
import { Orquestador } from '../servidor/orquestador.mjs';
import { configDePrueba, esperarA, motorGuionado } from './apoyo/config-prueba.mjs';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4ab0000000049454e44ae426082', 'hex');

async function entorno() {
  const casa = await mkdtemp(path.join(os.tmpdir(), 'aw-casa-'));
  const base = path.join(casa, 'Proyectos', 'agent-workspace', 'espacios', 'adjuntos');
  await mkdir(path.join(casa, 'Proyectos', 'frontend', 'src'), { recursive: true });
  await mkdir(path.join(casa, '.ssh'), { recursive: true });
  await mkdir(path.join(casa, 'Library', 'Mail'), { recursive: true });
  return { casa, base };
}

test('adjuntos: una imagen se guarda en espacios/adjuntos con nombre seguro; tipos raros no', async () => {
  const { base } = await entorno();
  const a = await guardarAdjunto({ base, nombre: '../captura de pantalla', tipo: 'image/png', datos: PNG });
  assert.equal(a.tipo, 'imagen');
  assert.ok(a.ruta.startsWith(base));
  assert.match(path.basename(a.ruta), /^[0-9a-f]{8}-captura de pantalla\.png$/);
  await assert.rejects(guardarAdjunto({ base, nombre: 'x.exe', tipo: 'application/x-msdownload', datos: PNG }), /no se puede adjuntar/);
  await assert.rejects(guardarAdjunto({ base, nombre: 'vacio.png', tipo: 'image/png', datos: Buffer.alloc(0) }), /vacío/);
});

test('adjuntos: solo carpetas de la carpeta personal, ni ocultas ni del sistema; archivos solo de la oficina', async () => {
  const { casa, base } = await entorno();
  const img = await guardarAdjunto({ base, nombre: 'a.png', tipo: 'image/png', datos: PNG });
  const ok = await validarAdjuntos([img, { tipo: 'carpeta', ruta: '~/Proyectos/frontend' }], { base, casa });
  assert.deepEqual(ok.map((a) => [a.tipo, a.nombre]), [['imagen', 'a.png'], ['carpeta', 'frontend']]);
  await assert.rejects(validarAdjuntos([{ tipo: 'carpeta', ruta: '~/.ssh' }], { base, casa }), /oculta/);
  await assert.rejects(validarAdjuntos([{ tipo: 'carpeta', ruta: '~/Library/Mail' }], { base, casa }), /sistema/);
  await assert.rejects(validarAdjuntos([{ tipo: 'carpeta', ruta: os.tmpdir() }], { base, casa }), /carpeta personal/);
  const fuera = path.join(casa, 'secreto.txt');
  await writeFile(fuera, 'x');
  await assert.rejects(validarAdjuntos([{ tipo: 'archivo', ruta: fuera }], { base, casa }), /no se subió por la oficina/);
  const listado = await listarCarpetas('~/Proyectos', casa);
  assert.deepEqual(listado.carpetas.map((c) => c.nombre), ['agent-workspace', 'frontend']);
  assert.equal(listado.corta, '~/Proyectos');
  const raiz = await listarCarpetas('', casa);
  assert.ok(!raiz.carpetas.some((c) => c.nombre === 'Library' || c.nombre.startsWith('.')));
});

test('adjuntos: el equipo de la petición los ve en su prompt y su sesión puede leerlos', async () => {
  const { casa, base } = await entorno();
  const img = await guardarAdjunto({ base, nombre: 'pantalla.png', tipo: 'image/png', datos: PNG });
  const adjuntos = await validarAdjuntos([img, { tipo: 'carpeta', ruta: '~/Proyectos/frontend' }], { base, casa });
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-adj-'));
  const config = configDePrueba(dir);
  const almacen = new Almacen(path.join(dir, 'datos'));
  await almacen.cargar();
  const DELEGA = '```delegar\n{"subtareas":[{"agente":"a","titulo":"Parte A","instrucciones":"haz A"},{"agente":"b","titulo":"Parte B","instrucciones":"haz B"}]}\n```';
  const motor = motorGuionado({ lider: (t) => (t.tipo === 'consolidacion' ? 'listo' : DELEGA), a: 'A', b: 'B' });
  const orq = new Orquestador({ config, almacen, motor });
  const t = orq.crearPeticion({ texto: 'Mira esto', agente: 'lider', adjuntos });
  await esperarA(() => t.estado === 'hecha');
  const deA = motor.llamadas.find((l) => l.agente === 'a');
  assert.match(deA.prompt, /## Adjuntos de quien usa la oficina\n- Imagen «pantalla\.png»: .*Ábrela con Read/);
  assert.match(deA.prompt, /- Carpeta «frontend»/);
  for (const d of carpetasDeAdjuntos(adjuntos)) assert.ok(deA.directoriosExtra.includes(d), d);
  assert.equal(textoAdjuntos([]).length, 0);
});
