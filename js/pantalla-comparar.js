// Pantalla Comparar: colores por medida, recuperación e interocepción.
import { compararColores, curvasRespuesta, compararRecuperacion, historialInterocepcion, nombreReto, ORDEN_RETOS } from './comparar.js';
import { MEDIDAS, MEDIDA_POR_ID } from './medidas-info.js';
import { cambioPulso } from './fin-medidas.js';
import { $, fmtEntero, fmtNum, esc } from './util.js';
import { compararVas, etiquetaEstimulo } from './vas.js';

const POCOS = 'aún pocos datos para concluir';
const CLAVE = 'respira-comparar';
const ESCALA_FIJA = { coherencia: 100, frenado: 100 };

function leerGuardado() {
  try { return JSON.parse(localStorage.getItem(CLAVE)) || {}; } catch { return {}; }
}
function guardar(o) {
  try { localStorage.setItem(CLAVE, JSON.stringify(o)); } catch { /* sin almacenamiento */ }
}

export function crearPantallaComparar(app) {
  const g0 = leerGuardado();
  let pestana = ['colores', 'recuperacion', 'interocepcion', 'vas'].includes(g0.pestana) ? g0.pestana : 'colores';
  let medida = MEDIDA_POR_ID[g0.medida] ? g0.medida : 'coherencia';
  let fuente = 'ambas';
  let incluirAdaptativas = false;
  let datosCargados = null;

  document.querySelectorAll('#cmp-fuente .chip').forEach((b) => {
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => { fuente = b.dataset.fuente; pintar(); });
  });
  document.querySelectorAll('#cmp-pestanas .chip').forEach((b) => {
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => { pestana = b.dataset.pestana; guardar({ pestana, medida }); pintar(); });
  });
  $('cmp-adaptativas').addEventListener('change', (e) => { incluirAdaptativas = e.target.checked; pintar(); });

  async function mostrar() {
    $('cmp-lista').innerHTML = '<p class="vacio">Cargando…</p>';
    try {
      const sesiones = await app.datos.listarSesiones(app.perfil?.id);
      const bloques = sesiones.filter((s) => s.tipo === 'bloques');
      const segmentos = (await Promise.all(bloques.map((s) => app.datos.segmentosDe(s.id)))).flat();
      datosCargados = { sesiones, segmentos };
    } catch (e) {
      console.error(e);
      $('cmp-lista').innerHTML = '<p class="vacio">No se pudieron leer las sesiones.</p>';
      return;
    }
    pintar();
  }

  function pintar() {
    document.querySelectorAll('#cmp-pestanas .chip').forEach((c) => c.setAttribute('aria-checked', String(c.dataset.pestana === pestana)));
    $('cmp-colores').hidden = pestana !== 'colores';
    $('cmp-nota-brillo').hidden = pestana !== 'colores';
    if (!datosCargados) return;
    if (pestana === 'recuperacion') pintarRecuperacion();
    else if (pestana === 'interocepcion') pintarInterocepcion();
    else if (pestana === 'vas') pintarVas();
    else pintarColores();
  }

  function pintarMedidas() {
    if (medida === 'respuesta' && fuente !== 'dentro') medida = 'coherencia';
    const lista = MEDIDAS.filter((m) => m.id !== 'respuesta' || fuente === 'dentro');
    const caja = $('cmp-medida');
    caja.innerHTML = lista.map((m) => `<button type="button" class="chip" role="radio" data-medida="${m.id}" aria-checked="${m.id === medida}">${esc(m.nombre)}</button>`).join('');
    caja.querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => { medida = c.dataset.medida; guardar({ pestana, medida }); pintar(); }));
    $('cmp-explica').textContent = MEDIDA_POR_ID[medida].explica;
  }

  function pintarColores() {
    document.querySelectorAll('#cmp-fuente .chip').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.fuente === fuente)));
    $('cmp-adaptativas').checked = incluirAdaptativas;
    pintarMedidas();
    const { sesiones, segmentos } = datosCargados;
    if (medida === 'respuesta') { pintarCurvas(sesiones, segmentos); return; }
    const info = MEDIDA_POR_ID[medida];
    const opciones = { incluirAdaptativas, medida };
    const filas = compararColores(sesiones, segmentos, { ...opciones, fuente });
    if (!filas.length) {
      $('cmp-lista').innerHTML = `<p class="vacio">Aún no hay datos para comparar. Haz sesiones de «Un color» con ritmo fijo, o de «Bloques de color».</p>`;
      return;
    }
    const cuenta = (lista) => new Map(lista.map((f) => [f.hex.toLowerCase(), f.n]));
    const nSes = cuenta(compararColores(sesiones, segmentos, { ...opciones, fuente: 'entre' }));
    const nBlo = cuenta(compararColores(sesiones, segmentos, { ...opciones, fuente: 'dentro' }));
    const todos = filas.flatMap((f) => [f.valor.min, f.valor.max]).filter((v) => typeof v === 'number');
    const bajo = Math.min(0, ...todos);
    const alto = ESCALA_FIJA[medida] ?? (Math.max(0, ...todos) * 1.1 || 1);
    const fmt = (v) => `${fmtNum(v, info.decimales)}${info.unidad === '—' ? '' : ` ${info.unidad}`}`;

    $('cmp-lista').innerHTML = filas.map((f) => {
      const clave = f.hex.toLowerCase();
      const partes = [];
      if (fuente !== 'dentro') partes.push(plural(nSes.get(clave) || 0, 'sesión', 'sesiones'));
      if (fuente !== 'entre') partes.push(plural(nBlo.get(clave) || 0, 'bloque', 'bloques'));
      if (f.ritmos?.length) partes.push(`a ${listaRitmos(f.ritmos)} /min`);
      const extra = medida === 'tiempoCoherencia' ? `<p class="nota">Llegaron a coherencia alta ${f.llegaron} de ${f.total}.</p>` : '';
      return `<div class="tarjeta cmp-color">
        <div class="cmp-cabeza">
          <span class="cmp-nombre"><span class="punto" style="background:${esc(f.hex)}"></span>${esc(f.color)}</span>
          <span class="nota">${partes.join(' · ')}</span>
        </div>
        ${barra(info.nombre, f.valor, bajo, alto, f.hex, fmt)}
        ${extra}
        ${f.valor.pocosDatos ? `<p class="cmp-pocos">${POCOS}</p>` : ''}
      </div>`;
    }).join('');
  }

  function pintarCurvas(sesiones, segmentos) {
    const curvas = curvasRespuesta(sesiones, segmentos);
    if (!curvas.length) {
      $('cmp-lista').innerHTML = '<p class="vacio">Todavía no hay bloques con respuesta al color.</p>';
      return;
    }
    const W = 320, H = 180, ml = 30, mr = 8, mt = 8, mb = 22;
    const vals = curvas.flatMap((c) => c.curva).filter((v) => typeof v === 'number');
    const m = Math.max(1, Math.ceil(Math.max(...vals.map(Math.abs))));
    const largo = Math.max(...curvas.map((c) => c.curva.length));
    const x = (i) => ml + (W - ml - mr) * i / (largo - 1);
    const y = (v) => mt + (H - mt - mb) * (1 - (v + m) / (2 * m));
    const ejes = [[-5, 0], [0, 10], [5, 20], [10, 30]].map(([t, i]) =>
      `<text x="${x(i).toFixed(1)}" y="${H - 6}" text-anchor="middle">${t > 0 ? '+' : ''}${t} s</text>`).join('');
    const lineas = curvas.map((c) => {
      const pts = c.curva.map((v, i) => (typeof v === 'number' ? `${x(i).toFixed(1)},${y(v).toFixed(1)}` : null)).filter(Boolean).join(' ');
      // menos de 5 bloques: línea atenuada, como las barras tenues
      return `<polyline points="${pts}" fill="none" stroke="${esc(c.hex)}" stroke-width="2.5" stroke-linejoin="round"${c.pocosDatos ? ' stroke-opacity=".35" stroke-dasharray="5 3"' : ''}/>`;
    }).join('');
    const ley = curvas.map((c) => `<span${c.pocosDatos ? ' class="tenue"' : ''}><span class="punto" style="background:${esc(c.hex)};width:12px;height:12px"></span> ${esc(c.color)} · ${plural(c.n, 'bloque', 'bloques')}</span>`).join('');
    const pocos = curvas.filter((c) => c.pocosDatos).map((c) => c.color);
    const notaPocos = pocos.length ? `<p class="cmp-pocos">${esc(pocos.join(', '))}: ${POCOS}</p>` : '';
    $('cmp-lista').innerHTML = `<div class="tarjeta">
      <svg class="cmp-curvas" viewBox="0 0 ${W} ${H}" role="img" aria-label="Cambio del pulso en lpm al aparecer cada color">
        <line x1="${ml}" x2="${W - mr}" y1="${y(0)}" y2="${y(0)}" stroke="currentColor" stroke-opacity=".4" stroke-dasharray="3 3"/>
        <line x1="${x(10)}" x2="${x(10)}" y1="${mt}" y2="${H - mb}" stroke="currentColor" stroke-opacity=".2"/>
        <text x="${ml - 4}" y="${y(m) + 4}" text-anchor="end">+${m}</text>
        <text x="${ml - 4}" y="${y(0) + 4}" text-anchor="end">0</text>
        <text x="${ml - 4}" y="${y(-m) + 4}" text-anchor="end">−${m}</text>
        ${lineas}${ejes}
      </svg>
      <p class="cmp-leyenda">${ley}</p>
      ${notaPocos}
      <p class="nota">Cambio del pulso (lpm) frente a justo antes de que apareciera el color. Solo dice algo con muchas repeticiones.</p>
    </div>`;
  }

  function pintarRecuperacion() {
    const filas = compararRecuperacion(datosCargados.sesiones);
    if (!filas.length) {
      $('cmp-lista').innerHTML = '<p class="vacio">Aún no hay sesiones de recuperación completas.</p>';
      return;
    }
    const maxSeg = Math.max(1, ...filas.flatMap((f) => [f.medioCamino.max, f.vuelta.max]).filter((v) => typeof v === 'number')) * 1.1;
    const seg = (v) => `${fmtEntero(v)} s`;
    $('cmp-lista').innerHTML = ORDEN_RETOS.filter((r) => filas.some((f) => f.reto === r)).map((r) => {
      const tarjetas = filas.filter((f) => f.reto === r).map((f) => {
        const hex = f.hex || '#9aa7b5';
        // valor positivo: el pulso bajó con el frío (reflejo) o subió con el reto (reactividad)
        const dato = r === 'frio'
          ? ['Con el frío, tu pulso', f.reflejo, 'baja']
          : ['Durante el reto, tu pulso', f.reactividad, 'sube'];
        const cambio = dato[1].media === null ? `${dato[0]}: sin datos` : `${dato[0]} ${cambioPulso(dato[1].media, dato[2])}`;
        const rebote = f.rebote.media === null ? 'sin datos'
          : `${f.rebote.media >= 0 ? '+' : '−'}${fmtNum(Math.abs(f.rebote.media), 0)} %`;
        return `<div class="tarjeta cmp-color">
          <div class="cmp-cabeza">
            <span class="cmp-nombre"><span class="punto" style="background:${esc(hex)}"></span>${esc(f.grupo)}</span>
            <span class="nota">${plural(f.n, 'sesión', 'sesiones')}</span>
          </div>
          ${barra('Medio camino', f.medioCamino, 0, maxSeg, hex, seg)}
          ${barra('Vuelta a la calma', f.vuelta, 0, maxSeg, hex, seg)}
          <p class="cmp-texto">${cambio} · Variabilidad al final vs. al inicio: ${rebote}</p>
          <p class="nota">Medio camino: segundos en recuperar la mitad; vuelta: segundos en volver a tu pulso de base.</p>
          ${f.n < 5 ? `<p class="cmp-pocos">${POCOS}</p>` : ''}
        </div>`;
      }).join('');
      return `<h3 class="cmp-reto">${esc(nombreReto(r))}</h3>${tarjetas}`;
    }).join('');
  }

  function pintarInterocepcion() {
    const h = historialInterocepcion(datosCargados.sesiones);
    if (!h.length) {
      $('cmp-lista').innerHTML = '<p class="vacio">Aún no hay sesiones de interocepción completas.</p>';
      return;
    }
    const W = 320, H = 150, ml = 32, mr = 10, mt = 10, mb = 12;
    const x = (i) => (h.length === 1 ? (ml + W - mr) / 2 : ml + (W - ml - mr) * i / (h.length - 1));
    const y = (v) => mt + (H - mt - mb) * (1 - v / 100);
    const pts = h.map((p, i) => `${x(i).toFixed(1)},${y(p.precision).toFixed(1)}`).join(' ');
    const punt = h.map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(p.precision).toFixed(1)}" r="4" fill="var(--acento)"/>`).join('');
    const fecha = (f) => new Date(f).toLocaleDateString('es', { day: 'numeric', month: 'short' });
    const ult = h[h.length - 1];
    $('cmp-lista').innerHTML = `<div class="tarjeta">
      <svg class="cmp-curvas" viewBox="0 0 ${W} ${H}" role="img" aria-label="Precisión de interocepción en el tiempo">
        ${[0, 50, 100].map((v) => `<line x1="${ml}" x2="${W - mr}" y1="${y(v)}" y2="${y(v)}" stroke="currentColor" stroke-opacity=".2"/><text x="${ml - 4}" y="${y(v) + 4}" text-anchor="end">${v} %</text>`).join('')}
        ${h.length > 1 ? `<polyline points="${pts}" fill="none" stroke="var(--acento)" stroke-opacity=".5" stroke-width="1.5"/>` : ''}
        ${punt}
      </svg>
      <p class="cmp-leyenda"><span>${esc(fecha(h[0].fecha))}${h.length > 1 ? ` → ${esc(fecha(ult.fecha))}` : ''}</span><span>${plural(h.length, 'sesión', 'sesiones')}</span></p>
      <p>Última: <strong>${fmtEntero(ult.precision)} %</strong> de precisión${ult.confianza !== null ? ` · confianza ${fmtNum(ult.confianza, 1)} de 10` : ''}.</p>
      <p class="nota">Precisión: qué tan cerca estuvo tu conteo de tus latidos reales.</p>
    </div>`;
  }

  function pintarVas() {
    const { nSesiones, filas } = compararVas(datosCargados.sesiones);
    if (!filas.length) {
      $('cmp-lista').innerHTML = '<p class="vacio">Aún no hay pruebas VAS con pasadas.</p>';
      return;
    }
    const lpm = (x) => (x === null ? '—' : `${x > 0 ? '+' : x < 0 ? '−' : ''}${fmtNum(Math.abs(x), 1)} lpm`);
    const pct = (a, b) => (b ? `${fmtEntero((100 * a) / b)} %` : '—');
    $('cmp-lista').innerHTML = `<p class="nota">${plural(nSesiones, 'prueba', 'pruebas')} de ${esc(app.persona)}. Por estímulo: qué tan seguido sentiste el cambio y cuánto cambió el pulso en el ciclo de respiración siguiente.</p>`
      + filas.map((f) => `<div class="tarjeta cmp-color">
        <div class="cmp-cabeza">
          <span class="cmp-nombre">${f.estimulo?.blanco ? '' : `<span class="punto" style="background:${esc(f.estimulo?.color?.hex)}"></span>`}${esc(etiquetaEstimulo(f.estimulo))}</span>
          <span class="nota">${plural(f.n, 'pasada', 'pasadas')}</span>
        </div>
        <p class="cmp-texto">Sentiste el cambio: ${f.sentidas} (${pct(f.sentidas, f.n)}) · Cambio medio: ${lpm(f.cambioMedio)} · Cambios claros: ${f.claros}${f.latenciaMedia !== null ? ` · Tardaste ${fmtNum(f.latenciaMedia, 1)} s` : ''}</p>
        ${f.n < 5 ? `<p class="cmp-pocos">${POCOS}</p>` : ''}
      </div>`).join('')
      + '<p class="nota">Compara cada color con «En blanco»: si se siente igual de seguido, el cambio no viene del color.</p>';
  }

  function barra(rotulo, est, bajo, alto, hex, fmt) {
    const pct = (v) => Math.max(0, Math.min(100, 100 * (v - bajo) / (alto - bajo)));
    const tenue = est.pocosDatos ? ' tenue' : '';
    if (est.media === null) {
      return `<div class="cmp-barra-fila${tenue}"><span class="rotulo">${esc(rotulo)}</span><div class="cmp-pista"></div>
        <span class="cmp-texto">sin datos</span></div>`;
    }
    const rango = est.n > 1
      ? `<div class="cmp-rango" style="left:${pct(est.min)}%;width:${Math.max(0.8, pct(est.max) - pct(est.min))}%"></div>` : '';
    const cero = pct(0), val = pct(est.media);
    const texto = est.n > 1 ? `media ${fmt(est.media)} · de ${fmt(est.min)} a ${fmt(est.max)} · n ${est.n}`
      : `${fmt(est.media)} · n ${est.n}`;
    return `<div class="cmp-barra-fila${tenue}">
        <span class="rotulo">${esc(rotulo)}</span>
        <div class="cmp-pista"><div class="cmp-relleno" style="left:${Math.min(cero, val)}%;width:${Math.abs(val - cero)}%;background:${esc(hex)}"></div>${rango}</div>
        <span class="cmp-texto">${texto}</span>
      </div>`;
  }

  return { mostrar };
}

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

/** [5.5, 6] → «5,5 y 6»; con más, separados por punto y coma (la coma es decimal). */
function listaRitmos(ritmos) {
  const t = ritmos.map((r) => fmtNum(r));
  return t.length === 1 ? t[0] : `${t.slice(0, -1).join('; ')} y ${t[t.length - 1]}`;
}
