// Medidas de recuperación tras un reto (cálculo mental, frío, inmersión).
// Entradas "alineadas": {t, rr, aceptado, tr?}; tr = segundos reales (si falta, t).
// Todo valor sin datos suficientes es null; nunca NaN ni excepciones.
import { rmssd } from './calc.js';

const tiempo = (l) => (Number.isFinite(l.tr) ? l.tr : l.t);
const num = (x) => typeof x === 'number' && Number.isFinite(x);

function aceptadosEn(alineados, desde, hasta) {
  return (alineados || []).filter((l) => {
    if (!l || !l.aceptado || !(l.rr > 0)) return false;
    const t = tiempo(l);
    return num(t) && t >= desde && t <= hasta;
  });
}

// desde: ignora latidos anteriores (para no mezclar la calma con el reto).
// minLatidos: con menos latidos aceptados en la ventana de 5 s, null.
function pulsoDesde(alineados, t, desde, minLatidos = 1) {
  let suma = 0, n = 0;
  for (const l of alineados || []) {
    if (!l || !l.aceptado || !(l.rr > 0)) continue;
    const x = tiempo(l);
    if (num(x) && x > t - 5 && x <= t && x >= desde) { suma += 60000 / l.rr; n++; }
  }
  return n && n >= minLatidos ? suma / n : null;
}

const MIN_LATIDOS_EXTREMO = 3; // un segundo cuenta para el pico o el mínimo solo con ≥ 3 latidos en su ventana

export function pulsoMovil(alineados, t) {
  return pulsoDesde(alineados, t, -Infinity);
}

const NULOS = () => ({ base: null, rmssdBase: null, reactividad: null, reflejo: null, tReflejo: null, medioCamino: null, vuelta: null, rebote: null });

// Extremo (máx. o mín.) de pulsoMovil por segundos enteros en [desde, hasta].
function extremo(alineados, desde, hasta, tipo) {
  // solo latidos del propio intervalo (tr >= desde)
  let mejor = null, seg = null;
  for (let s = Math.ceil(desde); s <= Math.floor(hasta); s++) {
    const p = pulsoDesde(alineados, s, desde, MIN_LATIDOS_EXTREMO);
    if (p === null) continue;
    if (mejor === null || (tipo === 'max' ? p > mejor : p < mejor)) { mejor = p; seg = s; }
  }
  return mejor === null ? null : { valor: mejor, seg };
}

export function medidasRecuperacion(alineados, { calmaFin, retoInicio, retoFin, fin, reto } = {}) {
  const m = NULOS();
  if (![calmaFin, retoInicio, retoFin, fin].every(num)) return m;
  const enBase = aceptadosEn(alineados, calmaFin - 60, calmaFin);
  if (!enBase.length) return m;
  const base = enBase.reduce((a, l) => a + 60000 / l.rr, 0) / enBase.length;
  m.base = base;
  m.rmssdBase = rmssd(enBase.map((l) => l.rr));

  let ext = null; // {valor, tipo}
  if (reto === 'calculo' || reto === 'inmersion') {
    const pico = extremo(alineados, retoInicio, retoFin + 30, 'max');
    if (pico) { m.reactividad = pico.valor - base; ext = { valor: pico.valor, tipo: 'max', seg: pico.seg }; }
  }
  if (reto === 'frio' || reto === 'inmersion') {
    const min = extremo(alineados, retoInicio, retoFin, 'min');
    if (min) {
      m.reflejo = base - min.valor;
      m.tReflejo = min.seg - retoInicio;
      if (reto === 'frio') ext = { valor: min.valor, tipo: 'min', seg: min.seg };
    }
  }

  if (ext) {
    const mitad = (ext.valor + base) / 2;
    const ini = ext.tipo === 'max' ? Math.max(Math.ceil(retoFin), ext.seg) : Math.ceil(retoFin);
    for (let s = ini; s <= Math.floor(fin); s++) {
      const p = pulsoMovil(alineados, s);
      if (p === null) continue;
      if (ext.tipo === 'max' ? p <= mitad : p >= mitad) { m.medioCamino = s - retoFin; break; }
    }
  }

  // vuelta: 10 s seguidos con |pulso - base| <= 2
  const sMax = Math.floor(fin);
  let racha = 0;
  for (let s = Math.ceil(retoFin); s <= sMax; s++) {
    const p = pulsoMovil(alineados, s);
    if (p !== null && Math.abs(p - base) <= 2) {
      racha++;
      if (racha === 10) { m.vuelta = s - 9 - retoFin; break; }
    } else racha = 0;
  }

  const rFin = rmssd(aceptadosEn(alineados, fin - 120, fin).map((l) => l.rr));
  if (rFin !== null && num(m.rmssdBase) && m.rmssdBase > 0) m.rebote = 100 * (rFin / m.rmssdBase - 1);
  return m;
}
