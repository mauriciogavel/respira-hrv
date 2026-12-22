// Ayudas pequeñas para las pantallas.
export const $ = (id) => document.getElementById(id);

/** Número en español: coma decimal, sin ceros de sobra. */
export function fmtNum(x, decimales = 2) {
  if (typeof x !== 'number' || !Number.isFinite(x)) return '—';
  return x.toLocaleString('es', { maximumFractionDigits: decimales });
}

export const fmtEntero = (x) => (typeof x === 'number' && Number.isFinite(x) ? String(Math.round(x)) : '—');

export function fmtFecha(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso ?? '');
  return d.toLocaleDateString('es', { day: 'numeric', month: 'short' });
}

export function fmtReloj(s) {
  const t = Math.max(0, Math.ceil(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** "#rrggbb" → [r, g, b]. */
export function rgbDeHex(hex) {
  const h = String(hex).replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export const NOMBRES_TIPO = {
  'linea-base': 'Línea base',
  calibracion: 'Calibración',
  libre: 'Respiración libre',
  color: 'Un color',
  bloques: 'Bloques de color',
  interocepcion: 'Interocepción',
  recuperacion: 'Recuperación',
  programa: 'Programa',
  chequeo: 'Chequeo diario',
  vas: 'Prueba VAS',
  noche: 'Noche',
};

/** Cómo poner el frío en la cara: se lee antes de empezar (durante el reto no se ve la pantalla). */
export const FRIO_COMO = 'Cuando suene, pon la toalla en la frente, los ojos y las mejillas. Respira normal, sin aguantar el aire.';
