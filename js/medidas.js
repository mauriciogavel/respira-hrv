// Medidas de forma del ritmo cardíaco (frenado, entropía muestral, DFA α1).
// Importa de calc.js y de perfiles.js (sin DOM).
import { coherencia } from './calc.js';
import { mismoPerfil } from './perfiles.js';

// Pares [rr_i, rr_i+1] donde ambos están aceptados y son vecinos en el arreglo original.
export function paresConsecutivos(latidos) {
  const pares = [];
  for (let i = 0; i + 1 < latidos.length; i++) {
    if (latidos[i].aceptado && latidos[i + 1].aceptado) pares.push([latidos[i].rr, latidos[i + 1].rr]);
  }
  return pares;
}

// Porcentaje de la energía de los cambios que corresponde a los aumentos de R-R (frenado).
export function frenadoGuzik(latidos) {
  const pares = paresConsecutivos(latidos);
  if (pares.length < 60) return null;
  let sube = 0, total = 0;
  for (const [a, b] of pares) {
    const d = b - a;
    if (d === 0) continue;
    total += d * d;
    if (d > 0) sube += d * d;
  }
  return total === 0 ? null : (100 * sube) / total;
}

// Entropía muestral (Richman y Moorman): −ln(A/B), r = factorR · σ poblacional.
export function entropiaMuestral(rr, m = 2, factorR = 0.2) {
  const n = rr.length;
  if (n < 150) return null;
  const media = rr.reduce((s, v) => s + v, 0) / n;
  const r = factorR * Math.sqrt(rr.reduce((s, v) => s + (v - media) ** 2, 0) / n);
  const cuenta = (largo) => {
    let c = 0;
    for (let i = 0; i < n - m; i++) {
      for (let j = i + 1; j < n - m; j++) {
        let ok = true;
        for (let k = 0; k < largo; k++) {
          if (Math.abs(rr[i + k] - rr[j + k]) > r) { ok = false; break; }
        }
        if (ok) c++;
      }
    }
    return c;
  };
  const b = cuenta(m);
  const a = cuenta(m + 1);
  if (a === 0 || b === 0) return null;
  return -Math.log(a / b);
}

// DFA α1: pendiente de log10 F(n) contra log10 n para n = 4..16.
export function dfaAlfa1(rr) {
  const N = rr.length;
  if (N < 120) return null;
  const media = rr.reduce((s, v) => s + v, 0) / N;
  const y = new Array(N);
  let acum = 0;
  for (let i = 0; i < N; i++) { acum += rr[i] - media; y[i] = acum; }
  const xs = [], ys = [];
  for (let n = 4; n <= 16; n++) {
    const cajas = Math.floor(N / n);
    let residuos = 0;
    for (let c = 0; c < cajas; c++) {
      const ini = c * n;
      let sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (let k = 0; k < n; k++) { sx += k; sy += y[ini + k]; sxx += k * k; sxy += k * y[ini + k]; }
      const pend = (n * sxy - sx * sy) / (n * sxx - sx * sx);
      const ord = (sy - pend * sx) / n;
      for (let k = 0; k < n; k++) residuos += (y[ini + k] - (pend * k + ord)) ** 2;
    }
    const f = Math.sqrt(residuos / (cajas * n));
    if (!(f > 0) || !Number.isFinite(f)) return null; // serie constante o con valores no numéricos
    xs.push(Math.log10(n));
    ys.push(Math.log10(f));
  }
  const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
  const my = ys.reduce((s, v) => s + v, 0) / ys.length;
  let num = 0, den = 0;
  for (let i = 0; i < xs.length; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2; }
  const alfa = num / den;
  return Number.isFinite(alfa) ? alfa : null;
}

// Medidas de un segmento: usa los aceptados en orden; entropía y α1 se anulan si más de 5 % está descartado.
export function medidasForma(latidosSegmento) {
  const total = latidosSegmento.length;
  const aceptados = latidosSegmento.filter((l) => l.aceptado).map((l) => l.rr);
  const muchosDescartados = total === 0 || (total - aceptados.length) / total > 0.05;
  return {
    frenado: frenadoGuzik(latidosSegmento),
    entropia: muchosDescartados ? null : entropiaMuestral(aceptados),
    dfaA1: muchosDescartados ? null : dfaAlfa1(aceptados),
  };
}

// ---------- Coherencia, fase, color, distracción y reserva ----------

const SERIE_S = 120;   // latidos que se pasan a coherencia() cada segundo (ella recorta a 64 s)
const FRESCO_S = 3;    // un segundo sin latidos recientes (banda caída) no cuenta

const tiempoReal = (l) => (l.tr ?? l.t);

// Un valor de coherencia por cada segundo del reloj de latidos en (desde_s, hasta_s],
// con los latidos aceptados ordenados `sel` (los mismos que usa coherenciaMedia).
export function serieCoherencia(sel, desde_s, hasta_s) {
  const ts = sel.map((l) => l.t);
  const rr = sel.map((l) => l.rr);
  const out = [];
  let ini = 0;
  let fin = 0;
  for (let s = desde_s + 1; s <= hasta_s + 1e-9; s += 1) {
    while (fin < ts.length && ts[fin] <= s) fin++;
    if (fin === 0 || s - ts[fin - 1] > FRESCO_S) continue;
    while (ts[ini] < s - SERIE_S) ini++;
    const c = coherencia(ts.slice(ini, fin), rr.slice(ini, fin));
    if (c) out.push({ s, pct: c.pct });
  }
  return out;
}

// Segundos desde el inicio del segmento hasta el primer momento en que la coherencia
// se mantiene ≥ umbral durante `sostenido` segundos seguidos.
export function tiempoHastaCoherencia(latidos, seg, umbral = 70, sostenido = 10) {
  const sel = latidos.filter((l) => l.aceptado && l.t >= seg.inicio_s && l.t < seg.fin_s)
    .sort((a, b) => a.t - b.t);
  if (!sel.length) return null;
  const serie = serieCoherencia(sel, seg.inicio_s, seg.fin_s);
  for (let i = 0; i + sostenido <= serie.length; i++) {
    let ok = true;
    for (let k = 0; k < sostenido; k++) {
      if (Math.abs(serie[i + k].s - (serie[i].s + k)) > 1e-6 || !(serie[i + k].pct >= umbral)) { ok = false; break; }
    }
    if (ok) return serie[i].s - seg.inicio_s;
  }
  return null;
}

// Pulso instantáneo (60000/rr, situado en tr) interpolado en cada tiempo; null si el latido
// aceptado más cercano, antes o después, está a más de 3 s.
export function pulsoEn(alineados, tiempos) {
  const pts = (alineados || []).filter((l) => l.aceptado && l.rr > 0)
    .map((l) => ({ t: tiempoReal(l), p: 60000 / l.rr }))
    .filter((q) => Number.isFinite(q.t) && Number.isFinite(q.p))
    .sort((a, b) => a.t - b.t);
  let j = 0;
  return tiempos.map((t) => {
    if (!pts.length || !Number.isFinite(t)) return null;
    while (j + 1 < pts.length && pts[j + 1].t <= t) j++;   // tiempos crecientes: j avanza
    while (j > 0 && pts[j].t > t) j--;
    const a = pts[j].t <= t ? pts[j] : null;
    const b = a ? pts[j + 1] : pts[j];
    if (!a || (!b && a.t < t)) return null;
    if (a && a.t === t) return a.p;
    if (!b) return null;
    if (t - a.t > 3 || b.t - t > 3) return null;
    return a.p + ((b.p - a.p) * (t - a.t)) / (b.t - a.t);
  });
}

// Fase acumulada de la guía (ciclos) en t, interpolada entre los puntos que rodean a t.
export function cicloEn(guia, t) {
  if (!Array.isArray(guia) || guia.length < 1 || !Number.isFinite(t)) return null;
  let a = null;
  let b = null;
  for (const g of guia) {
    if (g.t <= t) a = g;
    if (g.t >= t) { b = g; break; }
  }
  if (!a || !b) return null;
  if (b.t === a.t) return Number.isFinite(a.ciclos) ? a.ciclos : null;
  if (b.ciclos < a.ciclos) return null;   // la guía se reinició (Observa, Pausa): entre medio no hubo guía
  if (a.ritmo !== b.ritmo && b.t - a.t > 1.5) return null;
  const c = a.ciclos + ((b.ciclos - a.ciclos) * (t - a.t)) / (b.t - a.t);
  return Number.isFinite(c) ? c : null;
}

const PASO_FASE_S = 0.25;
const MIN_MUESTRAS_CICLO = 4;

// Cuánto se adelanta el pulso al volumen de aire (pico del volumen en x = 0,5 del ciclo).
export function desfasePulsoRespiracion(alineados, guia, seg) {
  if (!Array.isArray(guia) || guia.length < 2 || !Array.isArray(alineados) || !alineados.length) return null;
  const tiempos = [];
  for (let t = seg.inicio_s + 30; t < seg.fin_s - 1e-9; t += PASO_FASE_S) tiempos.push(t);
  const pulso = pulsoEn(alineados, tiempos);
  const m = tiempos.map((t, i) => ({ c: cicloEn(guia, t), p: pulso[i] }));
  let sumC = 0;
  let sumS = 0;
  let n = 0;
  let i = 0;
  while (i < m.length) {
    if (m[i].c === null) { i++; continue; }
    const k = Math.floor(m[i].c);
    let j = i;
    while (j < m.length && m[j].c !== null && Math.floor(m[j].c) === k) j++;
    const grupo = m.slice(i, j);
    const antes = i > 0 ? m[i - 1] : null;
    const despues = j < m.length ? m[j] : null;
    const entero = antes && antes.c !== null && antes.c < k && despues && despues.c !== null && despues.c >= k + 1;
    if (entero && grupo.length >= MIN_MUESTRAS_CICLO && grupo.every((q) => q.p !== null)) {
      const media = grupo.reduce((a, q) => a + q.p, 0) / grupo.length;
      let re = 0;
      let im = 0;
      for (const q of grupo) {
        const ang = 2 * Math.PI * (q.c - k);
        re += (q.p - media) * Math.cos(ang);
        im -= (q.p - media) * Math.sin(ang);
      }
      if (re !== 0 || im !== 0) {
        const xP = ((-Math.atan2(im, re) / (2 * Math.PI)) % 1 + 1) % 1;
        const adelanto = 0.5 - xP;
        sumC += Math.cos(2 * Math.PI * adelanto);
        sumS += Math.sin(2 * Math.PI * adelanto);
        n++;
      }
    }
    i = Math.max(j, i + 1);
  }
  if (n < 3) return null;
  const acople = Math.hypot(sumC, sumS) / n;
  const ciclos = Math.atan2(sumS, sumC) / (2 * Math.PI);
  return {
    grados: 360 * ciclos,
    segundos: seg.ritmo > 0 ? (ciclos * 60) / seg.ritmo : null,
    acople,
  };
}

// Ritmo en que el desfase cruza cero: recta grados = a + b·ritmo con los puntos de acople ≥ 0,3.
export function ajusteResonancia(puntos) {
  const v = (puntos || []).filter((p) => p && p.acople >= 0.3 && Number.isFinite(p.ritmo) && Number.isFinite(p.grados));
  if (v.length < 3) return null;
  const n = v.length;
  const xm = v.reduce((s, p) => s + p.ritmo, 0) / n;
  const ym = v.reduce((s, p) => s + p.grados, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (const p of v) { sxy += (p.ritmo - xm) * (p.grados - ym); sxx += (p.ritmo - xm) ** 2; }
  if (!(sxx > 0)) return null;
  const b = sxy / sxx;
  if (b === 0) return null;
  const a = ym - b * xm;
  const ritmo = -a / b;
  if (!Number.isFinite(ritmo) || ritmo < 4 || ritmo > 7.5) return null;
  return { ritmo, pendiente: b };
}

// Cómo cambia el pulso en los 10 s siguientes a la aparición de un color.
export function respuestaColor(alineados, tAparicion) {
  const tiempos = Array.from({ length: 31 }, (_, i) => tAparicion - 5 + i * 0.5);
  const v = pulsoEn(alineados, tiempos);
  if (v.some((x) => x === null || !Number.isFinite(x))) return null;
  const base = v.slice(0, 11).reduce((s, x) => s + x, 0) / 11;
  const curva = v.map((x) => x - base);
  const ventana = curva.slice(12, 23);   // +1 a +6 s
  const frena = Math.min(...ventana);
  const acelera = Math.max(...ventana);
  let tipo = 'sin cambio';
  if (frena <= -1 && Math.abs(frena) > acelera) tipo = 'frena';
  else if (acelera >= 1 && acelera > Math.abs(frena)) tipo = 'acelera';
  return { curva, base, frena, acelera, tipo };
}

// Caídas de coherencia (≥ 20 puntos bajo el máximo de los 30 s previos) y marcas que las acompañan.
export function analizarDistracciones(serie, marcas, duracion_s) {
  const lista = (serie || []).slice().sort((a, b) => a.s - b.s);
  const inicios = [];
  let ultimoDip = null;
  let desde = 0;
  for (let i = 0; i < lista.length; i++) {
    const { s, pct } = lista[i];
    while (desde < i && lista[desde].s < s - 30) desde++;
    let max = -Infinity;
    for (let k = desde; k < i; k++) if (lista[k].s < s && lista[k].pct > max) max = lista[k].pct;
    if (max === -Infinity || !(pct <= max - 20)) continue;
    // Encadenado: un segundo de caída a menos de 20 s del anterior es la misma caída.
    if (ultimoDip !== null && s - ultimoDip < 20) { ultimoDip = s; continue; }
    ultimoDip = s;
    inicios.push(s);
  }
  const ms = (marcas || []).filter((m) => m && Number.isFinite(m.t));
  const coincidencias = ms.filter((m) => inicios.some((c) => c >= m.t - 30 && c <= m.t + 15)).length;
  const minutos = duracion_s > 0 ? duracion_s / 60 : null;
  return {
    marcas: ms.length,
    porMinuto: minutos ? ms.length / minutos : null,
    caidas: inicios.length,
    caidasPorMinuto: minutos ? inicios.length / minutos : null,
    coincidencias,
  };
}

// Línea base completa de la misma persona, hecha en las `horas` anteriores a la sesión.
export function lineaBaseDe(sesiones, sesion, horas = 12) {
  const fin = Date.parse(sesion?.fecha);
  if (!Number.isFinite(fin)) return null;
  const ini = fin - horas * 3600e3;
  let mejor = null;
  let tMejor = -Infinity;
  for (const s of sesiones || []) {
    if (s.tipo !== 'linea-base' || s.parcial || !s.resumen || !mismoPerfil(s, sesion) || s.id === sesion.id) continue;
    const t = Date.parse(s.fecha);
    if (!Number.isFinite(t) || t < ini || t >= fin) continue;
    if (t > tMejor) { mejor = s; tMejor = t; }
  }
  return mejor;
}

export function reservaVagal(rmssd, rmssdBase) {
  if (!Number.isFinite(rmssd) || !Number.isFinite(rmssdBase) || rmssdBase <= 0) return null;
  return 100 * (rmssd / rmssdBase - 1);
}
