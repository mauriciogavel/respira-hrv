// Comparación de coherencia y RMSSD por color.
import { ESPECTRO } from './colores.js';

const num = (x) => typeof x === 'number' && Number.isFinite(x);
const MIN_LATIDOS_BLOQUE = 60; // un bloque con menos latidos medidos no cuenta

/** Media circular en grados (para ángulos como el desfase); min y max quedan tal cual. */
function estadisticasCirculares(valores) {
  const est = estadisticas(valores);
  const v = valores.filter(num);
  if (!v.length) return est;
  const r = (g) => g * Math.PI / 180;
  const sen = v.reduce((a, g) => a + Math.sin(r(g)), 0) / v.length;
  const cos = v.reduce((a, g) => a + Math.cos(r(g)), 0) / v.length;
  return { ...est, media: Math.atan2(sen, cos) * 180 / Math.PI };
}

function estadisticas(valores) {
  const v = valores.filter(num);
  const n = v.length;
  if (!n) return { media: null, min: null, max: null, n, pocosDatos: true };
  return { media: v.reduce((s, x) => s + x, 0) / n, min: Math.min(...v), max: Math.max(...v), n, pocosDatos: n < 5 };
}

/** Valor numérico de una medida en un objeto de medidas (desfase → grados). */
function valorMedida(medidas, medida) {
  const v = medidas?.[medida];
  if (medida === 'desfase') return num(v?.grados) ? v.grados : null;
  return num(v) ? v : null;
}

export function compararColores(sesiones, segmentos, { fuente = 'ambas', incluirAdaptativas = false, medida = 'coherencia' } = {}) {
  const puntos = [];
  if (fuente === 'entre' || fuente === 'ambas') {
    for (const s of sesiones) {
      if (s.tipo !== 'color' || s.parcial || !s.color) continue;
      if (s.adaptativo && !incluirAdaptativas) continue;
      const propios = { coherencia: s.resumen?.coherenciaMedia, rmssd: s.resumen?.rmssd };
      const valor = medida in propios ? propios[medida] : valorMedida(s.resumen?.medidas, medida);
      puntos.push({ color: s.color, coherencia: propios.coherencia, rmssd: propios.rmssd, valor, ritmo: s.ritmo });
    }
  }
  if (fuente === 'dentro' || fuente === 'ambas') {
    const bloques = new Set(sesiones.filter((s) => s.tipo === 'bloques').map((s) => s.id));
    for (const g of segmentos) {
      if (g.medir !== true || !bloques.has(g.sesionId) || !g.color) continue;
      if (!((g.metricas?.n ?? 0) >= MIN_LATIDOS_BLOQUE)) continue;
      puntos.push({ color: g.color, coherencia: g.metricas?.coherencia, rmssd: g.metricas?.rmssd, valor: valorMedida(g.metricas, medida), ritmo: g.ritmo });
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
      const valores = g.pts.map((p) => p.valor);
      return {
        color: g.color,
        valor: (medida === 'desfase' ? estadisticasCirculares : estadisticas)(valores),
        llegaron: valores.filter(num).length,
        total: valores.length,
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

const NOMBRES_RETO = { calculo: 'Cálculo mental', frio: 'Frío en la cara', inmersion: 'Inmersión en agua fría' };
export const ORDEN_RETOS = ['calculo', 'frio', 'inmersion'];
export const nombreReto = (r) => NOMBRES_RETO[r] || r;

/** Media punto a punto de las curvas de respuesta al color de los bloques medidos, por color. */
export function curvasRespuesta(sesiones, segmentos) {
  const bloques = new Set(sesiones.filter((s) => s.tipo === 'bloques').map((s) => s.id));
  const grupos = new Map();
  for (const g of segmentos) {
    if (g.medir !== true || !bloques.has(g.sesionId) || !g.color) continue;
    if (!((g.metricas?.n ?? 0) >= MIN_LATIDOS_BLOQUE)) continue;
    const curva = g.metricas?.respuesta?.curva;
    if (!Array.isArray(curva)) continue;
    const clave = g.color.hex.toLowerCase();
    if (!grupos.has(clave)) grupos.set(clave, { color: g.color.nombre, hex: g.color.hex, curvas: [] });
    grupos.get(clave).curvas.push(curva);
  }
  const orden = (hex) => ESPECTRO.findIndex((c) => c.hex.toLowerCase() === hex.toLowerCase());
  return [...grupos.values()].map((g) => {
    const largo = Math.max(...g.curvas.map((c) => c.length));
    const curva = Array.from({ length: largo }, (_, i) => {
      const v = g.curvas.map((c) => c[i]).filter(num);
      return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
    });
    return { color: g.color, hex: g.hex, curva, n: g.curvas.length, pocosDatos: g.curvas.length < 5 };
  }).sort((a, b) => {
    const ia = orden(a.hex), ib = orden(b.hex);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return a.color.localeCompare(b.color, 'es');
  });
}

/** Sesiones de recuperación completas, agrupadas por reto y por color de guía («Libre» sin guía). */
export function compararRecuperacion(sesiones) {
  const grupos = new Map();
  for (const s of sesiones) {
    if (s.tipo !== 'recuperacion' || s.parcial || !s.reto) continue;
    const c = s.guiada && s.colorRecuperacion ? s.colorRecuperacion : null;
    const grupo = c ? c.nombre : 'Libre';
    const clave = `${s.reto}|${grupo}`;
    if (!grupos.has(clave)) grupos.set(clave, { reto: s.reto, grupo, hex: c ? c.hex : null, recs: [] });
    grupos.get(clave).recs.push(s.resumen?.recuperacion || {});
  }
  const campo = (g, k) => estadisticas(g.recs.map((r) => r[k]));
  return [...grupos.values()].map((g) => ({
    reto: g.reto, grupo: g.grupo, hex: g.hex, n: g.recs.length,
    reactividad: campo(g, 'reactividad'), reflejo: campo(g, 'reflejo'), medioCamino: campo(g, 'medioCamino'),
    vuelta: campo(g, 'vuelta'), rebote: campo(g, 'rebote'),
  })).sort((a, b) => ORDEN_RETOS.indexOf(a.reto) - ORDEN_RETOS.indexOf(b.reto)
    || (a.grupo === 'Libre' ? -1 : b.grupo === 'Libre' ? 1 : a.grupo.localeCompare(b.grupo, 'es')));
}

/** Precisión de interocepción de la más vieja a la más nueva (sesiones completas). */
export function historialInterocepcion(sesiones) {
  return sesiones
    .filter((s) => s.tipo === 'interocepcion' && !s.parcial && num(s.resumen?.interocepcion?.precision))
    .map((s) => ({ fecha: s.fecha, precision: s.resumen.interocepcion.precision, confianza: s.resumen.interocepcion.confianza ?? null }))
    .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
}
