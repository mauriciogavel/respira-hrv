// Pantalla Tendencia y piezas HTML de los puntajes del chequeo diario. Las funciones html* y
// svgTendencia son puras (sin DOM): se prueban en Node.
import { nivelCoherencia } from './calc.js';
import { $, fmtNum, fmtEntero, fmtFecha, esc } from './util.js';
import {
  PUNTAJES, nivelPuntaje, serieDiaria, cambioSemanal, textoCambio, chequeosPorDia, MIN_DIAS_PERSONAL, diaDe,
} from './chequeo.js';

const finito = (x) => typeof x === 'number' && Number.isFinite(x);
const DIAS_OPCIONES = [7, 30, 90];
const HUECO_MAX_DIAS = 3;   // más días sin chequeo que esto: la línea se corta

/** Tarjetas de los tres puntajes. `compacto`: sin la explicación. */
export function htmlPuntajes(p, { compacto = false } = {}) {
  if (!p) return '';
  if (compacto) {
    return `<div class="puntajes-rejilla anillos">${PUNTAJES.map((x) => {
      const v = p[x.id];
      const largo = Number.isFinite(v) ? Math.max(0, Math.min(100, v)) * 2.136 : 0;
      return `<div class="anillo serie-${x.id}"><svg viewBox="0 0 84 84" role="img" aria-label="${esc(x.nombre)} ${fmtEntero(v)}">`
        + '<circle class="anillo-fondo" cx="42" cy="42" r="34"/>'
        + `<circle class="anillo-valor" cx="42" cy="42" r="34" stroke-dasharray="${largo.toFixed(1)} 214" transform="rotate(-90 42 42)"/>`
        + `<text x="42" y="50" text-anchor="middle">${fmtEntero(v)}</text></svg>`
        + `<span class="anillo-nombre">${esc(x.nombre)}</span></div>`;
    }).join('')}</div>`;
  }
  return `<div class="puntajes-rejilla">${PUNTAJES.map((x) => {
    const v = p[x.id];
    const nivel = nivelPuntaje(x.id, v);
    return `<div class="puntaje"><span class="rotulo"><span class="punto serie-${x.id}"></span>${esc(x.nombre)}</span>`
      + `<span class="valor-grande">${fmtEntero(v)}</span><span class="unidad">${esc(nivel)}</span>`
      + (compacto ? '' : `<p class="nota">${esc(x.explica)}</p>`) + '</div>';
  }).join('')}</div>`;
}

function notaReferencia(ref) {
  if (!ref) return '';
  if (ref.personal) return `Comparado con tus chequeos de ${ref.dias} ${ref.dias === 1 ? 'día' : 'días'} del último mes. 50 es un día normal para ti.`;
  const faltan = MIN_DIAS_PERSONAL - (ref.dias || 0);
  return `Por ahora se compara con valores generales de adultos en reposo. Con ${faltan} ${faltan === 1 ? 'día' : 'días'} más de chequeo, se comparará contigo.`;
}

/** Bloque de la pantalla Fin para un chequeo. */
export function htmlChequeoFin(s, previas = []) {
  const c = s?.resumen?.chequeo;
  if (!c || !c.puntajes) {
    const por = s?.parcial
      ? 'El chequeo no se completó, así que no hay puntajes. Repítelo quieto durante los 2 minutos.'
      : 'No hubo latidos limpios suficientes para dar puntajes. Revisa que la banda esté húmeda y quédate quieto, sin hablar.';
    return `<div class="tarjeta"><p class="nota">${esc(por)}</p></div>`;
  }
  let html = `<div class="tarjeta">${htmlPuntajes(c.puntajes, { compacto: true })}<p class="nota">${esc(notaReferencia(c.referencia))}</p>`
    + '<details class="mas-medidas-ayuda"><summary>Qué significa cada puntaje</summary>'
    + PUNTAJES.map((x) => `<p class="nota"><strong>${esc(x.nombre)}:</strong> ${esc(x.explica)}</p>`).join('')
    + '<p class="nota">Salen de tu pulso y tu variabilidad (HRV) en reposo. Para comparar bien los días, hazlo siempre a la misma hora y en la misma postura.</p></details>';
  const primeroDelDia = chequeosPorDia([...(previas || []).filter((x) => x?.resumen?.chequeo?.puntajes), s])
    .find((x) => diaDe(x.fecha) === diaDe(s.fecha));
  if (primeroDelDia && primeroDelDia.id !== s.id) {
    html += '<p class="nota">Ya tenías un chequeo hoy: en la tendencia cuenta el primero del día.</p>';
  }
  html += '<p class="nota">Son una guía de bienestar, no un diagnóstico.</p>';
  return html + '<a class="enlace" href="#tendencia">Ver tendencia</a></div>';
}

// ------------------------------------------------------------ calendario

/** Calendario de 4 semanas: un cuadro por día, del color de la coherencia media de sus sesiones. */
export function htmlCalendarioCoherencia(sesiones, hoyIso, dias = 28) {
  const porDia = new Map();
  for (const s of sesiones || []) {
    const c = s?.resumen?.coherenciaMedia;
    if (!s || s.tipo === 'chequeo' || s.parcial || s.enCurso || !finito(c) || !diaDe(s.fecha)) continue;
    const d = diaDe(s.fecha);
    (porDia.get(d) || porDia.set(d, []).get(d)).push(c);
  }
  if (!porDia.size) return '';
  const lista = diasDelRango(dias, hoyIso);
  const celdas = lista.map((d, i) => {
    const v = porDia.get(d);
    if (!v) return `<i class="dia-vacio${i === lista.length - 1 ? ' hoy' : ''}" title="${esc(etiquetaDia(d))}: sin sesión"></i>`;
    const media = v.reduce((a, b) => a + b, 0) / v.length;
    const n = nivelCoherencia(media);
    return `<i class="n-${n}" title="${esc(etiquetaDia(d))}: coherencia ${n} (${fmtEntero(media)} %)"></i>`;
  }).join('');
  return '<div class="tarjeta"><div class="fila-tarjeta"><span class="rotulo">Coherencia por día</span><span class="nota">4 semanas</span></div>'
    + `<div class="calendario" role="img" aria-label="Coherencia de los últimos ${dias} días">${celdas}</div>`
    + '<p class="leyenda-cal"><b class="l-baja">■</b> Baja <b class="l-media">■</b> Media <b class="l-alta">■</b> Alta <b class="l-nada">■</b> Sin sesión</p></div>';
}

// ------------------------------------------------------------ filas con mini-gráfico

/** Una fila por puntaje: valor más reciente, cambio frente a la semana anterior y su línea. */
export function htmlFilasTendencia(serie, { dias, hoyIso }) {
  const lista = diasDelRango(dias, hoyIso);
  const indice = new Map(lista.map((d, i) => [d, i]));
  const W = 200;
  const H = 44;
  return PUNTAJES.map((p) => {
    const pts = serie.filter((s) => indice.has(s.dia) && finito(s[p.id])).map((s) => ({ i: indice.get(s.dia), v: s[p.id] }));
    if (!pts.length) return '';
    const x = (i) => (lista.length === 1 ? W / 2 : 2 + ((W - 4) * i) / (lista.length - 1));
    const y = (v) => 4 + (H - 8) * (1 - v / 100);
    const d = pts.map((q, k) => `${k ? 'L' : 'M'}${x(q.i).toFixed(1)},${y(q.v).toFixed(1)}`).join('');
    const c = cambioSemanal(serie, p.id, hoyIso);
    const delta = c ? Math.round(c.delta) : null;
    const malo = p.id === 'estres' ? delta > 0 : delta < 0;   // más estrés o menos energía son cambios en contra
    const flecha = delta === null ? '' : Math.abs(delta) < 5 ? `<span class="delta">= ${Math.abs(delta)}</span>`
      : `<span class="delta${malo ? ' malo' : ''}">${delta > 0 ? '↑' : '↓'} ${Math.abs(delta)}</span>`;
    return `<div class="tarjeta fila-serie serie-${p.id}"><div class="fila-serie-texto"><span class="nota">${esc(p.nombre)}</span>`
      + `<span class="valor-serie">${fmtEntero(pts[pts.length - 1].v)} ${flecha}</span></div>`
      + `<svg viewBox="0 0 ${W} ${H}" class="mini" role="img" aria-label="${esc(p.nombre)}: línea de los últimos ${dias} días">`
      + `<path d="${d}" class="linea"/></svg></div>`;
  }).join('');
}

// ------------------------------------------------------------ gráfico

export const GRAFICO = Object.freeze({ ancho: 360, alto: 210, izq: 30, der: 106, arriba: 12, abajo: 26 });

/** Días calendario del rango, del más viejo a hoy. */
export function diasDelRango(dias, hoyIso) {
  const h = new Date(hoyIso);
  const p = (n) => String(n).padStart(2, '0');
  return Array.from({ length: dias }, (_, i) => {
    const d = new Date(h.getFullYear(), h.getMonth(), h.getDate() - (dias - 1 - i));
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  });
}

/** Etiqueta corta de un día «AAAA-MM-DD»: «3 dic». */
export function etiquetaDia(dia) {
  const [a, m, d] = dia.split('-').map(Number);
  return new Date(a, m - 1, d).toLocaleDateString('es', { day: 'numeric', month: 'short' });
}

/**
 * SVG de la tendencia: una línea por puntaje (0 a 100) con puntos, la línea de 50 y el último valor
 * de cada serie nombrado a la derecha. `ids`: qué puntajes se dibujan.
 */
export function svgTendencia(serie, { dias, hoyIso, ids = PUNTAJES.map((x) => x.id) }) {
  const G = GRAFICO;
  const lista = diasDelRango(dias, hoyIso);
  const indice = new Map(lista.map((d, i) => [d, i]));
  const ancho = G.ancho - G.izq - G.der;
  const alto = G.alto - G.arriba - G.abajo;
  const x = (i) => G.izq + (lista.length === 1 ? ancho / 2 : (ancho * i) / (lista.length - 1));
  const y = (v) => G.arriba + alto * (1 - v / 100);
  const r1 = (v) => Math.round(v * 10) / 10;
  let svg = `<svg class="grafico" viewBox="0 0 ${G.ancho} ${G.alto}" role="img" aria-label="Tendencia de los puntajes">`;
  for (const v of [0, 50, 100]) {
    svg += `<line class="${v === 50 ? 'eje-medio' : 'eje'}" x1="${G.izq}" x2="${G.izq + ancho}" y1="${y(v)}" y2="${y(v)}"/>`
      + `<text class="eje-texto" x="${G.izq - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  }
  // etiquetas del eje x: primero, último y, si caben, dos intermedios
  const marcas = [...new Set([0, Math.round((lista.length - 1) / 3), Math.round((2 * (lista.length - 1)) / 3), lista.length - 1])];
  for (const i of (lista.length <= 7 ? lista.map((_, k) => k) : marcas)) {
    svg += `<text class="eje-texto" x="${r1(x(i))}" y="${G.alto - 8}" text-anchor="middle">${esc(etiquetaDia(lista[i]))}</text>`;
  }
  const finales = [];
  for (const p of PUNTAJES.filter((q) => ids.includes(q.id))) {
    const pts = serie.filter((s) => indice.has(s.dia) && finito(s[p.id])).map((s) => ({ i: indice.get(s.dia), v: s[p.id] }));
    if (!pts.length) continue;
    let d = '';
    pts.forEach((q, k) => {
      const corta = k === 0 || q.i - pts[k - 1].i > HUECO_MAX_DIAS;
      d += `${corta ? 'M' : 'L'}${r1(x(q.i))},${r1(y(q.v))}`;
    });
    svg += `<path class="linea serie-${p.id}" d="${d}"/>`;
    for (const q of pts) svg += `<circle class="marca serie-${p.id}" cx="${r1(x(q.i))}" cy="${r1(y(q.v))}" r="4"/>`;
    const u = pts[pts.length - 1];
    finales.push({ id: p.id, nombre: p.nombre, v: u.v, y: y(u.v) });
  }
  // nombres a la derecha, separados para que no se encimen
  finales.sort((a, b) => a.y - b.y);
  for (let k = 1; k < finales.length; k++) finales[k].y = Math.max(finales[k].y, finales[k - 1].y + 14);
  const exceso = finales.length ? finales[finales.length - 1].y - (G.alto - G.abajo) : 0;
  if (exceso > 0) for (const f of finales) f.y -= exceso;
  for (const f of finales) {
    svg += `<text class="etiqueta-serie" x="${G.izq + ancho + 8}" y="${r1(f.y + 4)}"><tspan class="punto-texto serie-${f.id}">●</tspan> ${esc(f.nombre)} ${fmtEntero(f.v)}</text>`;
  }
  svg += '<line class="cursor" x1="0" x2="0" y1="0" y2="0" hidden/>';
  return `${svg}</svg>`;
}

/** Tabla con los mismos datos del gráfico, del más nuevo al más viejo. */
export function htmlTabla(serie) {
  if (!serie.length) return '';
  const filas = [...serie].reverse().map((p) => `<tr><td>${esc(fmtFecha(p.fecha))}</td>`
    + PUNTAJES.map((x) => `<td>${fmtEntero(p[x.id])}</td>`).join('')
    + `<td>${fmtEntero(p.pulso)}</td><td>${fmtNum(p.rmssd, 0)}</td></tr>`).join('');
  return `<details class="mas-medidas"><summary>Ver tabla</summary><table class="tabla"><thead><tr><th>Día</th>`
    + PUNTAJES.map((x) => `<th>${esc(x.nombre)}</th>`).join('')
    + `<th>Pulso</th><th>RMSSD</th></tr></thead><tbody>${filas}</tbody></table></details>`;
}

/** Resumen arriba del gráfico: último valor de cada puntaje y su cambio semanal. */
export function htmlResumenTendencia(serie, hoyIso) {
  const u = serie[serie.length - 1];
  if (!u) return '';
  return `<div class="puntajes-rejilla">${PUNTAJES.map((x) => {
    const cambio = textoCambio(cambioSemanal(serie, x.id, hoyIso));
    return `<div class="puntaje"><span class="rotulo"><span class="punto serie-${x.id}"></span>${esc(x.nombre)}</span>`
      + `<span class="valor-grande">${fmtEntero(u[x.id])}</span><span class="unidad">${esc(nivelPuntaje(x.id, u[x.id]))}</span>`
      + (cambio ? `<p class="nota">${esc(cambio)}</p>` : '') + '</div>';
  }).join('')}</div><p class="nota">Último chequeo: ${esc(fmtFecha(u.fecha))}.</p>`;
}

// ------------------------------------------------------------ pantalla

export function crearPantallaTendencia(app, datosVista) {
  const vista = { dias: 30, serie: 'todas' };
  let sesiones = [];

  function leerVista() {
    try {
      const v = JSON.parse(localStorage.getItem('tendencia') || 'null');
      if (v && DIAS_OPCIONES.includes(v.dias)) vista.dias = v.dias;
      if (v && (v.serie === 'todas' || PUNTAJES.some((x) => x.id === v.serie))) vista.serie = v.serie;
    } catch { /* sin almacenamiento local */ }
  }
  function guardarVista() {
    try { localStorage.setItem('tendencia', JSON.stringify(vista)); } catch { /* sin almacenamiento local */ }
  }

  const chipsSeries = $('ten-series');
  for (const [id, nombre] of [['todas', 'Todos'], ...PUNTAJES.map((x) => [x.id, x.nombre])]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.setAttribute('role', 'radio');
    b.dataset.serie = id;
    b.innerHTML = id === 'todas' ? esc(nombre) : `<span class="punto serie-${id}"></span>${esc(nombre)}`;
    b.addEventListener('click', () => { vista.serie = id; guardarVista(); pintar(); });
    chipsSeries.appendChild(b);
  }
  document.querySelectorAll('#ten-dias .chip').forEach((b) => b.addEventListener('click', () => {
    vista.dias = Number(b.dataset.dias); guardarVista(); pintar();
  }));
  leerVista();

  function pintar() {
    document.querySelectorAll('#ten-dias .chip').forEach((b) => b.setAttribute('aria-checked', String(Number(b.dataset.dias) === vista.dias)));
    document.querySelectorAll('#ten-series .chip').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.serie === vista.serie)));
    const cont = $('ten-contenido');
    const hoyIso = new Date().toISOString();
    const todos = chequeosPorDia(sesiones);
    const calendario = htmlCalendarioCoherencia(sesiones, hoyIso);
    if (!todos.length) {
      cont.innerHTML = calendario + `<div class="tarjeta"><p class="nota">Aún no tienes chequeos. Haz el primero desde Inicio: son 2 minutos,
        sentado y quieto. Hazlo cada mañana, a la misma hora, para que la tendencia sea comparable.</p>
        <a class="enlace" href="#inicio">Ir a Inicio</a></div>`;
      return;
    }
    const serie = serieDiaria(sesiones, vista.dias, hoyIso);
    const ids = vista.serie === 'todas' ? PUNTAJES.map((x) => x.id) : [vista.serie];
    const ultimo = todos[todos.length - 1];
    let html = serie.length ? htmlFilasTendencia(serie, { dias: vista.dias, hoyIso })
      : `<div class="tarjeta"><p class="nota">No hay chequeos en los últimos ${vista.dias} días.</p></div>`;
    html += calendario;
    html += '<a class="tarjeta fila-enlace" href="#comparar"><span>Comparar colores</span><span aria-hidden="true">›</span></a>';
    if (serie.length) {
      html += '<details class="mas-medidas"><summary>Ver gráfico detallado</summary>'
        + `<div class="grafico-caja"><div class="rotulo">Últimos ${vista.dias} días</div>`
        + `${svgTendencia(serie, { dias: vista.dias, hoyIso, ids })}<div class="tooltip" role="status" hidden></div></div></details>`;
    }
    const ref = ultimo.resumen.chequeo.referencia;
    if (ref && !ref.personal) html += `<p class="nota">${esc(notaReferencia(ref))}</p>`;
    html += htmlTabla(serie);
    html += '<p class="nota">Estrés alto, o energía y recuperación bajas varios días seguidos, son una señal para descansar más. '
      + 'Un solo día no dice mucho: mira la tendencia. No es un diagnóstico.</p>';
    cont.innerHTML = html;
    if (serie.length) activarCursor(cont, serie, ids, hoyIso);
  }

  /** Cursor y tooltip: el día más cercano al dedo o al puntero. */
  function activarCursor(cont, serie, ids, hoyIso) {
    const svg = cont.querySelector('svg.grafico');
    const tip = cont.querySelector('.tooltip');
    const cursor = svg.querySelector('.cursor');
    const G = GRAFICO;
    const lista = diasDelRango(vista.dias, hoyIso);
    const porDia = new Map(serie.map((p) => [p.dia, p]));
    const ancho = G.ancho - G.izq - G.der;
    const xDe = (i) => G.izq + (lista.length === 1 ? ancho / 2 : (ancho * i) / (lista.length - 1));
    const mover = (ev) => {
      const caja = svg.getBoundingClientRect();
      const xv = ((ev.clientX - caja.left) / caja.width) * G.ancho;
      // el día con datos más cercano
      let mejor = null;
      lista.forEach((d, i) => {
        if (!porDia.has(d)) return;
        const dist = Math.abs(xDe(i) - xv);
        if (!mejor || dist < mejor.dist) mejor = { d, i, dist };
      });
      if (!mejor) return;
      const p = porDia.get(mejor.d);
      const cx = xDe(mejor.i);
      cursor.setAttribute('x1', cx); cursor.setAttribute('x2', cx);
      cursor.setAttribute('y1', G.arriba); cursor.setAttribute('y2', G.alto - G.abajo);
      cursor.removeAttribute('hidden');
      tip.innerHTML = `<strong>${esc(fmtFecha(p.fecha))}</strong>`
        + PUNTAJES.filter((x) => ids.includes(x.id)).map((x) => `<div><span class="punto serie-${x.id}"></span>${esc(x.nombre)} <strong>${fmtEntero(p[x.id])}</strong></div>`).join('');
      tip.hidden = false;
      const izq = (cx / G.ancho) * caja.width;
      const ancho = tip.offsetWidth;
      tip.style.left = `${Math.max(0, Math.min(caja.width - ancho, izq - ancho / 2))}px`;
    };
    const salir = () => { tip.hidden = true; cursor.setAttribute('hidden', ''); };
    svg.addEventListener('pointermove', mover);
    svg.addEventListener('pointerdown', mover);
    svg.addEventListener('pointerleave', salir);
  }

  async function mostrar() {
    try { sesiones = (await datosVista().listarSesiones(app.perfil?.id)) || []; } catch { sesiones = []; }
    pintar();
  }

  return { mostrar };
}
