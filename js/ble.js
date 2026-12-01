// Conexión a una banda de pulso por Web Bluetooth (servicio heart_rate).
import { parsearHR } from './calc.js';

const MAX_REINTENTOS = 5;
const ESPERA_MS = 3000;

export async function conectarBanda({ onLatidos, onEstado }) {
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

  function reintentar(n) {
    if (cerrado) { reintentando = false; return; }
    if (n > MAX_REINTENTOS) {
      reintentando = false;
      aviso('No pude reconectar. Revisa la banda y toca Conectar.');
      return;
    }
    reintentando = true;
    aviso(`Se desconectó la banda. Reintentando (${n}/${MAX_REINTENTOS})…`);
    temporizador = setTimeout(async () => {
      if (cerrado) { reintentando = false; return; }
      try {
        await enlazar();
      } catch {
        reintentar(n + 1);
        return;
      }
      if (cerrado) { reintentando = false; await limpiar(); return; }
      if (!device.gatt?.connected) { // se cayó otra vez mientras enlazaba
        quitarEscucha();
        caracteristica = null;
        reintentar(n + 1);
        return;
      }
      reintentando = false;
      aviso(`Conectado a ${device.name || 'la banda'}`);
    }, ESPERA_MS);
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
    async desconectar() {
      cerrado = true;
      if (temporizador !== null) clearTimeout(temporizador);
      await limpiar();
    },
  };
}
