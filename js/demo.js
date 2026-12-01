// Modo demostración: genera latidos sintéticos sin banda.

function gauss(rng, sigma) {
  const u = 1 - rng();
  const v = rng();
  return sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export function iniciarDemo({ onLatidos, faseActual, rng = Math.random }) {
  let activo = true;
  let temporizador = null;
  let t = 0; // segundos simulados desde el inicio

  function siguiente() {
    if (!activo) return;
    const apertura = faseActual ? faseActual() : null;
    let rr;
    if (typeof apertura === 'number') {
      rr = 960 - 140 * apertura + gauss(rng, 12);
    } else {
      rr = 900 + 25 * Math.sin(2 * Math.PI * 0.25 * t) + gauss(rng, 22);
    }
    rr = Math.round(rr);
    temporizador = setTimeout(() => {
      if (!activo) return;
      t += rr / 1000;
      onLatidos(Math.round(60000 / rr), [rr]);
      siguiente();
    }, rr);
  }

  siguiente();

  return {
    parar() {
      activo = false;
      if (temporizador !== null) clearTimeout(temporizador);
      temporizador = null;
    },
  };
}
