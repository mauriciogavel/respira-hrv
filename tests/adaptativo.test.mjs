import test from 'node:test';
import assert from 'node:assert/strict';
import { crearAdaptativo } from '../js/adaptativo.js';

// Simula una sesión: una muestra por segundo; f(t, ritmo) da la coherencia.
function simular(a, desde, hasta, f) {
  const out = [];
  for (let t = desde; t <= hasta; t++) {
    const r = a.evaluar(t, f(t, a.ritmo));
    assert.equal(a.ritmo, r);
    out.push(r);
  }
  return out;
}
// Coherencia por minuto: 0-59 → 60, 60-119 → 50, 120-179 → 40 (dos caídas)
const caidas = (t) => (t < 60 ? 70 : t < 120 ? 60 : t < 180 ? 50 : 40);

test('estable: el ritmo no cambia en 10 min', () => {
  const a = crearAdaptativo(6);
  const r = simular(a, 0, 600, () => 55);
  assert.ok(r.every((x) => x === 6));
});

test('con null no cambia y no cuenta como muestra', () => {
  const a = crearAdaptativo(6);
  const r = simular(a, 0, 600, () => null);
  assert.ok(r.every((x) => x === 6));
});

test('dos caídas seguidas: prueba ritmo − 0.25', () => {
  const a = crearAdaptativo(6);
  simular(a, 0, 179, caidas);
  assert.equal(a.ritmo, 6);
  assert.equal(a.evaluar(180, caidas(180)), 5.75);
});

test('una sola caída o caída no estricta no dispara', () => {
  const a = crearAdaptativo(6);
  const f = (t) => (t < 60 ? 70 : t < 120 ? 60 : 60);
  const r = simular(a, 0, 400, f);
  assert.ok(r.every((x) => x === 6));
});

test('la prueba baja gana: se adopta ritmo − 0.25', () => {
  const a = crearAdaptativo(6);
  simular(a, 0, 180, caidas);
  assert.equal(a.ritmo, 5.75);
  // segundo minuto de la prueba (t 240–300) mejor que la base (≈ 40–50)
  simular(a, 181, 300, (t) => (t >= 240 ? 80 : 30));
  assert.equal(a.ritmo, 5.75);
  // sigue en 5.75 después de terminar la prueba
  simular(a, 301, 400, () => 80);
  assert.equal(a.ritmo, 5.75);
});

test('si la prueba empeora, vuelve y prueba +0.25; si gana, se adopta', () => {
  const a = crearAdaptativo(6);
  simular(a, 0, 180, caidas);
  assert.equal(a.ritmo, 5.75);
  const vistos = new Set();
  // prueba 1 empeora (mitad 2: 10)
  simular(a, 181, 300, (t) => (t >= 240 ? 10 : 30));
  assert.equal(a.ritmo, 6.25);
  // prueba 2 mejora (mitad 2: 90)
  simular(a, 301, 420, (t) => (t >= 360 ? 90 : 30));
  assert.equal(a.ritmo, 6.25);
  vistos.add(a.ritmo);
});

test('si ninguna prueba gana, vuelve al ritmo original', () => {
  const a = crearAdaptativo(6);
  simular(a, 0, 180, caidas);
  simular(a, 181, 300, (t) => (t >= 240 ? 10 : 30));
  assert.equal(a.ritmo, 6.25);
  simular(a, 301, 420, (t) => (t >= 360 ? 10 : 30));
  assert.equal(a.ritmo, 6);
});

test('tras una prueba hacen falta dos caídas nuevas', () => {
  const a = crearAdaptativo(6);
  simular(a, 0, 180, caidas);
  simular(a, 181, 300, (t) => (t >= 240 ? 80 : 30)); // adopta 5.75
  // 300→ nuevas evaluaciones: 360 (1ª tras), 420, 480 decrecientes → dispara en 480
  const f = (t) => (t < 360 ? 80 : t < 420 ? 70 : t < 480 ? 60 : 50);
  const r = simular(a, 301, 479, f);
  assert.ok(r.every((x) => x === 5.75));
  assert.equal(a.evaluar(480, f(480)), 5.5);
});

test('prueba sin muestras en su segundo minuto cuenta como no mejor', () => {
  const a = crearAdaptativo(6);
  simular(a, 0, 180, caidas);
  assert.equal(a.ritmo, 5.75);
  simular(a, 181, 300, () => null);
  assert.equal(a.ritmo, 6.25);
  simular(a, 301, 420, () => null);
  assert.equal(a.ritmo, 6);
});

test('en 4.5 se salta −0.25 y prueba +0.25 directamente', () => {
  const a = crearAdaptativo(4.5);
  simular(a, 0, 179, caidas);
  assert.equal(a.evaluar(180, caidas(180)), 4.75);
});

test('en 7 prueba −0.25 y nunca pasa de 7', () => {
  const a = crearAdaptativo(7);
  simular(a, 0, 180, caidas);
  assert.equal(a.ritmo, 6.75);
  // empeora → +0.25 = 7.25 > 7: se salta y vuelve a 7
  simular(a, 181, 300, (t) => (t >= 240 ? 5 : 30));
  assert.equal(a.ritmo, 7);
});

test('ritmo inicial fuera de rango se limita a [4.5, 7]', () => {
  assert.equal(crearAdaptativo(9).ritmo, 7);
  assert.equal(crearAdaptativo(3).ritmo, 4.5);
});

test('nunca sale de [4.5, 7] con coherencia aleatoria', () => {
  for (const ini of [4.5, 5, 6, 7]) {
    const a = crearAdaptativo(ini);
    let s = 12345;
    const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
    const r = simular(a, 0, 6000, () => (rnd() < 0.1 ? null : rnd() * 100));
    assert.ok(r.every((x) => x >= 4.5 && x <= 7));
  }
});
