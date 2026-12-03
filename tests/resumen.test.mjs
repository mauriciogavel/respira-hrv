import test from 'node:test';
import assert from 'node:assert/strict';
import { resumenSesion, aCSV, columnasHistorial, filaHistorial } from '../js/resumen.js';
import { compararColores } from '../js/comparar.js';

const ses = (o = {}) => ({ id: 's1', persona: 'M', fecha: '2026-11-30T08:05:00', tipo: 'linea-base', color: null,
  ritmo: 6, adaptativo: false, minutos: 5, parcial: false, coherenciasPorSegundo: [], ...o });

test('resumen: sin latidos todo null y sin NaN', () => {
  const r = resumenSesion(ses(), [], []);
  assert.deepEqual(r, { pulsoMedio: null, rmssd: null, coherenciaMedia: null, pctAlta: null, descartados: 0, parcial: false });
  for (const v of Object.values(r)) assert.ok(!Number.isNaN(v));
});

test('resumen: conserva parcial, cuenta descartados y promedia', () => {
  const lat = [
    { t: 1, rr: 800, aceptado: true, pulso: 75 },
    { t: 2, rr: 900, aceptado: true, pulso: 65 },
    { t: 3, rr: 100, aceptado: false, pulso: null },
  ];
  const r = resumenSesion(ses({ parcial: true, coherenciasPorSegundo: [50, 80, 90, 60] }), lat, []);
  assert.equal(r.parcial, true);
  assert.equal(r.descartados, 1);
  assert.equal(r.pulsoMedio, 70);
  assert.equal(r.rmssd, 100);
  assert.equal(r.coherenciaMedia, 70);
  assert.equal(r.pctAlta, 50);
});

test('CSV: escapa comas, comillas y saltos de línea', () => {
  const csv = aCSV([{ a: 'Rojo, intenso', b: 'di "hola"', c: 'x\ny', d: null, e: 3 }], ['a', 'b', 'c', 'd', 'e']);
  assert.equal(csv, 'a,b,c,d,e\n"Rojo, intenso","di ""hola""","x\ny",,3');
});

test('columnasHistorial exactas', () => {
  assert.deepEqual(columnasHistorial.slice(0, 13), ['fecha', 'modo', 'minutos', 'ritmo_guia', 'pulso_medio', 'rmssd_ms',
    'coherencia_media', 'descartados', 'archivo', 'persona', 'color', 'adaptativo', 'parcial']);
});

test('filaHistorial: redondeos y null a vacío', () => {
  const s = ses({ tipo: 'color', color: { nombre: 'Rojo', hex: '#ff1f1f' }, adaptativo: true });
  const f = filaHistorial(s, { pulsoMedio: 70.6, rmssd: 42.345, coherenciaMedia: 55.5, pctAlta: 1, descartados: 2, parcial: false });
  assert.equal(f.pulso_medio, 71);
  assert.equal(f.rmssd_ms, 42.3);
  assert.equal(f.coherencia_media, 56);
  assert.equal(f.archivo, '2026-11-30_0805_color');
  assert.equal(f.color, 'Rojo');
  assert.equal(f.adaptativo, 1);
  assert.equal(f.modo, 'color');
  const g = filaHistorial(ses({ ritmo: null }), { pulsoMedio: null, rmssd: null, coherenciaMedia: null, pctAlta: null, descartados: 0, parcial: false });
  assert.equal(g.pulso_medio, '');
  assert.equal(g.ritmo_guia, '');
  assert.equal(g.color, '');
  assert.equal(g.adaptativo, 0);
  assert.equal(f.parcial, 0);
  assert.equal(filaHistorial(ses({ parcial: true }), { parcial: true }).parcial, 1);
});

test('filaHistorial: fecha en hora local como historial.csv de la Mac', () => {
  assert.equal(filaHistorial(ses(), {}).fecha, '2026-11-30 08:05');
  const iso = new Date(2026, 10, 30, 21, 22, 41).toISOString(); // ISO en UTC, como lo guarda la app
  const f = filaHistorial(ses({ fecha: iso, tipo: 'linea-base' }), {});
  assert.equal(f.fecha, '2026-11-30 21:22');
  assert.equal(f.archivo, '2026-11-30_2122_linea-base');
  assert.equal(filaHistorial(ses({ fecha: 'raro' }), {}).fecha, 'raro');
});

const rojo = { nombre: 'Rojo', hex: '#ff1f1f' };
const azul = { nombre: 'Azul', hex: '#1a6dff' };
const cs = (id, color, coh, rm, o = {}) => ses({ id, tipo: 'color', color, resumen: { coherenciaMedia: coh, rmssd: rm }, ...o });
const sg = (sesionId, color, coh, rm, medir = true, n = 100, ritmo = 6) => ({ sesionId, inicio_s: 0, fin_s: 180, ritmo, color, etiqueta: '', medir,
  metricas: { pulso: 70, rmssd: rm, coherencia: coh, amplitud: 1, n } });

test('comparar: entre excluye adaptativas y parciales; pocosDatos', () => {
  const sesiones = [cs('a', rojo, 40, 30), cs('b', rojo, 60, 50), cs('c', rojo, 99, 99, { adaptativo: true }),
    cs('d', rojo, 99, 99, { parcial: true }), cs('e', azul, 70, 20)];
  const r = compararColores(sesiones, [], { fuente: 'entre' });
  assert.deepEqual(r.map((x) => x.color), ['Rojo', 'Azul']);
  assert.equal(r[0].n, 2);
  assert.deepEqual(r[0].coherencia, { media: 50, min: 40, max: 60, n: 2, pocosDatos: true });
  assert.deepEqual(r[0].rmssd, { media: 40, min: 30, max: 50, n: 2, pocosDatos: true });
  assert.equal(r[0].hex, '#ff1f1f');
  assert.equal(r[0].pocosDatos, true);
  const con = compararColores(sesiones, [], { fuente: 'entre', incluirAdaptativas: true });
  assert.equal(con[0].n, 3);
});

test('comparar: dentro usa segmentos medir de sesiones bloques; ambas une', () => {
  const sesiones = [ses({ id: 'b1', tipo: 'bloques' }), ses({ id: 'x', tipo: 'calibracion' }), cs('a', rojo, 40, 30)];
  const segs = [sg('b1', rojo, 60, 50), sg('b1', rojo, 80, 70, false), sg('x', rojo, 90, 90), sg('b1', azul, 10, 10)];
  const d = compararColores(sesiones, segs, { fuente: 'dentro' });
  assert.equal(d.find((x) => x.color === 'Rojo').n, 1);
  assert.equal(d.find((x) => x.color === 'Rojo').coherencia.media, 60);
  const a = compararColores(sesiones, segs, { fuente: 'ambas' });
  const r = a.find((x) => x.color === 'Rojo');
  assert.equal(r.n, 2);
  assert.equal(r.coherencia.media, 50);
  assert.equal(a.length, 2);
});

test('comparar: color sin valores válidos → nulls; orden con personalizados', () => {
  const custom = { nombre: 'Mío', hex: '#123456' };
  const sesiones = [cs('a', custom, null, null), cs('b', azul, 50, 20), cs('c', rojo, 10, null)];
  const r = compararColores(sesiones, [], { fuente: 'entre' });
  assert.deepEqual(r.map((x) => x.color), ['Rojo', 'Azul', 'Mío']);
  assert.deepEqual(r[2].coherencia, { media: null, min: null, max: null, n: 0, pocosDatos: true });
  assert.deepEqual(r[2].rmssd, { media: null, min: null, max: null, n: 0, pocosDatos: true });
  assert.equal(r[2].n, 1);
  assert.deepEqual(r[0].rmssd, { media: null, min: null, max: null, n: 0, pocosDatos: true });
  assert.equal(r[0].coherencia.media, 10);
});

test('comparar: pocosDatos por métrica según valores válidos', () => {
  const sesiones = [1, 2, 3, 4, 5].map((i) => cs('s' + i, rojo, 50 + i, i <= 2 ? 30 + i : null));
  const [r] = compararColores(sesiones, [], { fuente: 'entre' });
  assert.equal(r.n, 5);
  assert.equal(r.coherencia.n, 5);
  assert.equal(r.coherencia.pocosDatos, false);
  assert.equal(r.rmssd.n, 2);
  assert.equal(r.rmssd.pocosDatos, true);
  assert.equal(r.pocosDatos, true);
});

test('comparar: segmento dentro con métricas null', () => {
  const sesiones = [ses({ id: 'b1', tipo: 'bloques' })];
  const segs = [sg('b1', rojo, null, null), sg('b1', rojo, 60, 40)];
  const [r] = compararColores(sesiones, segs, { fuente: 'dentro' });
  assert.equal(r.n, 2);
  assert.equal(r.coherencia.n, 1);
  assert.equal(r.coherencia.media, 60);
  assert.equal(r.rmssd.n, 1);
});

test('comparar: hex en mayúsculas y minúsculas se agrupa', () => {
  const sesiones = [cs('a', { nombre: 'Rojo', hex: '#FF1F1F' }, 40, 30), cs('b', rojo, 60, 50)];
  const r = compararColores(sesiones, [], { fuente: 'entre' });
  assert.equal(r.length, 1);
  assert.equal(r[0].n, 2);
});

test('comparar: un bloque con menos de 60 latidos no cuenta', () => {
  const sesiones = [ses({ id: 'b1', tipo: 'bloques' })];
  const segs = [sg('b1', rojo, 50, 30, true, 59), sg('b1', rojo, 70, 40, true, 60)];
  const [r] = compararColores(sesiones, segs, { fuente: 'dentro' });
  assert.equal(r.n, 1);
  assert.equal(r.coherencia.media, 70);
  assert.deepEqual(compararColores(sesiones, [segs[0]], { fuente: 'dentro' }), []);
});

test('comparar: ritmos usados por color, sin repetir y ordenados', () => {
  const sesiones = [ses({ id: 'b1', tipo: 'bloques' }), cs('a', rojo, 40, 30, { ritmo: 6 }), cs('c', rojo, 45, 30, { ritmo: 6 }),
    cs('d', azul, 40, 30, { ritmo: 6 })];
  const segs = [sg('b1', rojo, 60, 50, true, 100, 5.5)];
  const a = compararColores(sesiones, segs, { fuente: 'ambas' });
  assert.deepEqual(a.find((x) => x.color === 'Rojo').ritmos, [5.5, 6]);
  assert.deepEqual(a.find((x) => x.color === 'Azul').ritmos, [6]);
  assert.deepEqual(compararColores(sesiones, segs, { fuente: 'entre' })[0].ritmos, [6]);
});

test('resumenSesion: «tiempo en alta» usa el umbral del nivel de reto de la sesión (70 si no tiene)', () => {
  const coh = [50, 60, 75, 85, 90];
  assert.equal(resumenSesion({ coherenciasPorSegundo: coh }).pctAlta, 60);
  assert.equal(resumenSesion({ coherenciasPorSegundo: coh, nivelReto: 'facil' }).pctAlta, 60);
  assert.equal(resumenSesion({ coherenciasPorSegundo: coh, nivelReto: 'medio' }).pctAlta, 40);
  assert.equal(resumenSesion({ coherenciasPorSegundo: coh, nivelReto: 'dificil' }).pctAlta, 20);
  assert.equal(resumenSesion({ coherenciasPorSegundo: coh, nivelReto: 'muy-facil' }).pctAlta, 80);
});
