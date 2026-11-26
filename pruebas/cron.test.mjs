import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coincide, describir, leerCron, siguiente } from '../servidor/cron.mjs';

const f = (s) => new Date(s);

test('lee listas, rangos, pasos y domingo como 7', () => {
  const c = leerCron('*/15 9-17 * * 1-5');
  assert.deepEqual([...c.minutos], [0, 15, 30, 45]);
  assert.equal(c.horas.size, 9);
  assert.ok(leerCron('0 8 * * 7').semana.has(0));
  assert.throws(() => leerCron('61 * * * *'), /fuera de rango/);
  assert.throws(() => leerCron('* * *'), /5 partes/);
  assert.throws(() => leerCron('a * * * *'), /No entiendo/);
});

test('calcula la siguiente ejecución', () => {
  const c = leerCron('0 16 * * 5'); // viernes 16:00
  const s = siguiente(c, f('2026-11-17T10:00:00')); // martes
  assert.equal(s.getDay(), 5);
  assert.equal(s.getHours(), 16);
  assert.equal(s.getMinutes(), 0);
  assert.equal(s.getDate(), 20);
  // estrictamente después
  assert.equal(siguiente(leerCron('*/5 * * * *'), f('2026-11-17T10:05:00')).getMinutes(), 10);
  // cruza de mes y de año
  assert.equal(siguiente(leerCron('0 0 1 * *'), f('2026-12-15T00:00:00')).getFullYear(), 2027);
});

test('día del mes y día de semana restringidos se combinan con O, como cron', () => {
  const c = leerCron('0 9 1 * 1');
  assert.ok(coincide(c, f('2026-12-01T09:00:00'))); // día 1 (martes)
  assert.ok(coincide(c, f('2026-11-16T09:00:00'))); // lunes
  assert.ok(!coincide(c, f('2026-11-17T09:00:00')));
});

test('describe los horarios comunes en español', () => {
  assert.equal(describir('*/30 * * * *'), 'Cada 30 minutos');
  assert.equal(describir('0 9 * * 1-5'), 'De lunes a viernes a las 09:00');
  assert.equal(describir('0 16 * * 5'), 'Los viernes a las 16:00');
  assert.equal(describir('30 7 * * 1,3'), 'Los lunes y los miércoles a las 07:30');
  assert.equal(describir('0 8 1 * *'), 'El día 1 de cada mes a las 08:00');
  assert.equal(describir('5 * * * *'), 'Cada hora, en el minuto 5');
  assert.equal(describir('malo'), 'Horario inválido');
});
