// Medidas de forma del ritmo cardíaco (frenado, entropía muestral, DFA α1).
// Solo importa de calc.js.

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
