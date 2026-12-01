// Chequeo diario de 2 minutos: medidas en reposo, puntajes de Estrés, Energía y Recuperación,
// referencia personal y tendencia por días. Sin DOM: se prueba en Node.
import { rmssd } from './calc.js';

export const DURACION_CHEQUEO_S = 120;
export const ASENTAMIENTO_CHEQUEO_S = 15;  // los primeros segundos no cuentan: el cuerpo se acomoda
const MIN_LATIDOS = 60;
const MAX_DESCARTADOS = 0.2;
export const DIAS_REFERENCIA = 30;
export const MIN_DIAS_PERSONAL = 3;
const BIN_ESTRES_MS = 50;                  // histograma del índice de estrés (Baevsky)

// Referencia general para adultos en reposo, sentados: se usa mientras no haya 3 días propios.
export const REFERENCIA_GENERAL = Object.freeze({
  lnRmssd: { media: 3.5, de: 0.5 },   // RMSSD ≈ 33 ms
  lnSdnn: { media: 3.8, de: 0.45 },   // SDNN ≈ 45 ms
  lnEstres: { media: 4.6, de: 0.6 },  // índice de Baevsky ≈ 100
  pulso: { media: 70, de: 10 },
});
// Desviación mínima de la referencia personal: con pocos días, una de casi 0 exageraría todo.
const DE_MINIMA = { lnRmssd: 0.2, lnSdnn: 0.15, lnEstres: 0.25, pulso: 4 };

export const PUNTAJES = [
  { id: 'estres', nombre: 'Estrés', explica: 'Qué tan activado está tu sistema nervioso: pulso alto y latidos muy regulares suben el estrés.' },
  { id: 'energia', nombre: 'Energía', explica: 'Cuánta variabilidad total tiene tu corazón: tu reserva para responder al día.' },
  { id: 'recuperacion', nombre: 'Recuperación', explica: 'Qué tan activo está tu sistema de descanso: la variación de un latido al siguiente.' },
];

const finito = (x) => typeof x === 'number' && Number.isFinite(x);
const media = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const dePoblacional = (xs) => { const m = media(xs); return Math.sqrt(media(xs.map((x) => (x - m) ** 2))); };

/** Índice de estrés de Baevsky: AMo / (2 · Mo · MxDMn), con Mo y MxDMn en segundos y AMo en %. */
export function indiceEstres(rr) {
  if (!Array.isArray(rr) || rr.length < 2) return null;
  const cuenta = new Map();
  for (const x of rr) { const b = Math.floor(x / BIN_ESTRES_MS); cuenta.set(b, (cuenta.get(b) || 0) + 1); }
  let binModa = null;
  let nModa = 0;
  for (const [b, n] of cuenta) if (n > nModa || (n === nModa && b < binModa)) { nModa = n; binModa = b; }
  const mo = ((binModa + 0.5) * BIN_ESTRES_MS) / 1000;
  const amo = (100 * nModa) / rr.length;
  const rango = (Math.max(...rr) - Math.min(...rr)) / 1000;
  if (!(rango > 0) || !(mo > 0)) return null;
  return amo / (2 * mo * rango);
}

/**
 * Medidas del chequeo con los latidos después del asentamiento. null si hay pocos latidos o
 * demasiados descartados (banda floja o movimiento).
 */
export function medidasChequeo(latidos) {
  const desde = (latidos || []).filter((l) => l && l.t >= ASENTAMIENTO_CHEQUEO_S);
  const rr = desde.filter((l) => l.aceptado).map((l) => l.rr);
  if (rr.length < MIN_LATIDOS || (desde.length - rr.length) / desde.length > MAX_DESCARTADOS) return null;
  const r = rmssd(rr);
  const sdnn = dePoblacional(rr);
  const si = indiceEstres(rr);
  if (!(r > 0) || !(sdnn > 0) || !(si > 0)) return null;
  return {
    latidos: rr.length,
    pulso: 60000 / media(rr),
    rmssd: r,
    sdnn,
    estres: si,
    lnRmssd: Math.log(r),
    lnSdnn: Math.log(sdnn),
    lnEstres: Math.log(si),
  };
}

/** Día local «AAAA-MM-DD» de una fecha ISO. */
export function diaDe(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Chequeos completos con medidas, uno por día (el primero del día), del más viejo al más nuevo. */
export function chequeosPorDia(sesiones) {
  const porDia = new Map();
  const lista = (sesiones || []).filter((s) => s && s.tipo === 'chequeo' && !s.parcial && !s.enCurso
    && s.resumen?.chequeo?.medidas && diaDe(s.fecha))
    .sort((a, b) => Date.parse(a.fecha) - Date.parse(b.fecha));
  for (const s of lista) {
    const dia = diaDe(s.fecha);
    if (!porDia.has(dia)) porDia.set(dia, s);
  }
  return [...porDia.values()];
}

/**
 * Referencia para comparar un chequeo: la de tus chequeos de los 30 días anteriores (un valor por
 * día, sin el día del chequeo) si hay al menos 3; si no, la general.
 */
export function referenciaDe(sesiones, fechaIso) {
  const fin = Date.parse(fechaIso);
  const diaHoy = diaDe(fechaIso);
  const previos = Number.isFinite(fin) ? chequeosPorDia(sesiones).filter((s) => {
    const t = Date.parse(s.fecha);
    return t < fin && t >= fin - DIAS_REFERENCIA * 86400e3 && diaDe(s.fecha) !== diaHoy;
  }) : [];
  if (previos.length < MIN_DIAS_PERSONAL) {
    return { personal: false, dias: previos.length, ...REFERENCIA_GENERAL };
  }
  const ref = { personal: true, dias: previos.length };
  for (const k of Object.keys(DE_MINIMA)) {
    const xs = previos.map((s) => s.resumen.chequeo.medidas[k]).filter(finito);
    ref[k] = xs.length >= MIN_DIAS_PERSONAL
      ? { media: media(xs), de: Math.max(dePoblacional(xs), DE_MINIMA[k]) }
      : { ...REFERENCIA_GENERAL[k] };
  }
  return ref;
}

/** Función de distribución normal estándar (aproximación de Abramowitz y Stegun, error < 1e-7). */
export function normalAcumulada(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp(-z * z / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
}

const a100 = (z) => Math.min(99, Math.max(1, Math.round(100 * normalAcumulada(z))));
// cada puntaje: 3/4 de su medida propia y 1/2 del pulso, escalado para que siga siendo una z
const NORMA = Math.hypot(0.75, 0.5);

/** Puntajes de 1 a 99; 50 es un día normal para ti (o para la referencia general). */
export function puntajes(med, ref) {
  if (!med || !ref) return null;
  const z = (k) => (med[k] - ref[k].media) / ref[k].de;
  const zP = z('pulso');
  return {
    estres: a100((0.75 * z('lnEstres') + 0.5 * zP) / NORMA),
    energia: a100((0.75 * z('lnSdnn') - 0.5 * zP) / NORMA),
    recuperacion: a100((0.75 * z('lnRmssd') - 0.5 * zP) / NORMA),
  };
}

/** Lo que se guarda en sesion.resumen.chequeo. Sin puntajes si el chequeo quedó incompleto. */
export function resumenChequeo(latidos, sesion, sesionesPrevias = []) {
  const med = medidasChequeo(latidos);
  const ref = referenciaDe((sesionesPrevias || []).filter((s) => s && s.id !== sesion.id), sesion.fecha);
  return {
    medidas: med,
    referencia: { personal: ref.personal, dias: ref.dias },
    puntajes: !sesion.parcial && med ? puntajes(med, ref) : null,
  };
}

/** Palabra para un puntaje. En estrés, alto es más estrés. */
export function nivelPuntaje(id, valor) {
  if (!finito(valor)) return '';
  const nivel = valor < 35 ? 'bajo' : valor > 65 ? 'alto' : 'normal';
  if (id === 'estres') return nivel === 'normal' ? 'normal' : nivel;
  return nivel === 'bajo' ? 'baja' : nivel === 'alto' ? 'alta' : 'normal';
}

/** Un punto por día con puntajes, en los `dias` que terminan hoy (incluido), del más viejo al más nuevo. */
export function serieDiaria(sesiones, dias, hoyIso = new Date().toISOString()) {
  const hoy = new Date(hoyIso);
  const inicio = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - (dias - 1));
  const corte = diaDe(inicio.toISOString());
  const fin = diaDe(hoyIso);
  return chequeosPorDia((sesiones || []).filter((s) => s?.resumen?.chequeo?.puntajes))
    .map((s) => ({ dia: diaDe(s.fecha), fecha: s.fecha, ...s.resumen.chequeo.puntajes, pulso: s.resumen.chequeo.medidas.pulso,
      rmssd: s.resumen.chequeo.medidas.rmssd }))
    .filter((p) => p.dia >= corte && p.dia <= fin);
}

/**
 * Cambio de un puntaje: media de los últimos 7 días contra la de los 7 anteriores. Hace falta al
 * menos 2 días en cada semana; si no, null.
 */
export function cambioSemanal(serie, id, hoyIso = new Date().toISOString()) {
  const hoy = new Date(hoyIso);
  const dia = (n) => diaDe(new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - n).toISOString());
  const corte7 = dia(6);
  const corte14 = dia(13);
  const fin = diaDe(hoyIso);
  const vals = (p) => serie.filter(p).map((x) => x[id]).filter(finito);
  const ultima = vals((x) => x.dia >= corte7 && x.dia <= fin);
  const previa = vals((x) => x.dia >= corte14 && x.dia < corte7);
  if (ultima.length < 2 || previa.length < 2) return null;
  const actual = media(ultima);
  const antes = media(previa);
  return { actual, previo: antes, delta: actual - antes };
}

/** «Sube 8», «Baja 5» o «Estable» (cambios de menos de 5 puntos). */
export function textoCambio(c) {
  if (!c || !finito(c.delta)) return '';
  const d = Math.round(c.delta);
  if (Math.abs(d) < 5) return 'Estable frente a la semana anterior';
  return `${d > 0 ? 'Sube' : 'Baja'} ${Math.abs(d)} frente a la semana anterior`;
}
