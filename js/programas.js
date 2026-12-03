// Programas de color de ChromoFreq (Calma y Sueño) llevados a la respiración, y opciones de
// luz y sonido de la sesión (modo luz, avisos, ondas binaurales). Sin DOM: se prueba en Node.

const CLARO = 0.5; // tono claro = mezcla con 50 % de blanco (como ChromoFreq)
export const FUNDIDO_S = 20; // cada color entra con un fundido de 20 s desde el anterior

/** Mezcla un color con blanco: k = 0 lo deja igual, k = 1 lo vuelve blanco. */
export function aclarar(hex, k = CLARO) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  return '#' + [n >> 16, (n >> 8) & 255, n & 255]
    .map((c) => Math.round(c + (255 - c) * k).toString(16).padStart(2, '0')).join('');
}

const VERDE_CLARO = { nombre: 'Verde claro', hex: aclarar('#00e64d') };
const AZUL_CLARO = { nombre: 'Azul claro', hex: aclarar('#1a6dff') };
const AZUL = { nombre: 'Azul', hex: '#1a6dff' };
const INDIGO = { nombre: 'Índigo', hex: '#3d22d6' };
const PURPURA = { nombre: 'Púrpura', hex: '#b31fe6' };

/**
 * Pasos en minutos de la versión de 15 o 20 min de ChromoFreq; a 10, 20 o 30 min cada paso
 * cambia en proporción. `hz` = frecuencia binaural al empezar y al terminar el paso.
 */
export const PROGRAMAS = {
  calma: {
    nombre: 'Calma',
    para: 'Soltar tensión y ansiedad leve',
    pasos: [
      { min: 2, color: VERDE_CLARO, hz: [12, 10] },
      { min: 6, color: AZUL, hz: [10, 8] },
      { min: 5, color: INDIGO, hz: [8, 7] },
      { min: 2, color: VERDE_CLARO, hz: [7, 10] },
    ],
  },
  sueno: {
    nombre: 'Sueño',
    para: 'Antes de dormir; termina en oscuridad',
    apagaAlFinal: true,
    pasos: [
      { min: 3, color: AZUL_CLARO, hz: [10, 8] },
      { min: 5, color: AZUL, hz: [8, 6] },
      { min: 6, color: INDIGO, hz: [6, 4] },
      { min: 6, color: PURPURA, hz: [4, 3], apagar: true },
    ],
  },
};
export const MINUTOS_PROGRAMA = [10, 20, 30];

/** Segmentos de un programa (uno por color), seguidos y proporcionales a `minutos`. */
export function planPrograma(id, minutos, ritmo) {
  const P = PROGRAMAS[id];
  if (!P) throw new Error(`Programa desconocido: ${id}`);
  if (!MINUTOS_PROGRAMA.includes(minutos)) throw new Error(`Duración no válida: ${minutos}`);
  const total = P.pasos.reduce((a, p) => a + p.min, 0);
  const out = [];
  let t = 0;
  P.pasos.forEach((p, i) => {
    // segundos enteros; el último cierra justo en minutos·60
    const fin = i === P.pasos.length - 1 ? minutos * 60 : Math.round(t + p.min / total * minutos * 60);
    out.push({
      inicio_s: t, fin_s: fin, ritmo, color: p.color, etiqueta: p.color.nombre, medir: true,
      hz: p.hz.slice(), apagar: !!p.apagar, fundido_s: i ? FUNDIDO_S : 0, paso: i + 1,
    });
    t = fin;
  });
  return out;
}

/** Fracción recorrida del segmento en el segundo t (0 a 1). */
function avance(seg, t) {
  const d = seg.fin_s - seg.inicio_s;
  if (!(d > 0) || !Number.isFinite(d)) return 0;
  return Math.max(0, Math.min(1, (t - seg.inicio_s) / d));
}

/** Frecuencia binaural del programa en el segundo t: se desliza poco a poco dentro del paso. */
export function hzPrograma(seg, t) {
  if (!seg || !Array.isArray(seg.hz)) return null;
  const [a, b] = seg.hz;
  return a + (b - a) * avance(seg, t);
}

/** Brillo (y volumen) del segmento: 1, o bajando hasta 0 en un paso que apaga. */
export function brilloEn(seg, t) {
  return seg?.apagar ? 1 - avance(seg, t) : 1;
}

/** Opacidad de la pantalla completa: casi negra al final de la exhalación, plena al final de inhalar. */
export function luzPantalla(apertura) {
  const a = Math.max(0, Math.min(1, Number(apertura) || 0));
  return 0.03 + 0.97 * a;
}

// ---------------------------------------------------------------- sonido

export const SOLFEGGIO = [174, 285, 396, 417, 528, 639, 741, 852, 963];
export const HZ_MIN = 1;
export const HZ_MAX = 30;

/** Nombre de la banda de una frecuencia binaural. */
export function bandaHz(hz) {
  if (!Number.isFinite(hz)) return '';
  if (hz < 4) return 'delta';
  if (hz < 8) return 'theta';
  if (hz < 12) return 'alfa';
  if (hz < 15) return 'SMR';
  return 'beta';
}

/** Tipos de sesión que admiten luz y sonido (todas las que tienen guía de respiración). */
export const TIPOS_CON_ESTIMULOS = ['calibracion', 'libre', 'color', 'bloques', 'programa', 'recuperacion'];
/** Tonos de coherencia: no, uno cada 5 s (como Inner Balance) o solo cuando cambia el nivel. */
export const TONOS_COHERENCIA = ['no', 'cada5', 'cambio'];
export const PANTALLAS = ['normal', 'circulo', 'completa'];

export const ESTIMULOS_POR_DEFECTO = Object.freeze({
  pantalla: 'normal', vibracion: false, sonido: false, tonosCoh: 'no', binaural: false, base: 174, hz: 10, volumen: 50,
});

/** Limpia unas opciones guardadas: lo que no sea válido vuelve al valor por defecto. */
export function normalizarEstimulos(x) {
  const d = ESTIMULOS_POR_DEFECTO;
  const o = x && typeof x === 'object' ? x : {};
  const hz = Number(o.hz);
  const vol = Number(o.volumen);
  return {
    pantalla: PANTALLAS.includes(o.pantalla) ? o.pantalla : d.pantalla,
    vibracion: o.vibracion === true,
    sonido: o.sonido === true,
    tonosCoh: TONOS_COHERENCIA.includes(o.tonosCoh) ? o.tonosCoh : d.tonosCoh,
    binaural: o.binaural === true,
    base: SOLFEGGIO.includes(Number(o.base)) ? Number(o.base) : d.base,
    hz: Number.isFinite(hz) ? Math.max(HZ_MIN, Math.min(HZ_MAX, Math.round(hz * 2) / 2)) : d.hz,
    volumen: Number.isFinite(vol) ? Math.max(0, Math.min(100, Math.round(vol))) : d.volumen,
  };
}

/**
 * Lo que se guarda con la sesión: null si el tipo no admite luz y sonido (o es una recuperación
 * sin guía). En los programas la frecuencia binaural la marca el programa.
 */
export function estimulosDeSesion(tipo, opciones, { guiada = false } = {}) {
  if (!TIPOS_CON_ESTIMULOS.includes(tipo) || (tipo === 'recuperacion' && !guiada)) return null;
  const o = normalizarEstimulos(opciones);
  return {
    pantalla: o.pantalla,
    vibracion: o.vibracion,
    sonido: o.sonido,
    tonosCoh: o.tonosCoh,
    volumen: o.volumen,
    binaural: o.binaural ? { base: o.base, hz: tipo === 'programa' ? 'programa' : o.hz, volumen: o.volumen } : null,
  };
}

/** Texto corto para el CSV: «pantalla completa; vibración; sonido; binaural 174 Hz + 10 Hz». */
export function textoEstimulos(e) {
  if (!e) return '';
  const partes = [];
  if (e.pantalla === 'circulo') partes.push('solo círculo');
  if (e.pantalla === 'completa') partes.push('pantalla completa');
  if (e.vibracion) partes.push('vibración');
  if (e.sonido) partes.push('sonido');
  if (e.tonosCoh === 'cada5') partes.push('tonos de coherencia cada 5 s');
  if (e.tonosCoh === 'cambio') partes.push('tonos de coherencia al cambiar');
  if (e.binaural) {
    partes.push(`binaural ${e.binaural.base} Hz + ${e.binaural.hz === 'programa' ? 'programa' : `${String(e.binaural.hz).replace('.', ',')} Hz`}`);
  }
  return partes.join('; ');
}
