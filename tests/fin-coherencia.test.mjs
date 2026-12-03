import test from 'node:test';
import assert from 'node:assert/strict';
import { tiempoPorZona, primeraAlta, htmlResumenCoherencia } from '../js/fin-coherencia.js';

test('tiempo por zona: reparte según los umbrales del nivel', () => {
  const z = tiempoPorZona([10, 10, 45, 80], 'facil'); // fácil: media 40, alta 70
  assert.deepEqual([z.baja, z.media, z.alta], [50, 25, 25]);
  assert.equal(tiempoPorZona([], 'facil'), null);
  assert.equal(tiempoPorZona([60], 'dificil').media, 100 - 100 + 100); // difícil: media 60
});

test('primera alta: el primer segundo con coherencia alta', () => {
  assert.equal(primeraAlta([{ s: 75, pct: 30 }, { s: 80, pct: 72 }, { s: 85, pct: 90 }], 'facil'), 80);
  assert.equal(primeraAlta([{ s: 75, pct: 30 }], 'facil'), null);
});

test('resumen: nivel, zonas y cuatro medidas; vacío sin coherencia', () => {
  const s = {
    nivelReto: 'facil', minutos: 5, ritmoFinal: 5.75,
    coherenciasPorSegundo: [20, 50, 80, 90], coherenciaSerie: [{ s: 75, pct: 20 }, { s: 80, pct: 50 }, { s: 85, pct: 80 }, { s: 90, pct: 90 }],
    resumen: { coherenciaMedia: 60, pulsoMedio: 68, rmssd: 45 },
  };
  const h = htmlResumenCoherencia(s);
  assert.match(h, /NIVEL MEDIO/);
  assert.match(h, /5,75/);
  assert.match(h, /1:25/);
  assert.equal((h.match(/class="metrica"/g) || []).length, 4);
  assert.equal(htmlResumenCoherencia({ resumen: {} }), '');
});
