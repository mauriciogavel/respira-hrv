import test from 'node:test';
import assert from 'node:assert/strict';
import { ESPECTRO, GRIS } from '../js/colores.js';
import { faseGuia, planSesion, metricasSegmento, elegirRitmo } from '../js/guia.js';
import { coherencia } from '../js/calc.js';

const rngCero = () => 0;
const cercano = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);

test('paleta: 13 colores y gris', () => {
  assert.equal(ESPECTRO.length, 13);
  assert.deepEqual(ESPECTRO[0], { nombre: 'Blanco', hex: '#ffffff' });
  assert.equal(ESPECTRO[12].hex, '#ff1a4f');
  assert.deepEqual(GRIS, { nombre: 'Gris', hex: '#808080' });
});

test('faseGuia', () => {
  const a = faseGuia(2.5, 6);
  assert.equal(a.fase, 'Inhala');
  cercano(a.apertura, 0.5);
  cercano(a.falta_s, 2.5);
  const b = faseGuia(7.5, 6);
  assert.equal(b.fase, 'Exhala');
  cercano(b.apertura, 0.5);
  cercano(faseGuia(0, 6).apertura, 0);
  cercano(faseGuia(5, 6, 0.5).apertura, 1);
  assert.equal(faseGuia(4, 6, 0.4).fase, 'Exhala');
});

test('calibración', () => {
  const p = planSesion('calibracion');
  assert.equal(p.length, 9);
  assert.deepEqual(p.filter((s) => s.medir).map((s) => s.ritmo), [6.5, 6, 5.5, 5, 4.5]);
  const libres = p.filter((s) => !s.medir);
  assert.equal(libres.length, 4);
  for (const s of libres) { assert.equal(s.fin_s - s.inicio_s, 30); assert.equal(s.ritmo, null); assert.equal(s.etiqueta, 'Libre'); }
  assert.equal(p[p.length - 1].fin_s, 720);
  assert.equal(p[0].inicio_s, 0);
  p.forEach((s, i) => { if (i) assert.equal(s.inicio_s, p[i - 1].fin_s); assert.equal(s.color.nombre, 'Blanco'); });
  assert.equal(p[0].etiqueta, '6,5 /min');
  assert.equal(p[2].etiqueta, '6 /min');
});

test('bloques intercala gris y sigue el orden del rng', () => {
  const [A, B, C] = [ESPECTRO[1], ESPECTRO[5], ESPECTRO[7]];
  const p = planSesion('bloques', { colores: [A, B, C], ritmo: 5.5 }, rngCero);
  assert.equal(p.length, 5);
  // rng=0 en Fisher-Yates: [A,B,C] -> [B,C,A]
  assert.deepEqual([p[0], p[2], p[4]].map((s) => s.color.nombre), [B, C, A].map((c) => c.nombre));
  for (const i of [1, 3]) {
    assert.deepEqual(p[i].color, GRIS); assert.equal(p[i].medir, false); assert.equal(p[i].fin_s - p[i].inicio_s, 60);
    assert.equal(p[i].etiqueta, 'Pausa');
  }
  for (const i of [0, 2, 4]) { assert.equal(p[i].fin_s - p[i].inicio_s, 180); assert.equal(p[i].medir, true); assert.equal(p[i].ritmo, 5.5); }
  assert.equal(p[4].fin_s, 180 * 3 + 120);
  assert.throws(() => planSesion('bloques', { colores: [A], ritmo: 6 }));
  assert.throws(() => planSesion('bloques', { colores: ESPECTRO.slice(0, 5), ritmo: 6 }));
});

test('color y línea base', () => {
  const p = planSesion('color', { color: ESPECTRO[7], minutos: 10, ritmo: 6 });
  assert.equal(p.length, 1);
  assert.equal(p[0].fin_s - p[0].inicio_s, 600);
  assert.equal(p[0].color.nombre, 'Azul');
  const l = planSesion('linea-base', { minutos: 5 });
  assert.equal(l.length, 1);
  assert.equal(l[0].ritmo, null);
  assert.equal(l[0].fin_s, 300);
  assert.equal(l[0].medir, true);
  assert.throws(() => planSesion('otro', {}));
});

function latidosSint(desde, hasta) {
  const l = [];
  for (let t = desde; t < hasta; t += 1) l.push({ t, rr: 1000 + 50 * Math.sin(2 * Math.PI * t / 10), aceptado: true });
  return l;
}

test('metricasSegmento ignora los primeros 30 s y lo no aceptado', () => {
  const seg = { inicio_s: 100, fin_s: 220, ritmo: 6, color: GRIS, etiqueta: '', medir: true };
  const lat = latidosSint(90, 230);
  lat.push({ t: 150.5, rr: 5000, aceptado: false });
  const m = metricasSegmento(lat, seg);
  assert.equal(m.n, 90); // t = 130..219
  cercano(m.pulso, 60, 1.5);
  assert.ok(m.rmssd > 0);
  assert.ok(m.coherencia > 40);
  assert.ok(m.amplitud > 0);
  const poco = metricasSegmento(latidosSint(100, 110), seg);
  assert.equal(poco.n, 0);
  assert.equal(poco.pulso, null);
  assert.equal(poco.rmssd, null);
  assert.equal(poco.coherencia, null);
  const libre = metricasSegmento(lat, { ...seg, ritmo: null });
  assert.equal(libre.amplitud, null);
});

test('elegirRitmo', () => {
  assert.equal(elegirRitmo([{ ritmo: 6, coherencia: 50, amplitud: 10 }, { ritmo: 5, coherencia: 80, amplitud: 5 }]), 5);
  assert.equal(elegirRitmo([{ ritmo: 6, coherencia: 78, amplitud: 10 }, { ritmo: 5, coherencia: 80, amplitud: 5 }]), 6);
  assert.equal(elegirRitmo([{ ritmo: 6, coherencia: null, amplitud: 10 }, { ritmo: 5, coherencia: 20, amplitud: 5 }]), 5);
  assert.equal(elegirRitmo([{ ritmo: 5, coherencia: null, amplitud: 1 }]), 6);
  assert.equal(elegirRitmo([]), 6);
});

function rngSemilla(sem = 7) {
  let x = sem;
  return () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 4294967296; };
}

test('metricasSegmento: la coherencia es la media de un valor por segundo, no la última ventana', () => {
  const seg = { inicio_s: 0, fin_s: 200, ritmo: 6, color: GRIS, etiqueta: '', medir: true };
  const rnd = rngSemilla();
  const lat = [];
  for (let t = 0; t < 200; t += 1) {        // ruido hasta 110 s, luego oscilación pura a 0,1 Hz
    const rr = t < 110 ? 1000 + 80 * (rnd() - 0.5) : 1000 + 50 * Math.sin(2 * Math.PI * t / 10);
    lat.push({ t, rr, aceptado: true });
  }
  const m = metricasSegmento(lat, seg);
  const fin = lat.filter((l) => l.t >= 30);
  const ultima = coherencia(fin.map((l) => l.t), fin.map((l) => l.rr)).pct;
  assert.ok(ultima > 85, `última ventana ${ultima}`);
  assert.ok(m.coherencia < ultima - 15, `media ${m.coherencia} vs última ${ultima}`);
  assert.ok(m.coherencia > 10);
  assert.equal(m.n, 170);
});

test('metricasSegmento: el primer valor de coherencia aparece hacia los 75 s', () => {
  const lat = latidosSint(0, 300);
  const base = { inicio_s: 0, ritmo: 6, color: GRIS, etiqueta: '', medir: true };
  assert.equal(metricasSegmento(lat, { ...base, fin_s: 74 }).coherencia, null);
  assert.ok(metricasSegmento(lat, { ...base, fin_s: 76 }).coherencia > 40);
});

test('metricasSegmento: los segundos sin latidos frescos (banda caída) no cuentan', () => {
  const base = { inicio_s: 0, ritmo: 6, color: GRIS, etiqueta: '', medir: true };
  const rnd = rngSemilla(3);
  const lat = [];
  for (let t = 0; t <= 100; t += 1) lat.push({ t, rr: 1000 + 50 * Math.sin(2 * Math.PI * t / 10) + 40 * (rnd() - 0.5), aceptado: true });
  const conHueco = metricasSegmento(lat, { ...base, fin_s: 200 });   // nada después de 100 s
  const corto = metricasSegmento(lat, { ...base, fin_s: 103 });
  assert.ok(Math.abs(conHueco.coherencia - corto.coherencia) < 1e-9, `${conHueco.coherencia} vs ${corto.coherencia}`);
});
