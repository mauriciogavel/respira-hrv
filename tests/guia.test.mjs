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
  const p = planSesion('bloques', { colores: [A, B, C], ritmo: 5.5, version: 1 }, rngCero);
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

// --- versión 2 del plan de bloques y medidas nuevas ----------------------------------

const mismoOrden = () => 0.999999;

test('bloques v2: Prepárate 20 s y Observa 10 s antes de cada bloque; dura 30 + 180·n + 60·(n − 1)', () => {
  const [A, B, C] = [ESPECTRO[1], ESPECTRO[5], ESPECTRO[7]];
  const p = planSesion('bloques', { colores: [A, B], ritmo: 6 }, mismoOrden);
  assert.equal(p.at(-1).fin_s, 450);
  const en = (t) => p.find((g) => g.inicio_s <= t && t < g.fin_s);
  assert.deepEqual(en(0), { inicio_s: 0, fin_s: 20, ritmo: null, color: GRIS, etiqueta: 'Prepárate', medir: false });
  assert.deepEqual(en(25), { inicio_s: 20, fin_s: 30, ritmo: null, color: A, etiqueta: 'Observa el color', medir: false, observar: true });
  assert.deepEqual(en(100), { inicio_s: 30, fin_s: 210, ritmo: 6, color: A, etiqueta: A.nombre, medir: true });
  assert.deepEqual(en(230), { inicio_s: 210, fin_s: 260, ritmo: null, color: GRIS, etiqueta: 'Pausa', medir: false });
  assert.deepEqual(en(265), { inicio_s: 260, fin_s: 270, ritmo: null, color: B, etiqueta: 'Observa el color', medir: false, observar: true });
  assert.deepEqual(en(300), { inicio_s: 270, fin_s: 450, ritmo: 6, color: B, etiqueta: B.nombre, medir: true });
  p.forEach((g, i) => { if (i) assert.equal(g.inicio_s, p[i - 1].fin_s); });
  for (const n of [3, 4]) {
    const q = planSesion('bloques', { colores: [A, B, C, ESPECTRO[9]].slice(0, n), ritmo: 6 });
    assert.equal(q.at(-1).fin_s, 30 + 180 * n + 60 * (n - 1));
  }
  const v1 = planSesion('bloques', { colores: [A, B], ritmo: 6, version: 1 }, mismoOrden);
  assert.equal(v1.at(-1).fin_s, 420);
  assert.deepEqual(v1.map((g) => [g.inicio_s, g.fin_s, g.etiqueta]), [[0, 180, A.nombre], [180, 240, 'Pausa'], [240, 420, B.nombre]]);
});

test('metricasSegmento: campos nuevos con ctx; null sin datos y sin NaN', () => {
  const seg = { inicio_s: 0, fin_s: 300, ritmo: 6, color: GRIS, etiqueta: '', medir: true };
  const lat = [];
  for (let t = 0.5, i = 0; t < 300; i++) {
    const rr = 1000 + 50 * Math.sin(2 * Math.PI * t / 10) + 10 * Math.sin(i * 2.3);
    lat.push({ t, rr, aceptado: true });
    t += rr / 1000;
  }
  const sinCtx = metricasSegmento(lat, seg);
  const viejo = metricasSegmento(lat, seg);
  for (const k of ['pulso', 'rmssd', 'coherencia', 'amplitud', 'n']) assert.equal(sinCtx[k], viejo[k]);
  assert.ok(sinCtx.tiempoCoherencia >= 40 && sinCtx.tiempoCoherencia <= 80, `${sinCtx.tiempoCoherencia}`);
  assert.ok(sinCtx.frenado > 0 && sinCtx.frenado < 100);
  assert.ok(Number.isFinite(sinCtx.entropia));
  assert.ok(Number.isFinite(sinCtx.dfaA1));
  assert.equal(sinCtx.desfase, null);
  assert.equal(sinCtx.respuesta, null);
  assert.equal(sinCtx.distraccionesMin, null);
  assert.equal(sinCtx.reservaVagal, null);

  const guia = [];
  for (let t = 0; t <= 300; t += 1) guia.push({ t, ciclos: t / 10, ritmo: 6 });
  const con = metricasSegmento(lat, seg, { guia, marcas: [{ t: 10 }, { t: 100 }, { t: 400 }], tAparicion: 150, rmssdBase: sinCtx.rmssd / 2 });
  assert.ok(con.desfase && con.desfase.acople > 0.9);
  assert.ok(con.respuesta && typeof con.respuesta.tipo === 'string');
  assert.ok(Math.abs(con.distraccionesMin - 2 / 5) < 1e-9);
  assert.ok(Math.abs(con.reservaVagal - 100) < 1e-9);

  const vacio = metricasSegmento([], seg, { guia, marcas: [], tAparicion: 10, rmssdBase: 20 });
  assert.equal(vacio.n, 0);
  for (const k of ['tiempoCoherencia', 'frenado', 'entropia', 'dfaA1', 'desfase', 'respuesta', 'reservaVagal']) {
    assert.equal(vacio[k], null, k);
  }
  assert.equal(vacio.distraccionesMin, 0);
});

test('metricasSegmento: usa tr si los latidos la traen', () => {
  const seg = { inicio_s: 0, fin_s: 200, ritmo: 6, color: GRIS, etiqueta: '', medir: true };
  const lat = [];
  for (let t = 0.5; t < 200; t += 0.5) lat.push({ t, tr: t - 2.5, rr: 1000 + 50 * Math.sin(2 * Math.PI * (t - 2.5) / 10), aceptado: true });
  const guia = [];
  for (let t = 0; t <= 200; t += 1) guia.push({ t, ciclos: t / 10, ritmo: 6 });
  const conTr = metricasSegmento(lat, seg, { guia });
  const sinTr = metricasSegmento(lat.map(({ tr, ...l }) => l), seg, { guia });
  assert.ok(conTr.desfase && sinTr.desfase);
  assert.ok(Math.abs(conTr.desfase.segundos - sinTr.desfase.segundos) > 1, `${conTr.desfase.segundos} vs ${sinTr.desfase.segundos}`);
});
