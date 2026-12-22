// La banda dentro de la APK. Ahí no hay Web Bluetooth: la conexión la lleva un servicio nativo
// (BandaService, en el proyecto samay-android) que sigue conectado con la pantalla apagada.
// Misma forma que conectarBanda de ble.js, para que el resto de la app no note la diferencia.
import { confirmar } from './pantalla-perfiles.js';

/** true dentro de la APK (Capacitor). En Chrome, false. */
export function esNativo() {
  const c = globalThis.Capacitor;
  return !!(c?.isNativePlatform?.() && typeof c.nativePromise === 'function');
}

/** Llama a un método del plugin nativo «Banda». */
export const banda = (metodo, opciones = {}) => globalThis.Capacitor.nativePromise('Banda', metodo, opciones);

/** Escucha un evento del plugin («latidos» o «estado»). Devuelve {remove}. */
export const escuchar = (evento, fn) => globalThis.Capacitor.addListener('Banda', evento, fn);

/** Busca bandas cerca y, si hay varias, pregunta cuál. Lanza NotFoundError si no se elige ninguna. */
async function elegirBanda(aviso) {
  aviso('Buscando la banda…');
  const { bandas = [] } = await banda('buscar', { segundos: 6 });
  if (!bandas.length) {
    throw new Error('No encontré ninguna banda. Revisa que esté puesta, con los electrodos húmedos, y vuelve a tocar Conectar.');
  }
  if (bandas.length === 1) return bandas[0];
  const id = await confirmar({
    titulo: 'Elige la banda',
    texto: 'Hay más de una banda cerca. ¿Cuál es la tuya?',
    accion: 'Conectar',
    opciones: bandas.map((b) => ({ valor: b.id, texto: `${b.nombre} (…${b.id.slice(-5)})` })),
  });
  if (!id) {
    const e = new Error('No se eligió ninguna banda.');
    e.name = 'NotFoundError';
    throw e;
  }
  return bandas.find((b) => b.id === id);
}

export async function conectarBandaNativa({ onLatidos, onEstado }) {
  const aviso = (t) => { try { onEstado?.(t); } catch { /* ignorar */ } };
  const est = await banda('estado');
  // si el servicio ya está conectado (por ejemplo, grabando la noche), solo se escucha
  const elegida = est.activa ? null : await elegirBanda(aviso);
  let conectada = !!est.conectada;
  let cerrado = false;
  const oyentes = [
    escuchar('latidos', (d) => { if (!cerrado) onLatidos(d.pulso, d.rr || []); }),
    escuchar('estado', (d) => { if (cerrado) return; conectada = !!d.conectada; aviso(d.texto); }),
  ];
  try {
    if (elegida) {
      aviso('Conectando…');
      await banda('conectar', { id: elegida.id, nombre: elegida.nombre });
    } else {
      aviso(est.texto || 'Conectando…');
    }
  } catch (e) {
    oyentes.forEach((o) => o.remove());
    throw e;
  }

  return {
    /** El servicio nativo reintenta siempre, en sesión o no. */
    modoSesion() {},

    async reconectar() {
      if (cerrado) return;
      const e = await banda('estado');
      if (e.activa || !e.id) return;
      aviso('Reconectando…');
      await banda('conectar', { id: e.id, nombre: e.nombre });
    },

    get conectada() { return conectada; },

    async desconectar() {
      cerrado = true;
      oyentes.forEach((o) => o.remove());
      await banda('desconectar'); // mientras se graba la noche, el servicio sigue
    },
  };
}
