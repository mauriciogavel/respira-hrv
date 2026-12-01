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
  assert.throws(() => validarRespaldo({ version: 2 }), /no es una copia válida/);
  assert.throws(() => validarRespaldo({ version: 1, sesiones: {} }), /lista/);
  assert.throws(() => validarRespaldo({ ...ok, sesiones: [{ persona: 'x' }] }), /«sesiones».*«id»/);
  assert.throws(() => validarRespaldo({ ...ok, latidos: [{ rr: 1 }] }), /«latidos».*«sesionId»/);
  assert.throws(() => validarRespaldo({ ...ok, ajustes: [null] }), /«ajustes»/);
});
