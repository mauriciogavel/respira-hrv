import test from 'node:test';
import assert from 'node:assert/strict';
import { crearSesion, ultimaLineaBase, filaSegmento, filaLatido, columnasSegmentos, columnasLatidos,
  reconstruirPlan, reconciliarSesion, reconciliarAbandonadas, decidirCalibracion } from '../js/sesion.js';
import { crearDatosMemoria, datosDeSesion } from '../js/datos-memoria.js';
import { crearFiltro, rmssd } from '../js/calc.js';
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
  const s = crearSesion({ tipo: 'color', minutos: 5, color: ROJO, ritmo: 6, persona: 'Mauro', datos, ahora: r.ahora, rng: rngFijo, ...opts.config });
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
  assert.deepEqual(Object.keys(l).sort(), ['aceptado', 'color', 'fase', 'pulso', 'ritmo', 'rr', 'sesionId', 't']);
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
  const ctx = nueva({ config: { tipo: 'bloques', colores: [ROJO, AZUL, VERDE], ritmo: 5.5 } });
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
  const ctx = nueva({ config: { tipo: 'bloques', colores: [ROJO, AZUL], ritmo: 6 } });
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
  const ctx = nueva({ config: { tipo: 'bloques', colores: [ROJO, AZUL], ritmo: 6 } });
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
  const ses = { id: 's1', fecha: '2026-11-30T10:00:00Z', persona: 'Mauro', tipo: 'bloques' };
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
  ];
  for (const config of casos) {
    const rngRaro = (() => { let k = 0; return () => [0.9, 0.1, 0.5][k++ % 3]; })();
    const s = crearSesion({ datos: datosFalsos(), persona: 'M', rng: rngRaro, ...config });
    assert.deepEqual(reconstruirPlan(structuredClone(s.sesion)), s.plan, config.tipo);
  }
});

test('abandonada: al abrir la app se completa la sesión en curso con lo guardado', async () => {
  const datos = datosFalsos();
  const ctx = nueva({ datos, config: { tipo: 'bloques', colores: [ROJO, AZUL], ritmo: 6 } });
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
  assert.equal((await memoria.miRitmo('Mauro')).actual.ritmo, 5.5);
  assert.equal((await memoria.listarSesiones('Mauro'))[0].id, r.sesion.id);
  assert.equal((await memoria.segmentosDe(r.sesion.id)).length, 5);
  assert.equal((await memoria.latidosDe(r.sesion.id)).length, ctx.s.latidos.length);
});

test('datos en memoria: misma interfaz que el almacén real', async () => {
  const m = crearDatosMemoria();
  await m.guardarSesion({ id: 'a', persona: 'Ana', fecha: '2026-11-01T10:00:00Z' });
  await m.guardarSesion({ id: 'b', persona: 'Ana', fecha: '2026-11-03T10:00:00Z' });
  await m.guardarSesion({ id: 'c', persona: 'Luis', fecha: '2026-11-02T10:00:00Z' });
  assert.deepEqual((await m.listarSesiones('Ana')).map((s) => s.id), ['b', 'a']);
  assert.equal((await m.listarTodas()).length, 3);
  assert.deepEqual((await m.listarPersonas()).sort(), ['Ana', 'Luis']);
  await m.agregarLatidos('a', [{ t: 1, rr: 900 }]);
  assert.deepEqual(await m.latidosDe('a'), [{ t: 1, rr: 900, sesionId: 'a' }]);
  await m.guardarMiRitmo('Ana', 6, 'f1');
  await m.guardarMiRitmo('Ana', 5.5, 'f2');
  assert.deepEqual(await m.miRitmo('Ana'), { actual: { ritmo: 5.5, fecha: 'f2' }, anterior: { ritmo: 6, fecha: 'f1' } });
  assert.deepEqual(await m.miRitmo('Luis'), { actual: null, anterior: null });
  assert.equal(await m.leerAjuste('x', 3), 3);
  await m.guardarAjuste('x', 4);
  assert.equal(await m.leerAjuste('x', 3), 4);
  const s = (await m.listarSesiones('Ana'))[0];
  s.persona = 'cambiada';
  assert.equal((await m.listarSesiones('Ana'))[0].persona, 'Ana'); // devuelve copias
});
