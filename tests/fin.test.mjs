import test from 'node:test';
import assert from 'node:assert/strict';
import { MEDIDAS } from '../js/medidas-info.js';
import { htmlMasMedidas, htmlRecuperacion, htmlInterocepcion, textoDistracciones, textoSugerencia, tituloFin, avisoFin } from '../js/fin-medidas.js';

test('MEDIDAS: 11 ids y explicaciones cortas', () => {
  const ids = ['coherencia', 'rmssd', 'reservaVagal', 'tiempoCoherencia', 'amplitud', 'desfase', 'frenado', 'entropia', 'dfaA1', 'distraccionesMin', 'respuesta'];
  assert.deepEqual(MEDIDAS.map((m) => m.id), ids);
  for (const m of MEDIDAS) assert.ok(m.explica.length <= 180, m.id);
});

test('Fin: sin línea base ni reserva vagal → frase de ayuda', () => {
  const s = { tipo: 'color', resumen: { medidas: { coherencia: 60, rmssd: 30, reservaVagal: null }, reservaVagal: null } };
  const h = htmlMasMedidas({ sesion: s, hayLineaBase: false });
  assert.match(h, /Haz una línea base antes para ver tu reserva vagal/);
  assert.match(h, /<details class="mas-medidas">/);
  assert.doesNotMatch(h, /Sobre tu línea base/);
});

test('Fin: reserva vagal y desfase como tarjetas', () => {
  const s = { tipo: 'color', resumen: { reservaVagal: 12.4, medidas: { coherencia: 60, rmssd: 30, desfase: { grados: -20 } } } };
  const h = htmlMasMedidas({ sesion: s, hayLineaBase: true });
  assert.match(h, /Sobre tu línea base/);
  assert.match(h, /\+12/);
  assert.match(h, /−|-20/);
});

test('Fin: distracciones con N y M', () => {
  assert.equal(textoDistracciones({ marcas: 3, coincidencias: 2 }), 'Marcaste 3 distracciones; 2 coincidieron con una caída de coherencia.');
  assert.equal(textoDistracciones({ marcas: 0 }), 'No marcaste distracciones.');
});

test('Fin: sugerencia de resonancia redondea a 0,25', () => {
  assert.match(textoSugerencia(15, 5.6), /15° adelantado.*5,5 \/min/);
  assert.match(textoSugerencia(-8, 6.1), /8° atrasado.*6 \/min/);
  assert.equal(textoSugerencia(null, 6), '');
});

test('Fin: recuperación con vuelta null', () => {
  const s = { id: 'a', persona: 'M', tipo: 'recuperacion', reto: 'calculo', resumen: { recuperacion: { base: 70, reactividad: 8, reflejo: null, medioCamino: 20, vuelta: null, rebote: 5 } } };
  const h = htmlRecuperacion(s, []);
  assert.match(h, /no volvió/);
  assert.doesNotMatch(h, /<table/);
});

test('Fin: recuperación lista las últimas 5 del mismo reto, sin parciales ni la actual', () => {
  const mk = (id, reto, parcial) => ({ id, persona: 'M', tipo: 'recuperacion', reto, parcial, fecha: `2026-11-${10 + Number(id.slice(1))}T08:00:00`, resumen: { recuperacion: { medioCamino: 10, vuelta: 30, rebote: 4 } } });
  const s = mk('x9', 'calculo', false);
  const previas = [s, mk('x1', 'calculo'), mk('x2', 'frio'), mk('x3', 'calculo', true), mk('x4', 'calculo')];
  const h = htmlRecuperacion(s, previas);
  assert.equal((h.match(/<tr><td>/g) || []).length, 2);
});

test('Fin: interocepción sin pulso y con la nota del método', () => {
  const s = { id: 'a', persona: 'M', tipo: 'interocepcion', tandas: [{ dur: 30, valida: true, contado: 28, real: 32, precision: 0.875 }],
    resumen: { interocepcion: { precision: 87.5, confianza: 6, n: 1 } } };
  const h = htmlInterocepcion(s, []);
  assert.match(h, /88 %/);
  assert.match(h, /se puede acertar calculando en vez de sentir/);
});

test('Fin: título y aviso según cómo terminó', () => {
  assert.equal(tituloFin({ parcial: true }), 'Sesión terminada antes de tiempo');
  assert.equal(tituloFin({ parcial: true, faltaronDatos: true }), 'Sesión terminada con datos incompletos');
  assert.equal(tituloFin({ parcial: false }), 'Sesión terminada');
  assert.doesNotMatch(avisoFin({ parcial: true, tipo: 'color' }, true), /incompleta/);
  assert.doesNotMatch(avisoFin({ parcial: true, faltaronDatos: true }, true), /incompleta/);
  assert.match(avisoFin({ parcial: true }, false), /incompleta/);
});
