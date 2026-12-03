import test from 'node:test';
import assert from 'node:assert/strict';
import { notasCoherencia, tonoCoherencia } from '../js/sonido.js';

test('notasCoherencia: 1, 2 y 3 notas, cada nivel más agudo, y vacío si el nivel no existe', () => {
  const baja = notasCoherencia('baja');
  const media = notasCoherencia('media');
  const alta = notasCoherencia('alta');
  assert.deepEqual([baja.length, media.length, alta.length], [1, 2, 3]);
  assert.ok(media[0] > baja[0] && alta[0] > media[0]);
  for (const n of [media, alta]) for (let i = 1; i < n.length; i++) assert.ok(n[i] > n[i - 1], 'ascendentes');
  assert.deepEqual(notasCoherencia(''), []);
  assert.deepEqual(notasCoherencia(undefined), []);
  assert.deepEqual(notasCoherencia('otra'), []);
});

test('notasCoherencia: devuelve una copia (no se puede alterar la tabla)', () => {
  notasCoherencia('alta').push(1);
  assert.equal(notasCoherencia('alta').length, 3);
});

test('tonoCoherencia: sin audio disponible (Node) no lanza', () => {
  for (const n of ['baja', 'media', 'alta', '', 'x']) tonoCoherencia(n, 1);
  tonoCoherencia('alta', 0);
});
