import test from 'node:test';
import assert from 'node:assert/strict';
import { pulsoMovil, medidasRecuperacion } from '../js/retos.js';
import { tandaValida, puntuarTanda, resumenInterocepcion } from '../js/interocepcion.js';

// Genera latidos alineados a partir de una función lpm(t) (t = segundos reales).
function latidos(desde, hasta, lpm) {
  const out = [];
  let t = desde;
  while (t < hasta) {
    const rr = 60000 / lpm(t);
    t += rr / 1000;
    out.push({ t, tr: t, rr, aceptado: true });
  }
  return out;
}
const cerca = (a, b, tol) => assert.ok(a !== null && Math.abs(a - b) <= tol, `${a} no está a ±${tol} de ${b}`);

const CALMA_FIN = 120, RETO_INI = 120, RETO_FIN = 180, FIN = 480;
const curvaCalculo = (t) => (t < RETO_INI ? 70 : t < RETO_FIN ? 70 + 20 * (t - RETO_INI) / 60 : 70 + 20 * Math.exp(-(t - RETO_FIN) / 40));
const opc = (reto) => ({ calmaFin: CALMA_FIN, retoInicio: RETO_INI, retoFin: RETO_FIN, fin: FIN, reto });

test('pulsoMovil: media de los aceptados en (t-5, t]', () => {
  const l = [{ tr: 1, rr: 1000, aceptado: true }, { tr: 3, rr: 500, aceptado: true }, { tr: 4, rr: 300, aceptado: false }];
  assert.equal(pulsoMovil(l, 4), (60 + 120) / 2);
  assert.equal(pulsoMovil(l, 6), 120); // tr=1 queda fuera (t-5 = 1, abierto)
  assert.equal(pulsoMovil(l, 20), null);
  assert.equal(pulsoMovil([], 5), null);
});

test('cálculo: reactividad, medioCamino y vuelta en curva sintética', () => {
  const m = medidasRecuperacion(latidos(0, FIN, curvaCalculo), opc('calculo'));
  cerca(m.base, 70, 1);
  cerca(m.reactividad, 20, 1.5);
  cerca(m.medioCamino, 28, 6); // el pulso móvil de 5 s retrasa ~3 s
  cerca(m.vuelta, 92, 6);
  assert.equal(m.reflejo, null);
  assert.equal(m.tReflejo, null);
  assert.ok(Number.isFinite(m.rebote) || m.rebote === null);
});

test('frío: reflejo ≈ 12', () => {
  const f = (t) => (t < RETO_INI ? 70 : t < RETO_FIN ? 70 - 12 * (t - RETO_INI) / 60 : 58 + 12 * (1 - Math.exp(-(t - RETO_FIN) / 40)));
  const m = medidasRecuperacion(latidos(0, FIN, f), opc('frio'));
  cerca(m.reflejo, 12, 1.5);
  assert.ok(m.tReflejo > 40 && m.tReflejo <= 62, `tReflejo ${m.tReflejo}`);
  assert.equal(m.reactividad, null);
  assert.ok(m.medioCamino !== null);
});

test('recuperación que nunca vuelve → vuelta null', () => {
  const f = (t) => (t < RETO_INI ? 70 : t < RETO_FIN ? 70 + 20 * (t - RETO_INI) / 60 : 90);
  const m = medidasRecuperacion(latidos(0, FIN, f), opc('calculo'));
  assert.equal(m.vuelta, null);
});

test('sin latidos en la calma → todo null', () => {
  const m = medidasRecuperacion(latidos(130, FIN, () => 80), opc('calculo'));
  for (const k of ['base', 'rmssdBase', 'reactividad', 'reflejo', 'tReflejo', 'medioCamino', 'vuelta', 'rebote']) assert.equal(m[k], null, k);
});

test('inmersión: pico y también reflejo con datos en el agua', () => {
  const f = (t) => (t < RETO_INI ? 70 : t < RETO_FIN ? 60 : 70 + 15 * Math.exp(-(t - RETO_FIN) / 40));
  const m = medidasRecuperacion(latidos(0, FIN, f), opc('inmersion'));
  assert.ok(m.reactividad > 5);
  cerca(m.reflejo, 10, 1.5);
  assert.ok(m.tReflejo >= 0);
});

test('latidos sin datos en el reto → null sin NaN', () => {
  const l = [...latidos(0, 110, () => 70), ...latidos(300, 480, () => 70)];
  const m = medidasRecuperacion(l, opc('calculo'));
  assert.equal(m.reactividad, null);
  assert.equal(m.medioCamino, null);
  for (const v of Object.values(m)) assert.ok(v === null || Number.isFinite(v));
});

test('puntuarTanda', () => {
  const l = Array.from({ length: 30 }, (_, i) => ({ tr: i + 0.5, rr: 1000, aceptado: true }));
  assert.ok(Math.abs(puntuarTanda(l, 0, 30, 27).precision - 0.9) < 1e-9);
  assert.equal(puntuarTanda(l, 0, 30, 27).real, 30);
  assert.equal(puntuarTanda(l, 0, 30, 70).precision, 0);
  assert.equal(puntuarTanda(l, 0, 30, '27').contado, 27);
  for (const c of ['', -3, 'abc', null, undefined, 2.5, NaN]) {
    const r = puntuarTanda(l, 0, 30, c);
    assert.equal(r.precision, null, String(c));
  }
  assert.equal(puntuarTanda([], 0, 30, 5).precision, null);
});

test('tandaValida', () => {
  const ok = Array.from({ length: 30 }, (_, i) => ({ tr: i + 0.5, rr: 1000, aceptado: true }));
  assert.equal(tandaValida(ok, 0, 30), true);
  const hueco = ok.filter((x) => x.tr < 10 || x.tr > 14.6);
  assert.equal(tandaValida(hueco, 0, 30), false);
  assert.equal(tandaValida([], 0, 30), false);
  assert.equal(tandaValida(ok, 0, 40), false); // cola sin latidos
});

test('resumenInterocepcion ignora inválidas y sin precision', () => {
  const r = resumenInterocepcion([
    { valida: true, precision: 0.9, confianza: 6 },
    { valida: true, precision: 0.7, confianza: 4 },
    { valida: false, precision: 0.1, confianza: 1 },
    { valida: true, precision: null, confianza: 9 },
  ]);
  assert.equal(r.n, 2);
  assert.ok(Math.abs(r.precision - 80) < 1e-9);
  assert.equal(r.confianza, 5);
  const v = resumenInterocepcion([]);
  assert.deepEqual(v, { precision: null, confianza: null, n: 0 });
});

test('inmersión sin latidos dentro del agua → reflejo y tReflejo null', () => {
  const l = [...latidos(0, 115, () => 70), ...latidos(181, 480, () => 75)];
  const m = medidasRecuperacion(l, opc('inmersion'));
  assert.equal(m.reflejo, null);
  assert.equal(m.tReflejo, null);
});

test('calculo con pico después de retoFin → medioCamino > 10', () => {
  const f = (t) => (t < 120 ? 70 : t < 190 ? 70 + 20 * (t - 120) / 70 : 70 + 20 * Math.exp(-(t - 190) / 40));
  const m = medidasRecuperacion(latidos(0, FIN, f), opc('calculo'));
  assert.ok(m.medioCamino > 10, `medioCamino ${m.medioCamino}`);
});

test('tandaValida tolera elementos null', () => {
  const l = [null, ...Array.from({ length: 30 }, (_, i) => ({ tr: i + 0.5, rr: 1000, aceptado: true })), undefined];
  assert.equal(tandaValida(l, 0, 30), true);
});

test('extremo del reto: un latido suelto justo tras retoInicio no fija el pico ni el mínimo', () => {
  // en el primer segundo del reto solo hay un latido (raro); su ventana de 5 s desde retoInicio tiene 1 latido
  const conSuelto = (curva, rr) => [
    ...latidos(0, FIN, curva).filter((l) => l.tr < RETO_INI || l.tr >= RETO_INI + 1.2),
    { t: RETO_INI + 0.5, tr: RETO_INI + 0.5, rr, aceptado: true },
  ].sort((a, b) => a.tr - b.tr);
  const c = medidasRecuperacion(conSuelto(curvaCalculo, 500), opc('calculo'));   // latido suelto a 120 lpm
  cerca(c.reactividad, 20, 1.5);   // el pico real (90 lpm al final del reto), no 120 − 70
  const curvaFrio = (t) => (t < RETO_INI ? 70 : t < RETO_FIN ? 70 - 15 * (1 - Math.exp(-(t - RETO_INI) / 10))
    : 55 + 15 * (1 - Math.exp(-(t - RETO_FIN) / 30)));
  const f = medidasRecuperacion(conSuelto(curvaFrio, 60000 / 35), opc('frio'));   // latido suelto a 35 lpm
  cerca(f.reflejo, 15, 1.5);       // el mínimo real (55 lpm), no 70 − 35
  assert.ok(f.tReflejo > 10, `tReflejo ${f.tReflejo}`);
});
