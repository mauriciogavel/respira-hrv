// Pantallas Sesión (círculo de la guía y curva del pulso) y Fin de sesión.
import { ultimaLineaBase } from './sesion.js';
import { lineaBaseDe } from './medidas.js';
import { htmlNoche } from './pantalla-noche.js';
import { $, fmtNum, fmtEntero, fmtFecha, fmtReloj, esc, rgbDeHex, NOMBRES_TIPO, FRIO_COMO } from './util.js';
import { htmlMasMedidas, htmlRecuperacion, htmlInterocepcion, textoSugerencia, tituloFin, avisoFin } from './fin-medidas.js';
import { pitido, prepararAudio, campana, vibrarFase, binaural, pararBinaural, tonoCoherencia } from './sonido.js';
import { PROGRAMAS, hzPrograma, brilloEn, luzPantalla } from './programas.js';
import { ASENTAMIENTO_CHEQUEO_S } from './chequeo.js';
import { htmlChequeoFin } from './pantalla-tendencia.js';
import { htmlResumenCoherencia } from './fin-coherencia.js';

const TRANSICION_COLOR_MS = 1500;   // cambio de color siempre suave (≥ 1 s)
const VEL_MAX_APERTURA = 0.6;       // por segundo: evita saltos de tamaño
const APERTURA_QUIETA = 0.35;       // círculo quieto cuando no hay guía
const RITMOS_CALIBRACION = [6.5, 6, 5.5, 5, 4.5];
const VENTANA_CONFIRMAR_MS = 4000;
const AVISO_COHERENCIA_MS = 4000;   // cuánto dura «¡Coherencia alta a los M:SS!»
const RECORDATORIO_AGUA_S = 900;    // a los 15 min en el agua: «¿Ya saliste?»
const REPETIR_RECORDATORIO_MS = 30000;
// segmentos en los que «Me distraje» no tiene sentido (o estorba)
const SIN_DISTRAJE = ['reto', 'entrar', 'agua', 'prep', 'tanda', 'pregunta', 'aviso'];
// segmentos en los que el círculo se cambia por texto
const SEGUNDOS_QUITALO = 8;         // «Quítalo» se ve al empezar la recuperación del frío
const SIN_CIRCULO = ['reto', 'entrar', 'agua'];
const INMERSION_CALMA = 'Sentado junto a la tina, con la banda puesta. Respira tranquilo.';
const INMERSION_FUERA = 'Fuera del agua, sentado y con la banda puesta.';
const CONTROLES_LUZ_MS = 5000;      // al tocar la pantalla en modo luz, cuánto se ven los botones
const BRILLO_MIN_VIBRAR = 0.25;     // al apagarse el programa Sueño, deja de vibrar

/** Subtítulo de la calma y de la recuperación (sin guía) según el reto. */
function subCalma(reto, clase) {
  if (clase === 'calma' && reto === 'frio') return FRIO_COMO;
  if (clase === 'calma' && reto === 'inmersion') return INMERSION_CALMA;
  if (clase === 'recuperacion' && reto === 'inmersion') return `${INMERSION_FUERA} Respira tranquilo.`;
  return 'Respira libre, tranquilo';
}

export function crearPantallaSesion(app) {
  const lienzo = $('lienzo-circulo');
  const lienzoCurva = $('lienzo-curva');
  let activo = false;
  let raf = null;
  let intervalo = null;
  let wake = null;
  let ultimoCuadro = 0;
  let ultimaCurva = 0;
  let cohVis = null;              // coherencia (%) y nivel que rodean el círculo
  let nivelVis = '';
  let aperturaVis = APERTURA_QUIETA;
  let alfa = 0;
  const color = { desde: null, hacia: null, hexHacia: null, t0: 0, actual: null };
  let confirmarHasta = 0;
  let anchoBarra = null;
  let temporizadorConfirmar = null;
  let segVisto = null;            // segmento del cuadro anterior, para detectar los cambios
  let numeroResta = null;         // N del cálculo mental, fijo durante el reto
  let cohAvisada = null;          // segmento en el que ya se avisó la coherencia alta
  let avisoHasta = 0;
  let ultimoRecordatorio = 0;
  let temporizadorDistraje = null;
  let faseVista = null;           // fase de la guía del cuadro anterior, para los avisos
  let ultimoTonoS = -1;           // bloque de 5 s de la sesión en el que sonó el último tono de coherencia
  let nivelTono = '';             // nivel de coherencia del último tono (para «solo al cambiar»)
  let brillo = 1;                 // 1, o bajando a 0 en el último paso del programa Sueño
  let luzActiva = '';             // '', 'circulo' o 'completa': lo que se ve ahora
  let luzQuitada = false;         // tocó «Ver datos»: el resto de la sesión, normal
  let temporizadorControles = null;
  const capaLuz = $('luz-completa');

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
  function colorActual(hex, ahora, duracionMs = TRANSICION_COLOR_MS) {
    if (color.hexHacia === null) {
      const c = rgbDeHex(hex);
      Object.assign(color, { desde: c, hacia: c, hexHacia: hex, t0: ahora, actual: c, dur: duracionMs });
    } else if (hex !== color.hexHacia) {
      Object.assign(color, { desde: color.actual, hacia: rgbDeHex(hex), hexHacia: hex, t0: ahora, dur: duracionMs });
    }
    const p = Math.min(1, (ahora - color.t0) / Math.max(1, color.dur));
    const e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
    color.actual = color.desde.map((v, i) => v + (color.hacia[i] - v) * e);
    return color.actual;
  }

  // ------------------------------------------------------------ dibujo
  const COLOR_NIVEL = { baja: '#ff7a6b', media: '#6ab0ff', alta: '#4be3a5' };

  function pintarFranja(e) {
    const serie = (app.motor?.sesion.coherenciaSerie || []).slice(-60);
    const cont = $('ses-franja-barras');
    if (!serie.length) { cont.innerHTML = '<span class="nota">Aún sin lectura: llega después de ~75 s.</span>'; return; }
    const { media, alta } = e.umbrales;
    cont.innerHTML = serie.map((x) => `<i class="n-${x.pct >= alta ? 'alta' : x.pct >= media ? 'media' : 'baja'}"></i>`).join('');
  }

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

    if (cohVis !== null && luzActiva === '') {         // arco de coherencia sobre el aro
      ctx.beginPath();
      ctx.arc(cx, cy, rMax, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, Math.min(100, cohVis)) / 100);
      ctx.strokeStyle = COLOR_NIVEL[nivelVis] || '#9fb1b6';
      ctx.lineWidth = Math.max(4, w / 60);
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.lineCap = 'butt';
    }

    const rHalo = Math.min(r * 1.22, Math.min(w, h) / 2);  // halo suave
    const g = ctx.createRadialGradient(cx, cy, r * 0.92, cx, cy, rHalo);
    const a = alfa * brillo;
    g.addColorStop(0, rgba(0.32 * a));
    g.addColorStop(1, rgba(0));
    ctx.beginPath();
    ctx.arc(cx, cy, rHalo, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = rgba(0.95 * a);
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
      brillo = brilloEn(e.segmento, e.t);
      cohVis = e.coherencia;
      nivelVis = e.nivel || '';
      const seg = e.segmento;
      const rgb = colorActual(seg.color.hex, ahora, seg.fundido_s ? seg.fundido_s * 1000 : TRANSICION_COLOR_MS);
      if (luzActiva === 'completa') {
        const [R, G, B] = rgb.map((v) => Math.round(v));
        capaLuz.style.backgroundColor = `rgb(${R},${G},${B})`;
        capaLuz.style.opacity = String(luzPantalla(aperturaVis) * alfa * brillo);
      } else {
        dibujarCirculo(rgb);
      }
      avisarFase(m.sesion.estimulos, e.iniciada ? g : null);
      if (ahora - ultimaCurva > 1000) { ultimaCurva = ahora; dibujarCurva(); pintarFranja(e); }
    }
    raf = requestAnimationFrame(cuadro);
  }

  // ------------------------------------------------------------ luz y sonido
  /** Vibración y nota al empezar cada inhalación y cada exhalación (si se eligieron). */
  function avisarFase(est, g) {
    const f = g ? g.fase : null;
    if (f === faseVista) return;
    faseVista = f;
    if (!f || !est) return;
    const inhala = f === 'Inhala';
    if (est.vibracion && brillo >= BRILLO_MIN_VIBRAR) vibrarFase(inhala);
    if (est.sonido) campana(inhala, brillo * (est.volumen ?? 50) / 50);
  }

  /**
   * Tono de coherencia (si se eligió): cada 5 s de sesión suena el del nivel actual, o solo cuando
   * el nivel cambia. Sin coherencia todavía (los primeros ~75 s) no suena nada.
   */
  function avisarCoherencia(est, e) {
    if (!est || !est.tonosCoh || est.tonosCoh === 'no' || !e.iniciada || e.terminada) return;
    const bloque = Math.floor(e.t / 5);
    if (bloque === ultimoTonoS) return;
    ultimoTonoS = bloque;
    if (!e.nivel) return;
    const cambio = e.nivel !== nivelTono;
    nivelTono = e.nivel;
    if (est.tonosCoh === 'cada5' || cambio) tonoCoherencia(e.nivel, brillo * (est.volumen ?? 50) / 50);
  }

  /** Ondas binaurales: suenan toda la sesión (en la recuperación, solo en la vuelta a la calma). */
  function actualizarBinaural(m, e) {
    const b = m.sesion.estimulos?.binaural;
    const seg = e.segmento;
    const suena = b && e.iniciada && !e.terminada && (m.sesion.tipo !== 'recuperacion' || seg.clase === 'recuperacion');
    if (!suena) { pararBinaural(); return; }
    const hz = b.hz === 'programa' ? hzPrograma(seg, e.t) : b.hz;
    if (!Number.isFinite(hz)) { pararBinaural(); return; }
    binaural({ base: b.base, hz, volumen: (b.volumen / 100) * brilloEn(seg, e.t) });
  }

  /** Modo luz: solo el círculo o toda la pantalla, sin cifras. */
  function actualizarLuz(m, e) {
    const modo = m.sesion.estimulos?.pantalla;
    const clase = e.segmento.clase;
    const puede = !luzQuitada && (modo === 'circulo' || modo === 'completa') && e.iniciada
      && !SIN_CIRCULO.includes(clase) && clase !== 'pregunta'
      && (m.sesion.tipo !== 'recuperacion' || clase === 'recuperacion');
    const nuevo = puede ? modo : '';
    if (nuevo === luzActiva) return;
    luzActiva = nuevo;
    document.body.classList.toggle('luz-circulo', nuevo === 'circulo');
    document.body.classList.toggle('luz-llena', nuevo === 'completa');
    capaLuz.hidden = nuevo !== 'completa';
    if (!nuevo) ocultarControles();
    requestAnimationFrame(() => { dimensionar(); if (color.actual) dibujarCirculo(color.actual); });
  }

  function ocultarControles() {
    clearTimeout(temporizadorControles);
    document.body.classList.remove('luz-toque');
  }
  // en modo luz, tocar la pantalla muestra «Ver datos» y «Terminar» por unos segundos
  document.addEventListener('click', () => {
    if (!activo || !luzActiva) return;
    document.body.classList.add('luz-toque');
    clearTimeout(temporizadorControles);
    temporizadorControles = setTimeout(ocultarControles, CONTROLES_LUZ_MS);
  });
  let veloVisto = null;             // el velo de Sueño sale una sola vez por sesión
  $('velo-oscuro').addEventListener('click', () => { $('velo-oscuro').hidden = true; });
  window.addEventListener('hashchange', () => { if (location.hash !== '#fin') $('velo-oscuro').hidden = true; });
  $('btn-luz-datos').addEventListener('click', (ev) => {
    ev.stopPropagation();
    luzQuitada = true;
    if (app.motor) actualizarLuz(app.motor, app.motor.estado());
  });

  // ------------------------------------------------------------ textos
  function etiquetaSesion(m, e) {
    const s = m.sesion;
    if (s.tipo === 'linea-base') return 'Línea base';
    if (s.tipo === 'chequeo') return 'Chequeo diario';
    if (s.tipo === 'calibracion') {
      const n = m.plan.filter((g) => g.medir && g.inicio_s <= e.t).length;
      return `Calibración · ${Math.max(1, n)} de 5`;
    }
    if (s.tipo === 'libre') return 'Respiración libre';
    if (s.tipo === 'color') return s.color.nombre + (s.adaptativo ? ' · adaptativo' : '');
    if (s.tipo === 'interocepcion') return 'Interocepción';
    if (s.tipo === 'programa') return `${PROGRAMAS[s.programa]?.nombre ?? 'Programa'} · ${e.segmento.color.nombre}`;
    if (s.tipo === 'recuperacion') {
      const et = e.segmento.etiqueta;
      return `Recuperación · ${et === 'Recuperación' ? 'Vuelta a la calma' : et}`;
    }
    if (e.segmento.observar || (e.enPausa && e.segmento.etiqueta === 'Prepárate')) return e.segmento.etiqueta;
    if (e.enPausa) return `Pausa · ${e.bloque.faltan === 1 ? 'falta 1 bloque' : `faltan ${e.bloque.faltan} bloques`}`;
    return `Bloque ${e.bloque.actual} de ${e.bloque.total} · ${e.segmento.color.nombre}`;
  }

  function poner(id, texto) {
    const el = $(id);
    if (el.textContent !== texto) el.textContent = texto;
  }

  /** Lo que pasa al entrar en un segmento nuevo: pitidos y preparar los controles. */
  function alCambiarSegmento(previo, nuevo) {
    const suena = (g) => g && (g.clase === 'tanda' || (g.clase === 'reto' && g.reto === 'frio'));
    if (suena(previo)) pitido(2);
    if (suena(nuevo)) pitido(1);
    if (nuevo.clase === 'reto' && nuevo.reto === 'calculo') numeroResta = 900 + Math.floor(Math.random() * 100);
    if (nuevo.clase === 'agua') ultimoRecordatorio = 0;
    if (nuevo.clase === 'pregunta') {
      $('ses-contado').value = '';
      $('ses-confianza').value = '5';
      $('ses-confianza-valor').textContent = '5';
      $('btn-siguiente').disabled = true;
      try { $('ses-contado').focus(); } catch { /* sin foco */ }
    }
  }

  function mostrarSi(id, cond) {
    const el = $(id);
    if (el.hidden === cond) el.hidden = !cond;
  }

  /** Fondo de la pantalla en interocepción: el color elegido (oscuro por omisión). */
  function pintarFondo(hex) {
    const [r, g, b] = rgbDeHex(hex);
    const claro = (0.299 * r + 0.587 * g + 0.114 * b) > 150;
    document.body.style.backgroundColor = hex;
    document.body.style.color = claro ? '#0e1a1f' : '';
    // con fondo claro, los textos suaves y el botón Terminar deben seguir leyéndose
    document.body.style.setProperty('--tenue', claro ? '#2b4047' : '#9db1b8');
    document.body.style.setProperty('--peligro', claro ? '#a1261a' : '#ff9b8f');
  }
  function quitarFondo() {
    document.body.style.backgroundColor = '';
    document.body.style.color = '';
    document.body.style.removeProperty('--tenue');
    document.body.style.removeProperty('--peligro');
  }

  function actualizarTextos() {
    const m = app.motor;
    if (!m) return;
    const e = m.estado();
    const g = m.guia();
    const seg = e.segmento;
    const clase = seg.clase;
    const tipo = m.sesion.tipo;
    const esInter = tipo === 'interocepcion';
    const ahoraMs = Date.now();

    if (seg !== segVisto) {
      const previo = segVisto;
      segVisto = seg;
      if (e.iniciada) alCambiarSegmento(previo, seg);
    }

    // coherencia alta: se avisa una vez por segmento, durante 4 s
    if (e.coherenciaAlta !== null && cohAvisada !== seg) {
      cohAvisada = seg;
      avisoHasta = ahoraMs + AVISO_COHERENCIA_MS;
      poner('ses-aviso', `¡Coherencia alta a los ${fmtReloj(e.coherenciaAlta)}!`);
    }
    mostrarSi('ses-aviso', ahoraMs < avisoHasta);

    poner('ses-etiqueta', etiquetaSesion(m, e));
    // reloj: sin cifras de tiempo en interocepción; con un segmento abierto, cronómetro desde su inicio
    mostrarSi('ses-tiempo', !esInter);
    if (e.restante !== null) poner('ses-tiempo', fmtReloj(e.restante));
    else if (seg.abierto) poner('ses-tiempo', fmtReloj(e.t - seg.inicio_s));
    else poner('ses-tiempo', fmtReloj(seg.fin_s - e.t));

    // qué se ve
    const textoGrande = SIN_CIRCULO.includes(clase);
    mostrarSi('ses-circulo', !esInter && !textoGrande);
    mostrarSi('ses-metricas', !esInter);
    mostrarSi('ses-curva', !esInter);
    mostrarSi('ses-franja', !esInter);
    mostrarSi('ses-pregunta', e.iniciada && clase === 'pregunta');
    mostrarSi('btn-entre', clase === 'entrar');
    mostrarSi('btn-sali', clase === 'agua');
    mostrarSi('btn-distraje', e.iniciada && !esInter && tipo !== 'chequeo' && !SIN_DISTRAJE.includes(clase));
    if (esInter) pintarFondo(seg.color.hex);

    let fase;
    let sub = '';
    let subGrande = false;
    if (!e.iniciada) {
      fase = 'Esperando latidos…';
      sub = 'Ponte la banda y quédate quieto.';
    } else if (clase === 'prep') {
      fase = 'Prepárate';
      sub = 'Siéntate quieto, sin tocarte el pulso. Cuenta los latidos que sientas desde la señal de empezar hasta la de parar. Si no sientes nada, no adivines.';
    } else if (clase === 'tanda') {
      fase = 'Cuenta…';
    } else if (clase === 'pregunta') {
      fase = 'Tanda terminada';
    } else if (clase === 'aviso') {
      fase = seg.etiqueta;
    } else if (clase === 'reto' && seg.reto === 'calculo') {
      fase = `Resta de 7 en 7 desde ${numeroResta}, en voz alta y rápido`;
      sub = fmtReloj(seg.fin_s - e.t);
      subGrande = true;
    } else if (clase === 'reto' && seg.reto === 'frio') {
      fase = 'Pon el frío en tu cara';
      sub = fmtReloj(seg.fin_s - e.t);
      subGrande = true;
    } else if (clase === 'recuperacion' && m.sesion.reto === 'frio' && e.t - seg.inicio_s < SEGUNDOS_QUITALO) {
      fase = 'Quítalo';                    // suena el pitido doble al terminar el reto
      sub = 'Respira normal';
    } else if (clase === 'entrar') {
      fase = 'Entra al agua';
      sub = 'Entra despacio y controla la respiración. Toca «Entré» cuando estés dentro.';
    } else if (clase === 'agua') {
      fase = 'En el agua';
      sub = fmtReloj(e.t - seg.inicio_s);
      subGrande = true;
    } else if (!g) {
      if (tipo === 'bloques' && !seg.medir) {      // Prepárate, Pausa, Observa el color: sin guía
        fase = seg.etiqueta;
        sub = 'Respira libre';
      } else if (clase === 'calma') fase = 'Calma';
      else if (clase === 'recuperacion') fase = 'Recuperación';
      else fase = tipo === 'linea-base' || tipo === 'chequeo' ? 'Respira normal' : 'Respira libre';
      if (tipo === 'chequeo') sub = e.t < ASENTAMIENTO_CHEQUEO_S ? 'Sentado y quieto, sin hablar. Acomódate.' : 'Sentado y quieto, sin hablar.';
      if (clase === 'calma' || clase === 'recuperacion') sub = subCalma(m.sesion.reto, clase);
      if (tipo === 'calibracion') sub = `Siguiente ritmo en ${fmtReloj(seg.fin_s - e.t)}`;
    } else if (e.enPausa) {
      fase = seg.etiqueta;                 // Prepárate o Pausa
      sub = `${g.fase} ${Math.ceil(g.falta_s)}`;
    } else {
      fase = `${g.fase} ${Math.ceil(g.falta_s)}`;
      sub = tipo === 'calibracion' ? `Ritmo ${fmtNum(g.ritmo)} /min`
        : tipo === 'programa' ? `Color ${seg.paso} de ${m.plan.length}`
        : clase === 'recuperacion' && m.sesion.reto === 'inmersion' ? INMERSION_FUERA : '';
    }
    poner('ses-fase', fase);
    $('ses-fase').classList.toggle('reto', clase === 'reto');
    poner('ses-subfase', sub);
    $('ses-subfase').classList.toggle('grande', subGrande);

    // 15 minutos en el agua: aviso visible y tres pitidos cada 30 s hasta tocar «Salí»
    const largoAgua = clase === 'agua' && e.t - seg.inicio_s >= RECORDATORIO_AGUA_S;
    mostrarSi('ses-recordatorio', largoAgua);
    if (largoAgua && ahoraMs - ultimoRecordatorio >= REPETIR_RECORDATORIO_MS) {
      ultimoRecordatorio = ahoraMs;
      pitido(3);
    }

    if (!esInter) {
      poner('m-pulso', e.pulso ? String(e.pulso) : '—');
      poner('m-rmssd', fmtEntero(e.rmssd));
      poner('m-coh', fmtEntero(e.coherencia));
      poner('m-nivel', e.nivel ? `coherencia ${e.nivel}` : '');
      $('m-nivel').dataset.nivel = e.nivel || '';
      $('m-coh-barra').dataset.nivel = e.nivel || '';
      // solo cuando cambia: reasignarla reinicia la transición CSS y la barra se queda atrás
      const ancho = `${e.coherencia === null ? 0 : Math.round(Math.max(0, Math.min(100, e.coherencia)))}%`;
      if (ancho !== anchoBarra) { anchoBarra = ancho; $('m-coh-barra').style.width = ancho; }
      poner('m-ritmo', e.ritmo === null ? '—' : fmtNum(e.ritmo));
      if (tipo === 'bloques') {
        poner('m-extra-rotulo', 'Faltan');
        poner('m-extra', String(e.bloque.faltan));
        poner('m-extra-unidad', e.bloque.faltan === 1 ? 'bloque' : 'bloques');
      } else {
        const cs = m.sesion.coherenciasPorSegundo;
        poner('m-extra-rotulo', 'Tiempo en alta');
        poner('m-extra', cs.length ? fmtEntero(100 * cs.filter((c) => c >= e.umbrales.alta).length / cs.length) : '—');
        poner('m-extra-unidad', '%');
      }
    }
    // también aquí (cada 250 ms): si el navegador frena los fotogramas, los avisos siguen
    brillo = brilloEn(seg, e.t);
    avisarFase(m.sesion.estimulos, e.iniciada ? g : null);
    avisarCoherencia(m.sesion.estimulos, e);
    actualizarLuz(m, e);
    actualizarBinaural(m, e);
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

  // ------------------------------------------------------------ botones de la sesión
  const btnDistraje = $('btn-distraje');
  btnDistraje.addEventListener('click', () => {
    app.motor?.marcarDistraccion();
    try { navigator.vibrate?.(40); } catch { /* sin vibración */ }
    btnDistraje.textContent = 'Anotado';
    clearTimeout(temporizadorDistraje);
    temporizadorDistraje = setTimeout(() => { btnDistraje.textContent = 'Me distraje'; }, 1200);
  });
  $('btn-entre').addEventListener('click', () => { app.motor?.cerrarAbierto(); actualizarTextos(); });
  $('btn-sali').addEventListener('click', () => { app.motor?.cerrarAbierto(); actualizarTextos(); });

  // pregunta de la interocepción: «Siguiente» solo con un número entero ≥ 0
  const campoContado = $('ses-contado');
  const contadoValido = () => /^\d+$/.test(campoContado.value.trim());
  campoContado.addEventListener('input', () => { $('btn-siguiente').disabled = !contadoValido(); });
  $('ses-confianza').addEventListener('input', (ev) => { $('ses-confianza-valor').textContent = ev.target.value; });
  $('ses-pregunta').addEventListener('submit', (ev) => {
    ev.preventDefault();
    if (!contadoValido()) return;
    const confianza = Math.max(0, Math.min(10, Math.round(Number($('ses-confianza').value))));
    const ok = app.motor?.responderTanda({ contado: Number.parseInt(campoContado.value.trim(), 10), confianza });
    if (ok) { $('btn-siguiente').disabled = true; actualizarTextos(); }
  });

  // ------------------------------------------------------------ terminar (dos toques)
  const btnTerminar = $('btn-terminar');
  const btnLuzTerminar = $('btn-luz-terminar');
  const tocarTerminar = (ev) => {
    ev.stopPropagation(); // en modo luz, que no reinicie el tiempo de los controles
    const m = app.motor;
    if (!m || m.terminada) return;
    const ahora = Date.now();
    if (ahora < confirmarHasta) {
      clearTimeout(temporizadorConfirmar);
      for (const b of [btnTerminar, btnLuzTerminar]) { b.textContent = 'Guardando…'; b.disabled = true; }
      m.terminar(true);
      return;
    }
    pedirConfirmacion();
    if (luzActiva) {                        // que los botones sigan a la vista mientras confirma
      clearTimeout(temporizadorControles);
      document.body.classList.add('luz-toque');
      temporizadorControles = setTimeout(ocultarControles, VENTANA_CONFIRMAR_MS);
    }
  };
  btnTerminar.addEventListener('click', tocarTerminar);
  btnLuzTerminar.addEventListener('click', tocarTerminar);
  function pedirConfirmacion() {
    clearTimeout(temporizadorConfirmar);
    confirmarHasta = Date.now() + VENTANA_CONFIRMAR_MS;
    for (const b of [btnTerminar, btnLuzTerminar]) { b.textContent = 'Toca otra vez para terminar'; b.classList.add('confirmar'); }
    temporizadorConfirmar = setTimeout(reiniciarBoton, VENTANA_CONFIRMAR_MS);
  }
  const confirmando = () => Date.now() < confirmarHasta;
  function reiniciarBoton() {
    confirmarHasta = 0;
    for (const b of [btnTerminar, btnLuzTerminar]) { b.textContent = 'Terminar'; b.classList.remove('confirmar'); b.disabled = false; }
  }

  // ------------------------------------------------------------ ciclo de vida
  function mostrar() {
    if (activo) return;
    activo = true;
    reiniciarBoton();
    segVisto = null;
    numeroResta = null;
    cohAvisada = null;
    avisoHasta = 0;
    ultimoRecordatorio = 0;
    prepararAudio();
    aperturaVis = APERTURA_QUIETA;
    alfa = 0;
    anchoBarra = null;
    color.hexHacia = null;
    ultimoCuadro = 0;
    ultimaCurva = 0;
    faseVista = null;
    ultimoTonoS = -1;
    nivelTono = '';
    brillo = 1;
    luzActiva = '';
    luzQuitada = false;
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
    clearTimeout(temporizadorDistraje);
    quitarFondo();
    pararBinaural();
    ocultarControles();
    luzActiva = '';
    document.body.classList.remove('luz-circulo', 'luz-llena');
    capaLuz.hidden = true;
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    segVisto = null;
    for (const id of ['ses-aviso', 'ses-recordatorio', 'ses-pregunta', 'btn-entre', 'btn-sali', 'btn-distraje']) $(id).hidden = true;
    btnDistraje.textContent = 'Me distraje';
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
    if (s.tipo === 'noche') { cont.innerHTML = htmlNoche(s); return; }
    // Sueño terminado: la pantalla sigue oscura hasta que la toques
    if (s.tipo === 'programa' && PROGRAMAS[s.programa]?.apagaAlFinal && !s.parcial && veloVisto !== s.id) {
      veloVisto = s.id;
      $('velo-oscuro').hidden = false;
    }
    const res = s.resumen || {};
    const titulo = tituloFin(s);
    const datos = r.datos || app.datos;
    let previas = [];
    try { previas = (await datos.listarSesiones(s.perfilId)) || []; } catch { /* sin historial */ }
    const esReto = s.tipo === 'recuperacion' || s.tipo === 'interocepcion';
    const esChequeo = s.tipo === 'chequeo';
    let detalle = NOMBRES_TIPO[s.tipo] || s.tipo;
    if (s.tipo === 'color') detalle = `${s.color.nombre}${s.adaptativo ? ' · ritmo adaptativo' : ''}`;
    if (s.tipo === 'libre') detalle = 'Respiración libre · ritmo adaptativo';
    if (s.tipo === 'programa') detalle = `Programa ${PROGRAMAS[s.programa]?.nombre ?? ''}`;
    const resumenNuevo = esReto || esChequeo ? '' : htmlResumenCoherencia(s);
    let html = `<h2 class="fin-titulo">${titulo}</h2>
      <p class="fin-sub">${esc(detalle)} · ${fmtNum(s.minutos, 1)} min</p>
      ${resumenNuevo || `<div class="resumen">
        ${s.tipo !== 'interocepcion' ? tarjetaValor('Pulso medio', fmtEntero(res.pulsoMedio), 'lpm') : ''}
        ${s.tipo !== 'interocepcion' ? tarjetaValor('Variabilidad', fmtNum(res.rmssd, 1), 'ms') : ''}
        ${esReto || esChequeo ? '' : tarjetaValor('Coherencia media', fmtEntero(res.coherenciaMedia), '%')}
        ${esReto || esChequeo ? '' : tarjetaValor('Tiempo en alta', fmtEntero(res.pctAlta), '%')}
      </div>`}`;
    html += avisoFin(s, r.demo);
    if (r.demo) html += '<p class="nota">Sesión de demostración: no se guardó en el celular ni cambia tu ritmo.</p>';
    if (s.tipo === 'calibracion') html += htmlCalibracion(r);
    if (s.tipo === 'bloques' || s.tipo === 'programa') html += htmlBloques(r.segmentos);
    if (s.tipo === 'recuperacion') html += htmlRecuperacion(s, previas);
    else if (s.tipo === 'interocepcion') html += htmlInterocepcion(s, previas);
    else if (esChequeo) html += htmlChequeoFin(s, previas);
    else html += await htmlLineaBase(s, datos);
    if (!esReto && !esChequeo) {
      html += htmlMasMedidas({ sesion: s, segmentos: r.segmentos, sugerencia: sugerenciaResonancia(s, previas),
        hayLineaBase: !!lineaBaseDe(previas, s) });
    }
    cont.innerHTML = html;
    $('btn-fin-comparar').hidden = r.demo || !(s.tipo === 'color' || s.tipo === 'bloques');
  }

  /** Sesión de color: desfase de hoy + ritmo de la última calibración completa con resonanciaFase. */
  function sugerenciaResonancia(s, previas) {
    if (s.tipo !== 'color') return '';
    const grados = s.resumen?.medidas?.desfase?.grados;
    const cal = previas.filter((x) => x.tipo === 'calibracion' && !x.parcial && x.calibracion?.resonanciaFase
      && Number.isFinite(x.calibracion.resonanciaFase.ritmo))
      .sort((a, b) => Date.parse(b.fecha) - Date.parse(a.fecha))[0];
    return cal ? textoSugerencia(grados, cal.calibracion.resonanciaFase.ritmo) : '';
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
    try { base = ultimaLineaBase(await datos.listarSesiones(s.perfilId), s.id); } catch { /* sin comparación */ }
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
