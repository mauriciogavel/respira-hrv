// Pantalla de la Prueba VAS: luz del color elegido, cuencos que marcan la respiración, botones de pasada y final.
import { ESPECTRO } from './colores.js';
import { CHAKRAS, estimuloDe, etiquetaEstimulo, hzVisible, Z_CLARO } from './vas.js';
import { prepararAudio, cuenco } from './sonido.js';
import { $, fmtNum, fmtEntero, fmtReloj, esc, rgbDeHex } from './util.js';

const VENTANA_CONFIRMAR_MS = 4000;
const PULSO = { midiendo: ['Midiendo…', 'gris'], base: ['En base', 'verde'], moviendo: ['Moviéndose', 'ambar'] };

export function crearPantallaVas(app) {
  let activo = false;
  let raf = null;
  let intervalo = null;
  let wake = null;
  let confirmarHasta = 0;
  let temporizadorConfirmar = null;
  let temporizadorAviso = null;
  const sel = { color: null, hz: null, origen: null, chakra: null }; // lo elegido (el color aún sin pasar)
  const luz = $('vas-luz');

  // ------------------------------------------------------------ pantalla encendida
  async function pedirWakeLock() {
    if (!activo || wake || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    try {
      wake = await navigator.wakeLock.request('screen');
      wake.addEventListener('release', () => { wake = null; });
      if (!activo) soltarWakeLock();
    } catch { wake = null; }
  }
  function soltarWakeLock() { const w = wake; wake = null; w?.release().catch(() => {}); }
  document.addEventListener('visibilitychange', () => {
    if (activo && document.visibilityState === 'visible') { app.motor?.tic(); pedirWakeLock(); actualizar(); }
  });

  // ------------------------------------------------------------ controles (diseño del modo Manual de ChromoFreq)
  const anillo = $('vas-huering');

  /** Pinta el círculo cromático, los puntos y el cuadro de frecuencia según lo elegido y la pasada en curso. */
  function pintarControles() {
    const actual = app.motor?.estado()?.estimulo;
    const hex = sel.color?.hex ?? '#00ff66';
    anillo.style.setProperty('--c', hex);
    const hu = tonoDe(hex);
    const marca = $('vas-marca');
    marca.style.display = hu === null ? 'none' : '';
    if (hu !== null) marca.style.setProperty('--a', `${hu}deg`);
    $('vas-hex').textContent = sel.color ? sel.color.nombre.replace(/ #[0-9A-F]{6}$/i, '') : 'Elige un color';
    $('vas-hex-sub').textContent = sel.color ? `${hex.toUpperCase()} · tocar para afinar` : 'arrastra el anillo o toca un punto';
    $('vas-centro').style.color = tinta(hex);
    $('vas-color').value = hex;
    // puntos: espectro de ChromoFreq + «En blanco»
    const cont = $('vas-colores');
    cont.innerHTML = '';
    for (const c of ESPECTRO) {
      const b = document.createElement('button');
      b.type = 'button';
      b.style.setProperty('--c', c.hex);
      b.setAttribute('aria-label', c.nombre);
      b.title = c.nombre;
      b.classList.toggle('on', !!actual && !actual.blanco && actual.color?.hex === c.hex);
      b.addEventListener('click', () => { sel.color = c; pasar(); });
      cont.appendChild(b);
    }
    const bl = document.createElement('button');
    bl.type = 'button';
    bl.className = 'blanco';
    bl.setAttribute('aria-label', 'En blanco');
    bl.title = 'En blanco';
    bl.classList.toggle('on', !!actual?.blanco);
    bl.addEventListener('click', () => pasar(true));
    cont.appendChild(bl);
    // frecuencia
    const num = $('vas-num');
    if (document.activeElement !== num) num.value = sel.hz ? String(sel.hz) : '';
    num.placeholder = 'fija';
    const chips = $('vas-hz');
    chips.innerHTML = '';
    const chip = (arriba, abajo, on, alTocar) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pchip' + (on ? ' on' : '');
      b.innerHTML = `<span>${arriba}</span>${abajo ? `<small>${abajo}</small>` : ''}`;
      b.addEventListener('click', alTocar);
      chips.appendChild(b);
    };
    chip('Fija', 'sin pulso', !sel.hz, () => ponerHz(null, null, null));
    for (const k of CHAKRAS) {
      chip(String(k.n), k.nombre, sel.origen === 'chakra' && sel.hz === k.n, () => ponerHz(k.n, 'chakra', k.nombre));
    }
    const h = hzVisible(sel.hz);
    $('vas-hz-nota').textContent = sel.hz && h !== sel.hz
      ? `${fmtNum(sel.hz)} Hz no cabe en la pantalla: la luz pulsa la misma nota a ${fmtNum(h)} Hz (bajada por octavas).`
      : sel.hz ? 'La luz pulsa suave a esta frecuencia.' : 'Luz fija, sin pulso.';
  }

  /** Cambiar la frecuencia con un color ya en curso es un estímulo nuevo: empieza otra pasada. */
  let temporizadorHz = null;
  function ponerHz(hz, origen, chakra, esperar = 0) {
    Object.assign(sel, { hz, origen: hz ? origen : null, chakra: hz ? chakra : null });
    pintarControles();
    clearTimeout(temporizadorHz);
    const seguir = () => {
      const est = app.motor?.estado();
      if (est && !est.enBase && est.estimulo && !est.estimulo.blanco && sel.color) pasar();
    };
    if (esperar) temporizadorHz = setTimeout(seguir, esperar); else seguir();
  }

  function hzManual(v, esperar) {
    const n = Math.round(Math.min(2000, Math.max(0.1, v)) * 100) / 100;
    ponerHz(n, 'manual', null, esperar);
  }

  $('vas-num').addEventListener('input', (e) => {
    const n = parseFloat(String(e.target.value).replace(',', '.'));
    if (n > 0) hzManual(n, 900); // espera a que termine de escribir
  });
  for (const [id, paso] of [['vas-menos', -1], ['vas-mas', 1]]) {
    $(id).addEventListener('click', () => hzManual(Math.max(1, Math.round(sel.hz || 0) + paso), 900));
  }

  // anillo: arrastrar elige el tono; al soltar empieza la pasada
  let arrastrando = false;
  const tonoDelToque = (e) => {
    const r = $('vas-anillo').getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    return (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
  };
  const ponerTono = (e) => { sel.color = colorDeHex(hexDeTono(tonoDelToque(e))); pintarControles(); };
  $('vas-anillo').addEventListener('pointerdown', (e) => {
    arrastrando = true;
    e.target.setPointerCapture(e.pointerId);
    ponerTono(e);
  });
  $('vas-anillo').addEventListener('pointermove', (e) => { if (arrastrando) ponerTono(e); });
  const soltar = () => { if (arrastrando) { arrastrando = false; pasar(); } };
  $('vas-anillo').addEventListener('pointerup', soltar);
  $('vas-anillo').addEventListener('pointercancel', soltar);
  $('vas-color').addEventListener('change', (e) => { sel.color = colorDeHex(e.target.value); pasar(); });

  function pasar(blanco = false) {
    const m = app.motor;
    if (!m || m.terminada) return;
    if (m.estado().enBase) { avisar('Espera a que termine la base.'); pintarControles(); return; }
    if (!blanco && !sel.color) return;
    clearTimeout(temporizadorHz);
    m.elegir(blanco ? { blanco: true } : estimuloDe({ ...sel, color: sel.color }));
    try { navigator.vibrate?.(30); } catch { /* sin vibración */ }
    pintarControles();
    actualizar();
  }

  function avisar(texto) {
    const p = $('vas-aviso');
    p.textContent = texto;
    p.classList.add('visible');
    clearTimeout(temporizadorAviso);
    temporizadorAviso = setTimeout(() => { p.classList.remove('visible'); }, 2500);
  }

  $('btn-vas-senti').addEventListener('click', () => {
    if (app.motor?.senti?.()) {
      try { navigator.vibrate?.(60); } catch { /* sin vibración */ }
      avisar('Anotado: sentiste el cambio.');
      actualizar();
    }
  });
  $('btn-vas-nada').addEventListener('click', () => {
    if (app.motor?.nada?.()) { avisar('Anotado: no sentiste nada.'); actualizar(); }
  });

  // ------------------------------------------------------------ terminar (dos toques)
  const btnTerminar = $('btn-vas-terminar');
  function reiniciarBoton() {
    confirmarHasta = 0;
    btnTerminar.textContent = 'Terminar';
    btnTerminar.classList.remove('confirmar');
    btnTerminar.disabled = false;
  }
  function pedirConfirmacion() {
    clearTimeout(temporizadorConfirmar);
    confirmarHasta = Date.now() + VENTANA_CONFIRMAR_MS;
    btnTerminar.textContent = 'Toca otra vez para terminar';
    btnTerminar.classList.add('confirmar');
    temporizadorConfirmar = setTimeout(reiniciarBoton, VENTANA_CONFIRMAR_MS);
  }
  const confirmando = () => Date.now() < confirmarHasta;
  btnTerminar.addEventListener('click', () => {
    const m = app.motor;
    if (!m || m.terminada) return;
    if (confirmando()) {
      clearTimeout(temporizadorConfirmar);
      btnTerminar.textContent = 'Guardando…';
      btnTerminar.disabled = true;
      m.terminar(true);
      return;
    }
    pedirConfirmacion();
  });
  $('btn-vas-reconectar').addEventListener('click', () => {
    $('btn-vas-reconectar').hidden = true;
    app.banda?.reconectar().catch(() => {});
  });

  // ------------------------------------------------------------ cada cuadro: luz y ola
  let faseOida = null;
  function cuadro(ms) {
    if (!activo) return;
    const m = app.motor;
    const est = m?.estado();
    if (est) {
      const g = est.guia;
      // un cuenco al empezar a inhalar (agudo) y otro al empezar a exhalar (grave)
      if (g.fase !== faseOida) {
        faseOida = g.fase;
        if (app.vasVolumen > 0) cuenco(g.fase === 'Exhala', app.vasVolumen);
      }
      const e = est.estimulo;
      const pagina = $('p-vas');
      if (app.vasLuz && e && !e.blanco && !est.enBase && e.color) {
        const h = e.hzVisto || 0;
        // pulso suave (seno), nunca un parpadeo de golpe
        const b = h ? 0.5 + 0.5 * Math.sin(2 * Math.PI * h * (ms / 1000)) : 1;
        luz.style.setProperty('--c', e.color.hex);
        luz.style.opacity = String(0.12 + 0.88 * b);
        pagina.style.setProperty('--brillo', e.color.hex);
      } else {
        luz.style.setProperty('--c', '#000');
        luz.style.opacity = '1';
        pagina.style.setProperty('--brillo', 'transparent');
      }
    }
    raf = requestAnimationFrame(cuadro);
  }

  function actualizar() {
    const m = app.motor;
    if (!activo || !m) return;
    const e = m.estado();
    $('vas-tiempo').textContent = fmtReloj(e.t);
    if (e.enBase) {
      $('vas-fase').textContent = `Base: faltan ${fmtReloj(e.faltaBase)}`;
      $('vas-sub').textContent = 'Solo respiración, sin color. Que la persona siga los cuencos con los ojos cerrados.';
    } else {
      $('vas-fase').textContent = e.estimulo ? etiquetaEstimulo(e.estimulo) : 'Elige un color para empezar';
      $('vas-sub').textContent = e.estimulo
        ? `Pasada ${e.pasadas} · lleva ${fmtEntero(e.desdeEstimulo)} s${e.pasadaAbierta ? '' : ' · ya marcada'}`
        : 'Cada color que toques empieza una pasada.';
    }
    $('vas-respira').textContent = e.guia.fase;
    $('vas-pulso').textContent = e.pulso && e.fresco ? `${e.pulso} lpm` : '— lpm';
    const [txt, clase] = PULSO[e.estadoPulso] || PULSO.midiendo;
    const ind = $('vas-indicador');
    ind.textContent = txt;
    ind.className = `indicador ${clase}`;
    $('vas-controles').classList.toggle('bloqueado', e.enBase);
    $('vas-controles').setAttribute('aria-disabled', String(e.enBase));
    $('btn-vas-senti').disabled = e.enBase;
    $('btn-vas-nada').disabled = e.enBase || !e.pasadaAbierta;
    let t = app.motorDemo ? 'Latidos simulados (demo).' : app.estadoBanda;
    if (e.errorGuardado) t += ' No se pudieron guardar algunos latidos; se reintentará.';
    $('vas-banda').textContent = t;
    $('btn-vas-reconectar').hidden = app.motorDemo || !app.banda || app.bandaConectada || app.estadoBanda === 'Reconectando…';
  }

  // ------------------------------------------------------------ ciclo de vida
  function mostrar() {
    if (activo) return;
    activo = true;
    Object.assign(sel, { color: null, hz: null, origen: null, chakra: null });
    faseOida = null;
    document.body.classList.add('vas-activo');
    $('vas-aviso').classList.remove('visible');
    luz.hidden = !app.vasLuz;
    reiniciarBoton();
    prepararAudio();
    pintarControles();
    pedirWakeLock();
    actualizar();
    raf = requestAnimationFrame(cuadro);
    intervalo = setInterval(() => { app.motor?.tic(); actualizar(); }, 250);
  }

  function detener() {
    activo = false;
    if (raf !== null) cancelAnimationFrame(raf);
    raf = null;
    clearInterval(intervalo);
    intervalo = null;
    clearTimeout(temporizadorConfirmar);
    document.body.classList.remove('vas-activo');
    soltarWakeLock();
  }

  return { mostrar, detener, mostrarFin, pedirConfirmacion, confirmando };
}

// ---------------------------------------------------------------- color

/** Tono (0–360) de un color, o null si es gris o blanco. */
export function tonoDe(hex) {
  const [r, g, b] = rgbDeHex(hex).map((x) => x / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d < 0.08) return null;
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  return Math.round((h + 360) % 360);
}

/** Color puro de un tono (saturación y brillo al máximo). */
export function hexDeTono(h) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    const v = 1 - Math.max(0, Math.min(k, 4 - k, 1));
    return Math.round(v * 255).toString(16).padStart(2, '0');
  };
  return `#${f(5)}${f(3)}${f(1)}`;
}

const NOMBRES_TONO = [[15, 'Rojo'], [40, 'Naranja'], [65, 'Amarillo'], [90, 'Limón'], [150, 'Verde'], [175, 'Turquesa'],
  [200, 'Cian'], [235, 'Azul'], [260, 'Índigo'], [285, 'Violeta'], [310, 'Púrpura'], [340, 'Magenta'], [361, 'Rojo']];

/** {nombre, hex}: el del espectro si coincide; si no, el nombre aproximado por el tono. */
export function colorDeHex(hex) {
  const h = String(hex).toLowerCase();
  const del = ESPECTRO.find((c) => c.hex.toLowerCase() === h);
  if (del) return del;
  const t = tonoDe(h);
  const nombre = t === null ? 'Gris' : NOMBRES_TONO.find(([lim]) => t < lim)[1];
  return { nombre: `${nombre} ${h.toUpperCase()}`, hex: h };
}

/** Texto blanco o negro según el fondo. */
function tinta(hex) {
  const [r, g, b] = rgbDeHex(hex);
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#0b0b0c' : '#ffffff';
}

// ---------------------------------------------------------------- final

const signo = (x) => (x > 0 ? '+' : x < 0 ? '−' : '');
const lpm = (x) => (typeof x === 'number' && Number.isFinite(x) ? `${signo(x)}${fmtNum(Math.abs(x), 1)} lpm` : '—');
const RESPUESTA = { senti: 'Sentí', nada: 'Nada', 'sin marcar': 'Sin marcar' };

function tarjeta(rotulo, valor, unidad = '') {
  return `<div class="metrica"><span class="rotulo">${rotulo}</span><span class="valor-grande">${valor}</span><span class="unidad">${unidad}</span></div>`;
}

/** Curvas promedio del pulso alrededor de cada pasada. */
function svgCurvas(curvas, W) {
  const series = [
    ['sentidas', 'Con color, sentidas', 'var(--acento)'],
    ['noSentidas', 'Con color, no sentidas', '#ffd59a'],
    ['enBlanco', 'En blanco', '#9db1b8'],
  ].filter(([k]) => curvas?.[k]);
  if (!series.length) return '';
  const todos = series.flatMap(([k]) => curvas[k].valores).filter((v) => v !== null);
  const lim = Math.max(2, ...todos.map(Math.abs)) * 1.15;
  const ancho = 320, alto = 160, ml = 34, mr = 8, mt = 8, mb = 18;
  const c0 = curvas[series[0][0]];
  const tMax = c0.desde + c0.paso * (c0.valores.length - 1);
  const x = (t) => ml + (ancho - ml - mr) * (t - c0.desde) / (tMax - c0.desde);
  const y = (v) => mt + (alto - mt - mb) * (1 - (v + lim) / (2 * lim));
  const lineas = series.map(([k, , color]) => {
    const c = curvas[k];
    const pts = c.valores.map((v, i) => (v === null ? null : `${x(c.desde + i * c.paso).toFixed(1)},${y(v).toFixed(1)}`))
      .filter(Boolean).join(' ');
    return `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2"/>`;
  }).join('');
  const marcas = [-W, 0, W].map((t) => `<text x="${x(t)}" y="${alto - 4}" text-anchor="middle">${t > 0 ? '+' : ''}${fmtNum(t, 0)} s</text>`).join('');
  return `<div class="tarjeta">
    <div class="rotulo">Pulso alrededor de cada pasada</div>
    <svg class="cmp-curvas" viewBox="0 0 ${ancho} ${alto}" role="img" aria-label="Cambio del pulso alrededor de las pasadas">
      <line x1="${ml}" x2="${ancho - mr}" y1="${y(0)}" y2="${y(0)}" stroke="currentColor" stroke-opacity=".25"/>
      <line x1="${x(0)}" x2="${x(0)}" y1="${mt}" y2="${alto - mb}" stroke="currentColor" stroke-opacity=".4" stroke-dasharray="3 3"/>
      <text x="${ml - 4}" y="${y(lim * 0.8) + 4}" text-anchor="end">+${fmtNum(lim * 0.8, 0)}</text>
      <text x="${ml - 4}" y="${y(-lim * 0.8) + 4}" text-anchor="end">−${fmtNum(lim * 0.8, 0)}</text>
      ${lineas}${marcas}
    </svg>
    <p class="cmp-leyenda">${series.map(([k, nombre, color]) => `<span><span class="punto" style="background:${color}"></span>${nombre} (${curvas[k].n})</span>`).join('')}</p>
    <p class="nota">Cambio del pulso (lpm) frente al ciclo de respiración anterior. La raya vertical es el momento en que empezó la pasada. Hacia arriba se aceleró; hacia abajo, frenó.</p>
  </div>`;
}

function textoConclusion(v) {
  const c = v.conColor, b = v.enBlanco;
  const partes = [];
  if (c.n) partes.push(`Con color sentiste el cambio en <strong>${c.sentidas} de ${c.n}</strong> pasadas.`);
  if (b.n) partes.push(`En blanco lo sentiste en <strong>${b.sentidas} de ${b.n}</strong>.`);
  else partes.push('No hiciste pasadas en blanco: sin ellas no se puede saber si el cambio viene del color o del gesto.');
  const sent = c.sentidas;
  if (sent) partes.push(`De las que sentiste, el pulso cambió de forma clara en <strong>${v.sentidasClaras} de ${sent}</strong>; de las que no sentiste, en ${v.noSentidasClaras} de ${c.n - sent}.`);
  if (c.latenciaMedia !== null) partes.push(`Tardaste en promedio ${fmtNum(c.latenciaMedia, 1)} s en marcarlo.`);
  return partes.join(' ');
}

function htmlVas(s) {
  const v = s.resumen?.vas;
  if (!v) return '';
  let html = '';
  html += `<div class="resumen">
    ${tarjeta('Pasadas', String(v.pasadas.length))}
    ${tarjeta('Sentidas', String(v.conColor.sentidas + v.enBlanco.sentidas))}
    ${tarjeta('Ruido de la base', v.ruido === null ? '—' : `±${fmtNum(v.ruido, 1)}`, 'lpm')}
    ${tarjeta('Pulso medio', fmtEntero(s.resumen.pulsoMedio), 'lpm')}
  </div>`;
  html += `<div class="tarjeta"><p>${textoConclusion(v)}</p>
    <p class="nota">«Claro» = el pulso cambió al menos ${Z_CLARO} veces más que lo que se mueve solo en la base (±${v.ruido === null ? '—' : fmtNum(v.ruido, 1)} lpm). Una sola sesión no prueba nada: cuenta lo que se repite en muchas.</p></div>`;
  if (v.ruido === null) html += '<p class="aviso-suave">La base no tuvo suficientes latidos: los cambios no se pueden calificar como claros.</p>';
  html += svgCurvas(v.curvas, v.ventana_s);
  if (v.porEstimulo.length) {
    html += `<div class="tarjeta"><div class="rotulo">Por estímulo</div><table class="tabla-vas">
      <thead><tr><th>Estímulo</th><th>Pasadas</th><th>Sentidas</th><th>Cambio medio</th><th>Claros</th></tr></thead><tbody>
      ${v.porEstimulo.map((g) => `<tr><td>${g.estimulo?.blanco ? '' : `<span class="punto" style="background:${esc(g.estimulo?.color?.hex)}"></span>`}${esc(etiquetaEstimulo(g.estimulo))}</td>
        <td>${g.n}</td><td>${g.sentidas}</td><td>${lpm(g.cambioMedio)}</td><td>${g.claros}</td></tr>`).join('')}
      </tbody></table></div>`;
  }
  if (v.pasadas.length) {
    html += `<details class="tarjeta"><summary class="rotulo">Cada pasada</summary><table class="tabla-vas">
      <thead><tr><th>#</th><th>Estímulo</th><th>Respuesta</th><th>Cambio</th><th></th></tr></thead><tbody>
      ${v.pasadas.map((p) => `<tr${p.limpia ? '' : ' class="tenue"'}><td>${p.n}</td><td>${esc(etiquetaEstimulo(p.estimulo))}</td>
        <td>${RESPUESTA[p.respuesta] || p.respuesta}${p.latencia !== null ? ` · ${fmtNum(p.latencia, 1)} s` : ''}</td>
        <td>${lpm(p.cambioLpm)}</td><td>${p.claro ? 'claro' : ''}</td></tr>`).join('')}
      </tbody></table>
      <p class="nota">En gris, las pasadas que empezaron menos de ${fmtNum(v.ventana_s, 0)} s después de la anterior: su cambio puede venir del color anterior.</p></details>`;
  }
  return html;
}

async function mostrarFin(r) {
  const cont = $('fin-contenido');
  $('btn-fin-comparar').hidden = true;
  if (!r?.ok) {
    cont.innerHTML = `<h2 class="fin-titulo">No se pudo guardar la sesión</h2>
      <p class="aviso-suave">${esc(r?.error?.message || r?.error || '')}</p>`;
    return;
  }
  if (!r.guardada) {
    cont.innerHTML = `<h2 class="fin-titulo">No llegaron latidos</h2>
      <p class="nota">La sesión no se guardó. Revisa que la banda esté puesta y conectada.</p>`;
    return;
  }
  const s = r.sesion;
  let html = `<h2 class="fin-titulo">Prueba VAS ${s.parcial ? 'incompleta' : 'terminada'}</h2>
    <p class="fin-sub">${esc(s.persona)} · ${fmtNum(s.minutos, 1)} min</p>`;
  if (s.parcial) html += '<p class="aviso-suave">Terminó antes de completar la base de 2 minutos.</p>';
  if (r.demo) html += '<p class="nota">Sesión de demostración: no se guardó en el celular.</p>';
  html += htmlVas(s);
  cont.innerHTML = html;
  $('btn-fin-comparar').hidden = r.demo;
}

export { htmlVas };
