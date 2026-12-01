import { rmssd, amplitudPorCiclo } from './calc.js';
import { ESPECTRO, GRIS } from './colores.js';
import {
  serieCoherencia, tiempoHastaCoherencia, medidasForma, desfasePulsoRespiracion, respuestaColor, reservaVagal,
} from './medidas.js';

const BLANCO = ESPECTRO[0];
const ASENTAMIENTO_S = 30;

/** Fase de la guía de respiración (misma fórmula que respiracion.py). */
export function faseGuia(t_s, ritmo, fracInhalar = 0.5) {
  const periodo = 60 / ritmo;
  const x = (((t_s % periodo) + periodo) % periodo) / periodo;
  if (x < fracInhalar) {
    const p = x / fracInhalar;
    return { fase: 'Inhala', apertura: (1 - Math.cos(Math.PI * p)) / 2, falta_s: (fracInhalar - x) * periodo };
  }
  const p = (x - fracInhalar) / (1 - fracInhalar);
  return { fase: 'Exhala', apertura: (1 + Math.cos(Math.PI * p)) / 2, falta_s: (1 - x) * periodo };
}

const etiquetaRitmo = (r) => `${String(r).replace('.', ',')} /min`;

function seg(inicio_s, dur, ritmo, color, etiqueta, medir) {
  return { inicio_s, fin_s: inicio_s + dur, ritmo, color, etiqueta, medir };
}

function sortear(lista, rng) {
  const a = lista.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Arma los segmentos de una sesión. */
export function planSesion(tipo, opts = {}, rng = Math.random) {
  if (tipo === 'linea-base') {
    return [seg(0, opts.minutos * 60, null, BLANCO, 'Respira normal', true)];
  }
  if (tipo === 'calibracion') {
    const out = [];
    let t = 0;
    [6.5, 6, 5.5, 5, 4.5].forEach((r, i) => {
      if (i) { out.push(seg(t, 30, null, BLANCO, 'Libre', false)); t += 30; }
      out.push(seg(t, 120, r, BLANCO, etiquetaRitmo(r), true));
      t += 120;
    });
    return out;
  }
  if (tipo === 'color') {
    return [seg(0, opts.minutos * 60, opts.ritmo, opts.color, opts.color.nombre, true)];
  }
  if (tipo === 'bloques') {
    const { colores, ritmo, version = 2 } = opts;
    if (!Array.isArray(colores) || colores.length < 2 || colores.length > 4) {
      throw new Error('Los bloques necesitan de 2 a 4 colores');
    }
    const out = [];
    let t = 0;
    sortear(colores, rng).forEach((c, i) => {
      if (version >= 2) {
        // pausa gris y, en sus últimos 10 s, el color siguiente con el círculo quieto
        out.push(seg(t, i ? 50 : 20, null, GRIS, i ? 'Pausa' : 'Prepárate', false));
        t += i ? 50 : 20;
        out.push({ ...seg(t, 10, null, c, 'Observa el color', false), observar: true });
        t += 10;
      } else if (i) {
        out.push(seg(t, 60, null, GRIS, 'Pausa', false));
        t += 60;
      }
      out.push(seg(t, 180, ritmo, c, c.nombre, true));
      t += 180;
    });
    return out;
  }
  throw new Error(`Tipo de sesión desconocido: ${tipo}`);
}

/**
 * Coherencia media de un segmento: un valor por cada segundo del reloj de latidos, calculado
 * solo con los latidos aceptados del segmento desde inicio_s + 30 hasta ese segundo.
 * coherencia() pide ≥ 45 s y 20 latidos, así que el primer valor aparece hacia los 75 s.
 */
function coherenciaMedia(sel, seg) {
  const serie = serieCoherencia(sel, seg.inicio_s + ASENTAMIENTO_S, seg.fin_s);
  let suma = 0;
  for (const x of serie) suma += x.pct;
  const cuenta = serie.length;
  return cuenta ? suma / cuenta : null;
}

/** Métricas de siempre de un segmento con sus propios latidos, sin los primeros 30 s. */
function metricasBase(latidos, seg) {
  const sel = latidos.filter((l) => l.aceptado && l.t >= seg.inicio_s + ASENTAMIENTO_S && l.t < seg.fin_s)
    .sort((a, b) => a.t - b.t);
  if (!sel.length) return { pulso: null, rmssd: null, coherencia: null, amplitud: null, n: 0 };
  const rr = sel.map((l) => l.rr);
  return {
    pulso: rr.reduce((s, r) => s + 60000 / r, 0) / rr.length,
    rmssd: rmssd(rr),
    coherencia: coherenciaMedia(sel, seg),
    amplitud: seg.ritmo ? amplitudPorCiclo(sel, 60 / seg.ritmo) : null,
    n: sel.length,
  };
}

/** Una medida nueva que falla no tumba las demás: queda null (y nunca NaN). */
function seguro(fn) {
  try {
    const v = fn();
    if (v === undefined || (typeof v === 'number' && !Number.isFinite(v))) return null;
    return v;
  } catch {
    return null;
  }
}

/**
 * Métricas de un segmento: las de siempre más las medidas nuevas.
 * ctx: {guia, marcas, tAparicion, rmssdBase}. Si los latidos traen `tr` (alineados), el desfase
 * y la respuesta al color la usan; si no, usan `t`.
 */
export function metricasSegmento(latidos, seg, ctx = {}) {
  const base = metricasBase(latidos, seg);
  const lista = Array.isArray(latidos) ? latidos : [];
  const delSegmento = lista.filter((l) => l.t >= seg.inicio_s + ASENTAMIENTO_S && l.t < seg.fin_s)
    .sort((a, b) => a.t - b.t);
  const forma = seguro(() => medidasForma(delSegmento)) || {};
  const { guia, marcas, tAparicion, rmssdBase } = ctx || {};
  const minutos = (seg.fin_s - seg.inicio_s) / 60;
  return {
    ...base,
    tiempoCoherencia: seguro(() => tiempoHastaCoherencia(lista, seg)),
    frenado: seguro(() => forma.frenado),
    entropia: seguro(() => forma.entropia),
    dfaA1: seguro(() => forma.dfaA1),
    desfase: seguro(() => (seg.ritmo && Array.isArray(guia) ? desfasePulsoRespiracion(lista, guia, seg) : null)),
    respuesta: seguro(() => (Number.isFinite(tAparicion) ? respuestaColor(lista, tAparicion) : null)),
    distraccionesMin: seguro(() => (Array.isArray(marcas) && minutos > 0
      ? marcas.filter((m) => m && m.t >= seg.inicio_s && m.t < seg.fin_s).length / minutos
      : null)),
    reservaVagal: seguro(() => reservaVagal(base.rmssd, rmssdBase)),
  };
}

/** Mayor coherencia; si hay empate a ±5, la mayor amplitud. Sin datos: 6. */
export function elegirRitmo(resultados) {
  const v = resultados.filter((r) => r.coherencia !== null && r.coherencia !== undefined);
  if (!v.length) return 6;
  const mejor = Math.max(...v.map((r) => r.coherencia));
  const finalistas = v.filter((r) => mejor - r.coherencia <= 5);
  const amp = (r) => (r.amplitud === null || r.amplitud === undefined ? -Infinity : r.amplitud);
  return finalistas.reduce((a, b) => (amp(b) > amp(a) ? b : a)).ritmo;
}
