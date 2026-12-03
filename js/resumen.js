// Resumen de sesión, filas del historial y CSV.
import { rmssd, nivelReto } from './calc.js';
import { analizarDistracciones, reservaVagal } from './medidas.js';
import { textoEstimulos } from './programas.js';

const media = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const num = (x) => typeof x === 'number' && Number.isFinite(x);

const seguro = (fn) => { try { return fn() ?? null; } catch { return null; } };

/**
 * Resumen de la sesión. Las sesiones con `versionMetricas` ≥ 2 llevan además `medidas` (las del
 * único segmento medido, si hay uno solo), `reservaVagal` (contra `ctx.rmssdBase`) y `distracciones`.
 */
export function resumenSesion(sesion, latidos = [], segmentos = [], ctx = {}) {
  const lat = latidos || [];
  const pulsos = lat.filter((l) => num(l.pulso)).map((l) => l.pulso);
  const rr = lat.filter((l) => l.aceptado).map((l) => l.rr);
  const coh = (sesion.coherenciasPorSegundo || []).filter(num);
  const umbralAlta = nivelReto(sesion.nivelReto).alta; // sesiones sin nivel: 70, como siempre
  const r = {
    pulsoMedio: media(pulsos),
    rmssd: rr.length ? rmssd(rr) : null,
    coherenciaMedia: media(coh),
    pctAlta: coh.length ? (100 * coh.filter((c) => c >= umbralAlta).length) / coh.length : null,
    descartados: lat.filter((l) => !l.aceptado).length,
    parcial: !!sesion.parcial,
  };
  if (!(sesion.versionMetricas >= 2)) return r; // sesiones viejas: el resumen de siempre
  const medidos = (segmentos || []).filter((g) => g && g.medir !== false);
  r.medidas = medidos.length === 1 ? (medidos[0].metricas ?? null) : null;
  const rv = seguro(() => reservaVagal(r.rmssd, ctx?.rmssdBase));
  r.reservaVagal = num(rv) ? rv : null;
  // sin lista de marcas (sesión de antes del botón «Me distraje»): null, no «0 distracciones»
  r.distracciones = Array.isArray(sesion.marcas)
    ? seguro(() => analizarDistracciones(sesion.coherenciaSerie, sesion.marcas, sesion.duracion_s)) : null;
  return r;
}

export const columnasHistorial = ['fecha', 'modo', 'minutos', 'ritmo_guia', 'pulso_medio', 'rmssd_ms',
  'coherencia_media', 'descartados', 'archivo', 'persona', 'color', 'adaptativo', 'parcial',
  'tiempo_coherencia_s', 'amplitud', 'desfase_grados', 'acople', 'frenado_pct', 'entropia', 'dfa_a1',
  'reserva_vagal_pct', 'distracciones', 'reto', 'reactividad_lpm', 'reflejo_lpm', 'medio_camino_s',
  'vuelta_s', 'rebote_pct', 'interocepcion_pct', 'programa', 'luz_y_sonido', 'estres', 'energia', 'recuperacion'];

const redondear = (x, d) => (num(x) ? Number(x.toFixed(d)) : '');

export function filaHistorial(sesion, resumen) {
  const p = (n) => String(n).padStart(2, '0');
  const d = new Date(sesion.fecha);
  const valida = !Number.isNaN(d.getTime());
  const dia = valida ? `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` : '';
  const md = resumen.medidas || {};
  const rec = resumen.recuperacion || {};
  const sello = valida ? `${dia}_${p(d.getHours())}${p(d.getMinutes())}` : String(sesion.fecha);
  return {
    // hora local «AAAA-MM-DD HH:MM», como historial.csv de la Mac
    fecha: valida ? `${dia} ${p(d.getHours())}:${p(d.getMinutes())}` : String(sesion.fecha),
    modo: sesion.tipo,
    minutos: sesion.minutos ?? '',
    ritmo_guia: sesion.ritmo ?? '',
    pulso_medio: redondear(resumen.pulsoMedio, 0),
    rmssd_ms: redondear(resumen.rmssd, 1),
    coherencia_media: redondear(resumen.coherenciaMedia, 0),
    descartados: resumen.descartados ?? '',
    archivo: `${sello}_${sesion.tipo}`,
    persona: sesion.persona ?? '',
    color: sesion.color ? sesion.color.nombre : '',
    adaptativo: sesion.adaptativo ? 1 : 0,
    parcial: sesion.parcial ? 1 : 0,
    tiempo_coherencia_s: redondear(md.tiempoCoherencia, 1),
    amplitud: redondear(md.amplitud, 1),
    desfase_grados: redondear(md.desfase?.grados, 0),
    acople: redondear(md.desfase?.acople, 2),
    frenado_pct: redondear(md.frenado, 0),
    entropia: redondear(md.entropia, 3),
    dfa_a1: redondear(md.dfaA1, 3),
    reserva_vagal_pct: redondear(resumen.reservaVagal, 0),
    distracciones: redondear(resumen.distracciones?.marcas, 0),
    // recuperación e interocepción: vacías en los demás tipos
    reto: sesion.reto ?? '',
    reactividad_lpm: redondear(rec.reactividad, 1),
    reflejo_lpm: redondear(rec.reflejo, 1),
    medio_camino_s: redondear(rec.medioCamino, 1),
    vuelta_s: redondear(rec.vuelta, 1),
    rebote_pct: redondear(rec.rebote, 0),
    interocepcion_pct: redondear(resumen.interocepcion?.precision, 0),
    programa: sesion.programa ?? '',
    luz_y_sonido: textoEstimulos(sesion.estimulos),
    // chequeo diario: vacías en los demás tipos
    estres: redondear(resumen.chequeo?.puntajes?.estres, 0),
    energia: redondear(resumen.chequeo?.puntajes?.energia, 0),
    recuperacion: redondear(resumen.chequeo?.puntajes?.recuperacion, 0),
  };
}

function celda(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function aCSV(filas, columnas) {
  return [columnas.join(','), ...filas.map((f) => columnas.map((c) => celda(f[c])).join(','))].join('\n');
}
