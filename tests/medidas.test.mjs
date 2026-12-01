import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { alinearLatidos } from '../js/alinear.js';
import { paresConsecutivos, frenadoGuzik, entropiaMuestral, dfaAlfa1, medidasForma } from '../js/medidas.js';

const aqui = dirname(fileURLToPath(import.meta.url));
const fx = JSON.parse(readFileSync(join(aqui, 'fixtures', 'medidas.json'), 'utf8'));

// Generador pseudoaleatorio determinista (mulberry32)
function azar(semilla) {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const lat = (rrs, aceptados = []) => rrs.map((rr, i) => ({ rr, aceptado: !aceptados.includes(i) }));

test('alinearLatidos: tr cae a menos de 0,1 s de la hora real', () => {
  const rnd = azar(7);
  const latidos = [], verdad = [];
  const DESFASE = 5.3; // la hora real arranca antes que el reloj de latidos
  let reloj = 0, tBeat = 0, proximoPaquete = 1;
  const pendientes = [];
  const rrs = Array.from({ length: 400 }, () => 800 + rnd() * 200);
  for (const rr of rrs) {
    reloj += rr / 1000;           // hora real del latido
    tBeat += rr / 1000;           // reloj de latidos (suma de R-R)
    const l = { t: tBeat, rr, aceptado: true };
    latidos.push(l); verdad.push(reloj + DESFASE); pendientes.push(l);
    if (reloj >= proximoPaquete) {   // el paquete sale cada ~1 s con los latidos acumulados
      const llegada = reloj + DESFASE + rnd() * 0.08;
      for (const p of pendientes) p.llegada = llegada;
      pendientes.length = 0;
      proximoPaquete += 1;
    }
  }
  const utiles = latidos.filter((l) => l.llegada !== undefined);
  assert.ok(utiles.length > 300);
  const res = alinearLatidos(utiles);
  assert.equal(res.length, utiles.length);
  res.forEach((l, i) => {
    const v = verdad[latidos.indexOf(utiles[i])];
    assert.ok(Math.abs(l.tr - v) < 0.1, `latido ${i}: tr ${l.tr} vs ${v}`);
  });
  assert.equal(utiles[0].tr, undefined, 'no modifica las entradas');
});

// Simula latidos con un reloj de latidos que se desvía de la hora real (deriva en s por s).
function simularConDeriva(deriva, semilla) {
  const rnd = azar(semilla);
  const latidos = [], verdad = [], pendientes = [];
  let real = 0, proximo = 1;
  for (let i = 0; i < 400; i++) {
    const rr = 800 + rnd() * 200;
    real += rr / 1000;
    const l = { t: real - deriva * real, rr, aceptado: true };
    latidos.push(l); verdad.push(real + 5.3); pendientes.push(l);
    if (real >= proximo) {
      const llegada = real + 5.3 + rnd() * 0.08;
      for (const p of pendientes) p.llegada = llegada;
      pendientes.length = 0;
      proximo += 1;
    }
  }
  return { latidos, verdad };
}

test('alinearLatidos: sigue una deriva del reloj (el mínimo es local, no global)', () => {
  const { latidos, verdad } = simularConDeriva(0.005, 11); // 0,5 s cada 100 s
  const utiles = latidos.map((l, i) => [l, verdad[i]]).filter(([l]) => l.llegada !== undefined);
  const res = alinearLatidos(utiles.map(([l]) => l));
  res.forEach((l, i) => {
    assert.ok(Math.abs(l.tr - utiles[i][1]) < 0.1, `latido ${i}: tr ${l.tr} vs ${utiles[i][1]}`);
  });
});

test('alinearLatidos: latidos sin llegada mezclados conservan tr = t', () => {
  const { latidos, verdad } = simularConDeriva(0.005, 12);
  const mezcla = latidos.map((l, i) => ({ l, v: verdad[i] }))
    .filter(({ l }) => l.llegada !== undefined)
    .map(({ l, v }) => (l.llegada > v + 0 && v > 105 && v < 125 ? { l: { ...l, llegada: undefined }, v } : { l, v }));
  const sin = mezcla.filter(({ l }) => l.llegada === undefined);
  assert.ok(sin.length > 5);
  const res = alinearLatidos(mezcla.map(({ l }) => l));
  res.forEach((r, i) => {
    if (mezcla[i].l.llegada === undefined) assert.equal(r.tr, mezcla[i].l.t);
    else assert.ok(Math.abs(r.tr - mezcla[i].v) < 0.1, `latido ${i}`);
  });
});

test('alinearLatidos: sin paquete en la ventana usa el más cercano', () => {
  // un paquete que abarca 29 s: el primer latido no tiene ningún final de paquete a ±5 s
  const res = alinearLatidos([
    { t: 1, rr: 900, aceptado: true, llegada: 35 },
    { t: 30, rr: 900, aceptado: true, llegada: 35 },
  ], 5);
  assert.equal(res[0].tr, 1 + 5);
  assert.equal(res[1].tr, 30 + 5);
});

test('alinearLatidos: sin llegada, tr === t', () => {
  const res = alinearLatidos([{ t: 0.9, rr: 900, aceptado: true }, { t: 1.8, rr: 900, aceptado: true }]);
  assert.deepEqual(res.map((l) => l.tr), [0.9, 1.8]);
});

test('frenadoGuzik: Δ alternando +10 y −5 da 80', () => {
  const rr = [800];
  for (let i = 0; i < 70; i++) rr.push(rr[rr.length - 1] + (i % 2 === 0 ? 10 : -5));
  const f = frenadoGuzik(lat(rr)); // 70 pares
  assert.ok(Math.abs(f - 80) < 1e-9, String(f));
});

test('frenadoGuzik: 59 pares da null y un descartado corta el par', () => {
  const rr = [800];
  for (let i = 0; i < 59; i++) rr.push(rr[rr.length - 1] + (i % 2 === 0 ? 10 : -5));
  assert.equal(rr.length, 60);
  assert.equal(paresConsecutivos(lat(rr)).length, 59);
  assert.equal(frenadoGuzik(lat(rr)), null);
  const rr2 = [...rr, 800]; // 60 pares
  assert.notEqual(frenadoGuzik(lat(rr2)), null);
  assert.equal(frenadoGuzik(lat(rr2, [30])), null); // el descartado quita 2 pares → 58
  assert.equal(paresConsecutivos(lat(rr2, [30])).length, 58);
});

test('entropiaMuestral y dfaAlfa1 coinciden con Python', () => {
  assert.equal(fx.length, 3);
  for (const s of fx) {
    assert.ok(Math.abs(entropiaMuestral(s.rr) - s.sampen) <= 1e-9, `sampen ${s.nombre}`);
    assert.ok(Math.abs(dfaAlfa1(s.rr) - s.dfa_alfa1) <= 1e-9, `dfa ${s.nombre}`);
  }
});

test('mínimos de datos: entropía < 150 y α1 < 120 dan null', () => {
  const rr = fx[0].rr;
  assert.equal(entropiaMuestral(rr.slice(0, 149)), null);
  assert.notEqual(entropiaMuestral(rr.slice(0, 150)), null);
  assert.equal(dfaAlfa1(rr.slice(0, 119)), null);
  assert.notEqual(dfaAlfa1(rr.slice(0, 120)), null);
});

test('medidasForma: más de 5 % descartados anula entropía y α1, no el frenado', () => {
  const rr = fx[0].rr.slice(0, 200);
  const malos = Array.from({ length: 12 }, (_, i) => i * 16 + 3); // 6 %
  const m = medidasForma(lat(rr, malos));
  assert.equal(m.entropia, null);
  assert.equal(m.dfaA1, null);
  assert.equal(typeof m.frenado, 'number');
  const ok = medidasForma(lat(rr));
  assert.ok(ok.entropia !== null && ok.dfaA1 !== null && ok.frenado !== null);
});

test('dfaAlfa1: serie constante o con NaN da null, nunca NaN', () => {
  assert.equal(dfaAlfa1(new Array(150).fill(900)), null);
  const conNaN = fx[0].rr.slice(0, 150); conNaN[10] = NaN;
  assert.equal(dfaAlfa1(conNaN), null);
});
