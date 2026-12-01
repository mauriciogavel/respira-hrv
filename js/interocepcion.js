// Interocepción: conteo de latidos contra latidos reales. Nulo si faltan datos.

const tiempo = (l) => (Number.isFinite(l.tr) ? l.tr : l.t);
const num = (x) => typeof x === 'number' && Number.isFinite(x);

export function tandaValida(alineados, inicio, fin) {
  if (!num(inicio) || !num(fin)) return false;
  const ts = (alineados || []).filter(Boolean).map(tiempo).filter((t) => num(t) && t >= inicio && t <= fin).sort((a, b) => a - b);
  if (!ts.length) return false;
  const puntos = [inicio, ...ts, fin];
  for (let i = 1; i < puntos.length; i++) if (puntos[i] - puntos[i - 1] > 3) return false;
  return true;
}

function enteroNoNegativo(v) {
  if (typeof v === 'number') return Number.isInteger(v) && v >= 0 ? v : null;
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number(v.trim());
  return null;
}

export function puntuarTanda(alineados, inicio, fin, contado) {
  const real = (alineados || []).filter((l) => {
    if (!l || !(l.rr >= 300 && l.rr <= 2000)) return false;
    const t = tiempo(l);
    return num(t) && t >= inicio && t < fin;
  }).length;
  const c = enteroNoNegativo(contado);
  const precision = c === null || real === 0 ? null : Math.max(0, 1 - Math.abs(real - c) / real);
  return { real, contado: c, precision };
}

const media = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function resumenInterocepcion(tandas) {
  const validas = (tandas || []).filter((t) => t && t.valida && num(t.precision));
  if (!validas.length) return { precision: null, confianza: null, n: 0 };
  const p = media(validas.map((t) => t.precision));
  return {
    precision: p * 100,
    confianza: media(validas.map((t) => t.confianza).filter(num)),
    n: validas.length,
  };
}
