import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { conectarBanda } from '../js/ble.js';

const navegadorOriginal = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

/** Banda falsa de Web Bluetooth: cuenta conexiones y puede fallar N veces. */
function bandaFalsa() {
  const f = { conexiones: 0, fallos: 0, conectado: false, oyentes: {}, pedidos: 0 };
  const caracteristica = {
    addEventListener() {}, removeEventListener() {},
    async startNotifications() {}, async stopNotifications() {},
  };
  const device = {
    name: '808S 0007619',
    addEventListener(tipo, fn) { f.oyentes[tipo] = fn; },
    gatt: {
      get connected() { return f.conectado; },
      async connect() {
        f.conexiones++;
        if (f.fallos > 0) { f.fallos--; throw new Error('sin respuesta'); }
        f.conectado = true;
        return { getPrimaryService: async () => ({ getCharacteristic: async () => caracteristica }) };
      },
      disconnect() { f.conectado = false; },
    },
  };
  f.caer = (fallos) => { f.conectado = false; f.fallos = fallos; f.oyentes.gattserverdisconnected(); };
  Object.defineProperty(globalThis, 'navigator', {
    value: { bluetooth: { requestDevice: async () => { f.pedidos++; return device; } } },
    configurable: true,
  });
  return f;
}

const vaciar = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
async function pasar(ms) { mock.timers.tick(ms); await vaciar(); }

async function preparar() {
  const f = bandaFalsa();
  const estados = [];
  const banda = await conectarBanda({ onLatidos() {}, onEstado: (t) => estados.push(t) });
  mock.timers.enable({ apis: ['setTimeout'] });
  return { f, estados, banda };
}

function limpiar(banda) {
  mock.timers.reset();
  banda?.desconectar();
  Object.defineProperty(globalThis, 'navigator', navegadorOriginal);
}

test('ble en sesión: reintenta sin límite con esperas 3, 6, 12 y luego 15 s', async () => {
  const { f, estados, banda } = await preparar();
  try {
    banda.modoSesion(true);
    f.caer(6); // fallan 6 intentos; el 7.º conecta
    const esperas = [3000, 6000, 12000, 15000, 15000, 15000, 15000];
    let conexiones = f.conexiones;
    for (const ms of esperas) {
      await pasar(ms - 1);
      assert.equal(f.conexiones, conexiones, `antes de ${ms} ms no intenta`);
      await pasar(1);
      assert.equal(f.conexiones, ++conexiones, `a los ${ms} ms intenta`);
    }
    assert.match(estados.at(-1), /^Conectado a 808S/);
    assert.ok(!estados.some((e) => /^No pude reconectar/.test(e)));
    assert.equal(banda.conectada, true);
    assert.equal(f.pedidos, 1);
  } finally { limpiar(banda); }
});

test('ble fuera de sesión: se rinde tras 5 intentos de 3 s', async () => {
  const { f, estados, banda } = await preparar();
  try {
    f.caer(99);
    for (let i = 0; i < 6; i++) await pasar(3000);
    assert.equal(f.conexiones, 1 + 5);
    assert.match(estados.at(-1), /^No pude reconectar/);
    await pasar(60000);
    assert.equal(f.conexiones, 6);
  } finally { limpiar(banda); }
});

test('ble: Reconectar intenta ya con la misma banda, sin selector, y cancela la espera', async () => {
  const { f, estados, banda } = await preparar();
  try {
    banda.modoSesion(true);
    f.caer(99);
    await pasar(3000);                 // 1.er intento falla; espera 6 s
    assert.equal(f.conexiones, 2);
    assert.equal(banda.conectada, false);
    f.fallos = 0;
    await banda.reconectar();
    assert.equal(f.conexiones, 3);
    assert.match(estados.at(-1), /^Conectado/);
    assert.equal(f.pedidos, 1);
    await pasar(60000);
    assert.equal(f.conexiones, 3);     // la espera pendiente se canceló
  } finally { limpiar(banda); }
});
