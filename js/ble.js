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

  async function enlazar() {
    const servidor = await device.gatt.connect();
    const servicio = await servidor.getPrimaryService('heart_rate');
    caracteristica = await servicio.getCharacteristic('heart_rate_measurement');
    caracteristica.addEventListener('characteristicvaluechanged', alCambiar);
    await caracteristica.startNotifications();
  }

  function reintentar(n) {
    if (cerrado) return;
    if (n > MAX_REINTENTOS) {
      aviso('No pude reconectar. Revisa la banda y toca Conectar.');
      return;
    }
    aviso(`Se desconectó la banda. Reintentando (${n}/${MAX_REINTENTOS})…`);
    temporizador = setTimeout(async () => {
      if (cerrado) return;
      try {
        await enlazar();
        aviso(`Conectado a ${device.name || 'la banda'}`);
      } catch {
        reintentar(n + 1);
      }
    }, ESPERA_MS);
  }

  device.addEventListener('gattserverdisconnected', () => {
    if (cerrado) return;
    if (caracteristica) {
      caracteristica.removeEventListener('characteristicvaluechanged', alCambiar);
      caracteristica = null;
    }
    reintentar(1);
  });

  await enlazar();
  aviso(`Conectado a ${device.name || 'la banda'}`);

  return {
    async desconectar() {
      cerrado = true;
      if (temporizador !== null) clearTimeout(temporizador);
      try {
        if (caracteristica) {
          caracteristica.removeEventListener('characteristicvaluechanged', alCambiar);
          await caracteristica.stopNotifications();
        }
      } catch { /* ignorar */ }
      try {
        if (device.gatt?.connected) device.gatt.disconnect();
      } catch { /* ignorar */ }
    },
  };
}
