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
