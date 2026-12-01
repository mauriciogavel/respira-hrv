// Comparación de coherencia y RMSSD por color.
import { ESPECTRO } from './colores.js';

const num = (x) => typeof x === 'number' && Number.isFinite(x);
const MIN_LATIDOS_BLOQUE = 60; // un bloque con menos latidos medidos no cuenta

function estadisticas(valores) {
  const v = valores.filter(num);
  const n = v.length;
  if (!n) return { media: null, min: null, max: null, n, pocosDatos: true };
  return { media: v.reduce((s, x) => s + x, 0) / n, min: Math.min(...v), max: Math.max(...v), n, pocosDatos: n < 5 };
}

export function compararColores(sesiones, segmentos, { fuente = 'ambas', incluirAdaptativas = false } = {}) {
  const puntos = [];
  if (fuente === 'entre' || fuente === 'ambas') {
    for (const s of sesiones) {
      if (s.tipo !== 'color' || s.parcial || !s.color) continue;
      if (s.adaptativo && !incluirAdaptativas) continue;
      puntos.push({ color: s.color, coherencia: s.resumen?.coherenciaMedia, rmssd: s.resumen?.rmssd, ritmo: s.ritmo });
    }
  }
  if (fuente === 'dentro' || fuente === 'ambas') {
    const bloques = new Set(sesiones.filter((s) => s.tipo === 'bloques').map((s) => s.id));
    for (const g of segmentos) {
      if (g.medir !== true || !bloques.has(g.sesionId) || !g.color) continue;
      if (!((g.metricas?.n ?? 0) >= MIN_LATIDOS_BLOQUE)) continue;
      puntos.push({ color: g.color, coherencia: g.metricas?.coherencia, rmssd: g.metricas?.rmssd, ritmo: g.ritmo });
    }
  }
  const grupos = new Map();
  for (const p of puntos) {
    const clave = p.color.hex.toLowerCase();
    if (!grupos.has(clave)) grupos.set(clave, { color: p.color.nombre, hex: p.color.hex, pts: [] });
    grupos.get(clave).pts.push(p);
  }
  const orden = (hex) => ESPECTRO.findIndex((c) => c.hex.toLowerCase() === hex.toLowerCase());
  return [...grupos.values()]
    .map((g) => {
      const coherencia = estadisticas(g.pts.map((p) => p.coherencia));
      const rmssd = estadisticas(g.pts.map((p) => p.rmssd));
      return {
        color: g.color,
        hex: g.hex,
        n: g.pts.length,
        coherencia,
        rmssd,
        pocosDatos: coherencia.pocosDatos || rmssd.pocosDatos,
        ritmos: [...new Set(g.pts.map((p) => p.ritmo).filter(num))].sort((a, b) => a - b),
      };
    })
    .sort((a, b) => {
      const ia = orden(a.hex), ib = orden(b.hex);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.color.localeCompare(b.color, 'es');
    });
}
