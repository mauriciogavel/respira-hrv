import test from 'node:test';
import assert from 'node:assert/strict';
import { validarRespaldo } from '../js/datos.js';

const ok = { version: 1, personas: [{ nombre: 'Ana' }], sesiones: [{ id: 's1' }],
  segmentos: [{ sesionId: 's1' }], latidos: [{ sesionId: 's1' }], ajustes: [{ clave: 'ritmo:Ana' }] };

test('validarRespaldo: acepta copia válida y parcial', () => {
  assert.equal(validarRespaldo(ok), undefined);
  assert.equal(validarRespaldo({ version: 1 }), undefined);
});

test('validarRespaldo: rechaza versión, listas y registros sin clave', () => {
  assert.throws(() => validarRespaldo(null), /no es una copia válida/);
  assert.throws(() => validarRespaldo({ version: 3 }), /no es una copia válida/);
  assert.equal(validarRespaldo({ version: 2, perfiles: [{ id: 'p1', nombre: 'Ana' }] }), undefined);
  assert.throws(() => validarRespaldo({ version: 2, perfiles: [{ nombre: 'Ana' }] }), /«perfiles».*«id»/);
  assert.throws(() => validarRespaldo({ version: 1, sesiones: {} }), /lista/);
  assert.throws(() => validarRespaldo({ ...ok, sesiones: [{ persona: 'x' }] }), /«sesiones».*«id»/);
  assert.throws(() => validarRespaldo({ ...ok, latidos: [{ rr: 1 }] }), /«latidos».*«sesionId»/);
  assert.throws(() => validarRespaldo({ ...ok, ajustes: [null] }), /«ajustes»/);
});

// --- reemplazarSegmentos: si getAllKeys falla, sin promesa rechazada sin manejar ------------------

import { abrirDatos } from '../js/datos.js';

/** IndexedDB mínima: abre bien, y en «segmentos» getAllKeys falla y la transacción se cancela. */
function idbQueFalla() {
  const pedidoAsinc = (exito, valor) => {
    const req = { result: undefined, error: null };
    setTimeout(() => {
      if (exito) { req.result = valor; req.onsuccess?.(); } else { req.error = valor; req.onerror?.(); }
    }, 0);
    return req;
  };
  const tx = () => {
    const t = { error: null };
    t.objectStore = () => ({
      index: () => ({
        getAllKeys: () => {
          const r = pedidoAsinc(false, new Error('getAllKeys falló'));
          setTimeout(() => { t.error = new Error('abortada'); t.onerror?.(); }, 1);
          return r;
        },
      }),
      delete() {}, put() {},
    });
    return t;
  };
  const bd = { transaction: tx };
  return { open: () => pedidoAsinc(true, bd) };
}

test('reemplazarSegmentos: un getAllKeys que falla rechaza sin dejar promesas sin manejar', async () => {
  const antes = { indexedDB: globalThis.indexedDB, IDBKeyRange: globalThis.IDBKeyRange };
  globalThis.indexedDB = idbQueFalla();
  globalThis.IDBKeyRange = { only: (x) => x };
  const sueltas = [];
  const alSoltar = (e) => sueltas.push(e);
  process.on('unhandledRejection', alSoltar);
  try {
    const datos = await abrirDatos();
    await assert.rejects(datos.reemplazarSegmentos('s1', [{ sesionId: 's1' }]), /getAllKeys falló/);
    await new Promise((ok) => setTimeout(ok, 20));   // deja que la transacción se cancele
    assert.deepEqual(sueltas, []);
  } finally {
    process.off('unhandledRejection', alSoltar);
    globalThis.indexedDB = antes.indexedDB;
    globalThis.IDBKeyRange = antes.IDBKeyRange;
  }
});
