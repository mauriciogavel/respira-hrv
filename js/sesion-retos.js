// Partes del motor para las sesiones de Interocepción y Recuperación: plan con segmentos
// abiertos, cobertura sin el tiempo en el agua y medidas al cerrar. Funciones puras.
import { planSesion, tiemposPlan, piezasTanda, piezaAviso } from './guia.js';
import { alinearLatidos } from './alinear.js';
import { medidasRecuperacion } from './retos.js';
import { tandaValida, puntuarTanda, resumenInterocepcion } from './interocepcion.js';

export const REPETICIONES_MAX = 2;
const FUERA_DE_COBERTURA = new Set(['entrar', 'agua']); // dentro del agua la señal casi no pasa

const num = (x) => typeof x === 'number' && Number.isFinite(x);
const numONulo = (x) => (num(x) ? x : null);

export const conPlanVivo = (tipo) => tipo === 'interocepcion' || tipo === 'recuperacion';

/** Suma de las duraciones fijas (los abiertos cuentan 0), en segundos. */
export function segundosFijos(plan) {
  return plan.reduce((acc, g) => acc + (g.abierto ? 0 : num(g.dur_s) ? g.dur_s : 0), 0);
}

/** Copia del plan que se puede guardar en JSON: lo que no es finito queda null. */
export function planGuardable(plan) {
  return plan.map((g) => ({ ...g, inicio_s: numONulo(g.inicio_s), fin_s: numONulo(g.fin_s) }));
}

/** Plan vivo desde uno guardado: null vuelve a Infinity (segmento abierto o aún no alcanzado). */
export function planDeGuardada(s) {
  try {
    if (Array.isArray(s.plan)) {
      return s.plan.map((g) => ({ ...g, inicio_s: g.inicio_s ?? Infinity, fin_s: g.fin_s ?? Infinity }));
    }
    if (s.tipo === 'recuperacion') {
      return planSesion('recuperacion', {
        reto: s.reto, guiada: !!s.guiada, ritmo: s.ritmo ?? 6, ...(s.colorRecuperacion ? { color: s.colorRecuperacion } : {}),
      });
    }
    return planSesion(s.tipo, { color: s.color });
  } catch {
    return [];
  }
}

/** Cierra el segmento abierto `i` en `t` y corre los siguientes. */
export function cerrarSegmento(plan, i, t) {
  const g = plan[i];
  g.dur_s = Math.max(0, t - g.inicio_s);
  delete g.abierto;
  tiemposPlan(plan);
}

/** Cambia la pregunta que sigue a la tanda `i` por aviso + preparación + la misma tanda + pregunta. */
export function repetirTanda(plan, i) {
  const tanda = plan[i];
  const sig = plan[i + 1];
  if (!sig || sig.clase !== 'pregunta') return false;
  plan.splice(i + 1, 1, piezaAviso(tanda.color), ...piezasTanda(tanda.dur_s, tanda.color));
  tiemposPlan(plan);
  return true;
}

/** ¿La tanda tuvo señal sin huecos de más de 3 s? Con los latidos recibidos hasta ahora. */
export function tandaConSenal(latidos, inicio, fin) {
  try {
    return tandaValida(alinearLatidos(latidos), inicio, fin);
  } catch {
    return false;
  }
}

/**
 * Fracción del tiempo con latidos aceptados. No cuenta el tiempo de los segmentos `entrar` y
 * `agua` (ni en el total ni en lo aceptado). Sin esos segmentos es la cuenta de siempre.
 */
export function coberturaDe(latidos, tFin, plan = []) {
  const fuera = (plan || []).filter((g) => g && FUERA_DE_COBERTURA.has(g.clase) && num(g.inicio_s))
    .map((g) => [Math.max(0, g.inicio_s), Math.min(tFin, num(g.fin_s) ? g.fin_s : Infinity)])
    .filter(([a, b]) => b > a);
  const aceptados = latidos.filter((l) => l.aceptado);
  if (!fuera.length) {
    const tiempoAceptado = aceptados.reduce((acc, l) => acc + l.rr, 0) / 1000;
    return tFin > 0 ? Math.round(Math.min(1, tiempoAceptado / tFin) * 100) / 100 : 0;
  }
  const dentro = (t) => fuera.some(([a, b]) => t >= a && t < b);
  const total = tFin - fuera.reduce((acc, [a, b]) => acc + (b - a), 0);
  const tiempoAceptado = aceptados.filter((l) => !dentro(l.t)).reduce((acc, l) => acc + l.rr, 0) / 1000;
  return total > 0 ? Math.round(Math.min(1, tiempoAceptado / total) * 100) / 100 : 0;
}

const RECUPERACION_NULA = () => ({
  base: null, rmssdBase: null, reactividad: null, reflejo: null, tReflejo: null, medioCamino: null, vuelta: null, rebote: null,
});

/** Tiempos del reto en el plan final; en inmersión el reto es el tiempo en el agua. */
export function tiemposReto(plan, reto, fin) {
  const calma = plan.find((g) => g.clase === 'calma');
  const r = plan.find((g) => g.clase === (reto === 'inmersion' ? 'agua' : 'reto'));
  return { calmaFin: calma?.fin_s, retoInicio: r?.inicio_s, retoFin: r?.fin_s, fin, reto };
}

/**
 * Medidas propias de estos tipos al cerrar (latidos ordenados por t). Devuelve
 * {recuperacion?, interocepcion?, tandas?}; nunca lanza ni da NaN.
 */
export function medidasRetos(sesion, plan, latidos, tFin) {
  const out = {};
  let alineados;
  try { alineados = alinearLatidos(latidos); } catch { alineados = latidos; }
  if (sesion.tipo === 'recuperacion') {
    let m;
    try { m = medidasRecuperacion(alineados, tiemposReto(plan, sesion.reto, tFin)); } catch { m = null; }
    const nula = RECUPERACION_NULA();
    out.recuperacion = Object.fromEntries(Object.keys(nula).map((k) => [k, numONulo(m?.[k])]));
  }
  if (sesion.tipo === 'interocepcion') {
    out.tandas = (sesion.tandas || []).map((t) => puntuar(alineados, t));
    let r;
    try { r = resumenInterocepcion(out.tandas); } catch { r = null; }
    out.interocepcion = { precision: numONulo(r?.precision), confianza: numONulo(r?.confianza), n: r?.n ?? 0 };
  }
  return out;
}

/** Vuelve a puntuar una tanda con todos los latidos alineados. */
function puntuar(alineados, t) {
  try {
    const p = puntuarTanda(alineados, t.inicio, t.fin, t.contado);
    return { ...t, valida: tandaValida(alineados, t.inicio, t.fin), contado: p.contado, real: p.real,
      precision: numONulo(p.precision) };
  } catch {
    return { ...t, valida: false, real: null, precision: null };
  }
}

/** Confianza como número (0–10) o null. */
export function confianzaDe(x) {
  if (x === null || x === undefined || x === '') return null;
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
}
