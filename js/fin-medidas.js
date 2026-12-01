// Piezas HTML de la pantalla Fin (puras, sin DOM): «Más medidas», recuperación e interocepción.
import { MEDIDA_POR_ID } from './medidas-info.js';
import { fmtNum, fmtEntero, fmtFecha, esc } from './util.js';

const finito = (x) => typeof x === 'number' && Number.isFinite(x);
const redondeaCuarto = (x) => Math.round(x * 4) / 4;

function tarjetaMedida(id, valorTexto, compacta = false) {
  const m = MEDIDA_POR_ID[id];
  const u = m.unidad === '—' ? '' : ` <span class="unidad">${esc(m.unidad)}</span>`;
  return `<div class="medida"><span class="rotulo">${esc(m.nombre)}</span><span class="valor-medio">${valorTexto}${u}</span>`
    + (compacta ? '' : `<p class="nota">${esc(m.explica)}</p>`) + '</div>';
}

export function textoRespuesta(resp) {
  if (!resp) return '—';
  const v = (x) => fmtNum(Math.abs(x) < 0.05 ? 0 : Math.abs(x), 1);
  if (resp.tipo === 'frena' && finito(resp.frena)) return `frena ${v(resp.frena)} lpm`;
  if (resp.tipo === 'acelera' && finito(resp.acelera)) return `acelera ${v(resp.acelera)} lpm`;
  return 'sin cambio';
}

/** Tarjetas de un conjunto de métricas (sesión de un segmento o un segmento medido). */
function tarjetasDe(me, reservaExtra, compacta) {
  const out = [];
  if (!me) return out;
  const c = (id, txt) => out.push(tarjetaMedida(id, txt, compacta));
  for (const id of ['coherencia', 'rmssd']) if (finito(me[id])) c(id, fmtNum(me[id], MEDIDA_POR_ID[id].decimales));
  const rv = finito(reservaExtra) ? reservaExtra : (finito(me.reservaVagal) ? me.reservaVagal : null);
  if (rv !== null) c('reservaVagal', (rv > 0 ? '+' : '') + fmtNum(rv, 0));
  for (const id of ['tiempoCoherencia', 'amplitud', 'frenado', 'entropia', 'dfaA1']) {
    if (finito(me[id])) c(id, fmtNum(me[id], MEDIDA_POR_ID[id].decimales));
  }
  if (me.desfase && finito(me.desfase.grados)) c('desfase', (me.desfase.grados > 0 ? '+' : '') + fmtNum(me.desfase.grados, 0));
  if (finito(me.distraccionesMin)) c('distraccionesMin', fmtNum(me.distraccionesMin, 1));
  return out;
}

export function textoDistracciones(d) {
  if (!d || !(d.marcas > 0)) return 'No marcaste distracciones.';
  const n = d.marcas;
  const m = d.coincidencias ?? 0;
  return `Marcaste ${n} ${n === 1 ? 'distracción' : 'distracciones'}; ${m} ${m === 1 ? 'coincidió' : 'coincidieron'} con una caída de coherencia.`;
}

/** Frase de sugerencia de resonancia (sesión de color). `ritmoCalibracion` = ritmo de resonanciaFase. */
export function textoSugerencia(desfaseGrados, ritmoCalibracion) {
  if (!finito(desfaseGrados) || !finito(ritmoCalibracion)) return '';
  const lado = desfaseGrados >= 0 ? 'adelantado' : 'atrasado';
  return `Tu pulso iba ${fmtEntero(Math.abs(desfaseGrados))}° ${lado}; por tu calibración, tu resonancia estaría cerca de ${fmtNum(redondeaCuarto(ritmoCalibracion))} /min.`;
}

/**
 * «Más medidas». `ctx`: {sesion, segmentos, sugerencia (texto o ''), hayLineaBase}.
 * Devuelve '' si no hay nada que mostrar.
 */
export function htmlMasMedidas({ sesion, segmentos = [], sugerencia = '', hayLineaBase = false } = {}) {
  const res = sesion?.resumen || {};
  const me = res.medidas;
  const tipo = sesion?.tipo;
  const tarjetas = tarjetasDe(me, res.reservaVagal, false);
  let html = '';
  if (['color', 'bloques'].includes(tipo) && !hayLineaBase && !finito(res.reservaVagal) && !(me && finito(me.reservaVagal))) {
    html += '<p class="nota">Haz una línea base antes para ver tu reserva vagal.</p>';
  }
  if (tipo !== 'linea-base' && res.distracciones) html += `<p class="nota">${esc(textoDistracciones(res.distracciones))}</p>`;
  if (sugerencia) html += `<p class="nota">${esc(sugerencia)}</p>`;
  if (!me && (tipo === 'bloques' || tipo === 'calibracion')) {
    const usados = new Set();
    for (const g of segmentos) {
      const m = g.metricas;
      if (!m) continue;
      const cs = tarjetasDe(m, null, true);
      if (!cs.length) continue;
      for (const id of Object.keys(MEDIDA_POR_ID)) if (m[id] !== undefined && m[id] !== null) usados.add(id);
      const titulo = g.color?.nombre ?? (finito(g.ritmo) ? `${fmtNum(g.ritmo)} /min` : (g.etiqueta ?? ''));
      const hex = g.color?.hex ? `<span class="punto" style="background:${esc(g.color.hex)}"></span>` : '';
      html += `<div class="grupo-medidas"><div class="rotulo">${hex}${esc(titulo)}</div><div class="medidas-rejilla">${cs.join('')}</div></div>`;
    }
    const ex = Object.keys(MEDIDA_POR_ID).filter((id) => usados.has(id) && id !== 'respuesta');
    if (ex.length) {
      html += '<details class="mas-medidas-ayuda"><summary>Qué significa cada medida</summary>'
        + ex.map((id) => `<p class="nota"><strong>${esc(MEDIDA_POR_ID[id].nombre)}:</strong> ${esc(MEDIDA_POR_ID[id].explica)}</p>`).join('') + '</details>';
    }
  }
  if (tipo === 'bloques' && segmentos.length) {
    const filas = segmentos.filter((g) => g.metricas && (g.metricas.respuesta || g.metricas.desfase)).map((g) => {
      const m = g.metricas;
      const des = m.desfase && finito(m.desfase.grados) ? `${m.desfase.grados > 0 ? '+' : ''}${fmtNum(m.desfase.grados, 0)}°` : '—';
      const hex = g.color?.hex ? `<span class="punto" style="background:${esc(g.color.hex)}"></span>` : '';
      return `<tr><td>${hex}${esc(g.color?.nombre ?? g.etiqueta ?? '')}</td><td>${esc(textoRespuesta(m.respuesta))}</td><td>${des}</td></tr>`;
    });
    if (filas.length) {
      html += `<table class="tabla"><thead><tr><th>Color</th><th>Respuesta</th><th>Desfase</th></tr></thead><tbody>${filas.join('')}</tbody></table>`;
      html += `<p class="nota">${esc(MEDIDA_POR_ID.respuesta.explica)}</p>`;
    }
  }
  if (!tarjetas.length && !html) return '';
  return `<details class="mas-medidas"><summary>Más medidas</summary>`
    + (tarjetas.length ? `<div class="medidas-rejilla">${tarjetas.join('')}</div>` : '') + html + '</details>';
}

const NOMBRE_RETO = { calculo: 'cálculo mental', frio: 'frío', inmersion: 'inmersión' };
const DURANTE = { calculo: 'Durante el cálculo mental', frio: 'Durante el frío', inmersion: 'Durante la inmersión' };
const REFLEJO = { frio: 'Con el frío en la cara', inmersion: 'Al entrar al agua' };

/** Últimas 5 sesiones del mismo tipo (y reto) completas, sin la actual. `col(s)` da la celda. */
function tablaUltimas(sesiones, sesion, cabecera, celda) {
  const previas = (sesiones || [])
    .filter((s) => s && s.id !== sesion.id && !s.parcial && s.tipo === sesion.tipo && s.persona === sesion.persona
      && (sesion.tipo !== 'recuperacion' || s.reto === sesion.reto))
    .sort((a, b) => Date.parse(b.fecha) - Date.parse(a.fecha)).slice(0, 5);
  if (!previas.length) return '';
  return `<table class="tabla"><thead><tr><th>Fecha</th>${cabecera.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>`
    + previas.map((s) => `<tr><td>${esc(fmtFecha(s.fecha))}</td>${celda(s).map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')
    + '</tbody></table>';
}

export function htmlRecuperacion(sesion, sesiones = []) {
  const r = sesion?.resumen?.recuperacion;
  const nombre = NOMBRE_RETO[sesion?.reto] || 'el reto';
  if (!r) return `<div class="tarjeta"><p class="nota">No hubo datos suficientes para medir tu recuperación tras ${esc(nombre)}.</p></div>`;
  const frases = [];
  if (finito(r.base)) frases.push(`Tu pulso de partida fue ${fmtEntero(r.base)} lpm.`);
  if (finito(r.reactividad)) frases.push(`${DURANTE[sesion?.reto] || 'Durante el reto'} tu pulso subió ${fmtNum(r.reactividad, 1)} lpm.`);
  if (finito(r.reflejo)) frases.push(`${REFLEJO[sesion?.reto] || 'Al empezar'}, tu pulso bajó ${fmtNum(r.reflejo, 1)} lpm${finito(r.tReflejo) ? ` en ${fmtEntero(r.tReflejo)} s` : ''}.`);
  if (finito(r.medioCamino)) frases.push(`Recorriste la mitad del camino de vuelta en ${fmtEntero(r.medioCamino)} s.`);
  frases.push(finito(r.vuelta) ? `Volviste a tu pulso de partida en ${fmtEntero(r.vuelta)} s.` : 'Tu pulso no volvió a su punto de partida en este tiempo.');
  if (finito(r.rebote)) frases.push(`Tu variabilidad al final quedó ${r.rebote >= 0 ? `${fmtNum(r.rebote, 0)} % por encima` : `${fmtNum(-r.rebote, 0)} % por debajo`} de la del inicio.`);
  const tabla = tablaUltimas(sesiones, sesion, ['Medio camino', 'Vuelta', 'Rebote'],
    (s) => {
      const x = s.resumen?.recuperacion || {};
      return [finito(x.medioCamino) ? `${fmtEntero(x.medioCamino)} s` : '—', finito(x.vuelta) ? `${fmtEntero(x.vuelta)} s` : 'no volvió',
        finito(x.rebote) ? `${fmtNum(x.rebote, 0)} %` : '—'];
    });
  return `<div class="tarjeta"><div class="rotulo">Tu recuperación</div>${frases.map((f) => `<p class="nota">${esc(f)}</p>`).join('')}`
    + (tabla ? `<div class="rotulo" style="margin-top:12px">Últimas sesiones con ${esc(nombre)}</div>${tabla}` : '') + '</div>';
}

export function htmlInterocepcion(sesion, sesiones = []) {
  const it = sesion?.resumen?.interocepcion;
  let html = '<div class="tarjeta"><div class="rotulo">Tu precisión</div>';
  if (!it || !finito(it.precision)) {
    html += '<p class="nota">No hubo tandas con señal suficiente para calcular tu precisión.</p>';
  } else {
    html += `<p class="elegido">${fmtEntero(it.precision)} %</p>`;
    if (finito(it.confianza)) html += `<p class="nota">Tu confianza media fue ${fmtNum(it.confianza, 1)} de 10.</p>`;
  }
  const tandas = (sesion?.tandas || []).filter((t) => t && t.valida && finito(t.real));
  if (tandas.length) {
    html += `<table class="tabla"><thead><tr><th>Tanda</th><th>Contaste</th><th>Real</th></tr></thead><tbody>`
      + tandas.map((t, i) => `<tr><td>${i + 1} (${fmtEntero(t.dur)} s)</td><td>${finito(t.contado) ? fmtEntero(t.contado) : '—'}</td><td>${fmtEntero(t.real)}</td></tr>`).join('')
      + '</tbody></table>';
  }
  const tabla = tablaUltimas(sesiones, sesion, ['Precisión', 'Confianza'],
    (s) => [finito(s.resumen?.interocepcion?.precision) ? `${fmtEntero(s.resumen.interocepcion.precision)} %` : '—',
      finito(s.resumen?.interocepcion?.confianza) ? fmtNum(s.resumen.interocepcion.confianza, 1) : '—']);
  if (tabla) html += `<div class="rotulo" style="margin-top:12px">Últimas sesiones</div>${tabla}`;
  html += '<p class="nota">Este método se critica porque se puede acertar calculando en vez de sentir.</p></div>';
  return html;
}

/** Título y avisos de Fin según cómo terminó. */
export function tituloFin(s) {
  if (s.faltaronDatos) return 'Sesión terminada con datos incompletos';
  return s.parcial ? 'Sesión terminada antes de tiempo' : 'Sesión terminada';
}

export function avisoFin(s, demo) {
  if (s.faltaronDatos) {
    return `<p class="aviso-suave">Faltaron datos en parte de la sesión${demo ? '.' : '; se guardó como incompleta.'}</p>`;
  }
  if (s.parcial && !demo) return `<p class="nota">Se guardó como incompleta${s.tipo === 'color' ? ': no entra en la comparación de colores' : ''}.</p>`;
  return '';
}
