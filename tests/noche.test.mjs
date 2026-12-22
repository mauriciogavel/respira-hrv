import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leerPaquetes, armarNoche, ventanasNoche, VENTANA_S } from '../js/noche.js';

const INICIO = Date.parse('2026-12-15T23:00:00Z');

/** Paquetes de una noche simulada: un latido por paquete, R-R fijo, con un hueco opcional (en s). */
function noche({ minutos, rrMs = 1000, hueco = null }) {
  const lineas = [];
  let t = 0;
  while (t < minutos * 60) {
    if (hueco && t >= hueco[0] && t < hueco[1]) { t = hueco[1]; continue; }
    const crudo = Math.round(rrMs * 1024 / 1000);
    if (t + crudo / 1024 > minutos * 60) break;
    t += crudo / 1024;
    lineas.push(`${INICIO + Math.round(t * 1000)},${Math.round(60000 / rrMs)},${crudo}`);
  }
  return lineas.join('\n');
}

test('leerPaquetes: convierte 1/1024 s a ms, varios R-R por paquete, salta líneas dañadas', () => {
  const p = leerPaquetes('1000,60,1024;512\nbasura\n\n900,61,\n2000,x,1024');
  assert.equal(p.length, 2);
  assert.deepEqual(p[0], { llegada: 900, pulso: 61, rr: [] }); // ordenados por llegada
  assert.deepEqual(p[1].rr, [1000, 500]);
});

test('armarNoche: 30 min a 60 lpm completos', () => {
  const paquetes = leerPaquetes(noche({ minutos: 30 }));
  const { sesion, latidos } = armarNoche({ perfilId: 'p1', persona: 'Mauro', inicio: INICIO, fin: INICIO + 30 * 60000, paquetes });
  assert.equal(sesion.tipo, 'noche');
  assert.equal(sesion.perfilId, 'p1');
  assert.equal(sesion.persona, 'Mauro');
  assert.equal(sesion.fecha, new Date(INICIO).toISOString());
  assert.equal(sesion.minutos, 30);
  assert.ok(latidos.length > 1790 && latidos.length <= 1800);
  assert.ok(latidos.every((l) => l.sesionId === sesion.id));
  assert.ok(Math.abs(sesion.resumen.pulsoMedio - 60) < 0.2);
  assert.equal(sesion.resumen.rmssd, 0); // R-R fijo: sin variabilidad
  assert.equal(sesion.resumen.noche.serie.length, 6);
  assert.ok(sesion.cobertura > 0.99);
  assert.equal(sesion.parcial, false);
  assert.equal(sesion.resumen.coherenciaMedia, null); // fuera del calendario de coherencia
  assert.equal(sesion.versionMetricas, 2);            // el recálculo de sesiones viejas no la toca
});

test('armarNoche: un hueco largo queda como hueco, sin ventanas inventadas', () => {
  const paquetes = leerPaquetes(noche({ minutos: 60, hueco: [900, 2700] })); // 30 min sin banda
  const { sesion } = armarNoche({ perfilId: 'p1', inicio: INICIO, fin: INICIO + 60 * 60000, paquetes });
  assert.ok(sesion.huecos.some((h) => h.hasta - h.desde > 1700));
  const serie = sesion.resumen.noche.serie;
  assert.equal(serie.length, 12);
  assert.equal(serie.filter((v) => v.pulso === null).length, 6);
  assert.ok(Math.abs(sesion.cobertura - 0.5) < 0.02);
  assert.ok(Math.abs(sesion.resumen.noche.horasConDatos - 0.5) < 1e-9);
  assert.equal(sesion.faltaronDatos, true);
});

test('armarNoche: el pulso más bajo es el promedio de 5 min más bajo, con su hora', () => {
  const rapido = leerPaquetes(noche({ minutos: 10, rrMs: 800 }));            // 75 lpm
  const lento = leerPaquetes(noche({ minutos: 10, rrMs: 1200 }))             // 50 lpm, 10 min después
    .map((p) => ({ ...p, llegada: p.llegada + 10 * 60000 }));
  const { sesion } = armarNoche({ perfilId: 'p1', inicio: INICIO, fin: INICIO + 20 * 60000, paquetes: [...rapido, ...lento] });
  assert.ok(Math.abs(sesion.resumen.noche.pulsoMinimo - 50) < 0.2);
  assert.ok(sesion.resumen.noche.pulsoMinimoT >= 600);
});

test('armarNoche: sin perfil no se arma; sin latidos queda vacía e incompleta', () => {
  assert.throws(() => armarNoche({ perfilId: null, inicio: INICIO, fin: INICIO + 1000, paquetes: [] }));
  const { sesion, latidos } = armarNoche({ perfilId: 'p1', inicio: INICIO, fin: INICIO + 3600e3, paquetes: [] });
  assert.equal(latidos.length, 0);
  assert.equal(sesion.resumen.pulsoMedio, null);
  assert.equal(sesion.parcial, true);
});

test('ventanasNoche: una ventana con poca cobertura no da números', () => {
  const pocos = Array.from({ length: 60 }, (_, i) => ({ t: i, rr: 1000 })); // 60 s de 300
  const [v] = ventanasNoche(pocos, VENTANA_S);
  assert.equal(v.pulso, null);
  assert.equal(v.cobertura, 0.2);
});
