import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { alinearLatidos } from '../js/alinear.js';
import {
  paresConsecutivos, frenadoGuzik, entropiaMuestral, dfaAlfa1, medidasForma,
  serieCoherencia, tiempoHastaCoherencia, pulsoEn, cicloEn, desfasePulsoRespiracion,
  ajusteResonancia, respuestaColor, analizarDistracciones, lineaBaseDe, reservaVagal,
} from '../js/medidas.js';
import { metricasSegmento } from '../js/guia.js';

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

// ---------- Tarea 2: coherencia, fase, color, distracción y reserva ----------

// Latidos cuyo pulso instantáneo es f(t) (t = reloj de latidos = tr).
function latidosDePulso(f, hasta_s, huecos = []) {
  const out = [];
  let t = 0;
  while (t < hasta_s) {
    let rr = 60000 / f(t);
    for (let k = 0; k < 20; k++) rr = 60000 / f(t + rr / 1000);   // el pulso del latido es el de su propio instante
    t += rr / 1000;
    if (huecos.some(([a, b]) => t >= a && t < b)) continue;
    out.push({ t, tr: t, rr, aceptado: true });
  }
  return out;
}

test('serieCoherencia: su media es la coherencia de metricasSegmento', () => {
  const lats = latidosDePulso((t) => 60000 / (1000 + 100 * Math.sin(2 * Math.PI * t / 10)), 200);
  const seg = { inicio_s: 0, fin_s: 200, ritmo: 6 };
  const sel = lats.filter((l) => l.t >= 30 && l.t < 200);
  const serie = serieCoherencia(sel, 30, 200);
  assert.ok(serie.length > 50);
  assert.ok(serie[0].s > 45, 'coherencia pide ≥ 45 s de datos');
  const media = serie.reduce((a, x) => a + x.pct, 0) / serie.length;
  assert.equal(media, metricasSegmento(lats, seg).coherencia);
});

test('tiempoHastaCoherencia: oscilación pura a 6/min vs ruido blanco', () => {
  const lats = latidosDePulso((t) => 60000 / (1000 + 100 * Math.sin(2 * Math.PI * t / 10)), 200);
  const seg = { inicio_s: 0, fin_s: 200 };
  const tt = tiempoHastaCoherencia(lats, seg);
  assert.ok(tt >= 45 && tt <= 60, `tt = ${tt}`);
  const rnd = azar(3);
  const ruido = [];
  let t = 0;
  while (t < 200) { const rr = 800 + rnd() * 200; t += rr / 1000; ruido.push({ t, rr, aceptado: true }); }
  assert.equal(tiempoHastaCoherencia(ruido, seg), null);
  assert.equal(tiempoHastaCoherencia([], seg), null);
});

test('pulsoEn: interpola, null con huecos de más de 3 s y sin tr usa t', () => {
  const lats = latidosDePulso(() => 60, 30, [[10, 16]]);
  const [a, b, c] = pulsoEn(lats, [5.5, 12, 20.5]);
  assert.ok(Math.abs(a - 60) < 1e-9 && Math.abs(c - 60) < 1e-9);
  assert.equal(b, null);
  const viejos = lats.map(({ tr, ...r }) => r);
  assert.ok(Math.abs(pulsoEn(viejos, [5.5])[0] - 60) < 1e-9);
  assert.deepEqual(pulsoEn([], [1]), [null]);
});

test('cicloEn: interpola y respeta cambios de ritmo y huecos', () => {
  const g = [{ t: 0, ciclos: 0, ritmo: 6 }, { t: 1, ciclos: 0.1, ritmo: 6 }, { t: 5, ciclos: 0.5, ritmo: 6 },
    { t: 5.5, ciclos: 0.55, ritmo: 5 }];
  assert.ok(Math.abs(cicloEn(g, 0.5) - 0.05) < 1e-12);
  assert.ok(Math.abs(cicloEn(g, 3) - 0.3) < 1e-12);
  assert.ok(Math.abs(cicloEn(g, 5.25) - 0.525) < 1e-12);   // ritmos distintos pero a 0,5 s
  const h = [{ t: 0, ciclos: 0, ritmo: 6 }, { t: 5, ciclos: 0.5, ritmo: 5 }];
  assert.equal(cicloEn(h, 2), null);
  assert.equal(cicloEn(g, 99), null);
  assert.equal(cicloEn([], 1), null);
});

function guiaA6(hasta_s) {
  return Array.from({ length: hasta_s + 1 }, (_, t) => ({ t, ciclos: t / 10, ritmo: 6 }));
}
const pulsoConPico = (x0) => (t) => 70 + 5 * Math.cos(2 * Math.PI * (((t / 10) % 1) - x0));

test('desfasePulsoRespiracion: pulso que lleva 36° al volumen', () => {
  const seg = { inicio_s: 0, fin_s: 150, ritmo: 6 };
  const r = desfasePulsoRespiracion(latidosDePulso(pulsoConPico(0.4), 150), guiaA6(150), seg);
  assert.ok(Math.abs(r.grados - 36) < 3, `grados ${r.grados}`);
  assert.ok(Math.abs(r.segundos - 1) < 0.1, `segundos ${r.segundos}`);
  assert.ok(r.acople > 0.95);
  const r2 = desfasePulsoRespiracion(latidosDePulso(pulsoConPico(0.6), 150), guiaA6(150), seg);
  assert.ok(Math.abs(r2.grados + 36) < 3, `grados ${r2.grados}`);
  assert.equal(desfasePulsoRespiracion(latidosDePulso(pulsoConPico(0.4), 150), null, seg), null);
  assert.equal(desfasePulsoRespiracion(latidosDePulso(pulsoConPico(0.4), 150), [], seg), null);
  assert.equal(desfasePulsoRespiracion([], guiaA6(150), seg), null);
});

test('ajusteResonancia: cruce por cero de la recta', () => {
  const r = ajusteResonancia([{ ritmo: 6.5, grados: -20, acople: 0.9 }, { ritmo: 6, grados: -5, acople: 0.9 },
    { ritmo: 5.5, grados: 10, acople: 0.9 }]);
  assert.ok(Math.abs(r.ritmo - 5.83) < 0.01, `ritmo ${r.ritmo}`);
  assert.ok(Math.abs(r.pendiente + 30) < 1e-9);
  assert.equal(ajusteResonancia([{ ritmo: 6.5, grados: -20, acople: 0.9 }, { ritmo: 6, grados: -5, acople: 0.9 },
    { ritmo: 5.5, grados: 10, acople: 0.1 }]), null);
  assert.equal(ajusteResonancia([{ ritmo: 6.5, grados: 0, acople: 1 }, { ritmo: 6, grados: 0, acople: 1 },
    { ritmo: 5.5, grados: 0, acople: 1 }]), null);
  assert.equal(ajusteResonancia([{ ritmo: 6.5, grados: 100, acople: 1 }, { ritmo: 6, grados: 90, acople: 1 },
    { ritmo: 5.5, grados: 80, acople: 1 }]), null);
});

test('respuestaColor: frena, sin cambio y hueco', () => {
  const f = (t) => (t >= 61 && t <= 66 ? 67 : 70);
  const r = respuestaColor(latidosDePulso(f, 90), 60);
  assert.equal(r.curva.length, 31);
  assert.equal(r.tipo, 'frena');
  assert.ok(Math.abs(r.frena + 3) < 1e-6, `frena ${r.frena}`);
  assert.ok(Math.abs(r.base - 70) < 1e-6);
  assert.equal(respuestaColor(latidosDePulso(() => 70, 90), 60).tipo, 'sin cambio');
  assert.equal(respuestaColor(latidosDePulso(f, 90, [[62, 66.5]]), 60), null);
  const sube = respuestaColor(latidosDePulso((t) => (t >= 61 && t <= 66 ? 74 : 70), 90), 60);
  assert.equal(sube.tipo, 'acelera');
});

test('analizarDistracciones: caídas y coincidencias con marcas', () => {
  const serie = Array.from({ length: 300 }, (_, i) => ({ s: i + 1, pct: i + 1 === 100 ? 40 : 70 }));
  const a = analizarDistracciones(serie, [{ t: 110 }], 300);
  assert.equal(a.caidas, 1);
  assert.equal(a.coincidencias, 1);
  assert.equal(a.marcas, 1);
  assert.ok(Math.abs(a.porMinuto - 0.2) < 1e-12);
  assert.ok(Math.abs(a.caidasPorMinuto - 0.2) < 1e-12);
  assert.equal(analizarDistracciones(serie, [{ t: 200 }], 300).coincidencias, 0);
  const dos = serie.map((x) => (x.s === 200 || x.s === 210 ? { s: x.s, pct: 40 } : { s: x.s, pct: 70 }));
  assert.equal(analizarDistracciones(dos, [], 300).caidas, 1);
  const nada = analizarDistracciones([], [], 300);
  assert.deepEqual([nada.marcas, nada.caidas, nada.coincidencias], [0, 0, 0]);
  assert.equal(analizarDistracciones([], [], 0).porMinuto, null);
});

test('lineaBaseDe: misma persona, no parcial, dentro de 12 h, la más reciente', () => {
  const h = (n) => new Date(Date.parse('2026-12-01T20:00:00Z') - n * 3600e3).toISOString();
  const mk = (id, persona, horas, extra = {}) => ({ id, persona, fecha: h(horas), tipo: 'linea-base', parcial: false, resumen: {}, ...extra });
  const sesion = { id: 'x', persona: 'a', fecha: h(0), tipo: 'color' };
  const lista = [mk('lejos', 'a', 13), mk('otra', 'b', 1), mk('parcial', 'a', 1, { parcial: true }),
    mk('sinres', 'a', 1, { resumen: null }), mk('vieja', 'a', 8), mk('buena', 'a', 3), { ...mk('color', 'a', 2), tipo: 'color' }];
  assert.equal(lineaBaseDe(lista, sesion).id, 'buena');
  assert.equal(lineaBaseDe(lista.filter((s) => s.id !== 'buena'), sesion).id, 'vieja');
  assert.equal(lineaBaseDe([mk('lejos', 'a', 13)], sesion), null);
  assert.equal(lineaBaseDe([], sesion), null);
});

test('reservaVagal: porcentaje sobre la línea base', () => {
  assert.equal(reservaVagal(30, 20), 50);
  assert.equal(reservaVagal(null, 20), null);
  assert.equal(reservaVagal(30, 0), null);
  assert.equal(reservaVagal(30, undefined), null);
});

test('desfasePulsoRespiracion: guía sin ciclos da null y termina', () => {
  const seg = { inicio_s: 0, fin_s: 150, ritmo: 6 };
  const sinCiclos = Array.from({ length: 151 }, (_, t) => ({ t, ritmo: 6 }));
  assert.equal(desfasePulsoRespiracion(latidosDePulso(pulsoConPico(0.4), 150), sinCiclos, seg), null);
  assert.equal(cicloEn(sinCiclos, 5.5), null);
});

test('analizarDistracciones: una caída sostenida cuenta como una sola', () => {
  const serie = Array.from({ length: 300 }, (_, i) => ({ s: i + 1, pct: i + 1 >= 100 && i + 1 <= 124 ? 30 : 70 }));
  const a = analizarDistracciones(serie, [{ t: 105 }], 300);
  assert.equal(a.caidas, 1);
  assert.equal(a.coincidencias, 1);
});

test('cicloEn: tras un reinicio de la guía (ciclos que bajan) da null, no una fase inventada', () => {
  // la guía corre hasta 100 s (10 ciclos), se detiene en Observa y vuelve a 0 en 110 s, con el mismo ritmo
  const g = [{ t: 99, ciclos: 9.9, ritmo: 6 }, { t: 100, ciclos: 10, ritmo: 6 }, { t: 110, ciclos: 0, ritmo: 6 },
    { t: 111, ciclos: 0.1, ritmo: 6 }];
  assert.equal(cicloEn(g, 105), null);
  assert.equal(cicloEn(g, 100.5), null);
  assert.ok(Math.abs(cicloEn(g, 99.5) - 9.95) < 1e-12);
  assert.ok(Math.abs(cicloEn(g, 110.5) - 0.05) < 1e-12);
  assert.equal(cicloEn(g, 110), 0);
});
