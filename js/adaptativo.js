// Ritmo adaptativo: decide el ritmo respiratorio según la coherencia. Módulo puro.
const MIN = 4.5;
const MAX = 7;
const PASO = 0.25;
const EVAL_S = 60;
const PRUEBA_S = 120;

const limitar = (r) => Math.min(MAX, Math.max(MIN, r));
const media = (v) => v.reduce((s, x) => s + x, 0) / v.length;

export function crearAdaptativo(ritmoInicial) {
  let ritmo = limitar(ritmoInicial);
  let muestras = []; // {t, c}
  let ultima = null; // última coherencia no nula desde la última evaluación
  let sigEval = EVAL_S;
  let historial = [];
  let prueba = null; // {original, base, fase: 1|2, ritmo, inicio}

  function iniciarPrueba(t, fase) {
    const cand = prueba.original + (fase === 1 ? -PASO : PASO);
    if (cand < MIN || cand > MAX) return false;
    prueba.fase = fase;
    prueba.ritmo = cand;
    prueba.inicio = t;
    ritmo = cand;
    return true;
  }

  function terminar(t, nuevoRitmo) {
    ritmo = nuevoRitmo;
    prueba = null;
    historial = [];
    ultima = null;
    sigEval = (Math.floor(t / EVAL_S) + 1) * EVAL_S;
    muestras = muestras.filter((m) => m.t > t - EVAL_S);
  }

  function evaluar(t, coherenciaPct) {
    if (coherenciaPct != null) {
      muestras.push({ t, c: coherenciaPct });
      ultima = coherenciaPct;
    }
    if (prueba) {
      if (t >= prueba.inicio + PRUEBA_S) {
        const seg = muestras.filter((m) => m.t >= prueba.inicio + PRUEBA_S / 2 && m.t <= t);
        if (seg.length > 0 && media(seg.map((m) => m.c)) > prueba.base) {
          terminar(t, prueba.ritmo);
        } else if (prueba.fase === 1 && iniciarPrueba(t, 2)) {
          // sigue con la prueba hacia arriba
        } else {
          terminar(t, prueba.original);
        }
      }
    } else if (t >= sigEval) {
      sigEval = (Math.floor(t / EVAL_S) + 1) * EVAL_S;
      if (ultima != null) {
        historial.push(ultima);
        ultima = null;
        const n = historial.length;
        if (n >= 3 && historial[n - 3] > historial[n - 2] && historial[n - 2] > historial[n - 1]) {
          const recientes = muestras.filter((m) => m.t > t - EVAL_S).map((m) => m.c);
          const base = recientes.length ? media(recientes) : historial[n - 1];
          prueba = { original: ritmo, base, fase: 0, ritmo, inicio: t };
          if (!iniciarPrueba(t, 1) && !iniciarPrueba(t, 2)) {
            prueba = null;
            historial = [];
          }
        }
      }
    }
    if (muestras.length > 400) muestras = muestras.slice(-300);
    return ritmo;
  }

  return {
    evaluar,
    get ritmo() { return ritmo; },
  };
}
