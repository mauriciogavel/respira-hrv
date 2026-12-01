// Pantallas Sesión (círculo de la guía y curva del pulso) y Fin de sesión.
import { ultimaLineaBase } from './sesion.js';
import { $, fmtNum, fmtEntero, fmtFecha, fmtReloj, esc, rgbDeHex, NOMBRES_TIPO } from './util.js';

const TRANSICION_COLOR_MS = 1500;   // cambio de color siempre suave (≥ 1 s)
const VEL_MAX_APERTURA = 0.6;       // por segundo: evita saltos de tamaño
const APERTURA_QUIETA = 0.35;       // círculo quieto cuando no hay guía
const RITMOS_CALIBRACION = [6.5, 6, 5.5, 5, 4.5];
const VENTANA_CONFIRMAR_MS = 4000;

export function crearPantallaSesion(app) {
  const lienzo = $('lienzo-circulo');
  const lienzoCurva = $('lienzo-curva');
  let activo = false;
  let raf = null;
  let intervalo = null;
  let wake = null;
  let ultimoCuadro = 0;
  let ultimaCurva = 0;
  let aperturaVis = APERTURA_QUIETA;
  let alfa = 0;
  const color = { desde: null, hacia: null, hexHacia: null, t0: 0, actual: null };
  let confirmarHasta = 0;
  let anchoBarra = null;
  let temporizadorConfirmar = null;

  // ------------------------------------------------------------ pantalla encendida
  async function pedirWakeLock() {
    if (!activo || wake || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    try {
      wake = await navigator.wakeLock.request('screen');
      wake.addEventListener('release', () => { wake = null; });
      if (!activo) soltarWakeLock();
    } catch { wake = null; }
  }
  function soltarWakeLock() {
    const w = wake;
    wake = null;
    w?.release().catch(() => {});
  }
  document.addEventListener('visibilitychange', () => {
    if (!activo) return;
    if (document.visibilityState === 'visible') {
      app.motor?.tic();
      pedirWakeLock();
      actualizarTextos();
    }
  });

  // ------------------------------------------------------------ tamaño de los lienzos
  function dimensionar() {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    for (const c of [lienzo, lienzoCurva]) {
      const w = Math.round(c.clientWidth * dpr);
      const h = Math.round(c.clientHeight * dpr);
      if (w && h && (c.width !== w || c.height !== h)) { c.width = w; c.height = h; }
    }
  }
  window.addEventListener('resize', () => {
    if (!activo) return;
    dimensionar();                       // cambiar el tamaño borra el lienzo: redibujar ya
    if (color.actual) dibujarCirculo(color.actual);
    dibujarCurva();
  });

  // ------------------------------------------------------------ color suave
  function colorActual(hex, ahora) {
    if (color.hexHacia === null) {
      const c = rgbDeHex(hex);
      Object.assign(color, { desde: c, hacia: c, hexHacia: hex, t0: ahora, actual: c });
    } else if (hex !== color.hexHacia) {
      Object.assign(color, { desde: color.actual, hacia: rgbDeHex(hex), hexHacia: hex, t0: ahora });
    }
    const p = Math.min(1, (ahora - color.t0) / TRANSICION_COLOR_MS);
    const e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
    color.actual = color.desde.map((v, i) => v + (color.hacia[i] - v) * e);
    return color.actual;
  }

  // ------------------------------------------------------------ dibujo
  function dibujarCirculo(rgb) {
    const ctx = lienzo.getContext('2d');
    const w = lienzo.width;
    const h = lienzo.height;
    if (!w || !h) return;
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h / 2;
    const rMax = Math.min(w, h) / 2 * 0.8;
    const rMin = rMax * 0.3;
    const r = rMin + (rMax - rMin) * aperturaVis;
    const [R, G, B] = rgb.map((v) => Math.round(v));
    const rgba = (a) => `rgba(${R},${G},${B},${a})`;

    ctx.beginPath();                                   // aro de referencia (tamaño máximo)
    ctx.arc(cx, cy, rMax, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(232,240,242,0.10)';
    ctx.lineWidth = Math.max(1, w / 300);
    ctx.stroke();

    const rHalo = Math.min(r * 1.22, Math.min(w, h) / 2);  // halo suave
    const g = ctx.createRadialGradient(cx, cy, r * 0.92, cx, cy, rHalo);
    g.addColorStop(0, rgba(0.32 * alfa));
    g.addColorStop(1, rgba(0));
    ctx.beginPath();
    ctx.arc(cx, cy, rHalo, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = rgba(0.95 * alfa);
    ctx.fill();
  }

  function dibujarCurva() {
    const ctx = lienzoCurva.getContext('2d');
    const w = lienzoCurva.width;
    const h = lienzoCurva.height;
    if (!w || !h) return;
    ctx.clearRect(0, 0, w, h);
    const puntos = app.motor ? app.motor.curva(60) : [];
    const dpr = w / (lienzoCurva.clientWidth || w);
    ctx.font = `${12 * dpr}px system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(157,177,184,0.9)';
    if (puntos.length < 2) {
      ctx.fillText('Esperando latidos…', 4 * dpr, h / 2);
      return;
    }
    const tFin = puntos[puntos.length - 1].t;
    const tIni = tFin - 60;
    let min = Infinity;
    let max = -Infinity;
    for (const p of puntos) { min = Math.min(min, p.pulso); max = Math.max(max, p.pulso); }
    min = Math.floor(min - 2);
    max = Math.ceil(max + 2);
    const izq = 30 * dpr;
    const arriba = 6 * dpr;
    const abajo = h - 6 * dpr;
    const x = (t) => izq + (w - izq - 4 * dpr) * (t - tIni) / 60;
    const y = (v) => abajo - (abajo - arriba) * (v - min) / (max - min);
    ctx.fillText(String(max), 0, arriba + 10 * dpr);
    ctx.fillText(String(min), 0, abajo);
    ctx.beginPath();
    puntos.forEach((p, i) => (i ? ctx.lineTo(x(p.t), y(p.pulso)) : ctx.moveTo(x(p.t), y(p.pulso))));
    ctx.strokeStyle = 'rgba(232,240,242,0.9)';
    ctx.lineWidth = 2 * dpr;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  function cuadro(ahora) {
    if (!activo) return;
    const m = app.motor;
    const dt = ultimoCuadro ? Math.min(0.1, (ahora - ultimoCuadro) / 1000) : 0;
    ultimoCuadro = ahora;
    if (m) {
      m.tic();
      const e = m.estado();
      const g = m.guia();
      const objetivo = e.iniciada && g ? g.apertura : APERTURA_QUIETA;
      const paso = VEL_MAX_APERTURA * dt;
      aperturaVis += Math.max(-paso, Math.min(paso, objetivo - aperturaVis));
      alfa = Math.min(1, alfa + dt / 1.5);
      dibujarCirculo(colorActual(e.segmento.color.hex, ahora));
      if (ahora - ultimaCurva > 1000) { ultimaCurva = ahora; dibujarCurva(); }
    }
    raf = requestAnimationFrame(cuadro);
  }

  // ------------------------------------------------------------ textos
  function etiquetaSesion(m, e) {
    const s = m.sesion;
    if (s.tipo === 'linea-base') return 'Línea base';
    if (s.tipo === 'calibracion') {
      const n = m.plan.filter((g) => g.medir && g.inicio_s <= e.t).length;
      return `Calibración · ${Math.max(1, n)} de 5`;
    }
    if (s.tipo === 'color') return s.color.nombre + (s.adaptativo ? ' · adaptativo' : '');
    if (e.enPausa) return `Pausa · ${e.bloque.faltan === 1 ? 'falta 1 bloque' : `faltan ${e.bloque.faltan} bloques`}`;
    return `Bloque ${e.bloque.actual} de ${e.bloque.total} · ${e.segmento.color.nombre}`;
  }

  function poner(id, texto) {
    const el = $(id);
    if (el.textContent !== texto) el.textContent = texto;
  }

  function actualizarTextos() {
    const m = app.motor;
    if (!m) return;
    const e = m.estado();
    const g = m.guia();
    poner('ses-etiqueta', etiquetaSesion(m, e));
    poner('ses-tiempo', fmtReloj(e.restante));

    let fase;
    let sub = '';
    if (!e.iniciada) {
      fase = 'Esperando latidos…';
      sub = 'Ponte la banda y quédate quieto.';
    } else if (!g) {
      fase = m.sesion.tipo === 'linea-base' ? 'Respira normal' : 'Respira libre';
      if (m.sesion.tipo === 'calibracion') sub = `Siguiente ritmo en ${fmtReloj(e.segmento.fin_s - e.t)}`;
    } else if (e.enPausa) {
      fase = 'Pausa';
      sub = `${g.fase} ${Math.ceil(g.falta_s)}`;
    } else {
      fase = `${g.fase} ${Math.ceil(g.falta_s)}`;
      sub = m.sesion.tipo === 'calibracion' ? `Ritmo ${fmtNum(g.ritmo)} /min` : '';
    }
    poner('ses-fase', fase);
    poner('ses-subfase', sub);

    poner('m-pulso', e.pulso ? String(e.pulso) : '—');
    poner('m-rmssd', fmtEntero(e.rmssd));
    poner('m-coh', fmtEntero(e.coherencia));
    poner('m-nivel', e.nivel ? `· ${e.nivel}` : '');
    // solo cuando cambia: reasignarla reinicia la transición CSS y la barra se queda atrás
    const ancho = `${e.coherencia === null ? 0 : Math.round(Math.max(0, Math.min(100, e.coherencia)))}%`;
    if (ancho !== anchoBarra) { anchoBarra = ancho; $('m-coh-barra').style.width = ancho; }
    poner('m-ritmo', e.ritmo === null ? '—' : fmtNum(e.ritmo));
    if (m.sesion.tipo === 'bloques') {
      poner('m-extra-rotulo', 'Faltan');
      poner('m-extra', String(e.bloque.faltan));
      poner('m-extra-unidad', e.bloque.faltan === 1 ? 'bloque' : 'bloques');
    } else {
      const cs = m.sesion.coherenciasPorSegundo;
      poner('m-extra-rotulo', 'Tiempo en alta');
      poner('m-extra', cs.length ? fmtEntero(100 * cs.filter((c) => c >= 70).length / cs.length) : '—');
      poner('m-extra-unidad', '%');
    }
    actualizarBanda(e);
  }

  function actualizarBanda(e = app.motor?.estado()) {
    if (!e) return;
    let t = app.motorDemo ? 'Latidos simulados (demo).' : app.estadoBanda;
    if (e.errorGuardado) t += ' No se pudieron guardar algunos latidos; se reintentará.';
    poner('ses-banda', t);
    $('btn-reconectar').hidden = app.motorDemo || !app.banda || app.bandaConectada || app.estadoBanda === 'Reconectando…';
  }

  // Reconectar con la misma banda, sin abrir el selector
  $('btn-reconectar').addEventListener('click', () => {
    $('btn-reconectar').hidden = true;
    app.banda?.reconectar().catch(() => {});
  });

  // ------------------------------------------------------------ terminar (dos toques)
  const btnTerminar = $('btn-terminar');
  btnTerminar.addEventListener('click', () => {
    const m = app.motor;
    if (!m || m.terminada) return;
    const ahora = Date.now();
    if (ahora < confirmarHasta) {
      clearTimeout(temporizadorConfirmar);
      btnTerminar.textContent = 'Guardando…';
      btnTerminar.disabled = true;
      m.terminar(true);
      return;
    }
    pedirConfirmacion();
  });
  function pedirConfirmacion() {
    clearTimeout(temporizadorConfirmar);
    confirmarHasta = Date.now() + VENTANA_CONFIRMAR_MS;
    btnTerminar.textContent = 'Toca otra vez para terminar';
    btnTerminar.classList.add('confirmar');
    temporizadorConfirmar = setTimeout(reiniciarBoton, VENTANA_CONFIRMAR_MS);
  }
  const confirmando = () => Date.now() < confirmarHasta;
  function reiniciarBoton() {
    confirmarHasta = 0;
    btnTerminar.textContent = 'Terminar';
    btnTerminar.classList.remove('confirmar');
    btnTerminar.disabled = false;
  }

  // ------------------------------------------------------------ ciclo de vida
  function mostrar() {
    if (activo) return;
    activo = true;
    reiniciarBoton();
    aperturaVis = APERTURA_QUIETA;
    alfa = 0;
    anchoBarra = null;
    color.hexHacia = null;
    ultimoCuadro = 0;
    ultimaCurva = 0;
    requestAnimationFrame(() => { dimensionar(); dibujarCurva(); });
    pedirWakeLock();
    actualizarTextos();
    raf = requestAnimationFrame(cuadro);
    intervalo = setInterval(() => { app.motor?.tic(); actualizarTextos(); }, 250);
  }

  function detener() {
    activo = false;
    if (raf !== null) cancelAnimationFrame(raf);
    raf = null;
    clearInterval(intervalo);
    intervalo = null;
    clearTimeout(temporizadorConfirmar);
    soltarWakeLock();
  }

  // ------------------------------------------------------------ Fin
  async function mostrarFin(r) {
    const cont = $('fin-contenido');
    $('btn-fin-comparar').hidden = true;
    if (!r) { cont.innerHTML = ''; return; }
    if (!r.ok) {
      cont.innerHTML = `<h2 class="fin-titulo">No se pudo guardar la sesión</h2>
        <p class="aviso-suave">${esc(r.error?.message || r.error || '')}</p>
        <p class="nota">Los latidos que ya se habían guardado siguen en el celular.</p>`;
      return;
    }
    if (!r.guardada) {
      cont.innerHTML = `<h2 class="fin-titulo">No llegaron latidos</h2>
        <p class="nota">La sesión no se guardó. Revisa que la banda esté puesta y conectada.</p>`;
      return;
    }
    const s = r.sesion;
    const res = s.resumen || {};
    const titulo = s.parcial ? 'Sesión terminada antes de tiempo' : 'Sesión terminada';
    let detalle = NOMBRES_TIPO[s.tipo] || s.tipo;
    if (s.tipo === 'color') detalle = `${s.color.nombre}${s.adaptativo ? ' · ritmo adaptativo' : ''}`;
    let html = `<h2 class="fin-titulo">${titulo}</h2>
      <p class="fin-sub">${esc(detalle)} · ${fmtNum(s.minutos, 1)} min</p>
      <div class="resumen">
        ${tarjetaValor('Pulso medio', fmtEntero(res.pulsoMedio), 'lpm')}
        ${tarjetaValor('Variabilidad', fmtNum(res.rmssd, 1), 'ms')}
        ${tarjetaValor('Coherencia media', fmtEntero(res.coherenciaMedia), '%')}
        ${tarjetaValor('Tiempo en alta', fmtEntero(res.pctAlta), '%')}
      </div>`;
    if (s.faltaronDatos) {
      html += '<p class="aviso-suave">Faltaron datos en parte de la sesión; se guardó como incompleta.</p>';
    } else if (s.parcial) {
      html += `<p class="nota">Se guardó como incompleta${s.tipo === 'color' ? ': no entra en la comparación de colores' : ''}.</p>`;
    }
    if (r.demo) html += '<p class="nota">Sesión de demostración: no se guardó en el celular ni cambia tu ritmo.</p>';
    if (s.tipo === 'calibracion') html += htmlCalibracion(r);
    if (s.tipo === 'bloques') html += htmlBloques(r.segmentos);
    html += await htmlLineaBase(s, r.datos || app.datos);
    cont.innerHTML = html;
    $('btn-fin-comparar').hidden = r.demo || !(s.tipo === 'color' || s.tipo === 'bloques');
  }

  function tarjetaValor(rotulo, valor, unidad) {
    return `<div class="metrica"><span class="rotulo">${rotulo}</span><span class="valor-grande">${valor}</span><span class="unidad">${unidad}</span></div>`;
  }

  function htmlCalibracion(r) {
    const c = r.calibracion;
    if (!c) return '';
    let html = '<div class="tarjeta">';
    if (c.guardado) {
      html += `<div class="rotulo">Tu ritmo</div><p class="elegido">${fmtNum(c.elegido)} /min</p>`;
      if (c.coincide === true) html += `<p class="nota">Coincide con tu calibración anterior (${fmtNum(c.anterior.ritmo)} /min, ${esc(fmtFecha(c.anterior.fecha))}).</p>`;
      else if (c.coincide === false) html += `<p class="nota">La anterior dio ${fmtNum(c.anterior.ritmo)} /min (${esc(fmtFecha(c.anterior.fecha))}). Conviene repetirla otro día.</p>`;
      else html += '<p class="nota">Repítela otro día para confirmar.</p>';
    } else if (r.sesion.parcial) {
      html += '<p class="nota">La calibración no se completó: tu ritmo no cambió.</p>';
    } else {
      html += '<p class="nota">No hubo datos suficientes para elegir un ritmo: tu ritmo no cambió.</p>';
    }
    const porRitmo = new Map(c.resultados.map((x) => [x.ritmo, x]));
    html += `<table class="tabla"><thead><tr><th>Ritmo</th><th>Coherencia</th><th>Oscilación del pulso</th></tr></thead><tbody>`;
    for (const rit of RITMOS_CALIBRACION) {
      const x = porRitmo.get(rit);
      const cls = c.guardado && rit === c.elegido ? ' class="destacada"' : '';
      html += `<tr${cls}><td>${fmtNum(rit)} /min</td><td>${x ? `${fmtEntero(x.coherencia)} %` : '—'}</td>`
        + `<td>${x && x.amplitud !== null ? `${fmtNum(x.amplitud, 1)} lpm` : '—'}</td></tr>`;
    }
    html += '</tbody></table></div>';
    return html;
  }

  function htmlBloques(segmentos) {
    if (!segmentos?.length) return '';
    let html = `<div class="tarjeta"><div class="rotulo">Por color (sin los primeros 30 s)</div>
      <table class="tabla"><thead><tr><th>Color</th><th>Coherencia</th><th>Variabilidad</th></tr></thead><tbody>`;
    for (const g of segmentos) {
      html += `<tr><td><span class="punto" style="background:${esc(g.color.hex)}"></span>${esc(g.color.nombre)}</td>`
        + `<td>${fmtEntero(g.metricas.coherencia)} %</td><td>${fmtNum(g.metricas.rmssd, 1)} ms</td></tr>`;
    }
    return html + '</tbody></table></div>';
  }

  async function htmlLineaBase(s, datos) {
    let base = null;
    try { base = ultimaLineaBase(await datos.listarSesiones(s.persona), s.id); } catch { /* sin comparación */ }
    const esBase = s.tipo === 'linea-base';
    if (!base) {
      return esBase ? '' : '<p class="nota">Aún no tienes línea base. Haz una desde Inicio para comparar.</p>';
    }
    const b = base.resumen;
    const a = s.resumen || {};
    return `<div class="tarjeta"><div class="rotulo">${esBase ? 'Tu línea base anterior' : 'Tu línea base'} (${esc(fmtFecha(base.fecha))})</div>
      <table class="tabla"><thead><tr><th></th><th>Hoy</th><th>Línea base</th></tr></thead><tbody>
      <tr><td>Pulso</td><td>${fmtEntero(a.pulsoMedio)} lpm</td><td>${fmtEntero(b.pulsoMedio)} lpm</td></tr>
      <tr><td>Variabilidad</td><td>${fmtNum(a.rmssd, 1)} ms</td><td>${fmtNum(b.rmssd, 1)} ms</td></tr>
      <tr><td>Coherencia</td><td>${fmtEntero(a.coherenciaMedia)} %</td><td>${fmtEntero(b.coherenciaMedia)} %</td></tr>
      </tbody></table></div>`;
  }

  return {
    mostrar, detener, mostrarFin, pedirConfirmacion, confirmando,
    actualizarBanda: () => { if (activo) actualizarBanda(); },
  };
}
