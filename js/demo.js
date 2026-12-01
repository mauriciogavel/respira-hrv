// Modo demostración: genera latidos sintéticos sin banda. Como la banda real, los manda en
// paquetes cada ~1 s con todos los R-R desde el paquete anterior, con un retraso al azar.

const PAQUETE_MS = 1000;
const RETRASO_MAX_MS = 80;
const TAU_VUELTA_S = 40;     // después de un cambio, el pulso vuelve a su nivel con esta constante
const TAU_FRENO_S = 2;       // frenada al aparecer un color
const TAU_RETO_S = 10;       // subida o bajada en un reto
const FRENO_LPM = -3;
const FRENO_DURA_S = 6;
const SUBE_LPM = 15;         // cálculo mental y agua fría
const BAJA_LPM = -10;        // frío en la cara

function gauss(rng, sigma) {
  const u = 1 - rng();
  const v = rng();
  return sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Hacia dónde va el pulso (lpm sumados) según el segmento en curso, o null si no hay nada. */
function objetivo(estadoActual) {
  let e = null;
  try { e = estadoActual ? estadoActual() : null; } catch { e = null; }
  const seg = e && e.segmento;
  if (!seg) return null;
  const enSegmento = Number.isFinite(e.t) && Number.isFinite(seg.inicio_s) ? e.t - seg.inicio_s : null;
  if (seg.observar && enSegmento !== null && enSegmento < FRENO_DURA_S) return { lpm: FRENO_LPM, tau: TAU_FRENO_S };
  if (seg.clase === 'agua' || (seg.clase === 'reto' && seg.reto === 'calculo')) return { lpm: SUBE_LPM, tau: TAU_RETO_S };
  if (seg.clase === 'reto' && seg.reto === 'frio') return { lpm: BAJA_LPM, tau: TAU_RETO_S };
  return null;
}

/**
 * Arranca la demo. `faseActual()` da la apertura de la guía (o null) y `estadoActual()` el
 * estado del motor (`motor.estado()`), para frenar con el color y reaccionar a los retos.
 */
export function iniciarDemo({ onLatidos, faseActual, estadoActual, rng = Math.random }) {
  let activo = true;
  let tLatido = null;
  let tPaquete = null;
  let t = 0;        // segundos simulados desde el inicio
  let desvio = 0;   // lpm sumados al pulso de base
  const pendientes = [];

  function latido() {
    if (!activo) return;
    const apertura = faseActual ? faseActual() : null;
    let rr;
    if (typeof apertura === 'number') {
      rr = 960 - 140 * apertura + gauss(rng, 12);
    } else {
      rr = 900 + 25 * Math.sin(2 * Math.PI * 0.25 * t) + gauss(rng, 22);
    }
    const obj = objetivo(estadoActual);
    const meta = obj ? obj.lpm : 0;
    desvio += (meta - desvio) * (1 - Math.exp(-(rr / 1000) / (obj ? obj.tau : TAU_VUELTA_S)));
    if (desvio !== 0) rr = 60000 / (60000 / rr + desvio);
    rr = Math.round(rr);
    tLatido = setTimeout(() => {
      if (!activo) return;
      t += rr / 1000;
      pendientes.push(rr);
      latido();
    }, rr);
  }

  function paquete() {
    if (!activo) return;
    tPaquete = setTimeout(() => {
      if (!activo) return;
      if (pendientes.length) {
        const lista = pendientes.splice(0);
        onLatidos(Math.round(60000 / lista[0]), lista);
      }
      paquete();
    }, PAQUETE_MS + rng() * RETRASO_MAX_MS);
  }

  latido();
  paquete();

  return {
    parar() {
      activo = false;
      if (tLatido !== null) clearTimeout(tLatido);
      if (tPaquete !== null) clearTimeout(tPaquete);
      tLatido = null;
      tPaquete = null;
    },
  };
}
