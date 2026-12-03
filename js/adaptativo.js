// Ritmo adaptativo: decide el ritmo respiratorio según la coherencia. Módulo puro.
const MIN = 4.5;
const MAX = 7;
const PASO = 0.25;
const EVAL_S = 60;
const PRUEBA_S = 120;
const MIN_AJUSTE = 0.1; // diferencias menores con el pico no mueven el ritmo

const limitar = (r) => Math.min(MAX, Math.max(MIN, r));
const media = (v) => v.reduce((s, x) => s + x, 0) / v.length;

/**
 * Con `sigueRitmo` (modo libre), además de probar ±PASO cuando la coherencia cae, cada minuto con
 * coherencia media o mejor (≥ `umbralMedia`) el ritmo se acerca un paso al ritmo del pico de la
 * variabilidad del pulso (`ritmoPico`, en /min): la app sigue el ritmo al que el corazón ya oscila.
 */
export function crearAdaptativo(ritmoInicial, { sigueRitmo = false, umbralMedia = 40 } = {}) {
  let ritmo = limitar(ritmoInicial);
  let muestras = []; // {t, c, p}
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

  // Acerca el ritmo al pico si el último minuto fue de coherencia media o mejor. true si lo movió.
  function seguirPico(t) {
    const recientes = muestras.filter((m) => m.t > t - EVAL_S);
    if (recientes.length < EVAL_S / 2 || media(recientes.map((m) => m.c)) < umbralMedia) return false;
    const picos = recientes.filter((m) => Number.isFinite(m.p)).map((m) => m.p);
    if (picos.length < recientes.length / 2) return false;
    const diferencia = limitar(media(picos)) - ritmo;
    if (Math.abs(diferencia) < MIN_AJUSTE) return false;
    ritmo = limitar(ritmo + Math.sign(diferencia) * Math.min(PASO, Math.abs(diferencia)));
    return true;
  }

  function evaluar(t, coherenciaPct, ritmoPico = null) {
    if (coherenciaPct != null) {
      muestras.push({ t, c: coherenciaPct, p: ritmoPico });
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
      if (sigueRitmo && seguirPico(t)) {
        historial = [];
        ultima = null;
      } else if (ultima != null) {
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
    get enPrueba() { return prueba !== null; },
  };
}
