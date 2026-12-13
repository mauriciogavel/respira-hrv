// Pitidos de aviso: 880 Hz, 150 ms, con 150 ms de silencio entre uno y otro. También vibra si se puede.
const FRECUENCIA_HZ = 880;
const DURACION_S = 0.15;
const SEPARACION_S = 0.15;

let contexto = null;

/** Crea (o reanuda) el audio. Conviene llamarlo en un toque del usuario, para que el navegador lo permita. */
export function prepararAudio() {
  try {
    if (!contexto) {
      const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Ctx) return null;
      contexto = new Ctx();
    }
    if (contexto.state === 'suspended') contexto.resume().catch(() => {});
    return contexto;
  } catch {
    return null;
  }
}

/** Suena `veces` pitidos seguidos. Nunca lanza: sin audio disponible, no pasa nada. */
export function pitido(veces = 1) {
  const n = Math.max(1, Math.floor(Number(veces)) || 1);
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      const patron = [];
      for (let i = 0; i < n; i++) patron.push(i ? SEPARACION_S * 1000 : 0, DURACION_S * 1000);
      navigator.vibrate(patron.slice(1)); // sin pausa inicial
    }
  } catch { /* sin vibración */ }
  try {
    const ctx = prepararAudio();
    if (!ctx) return;
    const t0 = ctx.currentTime + 0.02;
    for (let i = 0; i < n; i++) {
      const ini = t0 + i * (DURACION_S + SEPARACION_S);
      const osc = ctx.createOscillator();
      const ganancia = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = FRECUENCIA_HZ;
      // entrada y salida suaves para que no haya clic
      ganancia.gain.setValueAtTime(0.0001, ini);
      ganancia.gain.exponentialRampToValueAtTime(0.4, ini + 0.01);
      ganancia.gain.setValueAtTime(0.4, ini + DURACION_S - 0.02);
      ganancia.gain.exponentialRampToValueAtTime(0.0001, ini + DURACION_S);
      osc.connect(ganancia).connect(ctx.destination);
      osc.start(ini);
      osc.stop(ini + DURACION_S + 0.01);
    }
  } catch { /* sin audio */ }
}

// ---------------------------------------------------------------- avisos de la respiración

const NOTA_INHALA = 660;  // aguda al empezar a inhalar
const NOTA_EXHALA = 440;  // grave al empezar a exhalar

/** Nota suave tipo campana (≈ 1 s). `volumen` de 0 a 2 (1 = volumen al 50 %). Nunca lanza. */
export function campana(inhala, volumen = 1) {
  try {
    const ctx = prepararAudio();
    if (!ctx || !(volumen > 0.01)) return;
    const t0 = ctx.currentTime + 0.02;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = inhala ? NOTA_INHALA : NOTA_EXHALA;
    const pico = 0.18 * Math.min(2, volumen); // volumen 1 = 50 % del control
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(pico, t0 + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.1);
    osc.connect(g).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + 1.15);
  } catch { /* sin audio */ }
}

/** Vibración al cambiar de fase: un toque al inhalar, dos al exhalar. Nunca lanza. */
export function vibrarFase(inhala) {
  try { navigator.vibrate?.(inhala ? 80 : [80, 120, 80]); } catch { /* sin vibración */ }
}

// ---------------------------------------------------------------- ondas binaurales

const GANANCIA_MAX = 0.3;  // volumen 100 %
const SUAVE_S = 0.5;       // los cambios de frecuencia y volumen se deslizan

let bin = null; // {izq, der, gan, base}

/**
 * Enciende o ajusta las ondas binaurales: oído izquierdo = base, derecho = base + hz.
 * `volumen` de 0 a 1 (ya multiplicado por el brillo si el programa se apaga).
 */
export function binaural({ base, hz, volumen }) {
  try {
    const ctx = prepararAudio();
    if (!ctx) return;
    const t = ctx.currentTime;
    const gan = Math.max(0, Math.min(1, volumen)) * GANANCIA_MAX;
    if (!bin) {
      const crear = (pan) => {
        const o = ctx.createOscillator();
        o.type = 'sine';
        const p = ctx.createStereoPanner();
        p.pan.value = pan;
        o.connect(p);
        return { o, p };
      };
      const izq = crear(-1);
      const der = crear(1);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      izq.p.connect(g);
      der.p.connect(g);
      g.connect(ctx.destination);
      izq.o.frequency.setValueAtTime(base, t);
      der.o.frequency.setValueAtTime(base + hz, t);
      izq.o.start(t);
      der.o.start(t);
      bin = { izq: izq.o, der: der.o, gan: g };
      g.gain.setTargetAtTime(gan, t, 1); // entra en ~3 s
      return;
    }
    bin.izq.frequency.setTargetAtTime(base, t, SUAVE_S);
    bin.der.frequency.setTargetAtTime(base + hz, t, SUAVE_S);
    bin.gan.gain.setTargetAtTime(gan, t, SUAVE_S);
  } catch { /* sin audio */ }
}

/** Apaga las ondas binaurales con un fundido corto. */
export function pararBinaural() {
  const b = bin;
  bin = null;
  if (!b) return;
  try {
    const ctx = prepararAudio();
    const t = ctx.currentTime;
    b.gan.gain.cancelScheduledValues(t);
    b.gan.gain.setTargetAtTime(0, t, 0.4);
    b.izq.stop(t + 2);
    b.der.stop(t + 2);
    setTimeout(() => { try { b.gan.disconnect(); } catch { /* ya */ } }, 2500);
  } catch { /* sin audio */ }
}

// ---------------------------------------------------------------- tonos de coherencia
// Como los tonos de Inner Balance (uno cada 5 s según el nivel), pero con un número de notas que
// se cuenta con los ojos cerrados: baja = 1 nota grave, media = 2 ascendentes, alta = 3 ascendentes.
// Son notas «triangulares» y cortas, distintas de las campanas de inhalar y exhalar.

const NOTAS_COHERENCIA = {
  baja: [262],
  media: [392, 494],
  alta: [523, 659, 784],
};
const NOTA_COH_S = 0.2;
const SEPARA_COH_S = 0.17;

/** Frecuencias (Hz) del tono de un nivel de coherencia; vacío si el nivel no es 'baja', 'media' o 'alta'. */
export function notasCoherencia(nivel) {
  return (NOTAS_COHERENCIA[nivel] ?? []).slice();
}

/** Suena el tono del nivel. `volumen` de 0 a 2 (1 = volumen al 50 %). Nunca lanza. */
export function tonoCoherencia(nivel, volumen = 1) {
  try {
    const notas = notasCoherencia(nivel);
    const ctx = notas.length && volumen > 0.01 ? prepararAudio() : null;
    if (!ctx) return;
    const pico = 0.14 * Math.min(2, volumen);
    const t0 = ctx.currentTime + 0.02;
    notas.forEach((f, i) => {
      const ini = t0 + i * SEPARA_COH_S;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = f;
      g.gain.setValueAtTime(0.0001, ini);
      g.gain.exponentialRampToValueAtTime(pico, ini + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, ini + NOTA_COH_S);
      osc.connect(g).connect(ctx.destination);
      osc.start(ini);
      osc.stop(ini + NOTA_COH_S + 0.01);
    });
  } catch { /* sin audio */ }
}

// ---------------------------------------------------------------- cuencos tibetanos (Prueba VAS)

// Parciales de un cuenco cantor: no son armónicos (1 : 2,71 : 5,06 : 8,0). Cada parcial son dos
// tonos casi iguales, así «laten» despacio como un cuenco real; los agudos se apagan antes.
const PARCIALES = [
  { r: 1, amp: 1, caida: 7, lat: 0.9 },
  { r: 2.71, amp: 0.45, caida: 4.5, lat: 1.7 },
  { r: 5.06, amp: 0.2, caida: 2.6, lat: 2.6 },
  { r: 8.0, amp: 0.08, caida: 1.4, lat: 3.4 },
];
export const CUENCO_INHALA_HZ = 392; // agudo: empieza la inhalación
export const CUENCO_EXHALA_HZ = 262; // grave: empieza la exhalación

/** Toca un cuenco: agudo al inhalar, grave (`grave`) al exhalar. `volumen` de 0 a 1. Nunca lanza. */
export function cuenco(grave, volumen = 0.5) {
  try {
    const ctx = prepararAudio();
    if (!ctx || !(volumen > 0.01)) return;
    const t0 = ctx.currentTime + 0.02;
    const base = grave ? CUENCO_EXHALA_HZ : CUENCO_INHALA_HZ;
    const salida = ctx.createGain();
    salida.gain.value = 0.22 * Math.min(1, volumen);
    salida.connect(ctx.destination);
    for (const p of PARCIALES) {
      for (const signo of [-0.5, 0.5]) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = base * p.r + signo * p.lat;
        const pico = (p.amp / 2) * (grave ? 1 : 0.85);
        // golpe suave con mazo de fieltro: entra en 15 ms y se apaga largo
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(pico, t0 + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + p.caida);
        osc.connect(g).connect(salida);
        osc.start(t0);
        osc.stop(t0 + p.caida + 0.05);
      }
    }
    setTimeout(() => { try { salida.disconnect(); } catch { /* ya */ } }, 7500);
  } catch { /* sin audio */ }
}
