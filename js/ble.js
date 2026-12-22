// Conexión a una banda de pulso por Web Bluetooth (servicio heart_rate).
import { parsearHR } from './calc.js';
import { esNativo, conectarBandaNativa } from './ble-nativo.js';

const MAX_REINTENTOS = 5;      // fuera de una sesión
const ESPERA_MS = 3000;
const ESPERA_MAX_MS = 15000;   // durante una sesión: 3 → 6 → 12 → 15 s, sin límite de intentos

export async function conectarBanda({ onLatidos, onEstado }) {
  if (esNativo()) return conectarBandaNativa({ onLatidos, onEstado }); // en la APK
  if (!navigator.bluetooth) {
    throw new Error('Este navegador no tiene Bluetooth. Usa Chrome en Android.');
  }
  const aviso = (t) => { try { onEstado?.(t); } catch { /* ignorar */ } };

  onEstado?.('Conectando…');
  const device = await navigator.bluetooth.requestDevice({
    filters: [{ services: ['heart_rate'] }],
  });

  let caracteristica = null;
  let cerrado = false;
  let temporizador = null;
  let enSesion = false;   // durante una sesión se reintenta sin límite
  let enlazando = false;
  let ultimoIntento = 0;

  function alCambiar(ev) {
    const { pulso, rr } = parsearHR(ev.target.value);
    onLatidos(pulso, rr);
  }

  function quitarEscucha() {
    if (caracteristica) {
      caracteristica.removeEventListener('characteristicvaluechanged', alCambiar);
    }
  }

  async function enlazar() {
    try {
      const servidor = await device.gatt.connect();
      const servicio = await servidor.getPrimaryService('heart_rate');
      caracteristica = await servicio.getCharacteristic('heart_rate_measurement');
      caracteristica.addEventListener('characteristicvaluechanged', alCambiar);
      await caracteristica.startNotifications();
    } catch (e) {
      quitarEscucha();
      caracteristica = null;
      throw e;
    }
  }

  async function limpiar() {
    try {
      if (caracteristica) {
        quitarEscucha();
        await caracteristica.stopNotifications();
      }
    } catch { /* ignorar */ }
    caracteristica = null;
    try {
      if (device.gatt?.connected) device.gatt.disconnect();
    } catch { /* ignorar */ }
  }

  // Una sola cadena de reintentos a la vez
  let reintentando = false;

  const espera = (n) => (enSesion ? Math.min(ESPERA_MAX_MS, ESPERA_MS * 2 ** (n - 1)) : ESPERA_MS);

  function reintentar(n) {
    if (cerrado) { reintentando = false; return; }
    if (n > MAX_REINTENTOS && !enSesion) {
      reintentando = false;
      aviso('No pude reconectar. Revisa la banda y toca Conectar.');
      return;
    }
    reintentando = true;
    ultimoIntento = n;
    aviso(enSesion ? `Se desconectó la banda. Reintentando (${n})…`
      : `Se desconectó la banda. Reintentando (${n}/${MAX_REINTENTOS})…`);
    temporizador = setTimeout(() => { temporizador = null; intentar(n); }, espera(n));
  }

  async function intentar(n) {
    if (cerrado) { reintentando = false; return; }
    if (enlazando) return;
    enlazando = true;
    try {
      await enlazar();
    } catch {
      enlazando = false;
      reintentar(n + 1);
      return;
    }
    enlazando = false;
    if (cerrado) { reintentando = false; await limpiar(); return; }
    if (!device.gatt?.connected) { // se cayó otra vez mientras enlazaba
      quitarEscucha();
      caracteristica = null;
      reintentar(n + 1);
      return;
    }
    reintentando = false;
    ultimoIntento = 0;
    aviso(`Conectado a ${device.name || 'la banda'}`);
  }

  device.addEventListener('gattserverdisconnected', () => {
    if (cerrado || reintentando) return;
    quitarEscucha();
    caracteristica = null;
    reintentar(1);
  });

  try {
    await enlazar();
  } catch (e) {
    cerrado = true;
    await limpiar();
    throw e;
  }
  aviso(`Conectado a ${device.name || 'la banda'}`);

  return {
    /** Durante una sesión los reintentos no tienen límite (y se espacian hasta 15 s). */
    modoSesion(activo) { enSesion = !!activo; },

    /** Reconectar ya con la misma banda, sin abrir el selector. */
    async reconectar() {
      if (cerrado || enlazando) return;
      if (!reintentando && device.gatt?.connected && caracteristica) return;
      if (temporizador !== null) { clearTimeout(temporizador); temporizador = null; }
      reintentando = true;
      aviso('Reconectando…');
      await intentar(ultimoIntento || 1);
    },

    get conectada() { return !!(device.gatt?.connected && caracteristica) && !reintentando; },

    async desconectar() {
      cerrado = true;
      if (temporizador !== null) clearTimeout(temporizador);
      await limpiar();
    },
  };
}
