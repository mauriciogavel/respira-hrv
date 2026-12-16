import test from 'node:test';
import assert from 'node:assert/strict';
import { crearSesion, ultimaLineaBase, filaSegmento, filaLatido, columnasSegmentos, columnasLatidos,
  reconstruirPlan, reconciliarSesion, reconciliarAbandonadas, decidirCalibracion } from '../js/sesion.js';
import { crearDatosMemoria, datosDeSesion } from '../js/datos-memoria.js';
import { crearFiltro, rmssd, nivelCoherencia } from '../js/calc.js';
import { faseGuia, planSesion } from '../js/guia.js';
import { cicloEn } from '../js/medidas.js';
import { ESPECTRO, GRIS } from '../js/colores.js';

const ROJO = ESPECTRO[1];
const AZUL = ESPECTRO[7];
const VERDE = ESPECTRO[5];

// --- dobles de prueba -------------------------------------------------------

function datosFalsos(historialRitmo = []) {
  const d = { sesiones: new Map(), guardadasSesion: [], latidos: [], lotes: [], segmentos: [], historialRitmo: [...historialRitmo] };
  return {
    d,
    async guardarSesion(s) { const c = structuredClone(s); d.guardadasSesion.push(c); d.sesiones.set(s.id, c); },
    async agregarLatidos(sesionId, lista) {
      d.lotes.push(lista.length);
      d.latidos.push(...lista.map((l) => ({ ...l, sesionId })));
    },
    async guardarSegmentos(lista) { d.segmentos.push(...structuredClone(lista)); },
    async miRitmo() {
      const h = d.historialRitmo;
      return { actual: h.length ? h[h.length - 1] : null, anterior: h.length > 1 ? h[h.length - 2] : null };
    },
    async guardarMiRitmo(persona, ritmo, fecha) { d.historialRitmo.push({ ritmo, fecha }); },
    async listarTodas() { return [...d.sesiones.values()].map((x) => structuredClone(x)); },
    async latidosDe(id) { return d.latidos.filter((l) => l.sesionId === id); },
    async segmentosDe(id) { return d.segmentos.filter((g) => g.sesionId === id); },
  };
}

function reloj(inicio = 1_700_000_000_000) {
  const r = { ms: inicio };
  r.ahora = () => r.ms;
  r.pasar = (s) => { r.ms += s * 1000; };
  return r;
}

const rngFijo = () => 0.3;

function nueva(opts = {}) {
  const r = opts.reloj || reloj();
  const datos = opts.datos || datosFalsos();
  const s = crearSesion({ tipo: 'color', minutos: 5, color: ROJO, ritmo: 6, perfilId: 'p-Mauro', persona: 'Mauro', datos, ahora: r.ahora, rng: rngFijo, ...opts.config });
  return { s, r, datos };
}

/** Un latido: pasa el reloj de pared, entrega el R-R y llama a tic(). */
function latir({ s, r }, rr, pulso = Math.round(60000 / rr)) {
  r.pasar(rr / 1000);
  s.recibir(pulso, [rr]);
  s.tic();
}

/** Latidos que siguen la guía (como el modo demo, sin ruido). */
function latirSegunGuia(ctx, segundos, amp = () => 120) {
  const fin = ctx.s.tiempo() + segundos;
  while (ctx.s.tiempo() < fin && !ctx.s.terminada) {
    const g = ctx.s.guia();
    const rr = g ? 950 - amp(g.ritmo) * g.apertura : 950 + 8 * Math.sin(ctx.s.tiempo());
    latir(ctx, Math.round(rr));
  }
}

// --- reloj de latidos -------------------------------------------------------

test('reloj: empieza con el primer latido y t es la suma de los R-R', () => {
  const ctx = nueva();
  ctx.r.pasar(5); // tiempo antes del primer latido: no cuenta
  assert.equal(ctx.s.tiempo(), 0);
  latir(ctx, 1000);
  assert.equal(ctx.s.tiempo(), 0);
  latir(ctx, 900);
  latir(ctx, 950);
  const t = ctx.s.latidos.map((l) => l.t);
  assert.deepEqual(t.map((x) => +x.toFixed(3)), [1, 1.9, 2.85]);
});

test('reloj: t estrictamente creciente en los aceptados; R-R > 3000 no avanza el reloj', () => {
  const ctx = nueva();
  latir(ctx, 900);
  ctx.r.pasar(0.5);
  ctx.s.recibir(70, [880, 3500, 870]); // 3500: fuera de rango, no suma
  const [a, b, c, d] = ctx.s.latidos;
  assert.ok(b.t > a.t);
  assert.equal(c.t, b.t);
  assert.equal(c.aceptado, false);
  assert.ok(d.t > c.t);
  const acept = ctx.s.latidos.filter((l) => l.aceptado).map((l) => l.t);
  for (let i = 1; i < acept.length; i++) assert.ok(acept[i] > acept[i - 1]);
});

test('reloj: tras un hueco de más de 3 s salta a la hora de pared y anota el hueco', () => {
  const ctx = nueva();
  for (let i = 0; i < 5; i++) latir(ctx, 1000); // reloj de latidos = 5 s, pared = 4 s
  ctx.r.pasar(20); // banda desconectada
  latir(ctx, 1000);
  const ult = ctx.s.latidos.at(-1);
  const pared = ctx.s.tiempo();
  assert.ok(Math.abs(ult.t - (pared + 1)) < 1e-9, `t ${ult.t} pared ${pared}`);
  assert.equal(ctx.s.sesion.huecos.length, 1);
  assert.ok(Math.abs(ctx.s.sesion.huecos[0].desde - 5) < 1e-9);
  assert.ok(Math.abs(ctx.s.sesion.huecos[0].hasta - pared) < 1e-9);
  const ts = ctx.s.latidos.map((l) => l.t);
  for (let i = 1; i < ts.length; i++) assert.ok(ts[i] > ts[i - 1]);
});

test('reloj: un atraso de 3 s o menos no salta', () => {
  const ctx = nueva();
  latir(ctx, 1000);
  ctx.r.pasar(2.5);
  latir(ctx, 1000);
  assert.equal(ctx.s.sesion.huecos.length, 0);
  assert.ok(Math.abs(ctx.s.latidos.at(-1).t - 2) < 1e-9);
});

test('latidos: filtro de artefactos y campos guardados', () => {
  const ctx = nueva();
  const rrs = [900, 920, 1300, 910, 150, 905];
  for (const rr of rrs) latir(ctx, rr, 66);
  const f = crearFiltro();
  assert.deepEqual(ctx.s.latidos.map((l) => l.aceptado), rrs.map((rr) => f(rr)));
  const l = ctx.s.latidos[0];
  assert.deepEqual(Object.keys(l).sort(), ['aceptado', 'color', 'fase', 'llegada', 'pulso', 'ritmo', 'rr', 'sesionId', 't']);
  assert.equal(l.sesionId, ctx.s.sesion.id);
  assert.equal(l.color, ROJO.hex);
  assert.equal(l.ritmo, 6);
  assert.equal(l.pulso, 66);
  assert.ok(['Inhala', 'Exhala'].includes(l.fase));
});

test('demo: iniciar() arranca el reloj sin latidos', () => {
  const ctx = nueva();
  ctx.s.iniciar();
  ctx.r.pasar(2.5);
  assert.equal(ctx.s.tiempo(), 2.5);
  ctx.s.tic();
  const g = ctx.s.guia();
  assert.equal(g.fase, 'Inhala');
  assert.ok(g.apertura > 0 && g.apertura < 1);
});

// --- métricas por segundo ---------------------------------------------------

test('cada segundo: RMSSD de 60 s y coherencia; una sola vez por segundo', () => {
  const ctx = nueva();
  latirSegunGuia(ctx, 75);
  const e = ctx.s.estado();
  const ultimoT = ctx.s.latidos.at(-1).t;
  const r60 = ctx.s.latidos.filter((l) => l.aceptado && l.t >= ultimoT - 60).map((l) => l.rr);
  assert.ok(e.rmssd !== null && Math.abs(e.rmssd - rmssd(r60)) < 3, `${e.rmssd} vs ${rmssd(r60)}`);
  assert.ok(e.coherencia > 70, `coherencia ${e.coherencia}`);
  assert.equal(e.nivel, 'alta');
  const n = ctx.s.sesion.coherenciasPorSegundo.length;
  // la coherencia aparece desde ~45 s: como mucho un valor por segundo
  assert.ok(n >= 20 && n <= 32, `n ${n}`);
  for (let i = 0; i < 20; i++) ctx.s.tic(); // muchos tic en el mismo segundo
  assert.equal(ctx.s.sesion.coherenciasPorSegundo.length, n);
});

test('cada segundo: sin latidos frescos (banda caída) no inventa métricas', () => {
  const ctx = nueva();
  latirSegunGuia(ctx, 70);
  const n = ctx.s.sesion.coherenciasPorSegundo.length;
  for (let i = 0; i < 10; i++) { ctx.r.pasar(1); ctx.s.tic(); }
  assert.equal(ctx.s.estado().coherencia, null);
  assert.ok(ctx.s.sesion.coherenciasPorSegundo.length <= n + 3);
});

// --- segmentos y guía -------------------------------------------------------

test('bloques: pausa gris con guía al ritmo de la sesión y cuenta de bloques', () => {
  const ctx = nueva({ config: { tipo: 'bloques', colores: [ROJO, AZUL, VERDE], ritmo: 5.5, versionPlan: 1 } });
  const { plan } = ctx.s;
  assert.equal(plan.length, 5);
  ctx.s.iniciar();
  ctx.r.pasar(10); ctx.s.tic();
  let e = ctx.s.estado();
  assert.equal(e.segmento.color.hex, plan[0].color.hex);
  assert.deepEqual(e.bloque, { actual: 1, total: 3, faltan: 2 });
  ctx.r.pasar(180); ctx.s.tic(); // t = 190: pausa
  e = ctx.s.estado();
  assert.equal(e.segmento.color.hex, GRIS.hex);
  assert.equal(e.segmento.etiqueta, 'Pausa');
  assert.equal(e.enPausa, true);
  assert.deepEqual(e.bloque, { actual: 1, total: 3, faltan: 2 });
  assert.equal(ctx.s.guia().ritmo, 5.5);
  ctx.r.pasar(60); ctx.s.tic(); // t = 250: bloque 2
  e = ctx.s.estado();
  assert.equal(e.segmento.color.hex, plan[2].color.hex);
  assert.deepEqual(e.bloque, { actual: 2, total: 3, faltan: 1 });
  assert.deepEqual(ctx.s.sesion.colores.map((c) => c.hex), [plan[0], plan[2], plan[4]].map((p) => p.color.hex));
});

test('calibración: sin guía en las pausas libres y la guía reinicia en Inhala', () => {
  const ctx = nueva({ config: { tipo: 'calibracion' } });
  ctx.s.iniciar();
  ctx.r.pasar(125); ctx.s.tic();
  assert.equal(ctx.s.guia(), null);
  assert.equal(ctx.s.estado().ritmo, null);
  ctx.r.pasar(26); ctx.s.tic(); // t = 151: ritmo 6 desde 150
  const g = ctx.s.guia();
  assert.equal(g.ritmo, 6);
  assert.equal(g.fase, 'Inhala');
  assert.ok(g.apertura < 0.3);
});

test('línea base: sin guía; los latidos se anotan como libre', () => {
  const ctx = nueva({ config: { tipo: 'linea-base', minutos: 5 } });
  latir(ctx, 900); latir(ctx, 900);
  assert.equal(ctx.s.guia(), null);
  assert.equal(ctx.s.latidos[1].fase, 'libre');
  assert.equal(ctx.s.latidos[1].ritmo, null);
  assert.equal(ctx.s.latidos[1].color, ESPECTRO[0].hex);
  assert.equal(ctx.s.duracion, 300);
});

test('adaptativo: se evalúa una vez por segundo y el ritmo nuevo entra al final de la exhalación', () => {
  const llamadas = [];
  const fabricaAdaptativo = (inicial) => ({
    evaluar(t, pct) { llamadas.push([t, pct]); return t >= 3 ? inicial + 0.25 : inicial; },
    get ritmo() { return 0; },
  });
  const ctx = nueva({ config: { adaptativo: true, fabricaAdaptativo } });
  ctx.s.iniciar();
  const muestras = [];
  for (let i = 0; i < 150; i++) { // 15 s en pasos de 0,1 s
    ctx.r.pasar(0.1); ctx.s.tic();
    muestras.push({ t: ctx.s.tiempo(), g: ctx.s.guia() });
  }
  assert.deepEqual(llamadas.map((x) => x[0]), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  assert.ok(llamadas.every(([, pct]) => pct === null));
  // 6 /min = ciclo de 10 s: el cambio espera a t = 10
  for (const { t, g } of muestras) {
    if (t < 9.95) assert.equal(g.ritmo, 6, `t ${t}`);
    if (t > 10.05) assert.equal(g.ritmo, 6.25, `t ${t}`);
  }
  assert.equal(ctx.s.sesion.cambiosRitmo.length, 1);
  assert.ok(Math.abs(ctx.s.sesion.cambiosRitmo[0].t - 10) < 1e-6);
  assert.equal(ctx.s.sesion.cambiosRitmo[0].ritmo, 6.25);
  // la apertura no salta: al cruzar el cambio el círculo está casi cerrado
  const cerca = muestras.filter(({ t }) => t > 9.85 && t < 10.15).map(({ g }) => g.apertura);
  for (const a of cerca) assert.ok(a < 0.02, `apertura ${a}`);
});

test('adaptativo apagado: no se llama al evaluador', () => {
  let n = 0;
  const fabricaAdaptativo = () => ({ evaluar() { n++; return 6; } });
  const ctx = nueva({ config: { adaptativo: false, fabricaAdaptativo } });
  ctx.s.iniciar();
  for (let i = 0; i < 30; i++) { ctx.r.pasar(1); ctx.s.tic(); }
  assert.equal(n, 0);
});

// --- guardado ---------------------------------------------------------------

test('guardado: cada 10 s se guardan los latidos nuevos; la sesión queda registrada antes', async () => {
  const ctx = nueva();
  latirSegunGuia(ctx, 9.5);
  await ctx.s.guardando();
  assert.equal(ctx.datos.d.lotes.length, 0);
  latirSegunGuia(ctx, 1.5); // cruza los 10 s
  await ctx.s.guardando();
  assert.equal(ctx.datos.d.lotes.length, 1);
  assert.equal(ctx.datos.d.guardadasSesion.length, 1);
  assert.equal(ctx.datos.d.guardadasSesion[0].enCurso, true);
  assert.equal(ctx.datos.d.guardadasSesion[0].parcial, true);
  latirSegunGuia(ctx, 50);
  await ctx.s.guardando();
  assert.equal(ctx.datos.d.lotes.length, 6);
  // en cada guardado se vuelve a escribir la sesión con lo que va: minutos y coherencias
  const fotos = ctx.datos.d.guardadasSesion;
  assert.equal(fotos.length, 6);
  assert.ok(fotos.every((f) => f.enCurso === true && f.parcial === true));
  assert.ok(fotos[5].minutos > fotos[0].minutos);
  assert.ok(Math.abs(fotos[5].minutos - 1) < 0.05, `minutos ${fotos[5].minutos}`);
  assert.ok(fotos[5].coherenciasPorSegundo.length > 0);
  assert.equal(fotos[0].coherenciasPorSegundo.length, 0);
  // sin duplicados y en orden
  const guardados = ctx.datos.d.latidos.map((l) => l.t);
  assert.deepEqual(guardados, ctx.s.latidos.slice(0, guardados.length).map((l) => l.t));
});

test('fin parcial: Terminar guarda todo, solo los segmentos completos y parcial = true', async () => {
  const ctx = nueva({ config: { tipo: 'bloques', colores: [ROJO, AZUL], ritmo: 6, versionPlan: 1 } });
  latirSegunGuia(ctx, 200); // bloque 1 completo (0–180) y parte de la pausa
  const r = await ctx.s.terminar();
  assert.equal(r.guardada, true);
  assert.equal(r.sesion.parcial, true);
  assert.equal(ctx.s.terminada, true);
  const { d } = ctx.datos;
  assert.equal(d.latidos.length, ctx.s.latidos.length);
  assert.equal(d.segmentos.length, 1);
  assert.equal(d.segmentos[0].sesionId, r.sesion.id);
  assert.equal(d.segmentos[0].fin_s, 180);
  assert.ok(d.segmentos[0].metricas.coherencia > 60);
  assert.ok(d.segmentos[0].metricas.n > 100);
  const final = d.sesiones.get(r.sesion.id);
  assert.equal(final.parcial, true);
  assert.equal(final.enCurso, undefined);
  assert.equal(final.resumen.parcial, true);
  assert.ok(final.resumen.pulsoMedio > 50);
  assert.ok(final.minutos > 3.2 && final.minutos < 3.5);
  // después de terminar no entra nada más
  const n = ctx.s.latidos.length;
  latir(ctx, 900);
  assert.equal(ctx.s.latidos.length, n);
  assert.equal(await ctx.s.terminar(), r); // idempotente
});

test('fin natural: al acabar el plan termina sola, no parcial, con todos los segmentos', async () => {
  const ctx = nueva({ config: { tipo: 'bloques', colores: [ROJO, AZUL], ritmo: 6, versionPlan: 1 } });
  latirSegunGuia(ctx, 500);
  assert.equal(ctx.s.terminada, true);
  const r = await ctx.s.fin;
  assert.equal(r.sesion.parcial, false);
  assert.equal(r.sesion.minutos, 7);
  assert.equal(ctx.datos.d.segmentos.length, 2);
  assert.ok(ctx.datos.d.segmentos.every((g) => g.medir && g.metricas.coherencia > 60));
  assert.ok(r.sesion.coherenciasPorSegundo.length > 300);
  assert.ok(r.sesion.resumen.coherenciaMedia > 60);
});

test('fin sin latidos: no se guarda nada', async () => {
  const ctx = nueva();
  ctx.s.iniciar();
  ctx.r.pasar(30); ctx.s.tic();
  const r = await ctx.s.terminar();
  assert.equal(r.guardada, false);
  assert.equal(ctx.datos.d.guardadasSesion.length, 0);
});

// --- calibración ------------------------------------------------------------

const AMP = { 6.5: 60, 6: 80, 5.5: 150, 5: 80, 4.5: 60 };

test('calibración completa: elige el ritmo, lo guarda y compara con la anterior', async () => {
  const datos = datosFalsos([{ ritmo: 5.5, fecha: '2026-11-20T10:00:00.000Z' }]);
  const ctx = nueva({ datos, config: { tipo: 'calibracion' } });
  assert.equal(ctx.s.duracion, 720);
  latirSegunGuia(ctx, 730, (r) => AMP[r]);
  const r = await ctx.s.fin;
  assert.equal(r.sesion.parcial, false);
  assert.equal(r.segmentos.length, 5);
  const c = r.calibracion;
  assert.deepEqual(c.resultados.map((x) => x.ritmo), [6.5, 6, 5.5, 5, 4.5]);
  assert.ok(c.resultados.every((x) => x.coherencia > 50));
  assert.equal(c.elegido, 5.5);
  assert.equal(c.guardado, true);
  assert.equal(datos.d.historialRitmo.at(-1).ritmo, 5.5);
  assert.equal(c.anterior.ritmo, 5.5);
  assert.equal(c.coincide, true);
  assert.deepEqual(datos.d.sesiones.get(r.sesion.id).calibracion, c);
});

test('calibración: no coincide si la anterior difiere más de 0,25; parcial no guarda mi ritmo', async () => {
  const datos = datosFalsos([{ ritmo: 6, fecha: 'x' }]);
  const ctx = nueva({ datos, config: { tipo: 'calibracion' } });
  latirSegunGuia(ctx, 730, (r) => AMP[r]);
  const c = (await ctx.s.fin).calibracion;
  assert.equal(c.elegido, 5.5);
  assert.equal(c.coincide, false);

  const datos2 = datosFalsos();
  const ctx2 = nueva({ datos: datos2, config: { tipo: 'calibracion' } });
  latirSegunGuia(ctx2, 300, (r) => AMP[r]); // dos ritmos completos
  const r2 = await ctx2.s.terminar();
  assert.equal(r2.segmentos.length, 2);
  assert.equal(r2.calibracion.guardado, false);
  assert.equal(r2.calibracion.elegido, null);
  assert.equal(datos2.d.historialRitmo.length, 0);
});

// --- ayudas -----------------------------------------------------------------

test('ultimaLineaBase: la más reciente completa, sin contar la actual', () => {
  const s = (id, fecha, tipo, o = {}) => ({ id, fecha, tipo, parcial: false, resumen: { rmssd: 1 }, ...o });
  const lista = [
    s('a', '2026-11-30T10:00:00Z', 'color'),
    s('b', '2026-11-29T10:00:00Z', 'linea-base', { parcial: true }),
    s('c', '2026-11-28T10:00:00Z', 'linea-base'),
    s('d', '2026-11-27T10:00:00Z', 'linea-base'),
  ];
  assert.equal(ultimaLineaBase(lista).id, 'c');
  assert.equal(ultimaLineaBase(lista, 'c').id, 'd');
  assert.equal(ultimaLineaBase([lista[0]]), null);
});

test('filas de exportación de segmentos y latidos', () => {
  const ses = { id: 's1', fecha: '2026-11-30T10:00:00Z', perfilId: 'p-Mauro', persona: 'Mauro', tipo: 'bloques' };
  const g = { sesionId: 's1', inicio_s: 0, fin_s: 180, ritmo: 6, color: ROJO, etiqueta: 'Rojo', medir: true,
    metricas: { pulso: 70.44, rmssd: 30.06, coherencia: 55.5, amplitud: 8.123, n: 150 } };
  const f = filaSegmento(g, ses);
  assert.deepEqual(Object.keys(f), columnasSegmentos);
  assert.equal(f.color, 'Rojo');
  assert.equal(f.hex, ROJO.hex);
  assert.equal(f.rmssd_ms, 30.1);
  assert.equal(f.coherencia, 56);
  assert.equal(f.medir, 1);
  const l = filaLatido({ sesionId: 's1', t: 12.34567, rr: 900.39, aceptado: false, pulso: 66, fase: 'Exhala', color: '#ff1f1f', ritmo: null }, ses);
  assert.deepEqual(Object.keys(l), columnasLatidos);
  assert.equal(l.t_s, 12.346);
  assert.equal(l.rr_ms, 900.4);
  assert.equal(l.aceptado, 0);
  assert.equal(l.ritmo, '');
});

// --- fix round 1 ------------------------------------------------------------

test('reloj: una notificación con varios R-R usa la suma de los R-R, no la hora de llegada', () => {
  const ctx = nueva();
  latir(ctx, 1000);                       // t = 1
  ctx.r.pasar(2.4);                       // llegan juntos dos latidos, 2,4 s después
  ctx.s.recibir(64, [930, 960]);
  const [, b, c] = ctx.s.latidos;
  assert.ok(Math.abs(b.t - 1.93) < 1e-9);
  assert.ok(Math.abs(c.t - 2.89) < 1e-9);
  assert.equal(ctx.s.sesion.huecos.length, 0);
});

test('guardado: recibir() guarda cada 10 s aunque no haya tic (fotogramas en pausa)', async () => {
  const ctx = nueva();
  for (let i = 0; i < 25; i++) { ctx.r.pasar(0.9); ctx.s.recibir(66, [900]); }
  await ctx.s.guardando();
  assert.equal(ctx.datos.d.lotes.length, 2);
  assert.ok(ctx.datos.d.latidos.length >= 20);
});

test('guardarAhora(): guarda latidos y la sesión al momento; después de terminar no escribe', async () => {
  const ctx = nueva();
  latirSegunGuia(ctx, 4);
  await ctx.s.guardarAhora();
  assert.equal(ctx.datos.d.latidos.length, ctx.s.latidos.length);
  assert.equal(ctx.datos.d.guardadasSesion.at(-1).enCurso, true);
  const r = await ctx.s.terminar();
  const n = ctx.datos.d.guardadasSesion.length;
  await ctx.s.guardarAhora();
  assert.equal(ctx.datos.d.guardadasSesion.length, n);
  assert.equal(ctx.datos.d.sesiones.get(r.sesion.id).enCurso, undefined);
});

test('reconstruirPlan: el mismo plan que tenía la sesión, con el orden sorteado de los bloques', () => {
  const casos = [
    { tipo: 'bloques', colores: [ROJO, AZUL, VERDE], ritmo: 5.5 },
    { tipo: 'calibracion' },
    { tipo: 'color', minutos: 15, color: AZUL, ritmo: 6.5 },
    { tipo: 'linea-base', minutos: 5 },
    { tipo: 'programa', programa: 'sueno', minutos: 30, ritmo: 5.5 },
  ];
  for (const config of casos) {
    const rngRaro = (() => { let k = 0; return () => [0.9, 0.1, 0.5][k++ % 3]; })();
    const s = crearSesion({ datos: datosFalsos(), perfilId: 'p-M', persona: 'M', rng: rngRaro, ...config });
    assert.deepEqual(reconstruirPlan(structuredClone(s.sesion)), s.plan, config.tipo);
  }
});

test('abandonada: al abrir la app se completa la sesión en curso con lo guardado', async () => {
  const datos = datosFalsos();
  const ctx = nueva({ datos, config: { tipo: 'bloques', colores: [ROJO, AZUL], ritmo: 6, versionPlan: 1 } });
  latirSegunGuia(ctx, 205);              // bloque 1 completo; luego se cierra la app sin terminar
  await ctx.s.guardando();
  const id = ctx.s.sesion.id;
  assert.equal(datos.d.sesiones.get(id).enCurso, true);
  assert.equal(datos.d.segmentos.length, 0);

  const n = await reconciliarAbandonadas(datos);
  assert.equal(n, 1);
  const s = datos.d.sesiones.get(id);
  assert.equal(s.enCurso, undefined);
  assert.equal(s.parcial, true);
  assert.equal(s.recuperada, true);
  const ultimoT = datos.d.latidos.at(-1).t;
  assert.equal(s.minutos, Math.round(ultimoT / 6) / 10);
  assert.ok(s.minutos > 3.2);
  assert.ok(s.resumen && s.resumen.parcial === true && s.resumen.pulsoMedio > 50);
  assert.equal(datos.d.segmentos.length, 1);
  assert.equal(datos.d.segmentos[0].fin_s, 180);
  assert.ok(datos.d.segmentos[0].metricas.coherencia > 60);

  assert.equal(await reconciliarAbandonadas(datos), 0); // ya no queda nada en curso
  assert.equal(datos.d.segmentos.length, 1);
});

test('reconciliarSesion: sin latidos queda parcial con resumen vacío', () => {
  const ctx = nueva();
  const r = reconciliarSesion({ ...structuredClone(ctx.s.sesion), parcial: true, enCurso: true }, [], []);
  assert.equal(r.sesion.enCurso, undefined);
  assert.equal(r.sesion.minutos, 0);
  assert.equal(r.sesion.resumen.pulsoMedio, null);
  assert.deepEqual(r.segmentos, []);
});

// --- revisión final -----------------------------------------------------------

test('fin natural tras congelarse la página: hueco final anotado y queda incompleta', async () => {
  const ctx = nueva(); // un color, 5 min
  latirSegunGuia(ctx, 100);
  const reloj = ctx.s.latidos.at(-1).t;
  ctx.r.pasar(400); ctx.s.tic(); // Android congeló la página; al volver ya pasó la hora de fin
  const r = await ctx.s.fin;
  assert.equal(r.sesion.parcial, true);
  assert.equal(r.sesion.faltaronDatos, true);
  assert.ok(r.sesion.cobertura > 0.3 && r.sesion.cobertura < 0.4, `cobertura ${r.sesion.cobertura}`);
  const h = r.sesion.huecos.at(-1);
  assert.ok(Math.abs(h.desde - reloj) < 1e-9);
  assert.equal(h.hasta, 300);
  assert.equal(r.sesion.resumen.parcial, true);
});

test('fin natural con datos completos: cobertura ≈ 1 y no es incompleta', async () => {
  const ctx = nueva();
  latirSegunGuia(ctx, 320);
  const r = await ctx.s.fin;
  assert.equal(r.sesion.parcial, false);
  assert.equal(r.sesion.faltaronDatos, undefined);
  assert.ok(r.sesion.cobertura > 0.95, `cobertura ${r.sesion.cobertura}`);
});

test('decidirCalibracion: válida solo con coherencia en 4 de los 5 ritmos y completa', () => {
  const res = (conDatos) => [6.5, 6, 5.5, 5, 4.5].map((ritmo, i) => ({ ritmo, coherencia: i < conDatos ? 40 + i * 10 : null, amplitud: 5 }));
  assert.deepEqual(decidirCalibracion(res(5), false), { valida: true, elegido: 4.5 });
  assert.deepEqual(decidirCalibracion(res(4), false), { valida: true, elegido: 5 });
  assert.deepEqual(decidirCalibracion(res(3), false), { valida: false, elegido: null });
  assert.deepEqual(decidirCalibracion(res(5), true), { valida: false, elegido: null });
  assert.deepEqual(decidirCalibracion(res(5).slice(0, 3), false), { valida: false, elegido: null });
});

test('demo: la sesión usa datos en memoria y nunca toca el almacén real', async () => {
  const llamadas = [];
  const real = new Proxy({}, { get: (_, k) => { llamadas.push(String(k)); return async () => {}; } });
  const memoria = crearDatosMemoria();
  const datos = datosDeSesion(true, real, memoria);
  assert.equal(datos, memoria);
  assert.equal(datosDeSesion(false, real, memoria), real);
  const ctx = nueva({ datos, config: { tipo: 'calibracion' } });
  latirSegunGuia(ctx, 730, (r) => AMP[r]);
  const r = await ctx.s.fin;
  assert.equal(r.calibracion.guardado, true);
  assert.deepEqual(llamadas, []);
  assert.equal((await memoria.miRitmo('p-Mauro')).actual.ritmo, 5.5);
  assert.equal((await memoria.listarSesiones('p-Mauro'))[0].id, r.sesion.id);
  assert.equal((await memoria.segmentosDe(r.sesion.id)).length, 5);
  assert.equal((await memoria.latidosDe(r.sesion.id)).length, ctx.s.latidos.length);
});

test('datos en memoria: misma interfaz que el almacén real', async () => {
  const m = crearDatosMemoria();
  await m.guardarSesion({ id: 'a', perfilId: 'p-Ana', persona: 'Ana', fecha: '2026-11-01T10:00:00Z' });
  await m.guardarSesion({ id: 'b', perfilId: 'p-Ana', persona: 'Ana', fecha: '2026-11-03T10:00:00Z' });
  await m.guardarSesion({ id: 'c', perfilId: 'p-Luis', persona: 'Luis', fecha: '2026-11-02T10:00:00Z' });
  assert.deepEqual((await m.listarSesiones('p-Ana')).map((s) => s.id), ['b', 'a']);
  assert.equal((await m.listarTodas()).length, 3);
  assert.deepEqual(await m.listarSesiones(''), []); // sin perfil: ninguna, nunca todas
  await assert.rejects(m.guardarSesion({ id: 'z', persona: 'Ana' }), /no tiene perfil/);
  await m.moverSesion('c', { id: 'p-Ana', nombre: 'Ana' });
  assert.deepEqual((await m.listarSesiones('p-Ana')).map((s) => s.id), ['b', 'c', 'a']);
  assert.equal((await m.listarSesiones('p-Ana'))[1].persona, 'Ana');
  await m.moverSesion('c', { id: 'p-Luis', nombre: 'Luis' });
  await m.agregarLatidos('a', [{ t: 1, rr: 900 }]);
  assert.deepEqual(await m.latidosDe('a'), [{ t: 1, rr: 900, sesionId: 'a' }]);
  await m.guardarMiRitmo('p-Ana', 6, 'f1');
  await m.guardarMiRitmo('p-Ana', 5.5, 'f2');
  assert.deepEqual(await m.miRitmo('p-Ana'), { actual: { ritmo: 5.5, fecha: 'f2' }, anterior: { ritmo: 6, fecha: 'f1' } });
  assert.deepEqual(await m.miRitmo('p-Luis'), { actual: null, anterior: null });
  assert.equal(await m.leerAjuste('x', 3), 3);
  await m.guardarAjuste('x', 4);
  assert.equal(await m.leerAjuste('x', 3), 4);
  const s = (await m.listarSesiones('p-Ana'))[0];
  s.persona = 'cambiada';
  assert.equal((await m.listarSesiones('p-Ana'))[0].persona, 'Ana'); // devuelve copias
  await m.borrarSesion('a');
  assert.deepEqual((await m.listarSesiones('p-Ana')).map((s) => s.id), ['b']);
  assert.deepEqual(await m.latidosDe('a'), []);
});

// --- medidas nuevas (versión 2) ---------------------------------------------------

test('datos nuevos: cada latido trae llegada; la sesión guarda la guía con ciclos crecientes', () => {
  const ctx = nueva();
  latirSegunGuia(ctx, 30);
  const { sesion, latidos } = ctx.s;
  assert.equal(sesion.versionMetricas, 2);
  assert.equal(sesion.versionPlan, 2);
  for (const l of latidos) {
    assert.ok(Number.isFinite(l.llegada), 'llegada');
    assert.equal(l.llegada, Math.round(l.llegada * 1000) / 1000);
  }
  // la llegada es la hora de pared de cada paquete
  assert.ok(Math.abs(latidos.at(-1).llegada - ctx.s.tiempo()) < 1e-3);
  const g = sesion.guia;
  assert.ok(g.length >= 28, `puntos ${g.length}`);
  assert.deepEqual(g[0], { t: 0, ciclos: 0, ritmo: 6 });
  for (let i = 1; i < g.length; i++) {
    assert.ok(g[i].t > g[i - 1].t);
    assert.ok(g[i].ciclos > g[i - 1].ciclos);
    assert.equal(g[i].ritmo, 6);
  }
  // 6 /min: un ciclo cada 10 s
  const u = g.at(-1);
  assert.ok(Math.abs(u.ciclos - u.t / 10) < 1e-6, `${u.ciclos} vs ${u.t / 10}`);
  // la serie de coherencia va en paralelo a coherenciasPorSegundo
  assert.equal(sesion.coherenciaSerie.length, sesion.coherenciasPorSegundo.length);
});

test('guía: un punto en cada cambio de ritmo del adaptativo', () => {
  const fabricaAdaptativo = (inicial) => ({ evaluar(t) { return t >= 3 ? inicial + 0.25 : inicial; } });
  const ctx = nueva({ config: { adaptativo: true, fabricaAdaptativo } });
  ctx.s.iniciar();
  for (let i = 0; i < 150; i++) { ctx.r.pasar(0.1); ctx.s.tic(); }
  const cambio = ctx.s.sesion.guia.find((p) => Math.abs(p.t - 10) < 1e-6);
  assert.ok(cambio, 'punto del cambio');
  assert.equal(cambio.ritmo, 6.25);
  assert.ok(Math.abs(cambio.ciclos - 1) < 1e-9);
});

test('marcarDistraccion: solo con la sesión en curso', async () => {
  const ctx = nueva();
  ctx.s.marcarDistraccion();
  assert.deepEqual(ctx.s.sesion.marcas, []);
  latirSegunGuia(ctx, 20);
  ctx.s.marcarDistraccion();
  assert.equal(ctx.s.sesion.marcas.length, 1);
  assert.equal(ctx.s.sesion.marcas[0].tipo, 'distraccion');
  assert.ok(Math.abs(ctx.s.sesion.marcas[0].t - ctx.s.tiempo()) < 1e-3);
  await ctx.s.terminar();
  ctx.s.marcarDistraccion();
  assert.equal(ctx.s.sesion.marcas.length, 1);
});

test('estado(): coherenciaAlta pasa de null a un número con oscilación pura a 6 /min', () => {
  const ctx = nueva();
  latirSegunGuia(ctx, 30);
  assert.equal(ctx.s.estado().coherenciaAlta, null);
  assert.equal(ctx.s.estado().observando, false);
  latirSegunGuia(ctx, 60);
  const a = ctx.s.estado().coherenciaAlta;
  assert.ok(typeof a === 'number' && a >= 40 && a <= 80, `coherenciaAlta ${a}`);
  latirSegunGuia(ctx, 20);
  assert.equal(ctx.s.estado().coherenciaAlta, a); // se fija la primera vez
});

test('bloques v2: Observa el color quieto antes de cada bloque', () => {
  const ctx = nueva({ config: { tipo: 'bloques', colores: [ROJO, AZUL], ritmo: 6 } });
  assert.equal(ctx.s.duracion, 450);
  const [obs] = ctx.s.plan.filter((g) => g.observar);
  ctx.s.iniciar();
  ctx.r.pasar(10); ctx.s.tic();
  assert.equal(ctx.s.guia(), null);           // Prepárate: sin guía, se respira libre
  assert.equal(ctx.s.estado().observando, false);
  ctx.r.pasar(15); ctx.s.tic();               // t = 25: Observa
  const e = ctx.s.estado();
  assert.equal(e.observando, true);
  assert.equal(e.segmento.color.hex, obs.color.hex);
  assert.equal(ctx.s.guia(), null);
  ctx.r.pasar(6); ctx.s.tic();                // t = 31: bloque, la guía arranca en Inhala
  const g = ctx.s.guia();
  assert.equal(g.fase, 'Inhala');
  assert.ok(g.apertura < 0.1);
  assert.ok(ctx.s.sesion.guia.some((p) => p.t === 30 && p.ciclos === 0));
});

/** Pulso plano a 60 lpm que frena 3 lpm durante 10 s cada vez que aparece un color. */
function latirConFrenada(ctx) {
  const apariciones = ctx.s.plan.filter((g) => g.observar).map((g) => g.inicio_s);
  while (!ctx.s.terminada) {
    const t = ctx.s.tiempo();
    const frena = apariciones.some((a) => t >= a && t < a + 10);
    latir(ctx, frena ? 60000 / 57 : 1000);
  }
}

test('bloques v2: la frenada al aparecer cada color queda como respuesta «frena»', async () => {
  const ctx = nueva({ config: { tipo: 'bloques', colores: [ROJO, AZUL], ritmo: 6 } });
  latirConFrenada(ctx);
  const r = await ctx.s.fin;
  assert.equal(r.segmentos.length, 2);
  for (const g of r.segmentos) {
    assert.ok(g.metricas.respuesta, 'respuesta');
    assert.equal(g.metricas.respuesta.tipo, 'frena');
    assert.ok(g.metricas.respuesta.frena < -2, `frena ${g.metricas.respuesta.frena}`);
    assert.equal(g.metricas.distraccionesMin, 0);
  }
});

test('fin: métricas nuevas por segmento, resumen con medidas, distracciones y reserva vagal', async () => {
  const datos = datosFalsos();
  datos.listarSesiones = async () => [{
    id: 'lb', perfilId: 'p-Mauro', persona: 'Mauro', tipo: 'linea-base', parcial: false,
    fecha: new Date(1_700_000_000_000 - 3600e3).toISOString(), resumen: { rmssd: 20 },
  }];
  const ctx = nueva({ datos });
  latirSegunGuia(ctx, 100);
  ctx.s.marcarDistraccion();
  latirSegunGuia(ctx, 220);
  const r = await ctx.s.fin;
  const [g] = r.segmentos;
  const mt = g.metricas;
  for (const k of ['tiempoCoherencia', 'frenado', 'entropia', 'dfaA1', 'desfase', 'respuesta', 'distraccionesMin', 'reservaVagal']) {
    assert.ok(k in mt, k);
  }
  assert.ok(mt.tiempoCoherencia >= 40 && mt.tiempoCoherencia <= 80, `tiempo ${mt.tiempoCoherencia}`);
  assert.ok(mt.desfase && mt.desfase.acople > 0.8, `desfase ${JSON.stringify(mt.desfase)}`);
  assert.equal(mt.respuesta, null);           // un color: no hay aparición
  assert.ok(Math.abs(mt.distraccionesMin - 1 / 5) < 1e-9);
  assert.ok(Math.abs(mt.reservaVagal - 100 * (mt.rmssd / 20 - 1)) < 1e-9);
  const res = r.sesion.resumen;
  assert.deepEqual(res.medidas, mt);
  assert.ok(Math.abs(res.reservaVagal - 100 * (res.rmssd / 20 - 1)) < 1e-9);
  assert.equal(res.distracciones.marcas, 1);
  assert.ok(Math.abs(res.distracciones.porMinuto - 1 / 5) < 1e-9);
  for (const v of Object.values(mt)) assert.ok(!Number.isNaN(v));
});

test('fin: sin listarSesiones ni línea base la reserva vagal es null', async () => {
  const ctx = nueva();
  latirSegunGuia(ctx, 320);
  const r = await ctx.s.fin;
  assert.equal(r.segmentos[0].metricas.reservaVagal, null);
  assert.equal(r.sesion.resumen.reservaVagal, null);
});

test('calibración: desfase por ritmo y resonanciaFase donde el desfase cruza cero', async () => {
  const ctx = nueva({ config: { tipo: 'calibracion' } });
  // el pico del pulso se adelanta 0,1 ciclo por cada 1 /min sobre 5,5
  while (!ctx.s.terminada) {
    const g = ctx.s.guia();
    let rr = 950 + 8 * Math.sin(ctx.s.tiempo());
    if (g) {
      const periodo = 60 / g.ritmo;
      const x = g.fase === 'Inhala' ? 0.5 - g.falta_s / periodo : 1 - g.falta_s / periodo;
      const d = 0.1 * (g.ritmo - 5.5);
      rr = 950 - 120 * faseGuia((x + d) * periodo, g.ritmo).apertura;
    }
    latir(ctx, Math.round(rr));
  }
  const r = await ctx.s.fin;
  const c = r.calibracion;
  assert.equal(c.resultados.length, 5);
  assert.ok(c.resultados.every((x) => x.desfase && Number.isFinite(x.desfase.grados)));
  assert.ok(c.resonanciaFase, 'resonanciaFase');
  assert.ok(c.resonanciaFase.ritmo >= 4 && c.resonanciaFase.ritmo <= 7.5, `ritmo ${c.resonanciaFase.ritmo}`);
});

// Review Focus 1: las sesiones de bloques guardadas antes no cambian.
function sesionBloquesVieja() {
  const lat = [];
  for (let t = 0, i = 0; t < 430; i++) {
    const rr = Math.round(950 - 120 * faseGuia(t, 6).apertura + 15 * Math.sin(i * 1.7));
    t += rr / 1000;
    lat.push({ sesionId: 'v', t, rr, aceptado: true, pulso: Math.round(60000 / rr) });
  }
  const ses = { id: 'v', perfilId: 'p-Mauro', persona: 'Mauro', fecha: '2026-11-30T10:00:00.000Z', tipo: 'bloques', color: null,
    colores: [AZUL, ROJO], ritmo: 6, adaptativo: false, minutosPlan: 7, minutos: 0, parcial: true, enCurso: true,
    coherenciasPorSegundo: [], huecos: [], cambiosRitmo: [], resumen: null };
  return { ses, lat };
}

test('Review Focus 1: reconstruirPlan de bloques sin versionPlan da el plan de hoy (420 s)', () => {
  const { ses } = sesionBloquesVieja();
  const p = reconstruirPlan(ses);
  assert.deepEqual(p, planSesion('bloques', { colores: [AZUL, ROJO], ritmo: 6, version: 1 }, () => 0.999999));
  assert.deepEqual(p.map((g) => [g.inicio_s, g.fin_s, g.medir, g.etiqueta]),
    [[0, 180, true, 'Azul'], [180, 240, false, 'Pausa'], [240, 420, true, 'Rojo']]);
  assert.ok(p.every((g) => !g.observar));
});

test('Review Focus 1: reconciliarSesion de una sesión vieja da las mismas métricas de antes', () => {
  const { ses, lat } = sesionBloquesVieja();
  const { sesion, segmentos } = reconciliarSesion(ses, lat, []);
  // valores obtenidos con el código anterior a las medidas nuevas
  const antes = [
    [0, 180, { pulso: 67.72218643187486, rmssd: 28.42471258806825, coherencia: 95.83951970276637, amplitud: 10.093851662253059, n: 169 }],
    [240, 420, { pulso: 67.74369123113573, rmssd: 28.299086970312192, coherencia: 95.87893801490651, amplitud: 9.647063177974628, n: 168 }],
  ];
  assert.equal(segmentos.length, 2);
  segmentos.forEach((g, i) => {
    const [ini, fin, m] = antes[i];
    assert.equal(g.inicio_s, ini);
    assert.equal(g.fin_s, fin);
    for (const k of Object.keys(m)) assert.equal(g.metricas[k], m[k], k);
    assert.equal(g.metricas.desfase, null);   // sin guía guardada
    assert.equal(g.metricas.respuesta, null); // sin aparición de color
  });
  assert.deepEqual(sesion.resumen, { pulsoMedio: 67.72783505154639, rmssd: 28.294459639317935,
    coherenciaMedia: null, pctAlta: null, descartados: 0, parcial: true });
});

// --- fix round 1 (medidas nuevas) -----------------------------------------------------

test('coherenciaAlta en vivo usa solo los latidos del segmento: coincide con tiempoCoherencia (bloque 2)', async () => {
  const ctx = nueva({ config: { tipo: 'bloques', colores: [ROJO, AZUL], ritmo: 6 } });
  const bloque2 = ctx.s.plan.filter((g) => g.medir)[1];
  let visto = null;
  while (!ctx.s.terminada) {
    latirSegunGuia(ctx, 1);
    const e = ctx.s.estado();
    if (e.segmento.inicio_s !== bloque2.inicio_s) continue;
    if (e.t < bloque2.inicio_s + 40) assert.equal(e.coherenciaAlta, null, `t ${e.t}`);
    if (e.coherenciaAlta !== null) visto = e.coherenciaAlta;
  }
  const r = await ctx.s.fin;
  const g = r.segmentos.find((x) => x.inicio_s === bloque2.inicio_s);
  const guardado = g.metricas.tiempoCoherencia;
  assert.ok(Number.isFinite(guardado), `tiempoCoherencia ${guardado}`);
  assert.ok(visto !== null, 'coherenciaAlta en el bloque 2');
  assert.ok(Math.abs(visto - guardado) <= 3, `en vivo ${visto} vs guardado ${guardado}`);
});

test('guía: al detenerse queda un punto de cierre; cicloEn coincide con la guía de la pantalla antes de cada Pausa', () => {
  const ctx = nueva({ config: { tipo: 'bloques', colores: [ROJO, AZUL, VERDE], ritmo: 6 } });
  // en el plan 2 la guía se detiene al terminar cada bloque (empieza la Pausa)
  const finesBloque = ctx.s.plan.filter((g) => g.medir).map((g) => g.fin_s).slice(0, -1);
  ctx.s.iniciar();
  const muestras = [];
  while (ctx.s.tiempo() < finesBloque.at(-1) + 5) {
    ctx.r.pasar(0.05); ctx.s.tic();
    const t = ctx.s.tiempo();
    const g = ctx.s.guia();
    if (g && finesBloque.some((o) => t >= o - 1 && t < o)) {
      const periodo = 60 / g.ritmo;
      const x = g.fase === 'Inhala' ? 0.5 - g.falta_s / periodo : 1 - g.falta_s / periodo;
      muestras.push({ t, x });
    }
  }
  assert.ok(muestras.length > 30, `muestras ${muestras.length}`);
  for (const { t, x } of muestras) {
    const c = cicloEn(ctx.s.sesion.guia, t);
    assert.ok(c !== null, `t ${t}`);
    const dif = Math.abs((((c % 1) - x) % 1 + 1.5) % 1 - 0.5);
    assert.ok(dif < 1e-6, `t ${t}: ciclo ${c} vs pantalla ${x}`);
  }
});

// --- Task 4: recalcular sesiones viejas y columnas nuevas ----------------------

import { recalcularMetricas, filasLatidosSesion, columnasLatidos as colLat4, columnasSegmentos as colSeg4 } from '../js/sesion.js';
import { resumenSesion, columnasHistorial as colHist4, filaHistorial as filaHist4 } from '../js/resumen.js';

function latidosViejos(n, desde = 0) {
  const out = [];
  let t = desde;
  for (let i = 0; i < n; i++) {
    const rr = 850 + 60 * Math.sin((2 * Math.PI * t) / 10);
    t += rr / 1000;
    out.push({ t, rr, aceptado: true, pulso: 60000 / rr });
  }
  return out;
}

async function almacenViejo() {
  const datos = crearDatosMemoria();
  const lat1 = latidosViejos(380);
  const t1 = lat1.at(-1).t;
  const s1 = { id: 'lb', perfilId: 'p-M', persona: 'M', fecha: '2026-11-30T08:00:00', tipo: 'linea-base', minutos: 5, minutosPlan: 5, ritmo: 6,
    parcial: false, coherenciasPorSegundo: [60, 70, 80], duracion_s: 300 };
  s1.resumen = resumenSesion(s1, lat1, []);
  const lat2 = latidosViejos(300);
  const s2 = { id: 'bl', perfilId: 'p-M', persona: 'M', fecha: '2026-11-30T09:00:00', tipo: 'bloques', colores: [ROJO, AZUL], ritmo: 6,
    parcial: false, coherenciasPorSegundo: [50, 60], duracion_s: 600 };
  s2.resumen = resumenSesion(s2, lat2, []);
  const en = { id: 'ec', perfilId: 'p-M', persona: 'M', fecha: '2026-11-30T10:00:00', tipo: 'linea-base', enCurso: true, minutosPlan: 5 };
  for (const s of [s1, s2, en]) await datos.guardarSesion(s);
  await datos.agregarLatidos('lb', lat1);
  await datos.agregarLatidos('bl', lat2);
  await datos.guardarSegmentos(planSesion('linea-base', { minutos: 5 }).map((g) => ({ sesionId: 'lb', ...g, metricas: { pulso: 1 } })));
  void t1;
  return { datos, s1, s2 };
}

test('recalcularMetricas: sesiones viejas pasan a versión 2 sin cambiar lo de antes y sin romper', async () => {
  const { datos, s1, s2 } = await almacenViejo();
  assert.equal(await recalcularMetricas(datos), 2);
  const todas = new Map((await datos.listarTodas()).map((s) => [s.id, s]));
  for (const v of [s1, s2]) {
    const n = todas.get(v.id);
    assert.equal(n.versionMetricas, 2);
    for (const k of ['pulsoMedio', 'rmssd', 'coherenciaMedia']) assert.equal(n.resumen[k], v.resumen[k]);
    assert.ok('medidas' in n.resumen && 'reservaVagal' in n.resumen);
  }
  assert.equal(todas.get('ec').versionMetricas, undefined);
  const segs = await datos.segmentosDe('lb');
  assert.equal(segs.length, 1); // reemplazó, no duplicó
  const m = segs[0].metricas;
  assert.ok('tiempoCoherencia' in m && 'frenado' in m);
  assert.equal(m.desfase, null);
  assert.equal(m.respuesta, null);
  assert.ok(m.pulso > 60);
  assert.equal(await recalcularMetricas(datos), 0);
});

test('recalcularMetricas: una sesión mala no detiene a las demás', async () => {
  const { datos } = await almacenViejo();
  const orig = datos.latidosDe;
  datos.latidosDe = async (id) => { if (id === 'lb') throw new Error('roto'); return orig(id); };
  const silencio = console.error; console.error = () => {};
  try { assert.equal(await recalcularMetricas(datos), 1); } finally { console.error = silencio; }
});

test('columnas nuevas van al final y las viejas conservan el orden', () => {
  assert.deepEqual(colHist4.slice(0, 13), ['fecha', 'modo', 'minutos', 'ritmo_guia', 'pulso_medio', 'rmssd_ms',
    'coherencia_media', 'descartados', 'archivo', 'persona', 'color', 'adaptativo', 'parcial']);
  assert.deepEqual(colHist4.slice(13), ['tiempo_coherencia_s', 'amplitud', 'desfase_grados', 'acople', 'frenado_pct',
    'entropia', 'dfa_a1', 'reserva_vagal_pct', 'distracciones', 'reto', 'reactividad_lpm', 'reflejo_lpm',
    'medio_camino_s', 'vuelta_s', 'rebote_pct', 'interocepcion_pct', 'programa', 'luz_y_sonido', 'estres', 'energia', 'recuperacion']);
  assert.deepEqual(colSeg4.slice(0, 16), ['sesion_id', 'fecha', 'persona', 'tipo_sesion', 'etiqueta', 'color', 'hex',
    'ritmo', 'inicio_s', 'fin_s', 'medir', 'pulso_medio', 'rmssd_ms', 'coherencia', 'amplitud', 'latidos']);
  assert.deepEqual(colSeg4.slice(16), ['tiempo_coherencia_s', 'desfase_grados', 'desfase_s', 'acople', 'frenado_pct',
    'entropia', 'dfa_a1', 'respuesta_color', 'respuesta_frena_lpm', 'respuesta_acelera_lpm', 'distracciones_min',
    'reserva_vagal_pct']);
  assert.deepEqual(colLat4.slice(0, 8), ['sesion_id', 't_s', 'rr_ms', 'aceptado', 'pulso', 'fase', 'color', 'ritmo']);
  assert.deepEqual(colLat4.slice(8), ['llegada_s', 't_real_s', 'ciclo']);
  const f = filaHist4({ fecha: '2026-11-30T08:00:00', tipo: 'linea-base' }, { pulsoMedio: 70 });
  assert.equal(f.tiempo_coherencia_s, '');
});

test('filaSegmento: columnas nuevas desde las métricas', () => {
  const f = filaSegmento({ sesionId: 'x', inicio_s: 0, fin_s: 60, medir: true, metricas: {
    tiempoCoherencia: 42.34, desfase: { grados: 12.6, segundos: 0.56, acople: 0.876 }, frenado: 51.4,
    entropia: 1.23456, dfaA1: 0.9876, respuesta: { tipo: 'frena', frena: -3.26, acelera: 1 },
    distraccionesMin: 0.5, reservaVagal: 12.4 } });
  assert.equal(f.tiempo_coherencia_s, 42.3);
  assert.equal(f.desfase_grados, 13);
  assert.equal(f.desfase_s, 0.6);
  assert.equal(f.acople, 0.88);
  assert.equal(f.entropia, 1.235);
  assert.equal(f.respuesta_color, 'frena');
  assert.equal(f.respuesta_frena_lpm, -3.3);
  assert.equal(f.distracciones_min, 0.5);
  assert.equal(f.reserva_vagal_pct, 12);
  assert.equal(filaSegmento({ sesionId: 'x', inicio_s: 0, fin_s: 1 }).acople, '');
});

test('filasLatidosSesion: ciclo vacío sin guía, en [0,1) con guía', () => {
  const lat = [{ sesionId: 's', t: 5, rr: 800, aceptado: true, llegada: 5.2 }, { sesionId: 's', t: 5.8, rr: 800, aceptado: true, llegada: 6 }];
  const sin = filasLatidosSesion({ id: 's' }, lat);
  assert.equal(sin.length, 2);
  assert.equal(sin[0].ciclo, '');
  assert.ok(sin[0].llegada_s !== '');
  const guia = [{ t: 0, ciclos: 0, ritmo: 6 }, { t: 10, ciclos: 1, ritmo: 6 }, { t: 20, ciclos: 2, ritmo: 6 }];
  const con = filasLatidosSesion({ id: 's', guia }, lat);
  for (const f of con) assert.ok(f.ciclo >= 0 && f.ciclo < 1, String(f.ciclo));
  const viejo = filasLatidosSesion({ id: 's' }, [{ sesionId: 's', t: 1, rr: 800, aceptado: true }]);
  assert.equal(viejo[0].llegada_s, '');
  assert.equal(viejo[0].ciclo, '');
});

// --- interocepción y recuperación (tarea 6) -------------------------------------

import { mock } from 'node:test';
import { alinearLatidos } from '../js/alinear.js';
import { puntuarTanda } from '../js/interocepcion.js';
import { iniciarDemo } from '../js/demo.js';
import { filaHistorial } from '../js/resumen.js';
import { NOMBRES_TIPO } from '../js/util.js';

const BLANCO = ESPECTRO[0];
const RR_FIJO = 857;
const sinInfinito = (plan) => plan.every((g) => (g.inicio_s === null || Number.isFinite(g.inicio_s))
  && (g.fin_s === null || Number.isFinite(g.fin_s)));

/** Late con R-R fijo hasta que se cumpla `listo` (o termine la sesión). */
function latirHasta(ctx, listo, rr = RR_FIJO, max = 5000) {
  for (let i = 0; i < max && !ctx.s.terminada && !listo(); i++) latir(ctx, rr);
}

/** Pasa el reloj sin latidos (banda sin señal), con tic cada segundo. */
function silencio(ctx, segundos) {
  for (let i = 0; i < segundos; i++) { ctx.r.pasar(1); ctx.s.tic(); }
}

const clase = (ctx) => ctx.s.estado().segmento.clase;

test('planSesion interocepción: prep 10 s, tanda y pregunta abierta por cada duración sorteada', () => {
  const plan = planSesion('interocepcion', {}, rngFijo);
  assert.deepEqual(plan.map((g) => g.clase), ['prep', 'tanda', 'pregunta', 'prep', 'tanda', 'pregunta', 'prep', 'tanda', 'pregunta']);
  assert.deepEqual(plan.filter((g) => g.clase === 'tanda').map((g) => g.dur_s).sort((a, b) => a - b), [25, 35, 45]);
  assert.ok(plan.every((g) => g.medir === false && g.ritmo === null));
  assert.ok(plan.every((g) => g.color.hex === '#000000' && g.color.nombre === 'Oscuro'));
  assert.equal(plan[0].fin_s, 10);
  assert.equal(plan[1].fin_s, 10 + plan[1].dur_s);
  assert.equal(plan[2].abierto, true);
  assert.equal(plan[2].fin_s, Infinity);
  assert.equal(planSesion('interocepcion', { color: AZUL }, rngFijo)[0].color, AZUL);
});

test('planSesion recuperación: calma, reto y recuperación; inmersión con entrar y agua abiertos', () => {
  const c = planSesion('recuperacion', { reto: 'calculo' });
  assert.deepEqual(c.map((g) => [g.clase, g.inicio_s, g.fin_s, g.medir]),
    [['calma', 0, 180, true], ['reto', 180, 240, false], ['recuperacion', 240, 480, true]]);
  assert.ok(c.every((g) => g.ritmo === null && g.color === BLANCO));
  assert.equal(c[1].reto, 'calculo');
  const f = planSesion('recuperacion', { reto: 'frio', guiada: true, ritmo: 5.5, color: AZUL });
  assert.deepEqual([f[2].ritmo, f[2].color, f[0].ritmo, f[0].color], [5.5, AZUL, null, BLANCO]);
  assert.equal(f[2].fin_s, 480);
  const i = planSesion('recuperacion', { reto: 'inmersion' });
  assert.deepEqual(i.map((g) => g.clase), ['calma', 'entrar', 'agua', 'recuperacion']);
  assert.deepEqual(i.map((g) => !!g.abierto), [false, true, true, false]);
  assert.deepEqual(i.map((g) => g.medir), [true, false, false, true]);
  assert.equal(i[1].fin_s, Infinity);
  assert.equal(i[3].dur_s, 360);
  assert.equal(NOMBRES_TIPO.interocepcion, 'Interocepción');
  assert.equal(NOMBRES_TIPO.recuperacion, 'Recuperación');
});

test('interocepción: tres tandas respondidas, termina sola y da la precisión esperada', async () => {
  const ctx = nueva({ config: { tipo: 'interocepcion', color: null } });
  assert.equal(ctx.s.sesion.color, null);
  assert.equal(ctx.s.sesion.minutosPlan, 135 / 60);
  assert.equal(ctx.s.duracion, Infinity);
  const reales = [];
  for (let k = 0; k < 3; k++) {
    latirHasta(ctx, () => clase(ctx) === 'pregunta');
    assert.equal(ctx.s.estado().restante, null);
    latirHasta(ctx, () => ctx.s.tiempo() - ctx.s.estado().segmento.inicio_s > 3); // tarda en contestar
    const tan = ctx.s.sesion.tandas.at(-1);
    assert.equal(tan.valida, true);
    const real = puntuarTanda(alinearLatidos(ctx.s.latidos), tan.inicio, tan.fin, 0).real;
    reales.push(real);
    assert.equal(ctx.s.responderTanda({ contado: real - 2, confianza: 7 }), true);
  }
  assert.equal(Number.isFinite(ctx.s.duracion), true);
  latirHasta(ctx, () => false, RR_FIJO, 10);
  assert.equal(ctx.s.terminada, true);
  const r = await ctx.s.fin;
  assert.equal(r.sesion.parcial, false);
  assert.deepEqual(r.sesion.tandas.map((t) => t.dur).sort((a, b) => a - b), [25, 35, 45]);
  r.sesion.tandas.forEach((t, i) => {
    assert.equal(t.confianza, 7);
    assert.ok(Math.abs(t.real - reales[i]) <= 1, `${t.real} vs ${reales[i]}`);
    assert.equal(t.contado, reales[i] - 2);
    assert.ok(Math.abs(t.real - t.dur * 1000 / RR_FIJO) <= 1);
  });
  const esperado = 100 * reales.reduce((a, x) => a + (1 - 2 / x), 0) / 3;
  assert.ok(Math.abs(r.sesion.resumen.interocepcion.precision - esperado) < 1, `${r.sesion.resumen.interocepcion.precision} vs ${esperado}`);
  assert.equal(r.sesion.resumen.interocepcion.confianza, 7);
  assert.ok(sinInfinito(r.sesion.plan));
  assert.equal(filaHistorial(r.sesion, r.sesion.resumen).interocepcion_pct, Math.round(r.sesion.resumen.interocepcion.precision));
});

test('interocepción: responderTanda fuera de una pregunta no hace nada', () => {
  const ctx = nueva({ config: { tipo: 'interocepcion' } });
  latirHasta(ctx, () => clase(ctx) === 'tanda');
  assert.equal(ctx.s.responderTanda({ contado: 10, confianza: 5 }), false);
  assert.equal(clase(ctx), 'tanda');
  assert.equal(ctx.s.sesion.tandas.length, 0);
});

test('interocepción: tanda con hueco de 4 s → aviso y se repite una tanda de la misma duración', async () => {
  const ctx = nueva({ config: { tipo: 'interocepcion' } });
  latirHasta(ctx, () => clase(ctx) === 'tanda');
  const primera = ctx.s.estado().segmento;
  latirHasta(ctx, () => ctx.s.tiempo() - primera.inicio_s > 10);
  ctx.r.pasar(4);                         // la banda pierde la señal
  latirHasta(ctx, () => clase(ctx) !== 'tanda');
  assert.equal(clase(ctx), 'aviso');
  assert.equal(ctx.s.estado().segmento.etiqueta, 'Se perdió la señal; repetimos esta tanda');
  assert.equal(ctx.s.estado().segmento.fin_s - ctx.s.estado().segmento.inicio_s, 5);
  assert.equal(ctx.s.sesion.tandas.at(-1).valida, false);
  latirHasta(ctx, () => clase(ctx) !== 'aviso');
  assert.equal(clase(ctx), 'prep');
  latirHasta(ctx, () => clase(ctx) !== 'prep');
  assert.equal(clase(ctx), 'tanda');
  assert.equal(ctx.s.estado().segmento.dur_s, primera.dur_s);
  // el resto, sin huecos
  while (!ctx.s.terminada) {
    latirHasta(ctx, () => clase(ctx) === 'pregunta');
    if (ctx.s.terminada) break;
    ctx.s.responderTanda({ contado: 20, confianza: '4' });
    latir(ctx, RR_FIJO);
  }
  const r = await ctx.s.fin;
  assert.equal(r.sesion.tandas.length, 4);
  assert.deepEqual(r.sesion.tandas.map((t) => t.valida), [false, true, true, true]);
  assert.equal(r.sesion.tandas[0].dur, r.sesion.tandas[1].dur);
  assert.equal(r.sesion.tandas[0].contado, null);
  assert.equal(r.sesion.resumen.interocepcion.n, 3);
  assert.equal(r.sesion.tandas[1].confianza, 4);
  assert.equal(r.sesion.parcial, false);
});

test('interocepción: como mucho 2 repeticiones por sesión', async () => {
  const ctx = nueva({ config: { tipo: 'interocepcion' } });
  const conHueco = new Set();
  while (!ctx.s.terminada) {
    const g = ctx.s.estado().segmento;
    if (g.clase === 'tanda' && !conHueco.has(g) && ctx.s.tiempo() - g.inicio_s > 10) { conHueco.add(g); ctx.r.pasar(4); }
    if (g.clase === 'pregunta') ctx.s.responderTanda({ contado: 30, confianza: 5 });
    latir(ctx, RR_FIJO);
  }
  const r = await ctx.s.fin;
  assert.equal(ctx.s.plan.filter((g) => g.clase === 'aviso').length, 2);
  assert.equal(r.sesion.tandas.length, 5);
  assert.ok(r.sesion.tandas.every((t) => t.valida === false));
  assert.equal(r.sesion.resumen.interocepcion.precision, null);
});

/** Corre una sesión entera con el modo demo y relojes simulados. */
async function correrConDemo(config) {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_700_000_000_000 });
  const datos = datosFalsos();
  let demo = null;
  try {
    const s = crearSesion({ perfilId: 'p-Mauro', persona: 'Mauro', datos, rng: rngFijo, ...config });
    s.iniciar();
    let semilla = 777;
    const rng = () => { semilla = (semilla * 1664525 + 1013904223) % 4294967296; return (semilla + 1) / 4294967297; };
    demo = iniciarDemo({
      onLatidos: (pulso, rr) => s.recibir(pulso, rr),
      faseActual: () => { const g = s.guia(); return g ? g.apertura : null; },
      estadoActual: () => s.estado(),
      rng,
    });
    // pasos finos: cada setTimeout encadenado se dispara hasta un paso tarde y el reloj de latidos se atrasaría
    for (let i = 0; i < 40000 && !s.terminada; i++) { mock.timers.tick(20); s.tic(); }
    const r = await s.fin;
    return { s, r, datos };
  } finally {
    demo?.parar();
    mock.timers.reset();
  }
}

test('recuperación cálculo con la demo: reactividad > 5 y la sesión dura 480 s', async () => {
  const { s, r } = await correrConDemo({ tipo: 'recuperacion', reto: 'calculo' });
  assert.equal(s.duracion, 480);
  assert.equal(r.sesion.duracion_s, 480);
  assert.equal(r.sesion.parcial, false);
  assert.ok(r.sesion.cobertura >= 0.95, `cobertura ${r.sesion.cobertura}`);
  assert.equal(r.sesion.reto, 'calculo');
  assert.equal(r.sesion.guiada, false);
  assert.equal(r.sesion.colorRecuperacion, null);
  assert.equal(r.sesion.minutosPlan, 8);
  const rec = r.sesion.resumen.recuperacion;
  assert.ok(rec.reactividad > 5, `reactividad ${rec.reactividad}`);
  assert.ok(Number.isFinite(rec.base));
  assert.equal(r.segmentos.length, 2); // calma y recuperación
  const f = filaHistorial(r.sesion, r.sesion.resumen);
  assert.equal(f.reto, 'calculo');
  assert.equal(f.reactividad_lpm, Number(rec.reactividad.toFixed(1)));
  assert.equal(f.interocepcion_pct, '');
});

test('recuperación guiada: guía y color solo en la recuperación', async () => {
  const ctx = nueva({ config: { tipo: 'recuperacion', reto: 'frio', guiada: true, ritmo: 5.5, color: AZUL } });
  assert.equal(ctx.s.sesion.colorRecuperacion, AZUL);
  assert.equal(ctx.s.sesion.guiada, true);
  latirHasta(ctx, () => ctx.s.tiempo() > 10);
  assert.equal(ctx.s.guia(), null);
  latirHasta(ctx, () => clase(ctx) === 'recuperacion');
  latir(ctx, RR_FIJO);
  assert.equal(ctx.s.guia().ritmo, 5.5);
  assert.equal(ctx.s.latidos.at(-1).color, AZUL.hex);
});

test('Review Focus 2: inmersión con terminar() en medio del agua queda parcial, finita y sin Infinity', async () => {
  const ctx = nueva({ config: { tipo: 'recuperacion', reto: 'inmersion' } });
  assert.equal(ctx.s.sesion.minutosPlan, 9);
  assert.equal(ctx.s.cerrarAbierto(), false); // en la calma no hay nada abierto
  latirHasta(ctx, () => clase(ctx) === 'entrar');
  assert.equal(ctx.s.duracion, Infinity);
  assert.equal(ctx.s.estado().restante, null);
  latirHasta(ctx, () => ctx.s.tiempo() > 200);
  assert.equal(ctx.s.cerrarAbierto(), true);  // «Entré»
  assert.equal(clase(ctx), 'agua');
  latirHasta(ctx, () => ctx.s.tiempo() > 260);
  await ctx.s.guardando();
  const foto = ctx.datos.d.guardadasSesion.at(-1);
  assert.equal(foto.enCurso, true);
  assert.ok(sinInfinito(foto.plan));
  assert.ok(foto.plan.some((g) => g.fin_s === null));
  const r = await ctx.s.terminar();
  assert.equal(r.guardada, true);
  assert.equal(r.sesion.parcial, true);
  assert.ok(Number.isFinite(r.sesion.duracion_s) && r.sesion.duracion_s > 260 && r.sesion.duracion_s < 262);
  const guardada = ctx.datos.d.sesiones.get(r.sesion.id);
  assert.equal(guardada.parcial, true);
  assert.ok(sinInfinito(guardada.plan));
  assert.ok(!JSON.stringify(guardada).includes('Infinity'));
  const agua = guardada.plan.find((g) => g.clase === 'agua');
  assert.ok(Math.abs(agua.fin_s - r.sesion.duracion_s) < 0.1);
  assert.ok(r.sesion.resumen.recuperacion);
});

test('inmersión abandonada en el agua: reconciliarSesion da un fin finito y no se rompe', () => {
  const ctx = nueva({ config: { tipo: 'recuperacion', reto: 'inmersion' } });
  latirHasta(ctx, () => clase(ctx) === 'entrar');
  latirHasta(ctx, () => ctx.s.tiempo() > 190);
  ctx.s.cerrarAbierto();
  latirHasta(ctx, () => ctx.s.tiempo() > 230);
  const foto = structuredClone({ ...ctx.s.sesion, enCurso: true, parcial: true });
  assert.ok(sinInfinito(foto.plan));
  const plan = reconstruirPlan(foto);
  assert.deepEqual(plan, ctx.s.plan);
  const r = reconciliarSesion(foto, ctx.s.latidos.map((l) => ({ ...l })), []);
  assert.ok(Number.isFinite(r.sesion.duracion_s) && r.sesion.duracion_s > 0);
  assert.equal(r.sesion.parcial, true);
  assert.equal(r.segmentos.length, 1); // la calma
  assert.ok(r.sesion.resumen.recuperacion);
});

test('Review Focus 3: sin latidos en entrar ni agua no faltan datos; sin datos en la recuperación sí', async () => {
  for (const conRecuperacion of [true, false]) {
    const ctx = nueva({ config: { tipo: 'recuperacion', reto: 'inmersion' } });
    latirHasta(ctx, () => clase(ctx) === 'entrar');
    silencio(ctx, 30);
    assert.equal(ctx.s.cerrarAbierto(), true);
    silencio(ctx, 300);
    assert.equal(ctx.s.cerrarAbierto(), true);
    assert.equal(clase(ctx), 'recuperacion');
    assert.ok(Number.isFinite(ctx.s.duracion));
    if (conRecuperacion) latirHasta(ctx, () => false);
    else while (!ctx.s.terminada) silencio(ctx, 1);
    const r = await ctx.s.fin;
    if (conRecuperacion) {
      assert.notEqual(r.sesion.faltaronDatos, true);
      assert.equal(r.sesion.parcial, false);
      assert.ok(r.sesion.cobertura >= 0.9, `cobertura ${r.sesion.cobertura}`);
    } else {
      assert.equal(r.sesion.parcial, true);
      assert.equal(r.sesion.faltaronDatos, true);
    }
  }
});

test('tipos viejos: duración finita y restante numérico', () => {
  const casos = [{ tipo: 'linea-base', minutos: 5 }, { tipo: 'calibracion' },
    { tipo: 'color', minutos: 5, color: ROJO, ritmo: 6 }, { tipo: 'bloques', colores: [ROJO, AZUL], ritmo: 6 }];
  for (const config of casos) {
    const ctx = nueva({ config });
    assert.ok(Number.isFinite(ctx.s.duracion), config.tipo);
    latir(ctx, 900); latir(ctx, 900);
    assert.ok(Number.isFinite(ctx.s.estado().restante), config.tipo);
    assert.equal(ctx.s.estado().duracion, ctx.s.duracion);
    assert.equal(ctx.s.sesion.plan, undefined);
    assert.equal(ctx.s.sesion.tandas, undefined);
  }
});

// --- revisión final: guía en gris, distracciones de sesiones viejas, ciclo en el CSV ---------

function semilla(n) {
  let a = n >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('bloques v2: sin guía en Prepárate ni en Pausa (ni puntos de guía dentro)', () => {
  const ctx = nueva({ config: { tipo: 'bloques', colores: [ROJO, AZUL, VERDE], ritmo: 6 } });
  const grises = ctx.s.plan.filter((g) => !g.medir);   // Prepárate, Pausa y Observa
  ctx.s.iniciar();
  while (!ctx.s.terminada && ctx.s.tiempo() < ctx.s.duracion - 0.1) {
    ctx.r.pasar(0.1); ctx.s.tic();
    const t = ctx.s.tiempo();
    if (grises.some((g) => t >= g.inicio_s && t < g.fin_s)) assert.equal(ctx.s.guia(), null, `t ${t}`);
  }
  const puntos = ctx.s.sesion.guia;
  assert.ok(!puntos.some((p) => p.t < 30), 'sin guía en [0, 30)');
  for (const p of ctx.s.plan.filter((g) => g.etiqueta === 'Pausa')) {
    // solo el punto de cierre, justo en el inicio de la Pausa
    assert.ok(!puntos.some((q) => q.t > p.inicio_s + 1e-9 && q.t < p.fin_s + 10), `guía dentro de la Pausa en ${p.inicio_s}`);
  }
  // cada bloque arranca en Inhala, con ciclos = 0 en su inicio
  for (const b of ctx.s.plan.filter((g) => g.medir)) {
    assert.ok(puntos.some((p) => Math.abs(p.t - b.inicio_s) < 1e-9 && p.ciclos === 0), `inicio ${b.inicio_s}`);
  }
});

test('bloques v1: la guía sigue corriendo en la Pausa (sin cambios)', () => {
  const ctx = nueva({ config: { tipo: 'bloques', colores: [ROJO, AZUL], ritmo: 6, versionPlan: 1 } });
  ctx.s.iniciar();
  ctx.r.pasar(200); ctx.s.tic();             // Pausa del plan 1: 180–240
  assert.equal(ctx.s.estado().enPausa, true);
  assert.equal(ctx.s.guia().ritmo, 6);
});

/**
 * Persona que sigue la guía en los bloques y respira a su aire (ritmo y fase al azar) cuando no hay
 * guía. El color no le hace nada al pulso.
 */
function latirRespirandoLibre(ctx, rng) {
  let tramo = null;   // {f, fase} de la respiración libre en curso
  while (!ctx.s.terminada) {
    const t = ctx.s.tiempo();
    const g = ctx.s.guia();
    let apertura;
    if (g) { apertura = g.apertura; tramo = null; } else {
      if (!tramo) tramo = { f: 0.18 + 0.12 * rng(), fase: rng() };
      apertura = (1 - Math.cos(2 * Math.PI * (tramo.f * t + tramo.fase))) / 2;
    }
    latir(ctx, Math.round(950 - 120 * apertura + 6 * (rng() - 0.5)));
  }
}

test('bloques v2: sin efecto del color, la respuesta media es ≈ 0 (la guía ya no la sesga)', async () => {
  const dominantes = [];
  for (let k = 1; k <= 8; k++) {
    const rng = semilla(k * 7919);
    const ctx = nueva({ config: { tipo: 'bloques', colores: [ROJO, AZUL, VERDE, ESPECTRO[3]], ritmo: 6, rng } });
    latirRespirandoLibre(ctx, rng);
    const r = await ctx.s.fin;
    for (const g of r.segmentos) {
      const resp = g.metricas.respuesta;
      assert.ok(resp, 'respuesta');
      dominantes.push(Math.abs(resp.frena) > resp.acelera ? resp.frena : resp.acelera);
    }
  }
  assert.equal(dominantes.length, 32);
  const media = dominantes.reduce((a, b) => a + b, 0) / dominantes.length;
  assert.ok(Math.abs(media) < 1.5, `media ${media.toFixed(2)} lpm`);
  // y no siempre en el mismo sentido
  assert.ok(dominantes.some((d) => d > 0) && dominantes.some((d) => d < 0));
});

test('recalcularMetricas: sesión vieja sin marcas → distracciones null, no 0', async () => {
  const { datos } = await almacenViejo();
  await recalcularMetricas(datos);
  const todas = new Map((await datos.listarTodas()).map((s) => [s.id, s]));
  for (const id of ['lb', 'bl']) {
    const s = todas.get(id);
    assert.equal(s.resumen.distracciones, null, id);
    assert.equal(filaHist4(s, s.resumen).distracciones, '');
  }
  const [g] = await datos.segmentosDe('lb');
  assert.equal(g.metricas.distraccionesMin, null);
  assert.equal(filaSegmento(g, todas.get('lb')).distracciones_min, '');
});

test('filasLatidosSesion: ciclo vacío entre un reinicio de la guía (Observa el color)', () => {
  const guia = [{ t: 0, ciclos: 0, ritmo: 6 }, { t: 100, ciclos: 10, ritmo: 6 }, { t: 110, ciclos: 0, ritmo: 6 },
    { t: 120, ciclos: 1, ritmo: 6 }];
  const lat = [95, 105, 115].map((t) => ({ sesionId: 's', t, rr: 1000, aceptado: true }));
  const filas = filasLatidosSesion({ id: 's', guia }, lat);
  assert.equal(filas[0].ciclo, 0.5);
  assert.equal(filas[1].ciclo, '');    // entre el cierre (10 ciclos) y el reinicio (0): sin guía
  assert.equal(filas[2].ciclo, 0.5);
});

// --- respiración libre y niveles de reto --------------------------------------------------

test('libre: un segmento medido, siempre adaptativo, y el adaptativo sigue el ritmo del pico con el umbral del nivel', () => {
  const llamadas = [];
  const fabricaAdaptativo = (inicial, opciones) => { llamadas.push([inicial, opciones]); return { evaluar() { return inicial; } }; };
  const ctx = nueva({ config: { tipo: 'libre', minutos: 10, color: null, ritmo: 5.5, nivelReto: 'medio', fabricaAdaptativo } });
  assert.equal(ctx.s.plan.length, 1);
  assert.equal(ctx.s.plan[0].etiqueta, 'Respiración libre');
  assert.equal(ctx.s.plan[0].fin_s, 600);
  assert.equal(ctx.s.plan[0].medir, true);
  assert.equal(ctx.s.sesion.adaptativo, true, 'aunque no se pida, el modo libre adapta');
  assert.equal(ctx.s.sesion.ritmo, 5.5);
  assert.equal(ctx.s.sesion.nivelReto, 'medio');
  assert.deepEqual(llamadas, [[5.5, { sigueRitmo: true, umbralMedia: 50 }]]);
});

test('libre: se reconstruye el plan de una sesión guardada', () => {
  const ctx = nueva({ config: { tipo: 'libre', minutos: 20, color: null, ritmo: 6 } });
  const plan = reconstruirPlan(ctx.s.sesion);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].fin_s, 1200);
  assert.equal(plan[0].ritmo, 6);
});

test('nivel de reto: umbrales en el estado; sin nivel, el de siempre (40 y 70)', () => {
  const a = nueva({ config: { nivelReto: 'dificil' } });
  assert.deepEqual(a.s.estado().umbrales, { media: 60, alta: 88 });
  assert.equal(a.s.sesion.nivelReto, 'dificil');
  const b = nueva();
  assert.deepEqual(b.s.estado().umbrales, { media: 40, alta: 70 });
  assert.equal(b.s.sesion.nivelReto, 'facil');
  const c = nueva({ config: { nivelReto: 'inventado' } });
  assert.equal(c.s.sesion.nivelReto, 'facil');
});

test('nivel de reto: el nivel en vivo sale de la coherencia con los umbrales del nivel elegido', () => {
  for (const nivelReto of ['muy-facil', 'dificil']) {
    const ctx = nueva({ config: { tipo: 'libre', minutos: 10, color: null, nivelReto } });
    latirSegunGuia(ctx, 100);
    const e = ctx.s.estado();
    assert.ok(e.coherencia !== null, 'a los 100 s ya hay coherencia');
    assert.equal(e.nivel, nivelCoherencia(e.coherencia, nivelReto));
  }
});
