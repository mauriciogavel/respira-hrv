// Resumen de sesión, filas del historial y CSV.
import { rmssd } from './calc.js';
import { analizarDistracciones, reservaVagal } from './medidas.js';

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
  const r = {
    pulsoMedio: media(pulsos),
    rmssd: rr.length ? rmssd(rr) : null,
    coherenciaMedia: media(coh),
    pctAlta: coh.length ? (100 * coh.filter((c) => c >= 70).length) / coh.length : null,
    descartados: lat.filter((l) => !l.aceptado).length,
    parcial: !!sesion.parcial,
  };
  if (!(sesion.versionMetricas >= 2)) return r; // sesiones viejas: el resumen de siempre
  const medidos = (segmentos || []).filter((g) => g && g.medir !== false);
  r.medidas = medidos.length === 1 ? (medidos[0].metricas ?? null) : null;
  const rv = seguro(() => reservaVagal(r.rmssd, ctx?.rmssdBase));
  r.reservaVagal = num(rv) ? rv : null;
  r.distracciones = seguro(() => analizarDistracciones(sesion.coherenciaSerie, sesion.marcas, sesion.duracion_s));
  return r;
}

export const columnasHistorial = ['fecha', 'modo', 'minutos', 'ritmo_guia', 'pulso_medio', 'rmssd_ms',
  'coherencia_media', 'descartados', 'archivo', 'persona', 'color', 'adaptativo', 'parcial'];

const redondear = (x, d) => (num(x) ? Number(x.toFixed(d)) : '');

export function filaHistorial(sesion, resumen) {
  const p = (n) => String(n).padStart(2, '0');
  const d = new Date(sesion.fecha);
  const valida = !Number.isNaN(d.getTime());
  const dia = valida ? `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` : '';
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
