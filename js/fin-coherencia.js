// Resumen de coherencia al terminar una sesión: número grande, tiempo en cada zona, línea minuto a minuto
// y cuatro medidas. Funciones puras (sin DOM): se prueban en Node.
import { nivelReto, nivelCoherencia } from './calc.js';
import { esc, fmtNum, fmtEntero } from './util.js';

const finito = (x) => typeof x === 'number' && Number.isFinite(x);
const NOMBRE_NIVEL = { baja: 'Baja', media: 'Media', alta: 'Alta' };
const PILDORA = { baja: 'NIVEL BAJO', media: 'NIVEL MEDIO', alta: 'NIVEL ALTO' };

/** Porcentaje del tiempo en cada zona, o null si no hubo lectura de coherencia. */
export function tiempoPorZona(coherencias, nivelId) {
  const c = (coherencias || []).filter(finito);
  if (!c.length) return null;
  const cuenta = { baja: 0, media: 0, alta: 0 };
  for (const v of c) cuenta[nivelCoherencia(v, nivelId)]++;
  return { baja: (100 * cuenta.baja) / c.length, media: (100 * cuenta.media) / c.length, alta: (100 * cuenta.alta) / c.length };
}

/** Segundo de la primera lectura de coherencia alta, o null. */
export function primeraAlta(serie, nivelId) {
  const { alta } = nivelReto(nivelId);
  const x = (serie || []).find((p) => finito(p?.pct) && finito(p?.s) && p.pct >= alta);
  return x ? x.s : null;
}

const reloj = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

function svgLinea(serie, duracionS, nivelId) {
  const pts = (serie || []).filter((p) => finito(p?.pct) && finito(p?.s));
  if (pts.length < 2) return '<p class="nota">Aún no hay suficientes lecturas para dibujar la línea.</p>';
  const { media, alta } = nivelReto(nivelId);
  const W = 326;
  const H = 76;
  const fin = Math.max(duracionS || 0, pts[pts.length - 1].s, 1);
  const x = (s) => ((W * s) / fin).toFixed(1);
  const y = (v) => (H * (1 - Math.max(0, Math.min(100, v)) / 100)).toFixed(1);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.s)},${y(p.pct)}`).join('');
  return `<svg class="linea-sesion" viewBox="0 0 ${W} ${H}" role="img" aria-label="Coherencia durante la sesión">`
    + `<rect x="0" y="0" width="${W}" height="${y(alta)}" class="zona-alta"/>`
    + `<rect x="0" y="${y(alta)}" width="${W}" height="${(y(media) - y(alta)).toFixed(1)}" class="zona-media"/>`
    + `<rect x="0" y="${y(media)}" width="${W}" height="${(H - y(media)).toFixed(1)}" class="zona-baja"/>`
    + `<path d="${d}" class="trazo"/></svg>`;
}

/** HTML del resumen. `s`: la sesión guardada. Cadena vacía si no hay lectura de coherencia. */
export function htmlResumenCoherencia(s) {
  const res = s?.resumen || {};
  const zonas = tiempoPorZona(s?.coherenciasPorSegundo, s?.nivelReto);
  if (!zonas || !finito(res.coherenciaMedia)) return '';
  const nivel = nivelCoherencia(res.coherenciaMedia, s?.nivelReto);
  const ritmo = finito(s.ritmoFinal) ? s.ritmoFinal : finito(s.ritmo) ? s.ritmo : null;
  const alta = primeraAlta(s.coherenciaSerie, s.nivelReto);
  const caja = (r, v, u) => `<div class="metrica"><span class="rotulo">${r}</span><span class="valor-grande">${v}${u ? ` <span class="unidad">${u}</span>` : ''}</span></div>`;
  const pct = (v) => `${fmtEntero(v)} %`;
  return `<div class="tarjeta fin-heroe"><span class="nota">Coherencia promedio</span>`
    + `<span class="numero-heroe">${fmtEntero(res.coherenciaMedia)}</span>`
    + `<span class="pildora-nivel n-${nivel}">${PILDORA[nivel]}</span></div>`
    + '<div class="tarjeta"><div class="rotulo">Tiempo en cada zona</div>'
    + `<div class="barra-zonas" role="img" aria-label="Baja ${fmtEntero(zonas.baja)} %, media ${fmtEntero(zonas.media)} %, alta ${fmtEntero(zonas.alta)} %">`
    + `<i class="n-baja" style="flex:${zonas.baja}"></i><i class="n-media" style="flex:${zonas.media}"></i><i class="n-alta" style="flex:${zonas.alta}"></i></div>`
    + `<div class="leyenda-zonas"><span class="l-baja">Baja ${pct(zonas.baja)}</span><span class="l-media">Media ${pct(zonas.media)}</span><span class="l-alta">Alta ${pct(zonas.alta)}</span></div></div>`
    + `<div class="tarjeta"><div class="rotulo">Tu sesión minuto a minuto</div>${svgLinea(s.coherenciaSerie, (s.minutos || 0) * 60, s.nivelReto)}</div>`
    + '<div class="resumen">'
    + caja('Ritmo final', ritmo === null ? '—' : fmtNum(ritmo), '/min')
    + caja('Pulso medio', fmtEntero(res.pulsoMedio), 'lpm')
    + caja('Variabilidad (VFC)', fmtNum(res.rmssd, 1), 'ms')
    + caja('Primera alta', alta === null ? '—' : reloj(alta), '')
    + '</div>';
}
