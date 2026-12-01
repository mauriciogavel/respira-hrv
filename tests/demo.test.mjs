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

test('demo: paquetes cada ~1 s con uno o más R-R', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const paquetes = [];
  const demo = iniciarDemo({ onLatidos: (pulso, rr) => paquetes.push({ ms: Date.now(), rr, pulso }), faseActual: () => null, rng: crearRng(7) });
  for (let i = 0; i < 600; i++) mock.timers.tick(100);
  demo.parar();
  mock.timers.reset();
  assert.ok(paquetes.length >= 50 && paquetes.length <= 62, `${paquetes.length}`);
  assert.ok(paquetes.every((p) => p.rr.length >= 1));
  assert.ok(paquetes.some((p) => p.rr.length >= 2));
  for (let i = 1; i < paquetes.length; i++) {
    const dt = paquetes[i].ms - paquetes[i - 1].ms;
    assert.ok(dt >= 1000 && dt <= 1080 + 100, `dt ${dt}`); // +100: resolución del tick
  }
});

/** Pulso medio de 10 a 40 s con un estado fijo. */
function pulsoCon(estado) {
  mock.timers.enable({ apis: ['setTimeout'] });
  const rrs = [];
  let t = 0;
  const demo = iniciarDemo({
    onLatidos: (pulso, rr) => { for (const x of rr) { t += x / 1000; if (t > 10 && t < 40) rrs.push(x); } },
    faseActual: () => 0,
    estadoActual: estado,
    rng: crearRng(),
  });
  for (let i = 0; i < 450; i++) mock.timers.tick(100);
  demo.parar();
  mock.timers.reset();
  return media(rrs.map((x) => 60000 / x));
}

test('demo: frena ~3 lpm en los primeros 6 s de «Observa el color»', () => {
  const sinNada = pulsoCon(undefined);
  const observando = pulsoCon(() => ({ t: 3, segmento: { observar: true, inicio_s: 0 } }));
  const yaPaso = pulsoCon(() => ({ t: 8, segmento: { observar: true, inicio_s: 0 } }));
  assert.ok(sinNada - observando > 2 && sinNada - observando < 4, `${sinNada} vs ${observando}`);
  assert.ok(Math.abs(sinNada - yaPaso) < 0.5, `${sinNada} vs ${yaPaso}`);
});

test('demo: sube en el cálculo y en el agua, baja con el frío', () => {
  const sinNada = pulsoCon(() => ({ t: 0, segmento: { clase: 'calma', inicio_s: 0 } }));
  const calculo = pulsoCon(() => ({ t: 0, segmento: { clase: 'reto', reto: 'calculo', inicio_s: 0 } }));
  const agua = pulsoCon(() => ({ t: 0, segmento: { clase: 'agua', inicio_s: 0 } }));
  const frio = pulsoCon(() => ({ t: 0, segmento: { clase: 'reto', reto: 'frio', inicio_s: 0 } }));
  assert.ok(calculo - sinNada > 8, `${calculo} vs ${sinNada}`);
  assert.ok(agua - sinNada > 8);
  assert.ok(sinNada - frio > 5, `${frio} vs ${sinNada}`);
  // un estado que falla no detiene la demo
  assert.ok(Number.isFinite(pulsoCon(() => { throw new Error('x'); })));
});
