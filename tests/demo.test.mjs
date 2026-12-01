import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { iniciarDemo } from '../js/demo.js';

function crearRng(semilla = 12345) {
  let s = semilla;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return (s + 1) / 4294967297;
  };
}

function correr(faseActual, latidosEsperados = 20, rng = crearRng()) {
  mock.timers.enable({ apis: ['setTimeout'] });
  const rrs = [];
  const demo = iniciarDemo({
    onLatidos: (pulso, rr) => rrs.push({ pulso, rr: rr[0] }),
    faseActual,
    rng,
  });
  for (let i = 0; i < 60 && rrs.length < latidosEsperados; i++) mock.timers.tick(1100);
  demo.parar();
  mock.timers.reset();
  return rrs;
}

const media = (a) => a.reduce((x, y) => x + y, 0) / a.length;

test('demo: R-R entre 700 y 1100 ms, con y sin guía', () => {
  for (const f of [() => 0, () => 1, () => 0.5, () => null]) {
    const r = correr(f, 30);
    assert.ok(r.length >= 20);
    for (const { rr, pulso } of r) {
      assert.ok(rr >= 700 && rr <= 1100, `rr ${rr}`);
      assert.equal(pulso, Math.round(60000 / rr));
    }
  }
});

test('demo: el R-R sigue la apertura (más apertura, más corto)', () => {
  const cerrada = media(correr(() => 0).slice(0, 20).map((x) => x.rr));
  const abierta = media(correr(() => 1).slice(0, 20).map((x) => x.rr));
  assert.ok(cerrada - abierta > 100, `${cerrada} vs ${abierta}`);
});

test('demo: parar() detiene los latidos', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  let n = 0;
  const demo = iniciarDemo({ onLatidos: () => n++, faseActual: () => null, rng: crearRng() });
  mock.timers.tick(5000);
  const antes = n;
  assert.ok(antes > 0);
  demo.parar();
  mock.timers.tick(10000);
  mock.timers.reset();
  assert.equal(n, antes);
});
