// Cálculos de HRV y coherencia. Reproduce hrv_coospo.py y respiracion.py.

const RR_MIN_MS = 300;
const RR_MAX_MS = 2000;
const SALTO_MAX = 0.2;
const VENTANA_COH = 64;   // s de pulso para calcular la coherencia
const MIN_COH = 45;       // s mínimos antes de dar coherencia
const MEDIO_PICO = 0.03;  // Hz a cada lado del pico
const FS = 4;             // Hz de remuestreo
const NFFT = 1024;

/** Decodifica un paquete "Heart Rate Measurement" (DataView). */
export function parsearHR(dv) {
  const flags = dv.getUint8(0);
  let i = 1;
  let pulso;
  if (flags & 0x01) { pulso = dv.getUint16(i, true); i += 2; }
  else { pulso = dv.getUint8(i); i += 1; }
  if (flags & 0x08) i += 2;                 // energía gastada
  const rr = [];
  if (flags & 0x10) {                       // R-R en unidades de 1/1024 s
    while (i + 1 < dv.byteLength) {
      rr.push(dv.getUint16(i, true) * 1000 / 1024);
      i += 2;
    }
  }
  return { pulso, rr };
}

/** Filtro de R-R con estado: true si el intervalo se acepta. */
export function crearFiltro() {
  let ultimo = null;
  return (rr) => {
    const fuera = !(rr >= RR_MIN_MS && rr <= RR_MAX_MS);
    const salto = ultimo !== null && Math.abs(rr - ultimo) / ultimo > SALTO_MAX;
    if (!fuera) ultimo = rr;                // el salto sí actualiza la referencia
    return !(fuera || salto);
  };
}

/** Raíz de la media de las diferencias sucesivas al cuadrado. */
export function rmssd(rr) {
  if (rr.length < 2) return null;
  let suma = 0;
  for (let i = 1; i < rr.length; i++) { const d = rr[i] - rr[i - 1]; suma += d * d; }
  return Math.sqrt(suma / (rr.length - 1));
}

// FFT radix-2 in situ sobre re/im (longitud potencia de 2).
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
  }
}

function interpolar(x, xs, ys) {
  if (x <= xs[0]) return ys[0];
  if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
  let lo = 0, hi = xs.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
  const f = (x - xs[lo]) / (xs[hi] - xs[lo]);
  return ys[lo] + f * (ys[hi] - ys[lo]);
}

// Quita la recta de mínimos cuadrados (como scipy.signal.detrend).
function quitarTendencia(y) {
  const n = y.length;
  const xm = (n - 1) / 2;
  let ym = 0;
  for (const v of y) ym += v;
  ym /= n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (i - xm) * (y[i] - ym); sxx += (i - xm) * (i - xm); }
  const b = sxx > 0 ? sxy / sxx : 0;
  return y.map((v, i) => v - (ym + b * (i - xm)));
}

/** Coherencia: parte de la variación concentrada en un solo ritmo lento. */
export function coherencia(tiempos_s, rr_ms) {
  const n = tiempos_s.length;
  if (n < 20 || tiempos_s[n - 1] - tiempos_s[0] < MIN_COH) return null;
  const corte = tiempos_s[n - 1] - VENTANA_COH;
  const ts = [], rr = [];
  for (let i = 0; i < n; i++) if (tiempos_s[i] >= corte) { ts.push(tiempos_s[i]); rr.push(rr_ms[i]); }

  const paso = 1 / FS;
  const m = Math.ceil((ts[ts.length - 1] - ts[0]) / paso);   // np.arange(a, b, paso)
  if (m < 2 || m > NFFT) return null;
  const y = new Array(m);
  for (let i = 0; i < m; i++) y[i] = interpolar(ts[0] + i * paso, ts, rr);
  const serie = quitarTendencia(y);

  const re = new Float64Array(NFFT), im = new Float64Array(NFFT);
  for (let i = 0; i < m; i++) {
    const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / m);      // Hann periódica (scipy)
    re[i] = serie[i] * w;
  }
  fft(re, im);

  const p = new Float64Array(NFFT / 2 + 1);   // solo la proporción importa
  for (let k = 0; k < p.length; k++) p[k] = re[k] * re[k] + im[k] * im[k];
  const f = (k) => k * FS / NFFT;

  let total = 0;
  for (let k = 0; k < p.length; k++) if (f(k) >= 0.0033 && f(k) <= 0.4) total += p[k];
  if (!(total > 0)) return null;

  let kPico = 0, mejor = 0;                   // primer máximo dentro de la banda
  for (let k = 0; k < p.length; k++) {
    const v = f(k) >= 0.04 && f(k) <= 0.26 ? p[k] : 0;
    if (v > mejor) { mejor = v; kPico = k; }
  }
  const fPico = f(kPico);
  let pico = 0;
  for (let k = 0; k < p.length; k++) if (f(k) >= fPico - MEDIO_PICO && f(k) <= fPico + MEDIO_PICO) pico += p[k];
  return { pct: 100 * pico / total, ritmoPico: fPico * 60 };
}

/**
 * Niveles de dificultad (como los «challenge levels» de HeartMath): cada nivel sube los dos umbrales
 * que separan coherencia baja, media y alta. «Fácil» es el comportamiento de siempre (40 y 70).
 * Los valores son nuestros, sobre el porcentaje de coherencia de esta app; no son los de HeartMath,
 * que usa otra escala (0 a 16).
 */
export const NIVELES_RETO = Object.freeze([
  Object.freeze({ id: 'muy-facil', nombre: 'Muy fácil', media: 30, alta: 55 }),
  Object.freeze({ id: 'facil', nombre: 'Fácil', media: 40, alta: 70 }),
  Object.freeze({ id: 'medio', nombre: 'Medio', media: 50, alta: 80 }),
  Object.freeze({ id: 'dificil', nombre: 'Difícil', media: 60, alta: 88 }),
]);
export const NIVEL_RETO_POR_DEFECTO = 'facil';

/** El nivel con ese id; si no existe, el de por defecto. */
export function nivelReto(id) {
  return NIVELES_RETO.find((n) => n.id === id) ?? NIVELES_RETO.find((n) => n.id === NIVEL_RETO_POR_DEFECTO);
}

export function nivelCoherencia(pct, reto = NIVEL_RETO_POR_DEFECTO) {
  if (pct === null || pct === undefined) return '';
  const { media, alta } = nivelReto(reto);
  if (pct >= alta) return 'alta';
  if (pct >= media) return 'media';
  return 'baja';
}

/** Media de (pulso máx − mín) por ciclo de respiración completo. */
export function amplitudPorCiclo(latidos, periodo_s) {
  if (!latidos.length || !(periodo_s > 0)) return null;
  const t0 = latidos[0].t;
  const ventanas = new Map();
  for (const { t, rr } of latidos) {
    const idx = Math.floor((t - t0) / periodo_s);
    const pulso = 60000 / rr;
    const v = ventanas.get(idx);
    if (!v) ventanas.set(idx, { min: pulso, max: pulso });
    else { v.min = Math.min(v.min, pulso); v.max = Math.max(v.max, pulso); }
  }
  const ultimoT = latidos[latidos.length - 1].t;
  const completas = Math.floor((ultimoT - t0) / periodo_s);   // ventanas que ya cerraron
  let suma = 0, cuenta = 0;
  for (let i = 0; i < completas; i++) {
    const v = ventanas.get(i);
    if (v) { suma += v.max - v.min; cuenta++; }
  }
  return cuenta ? suma / cuenta : null;
}
