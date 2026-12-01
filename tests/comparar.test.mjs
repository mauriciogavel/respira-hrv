import test from 'node:test';
import assert from 'node:assert/strict';
import { compararColores, curvasRespuesta, compararRecuperacion, historialInterocepcion } from '../js/comparar.js';

const AZUL = { nombre: 'Azul', hex: '#3b82f6' };
const ROJO = { nombre: 'Rojo', hex: '#ef4444' };
const sesColor = (id, color, medidas, o = {}) => ({ id, tipo: 'color', color, parcial: false, adaptativo: false, ritmo: 6,
  resumen: { coherenciaMedia: 50, rmssd: 40, medidas }, ...o });
const bloques = (id) => ({ id, tipo: 'bloques', parcial: false });
const seg = (sesionId, color, metricas) => ({ sesionId, medir: true, color, ritmo: 6, metricas: { n: 100, ...metricas } });

test('compararColores: medida frenado junta segmentos y sesiones de color', () => {
  const sesiones = [sesColor('a', AZUL, { frenado: 40 }), bloques('b')];
  const segs = [seg('b', AZUL, { frenado: 60 })];
  const [g] = compararColores(sesiones, segs, { fuente: 'ambas', medida: 'frenado' });
  assert.equal(g.valor.n, 2);
  assert.equal(g.valor.media, 50);
  assert.equal(g.valor.min, 40);
  assert.equal(g.valor.max, 60);
});

test('compararColores: coherencia sigue saliendo de coherenciaMedia', () => {
  const [g] = compararColores([sesColor('a', AZUL, { coherencia: 99 })], [], { fuente: 'entre' });
  assert.equal(g.coherencia.media, 50);
  assert.equal(g.valor.media, 50);
});

test('compararColores: tiempoCoherencia cuenta quienes llegaron', () => {
  const sesiones = [sesColor('a', AZUL, { tiempoCoherencia: 60 }), sesColor('b', AZUL, { tiempoCoherencia: null }),
    sesColor('c', AZUL, { tiempoCoherencia: 80 })];
  const [g] = compararColores(sesiones, [], { fuente: 'entre', medida: 'tiempoCoherencia' });
  assert.equal(g.valor.media, 70);
  assert.equal(g.llegaron, 2);
  assert.equal(g.total, 3);
});

test('compararColores: desfase usa grados', () => {
  const [g] = compararColores([sesColor('a', AZUL, { desfase: { grados: 20, segundos: 1, acople: 0.5 } }),
    sesColor('b', AZUL, { desfase: null })], [], { fuente: 'entre', medida: 'desfase' });
  assert.equal(g.valor.n, 1);
  assert.equal(g.valor.media, 20);
});

test('curvasRespuesta: promedia punto a punto y descarta bloques cortos', () => {
  const c1 = Array.from({ length: 31 }, () => 2), c2 = Array.from({ length: 31 }, () => 4);
  const sesiones = [bloques('b')];
  const segs = [seg('b', AZUL, { respuesta: { curva: c1 } }), seg('b', AZUL, { respuesta: { curva: c2 } }),
    { ...seg('b', AZUL, { respuesta: { curva: c2 } }), metricas: { n: 10, respuesta: { curva: c2 } } },
    seg('b', ROJO, { respuesta: null })];
  const r = curvasRespuesta(sesiones, segs);
  assert.equal(r.length, 1);
  assert.equal(r[0].n, 2);
  assert.equal(r[0].curva.length, 31);
  assert.equal(r[0].curva[0], 3);
});

test('compararRecuperacion: separa Libre de Azul y omite parciales', () => {
  const rec = (id, reto, color, r, o = {}) => ({ id, tipo: 'recuperacion', reto, guiada: !!color, colorRecuperacion: color,
    parcial: false, resumen: { recuperacion: r }, ...o });
  const f = compararRecuperacion([
    rec('1', 'calculo', null, { reactividad: 10, vuelta: 100, medioCamino: 40, rebote: 2 }),
    rec('2', 'calculo', null, { reactividad: 20, vuelta: 120, medioCamino: 60, rebote: 4 }),
    rec('3', 'calculo', AZUL, { reactividad: 8, vuelta: 80, medioCamino: 30, rebote: 1 }),
    rec('4', 'calculo', AZUL, { reactividad: 99 }, { parcial: true }),
  ]);
  assert.equal(f.length, 2);
  const libre = f.find((x) => x.grupo === 'Libre'), azul = f.find((x) => x.grupo === 'Azul');
  assert.equal(libre.n, 2);
  assert.equal(libre.reactividad.media, 15);
  assert.equal(azul.n, 1);
  assert.equal(azul.hex, AZUL.hex);
  assert.equal(azul.reactividad.media, 8);
});

test('historialInterocepcion: ordena por fecha y omite parciales', () => {
  const s = (id, fecha, precision, parcial = false) => ({ id, tipo: 'interocepcion', fecha, parcial,
    resumen: { interocepcion: { precision, confianza: 3, n: 20 } } });
  const h = historialInterocepcion([s('b', '2026-11-30T10:00', 70), s('a', '2026-11-28T10:00', 60),
    s('c', '2026-12-01T10:00', 90, true), { id: 'x', tipo: 'color', fecha: '2026-11-29' }]);
  assert.deepEqual(h.map((x) => x.precision), [60, 70]);
  assert.equal(h[0].confianza, 3);
});

test('compararColores: desfase usa media circular (+170 y −170 no dan 0)', () => {
  const d = (g) => ({ grados: g, segundos: 1, acople: 0.5 });
  const [g] = compararColores([sesColor('a', AZUL, { desfase: d(170) }), sesColor('b', AZUL, { desfase: d(-170) })],
    [], { fuente: 'entre', medida: 'desfase' });
  assert.ok(Math.abs(g.valor.media) > 170);
  assert.equal(g.valor.min, -170);
  assert.equal(g.valor.max, 170);
  assert.equal(g.valor.n, 2);
});

test('curvasRespuesta: pocosDatos con menos de 5 bloques del color', () => {
  const c = Array.from({ length: 31 }, () => 1);
  const segs = [...Array.from({ length: 5 }, () => seg('b', AZUL, { respuesta: { curva: c } })),
    ...Array.from({ length: 4 }, () => seg('b', ROJO, { respuesta: { curva: c } }))];
  const r = curvasRespuesta([bloques('b')], segs);
  const por = Object.fromEntries(r.map((x) => [x.hex, x]));
  assert.equal(por[AZUL.hex].n, 5);
  assert.equal(por[AZUL.hex].pocosDatos, false);
  assert.equal(por[ROJO.hex].n, 4);
  assert.equal(por[ROJO.hex].pocosDatos, true);
});
