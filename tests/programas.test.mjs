import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROGRAMAS, planPrograma, hzPrograma, brilloEn, luzPantalla, aclarar, bandaHz, normalizarEstimulos,
  estimulosDeSesion, textoEstimulos, ESTIMULOS_POR_DEFECTO, SOLFEGGIO,
} from '../js/programas.js';
import { planSesion } from '../js/guia.js';
import { crearSesion } from '../js/sesion.js';
import { crearDatosMemoria } from '../js/datos-memoria.js';
import { columnasHistorial, filaHistorial } from '../js/resumen.js';
import { htmlMasMedidas } from '../js/fin-medidas.js';

const cerca = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);

test('aclarar: mezcla con 50 % de blanco, como ChromoFreq', () => {
  assert.equal(aclarar('#00e64d'), '#80f3a6');
  assert.equal(aclarar('#1a6dff'), '#8db6ff');
  assert.equal(aclarar('#000000', 0), '#000000');
});

test('Calma: verde claro, azul, índigo y verde claro, en proporción a toda la sesión', () => {
  for (const min of [10, 20, 30]) {
    const plan = planPrograma('calma', min, 6);
    assert.deepEqual(plan.map((g) => g.color.nombre), ['Verde claro', 'Azul', 'Índigo', 'Verde claro']);
    assert.equal(plan[0].inicio_s, 0);
    assert.equal(plan[3].fin_s, min * 60);
    for (let i = 1; i < plan.length; i++) assert.equal(plan[i].inicio_s, plan[i - 1].fin_s);
    // 2, 6, 5 y 2 de 15
    const dur = plan.map((g) => g.fin_s - g.inicio_s);
    [2, 6, 5, 2].forEach((m, i) => cerca(dur[i], (m / 15) * min * 60, 1));
    assert.ok(plan.every((g) => g.medir && g.ritmo === 6));
    assert.deepEqual(plan.map((g) => g.fundido_s), [0, 20, 20, 20]);
  }
  const p20 = planPrograma('calma', 20, 6);
  assert.deepEqual(p20.map((g) => g.fin_s), [160, 640, 1040, 1200]);
});

test('Sueño: azul claro, azul, índigo y púrpura; solo el último paso se apaga', () => {
  const plan = planPrograma('sueno', 20, 5.5);
  assert.deepEqual(plan.map((g) => g.color.nombre), ['Azul claro', 'Azul', 'Índigo', 'Púrpura']);
  assert.deepEqual(plan.map((g) => g.apagar), [false, false, false, true]);
  assert.deepEqual(plan.map((g) => g.fin_s), [180, 480, 840, 1200]);
  assert.ok(PROGRAMAS.sueno.apagaAlFinal);
});

test('planPrograma rechaza programas y duraciones desconocidos', () => {
  assert.throws(() => planPrograma('nada', 20, 6));
  assert.throws(() => planPrograma('calma', 15, 6));
  assert.deepEqual(planSesion('programa', { programa: 'calma', minutos: 10, ritmo: 6 }), planPrograma('calma', 10, 6));
});

test('hzPrograma se desliza dentro del paso; brilloEn baja a 0 solo al apagar', () => {
  const [llegar, , , volver] = planPrograma('calma', 20, 6);
  cerca(hzPrograma(llegar, 0), 12);
  cerca(hzPrograma(llegar, 80), 11);
  cerca(hzPrograma(llegar, 160), 10);
  cerca(hzPrograma(volver, 1200), 10);
  assert.equal(hzPrograma({ hz: undefined }, 5), null);
  const ultimo = planPrograma('sueno', 10, 6)[3];
  assert.equal(brilloEn(ultimo, ultimo.inicio_s), 1);
  cerca(brilloEn(ultimo, (ultimo.inicio_s + ultimo.fin_s) / 2), 0.5);
  assert.equal(brilloEn(ultimo, ultimo.fin_s + 5), 0);
  assert.equal(brilloEn(llegar, 100), 1);
  assert.equal(brilloEn(null, 1), 1);
});

test('luzPantalla: casi negra con el círculo cerrado, plena abierto', () => {
  cerca(luzPantalla(0), 0.03);
  cerca(luzPantalla(1), 1);
  cerca(luzPantalla(2), 1);
  cerca(luzPantalla(NaN), 0.03);
});

test('bandaHz', () => {
  assert.deepEqual([2, 6, 10, 14, 20].map(bandaHz), ['delta', 'theta', 'alfa', 'SMR', 'beta']);
});

test('normalizarEstimulos: valores fuera de rango vuelven a lo válido', () => {
  assert.deepEqual(normalizarEstimulos(null), { ...ESTIMULOS_POR_DEFECTO });
  const o = normalizarEstimulos({ pantalla: 'raro', vibracion: 'sí', sonido: true, binaural: true, base: 440, hz: 50, volumen: -3 });
  assert.deepEqual(o, { pantalla: 'normal', vibracion: false, sonido: true, tonosCoh: 'no', binaural: true, base: 174, hz: 30, volumen: 0 });
  assert.equal(normalizarEstimulos({ tonosCoh: 'cada5' }).tonosCoh, 'cada5');
  assert.equal(normalizarEstimulos({ tonosCoh: 'cambio' }).tonosCoh, 'cambio');
  assert.equal(normalizarEstimulos({ tonosCoh: 'siempre' }).tonosCoh, 'no');
  assert.equal(normalizarEstimulos({ hz: 7.3 }).hz, 7.5);
  assert.equal(normalizarEstimulos({ base: '528' }).base, 528);
  assert.ok(SOLFEGGIO.includes(ESTIMULOS_POR_DEFECTO.base));
});

test('estimulosDeSesion: solo en sesiones con guía; en programas la frecuencia es del programa', () => {
  const op = { pantalla: 'completa', vibracion: true, sonido: false, binaural: true, base: 396, hz: 6, volumen: 40 };
  assert.equal(estimulosDeSesion('linea-base', op), null);
  assert.equal(estimulosDeSesion('interocepcion', op), null);
  assert.equal(estimulosDeSesion('recuperacion', op), null);
  assert.ok(estimulosDeSesion('recuperacion', op, { guiada: true }));
  assert.deepEqual(estimulosDeSesion('color', op),
    { pantalla: 'completa', vibracion: true, sonido: false, tonosCoh: 'no', volumen: 40, binaural: { base: 396, hz: 6, volumen: 40 } });
  assert.ok(estimulosDeSesion('libre', op), 'el modo libre admite luz y sonido');
  assert.equal(textoEstimulos(estimulosDeSesion('libre', { ...op, tonosCoh: 'cada5', binaural: false })),
    'pantalla completa; vibración; tonos de coherencia cada 5 s');
  assert.equal(textoEstimulos(estimulosDeSesion('libre', { tonosCoh: 'cambio' })), 'tonos de coherencia al cambiar');
  assert.equal(estimulosDeSesion('programa', op).binaural.hz, 'programa');
  assert.equal(estimulosDeSesion('color', { ...op, binaural: false }).binaural, null);
  assert.equal(textoEstimulos(estimulosDeSesion('color', op)), 'pantalla completa; vibración; binaural 396 Hz + 6 Hz');
  assert.equal(textoEstimulos(estimulosDeSesion('programa', { ...op, pantalla: 'circulo', sonido: true })),
    'solo círculo; vibración; sonido; binaural 396 Hz + programa');
  assert.equal(textoEstimulos(null), '');
});

test('sesión de programa: guarda programa y luz y sonido, un segmento medido por color', async () => {
  const datos = crearDatosMemoria();
  let ms = 1_700_000_000_000;
  const estimulos = estimulosDeSesion('programa', { pantalla: 'completa', binaural: true });
  const s = crearSesion({ tipo: 'programa', programa: 'calma', minutos: 10, ritmo: 6, perfilId: 'p-M', persona: 'M', datos,
    ahora: () => ms, estimulos });
  assert.equal(s.sesion.programa, 'calma');
  assert.equal(s.sesion.ritmo, 6);
  assert.equal(s.sesion.minutosPlan, 10);
  assert.deepEqual(s.sesion.estimulos, estimulos);
  // 10 min de latidos que siguen la guía
  while (!s.estado().terminada) {
    const g = s.guia();
    const rr = Math.round(900 + 120 * (g ? g.apertura : 0.5));
    ms += rr;
    s.recibir(Math.round(60000 / rr), [rr]);
    s.tic();
  }
  const r = await s.fin;
  assert.equal(r.guardada, true);
  assert.equal(r.sesion.parcial, false);
  assert.deepEqual(r.segmentos.map((g) => g.color.nombre), ['Verde claro', 'Azul', 'Índigo', 'Verde claro']);
  assert.ok(r.segmentos.every((g) => g.ritmo === 6));
  assert.ok(r.segmentos.slice(1).every((g) => Number.isFinite(g.metricas.coherencia)));
  // la guía corre toda la sesión, siempre a tu ritmo (no hay pausas)
  assert.ok(r.sesion.guia.every((p) => p.ritmo === 6));
  const fila = filaHistorial(r.sesion, r.sesion.resumen);
  assert.equal(fila.modo, 'programa');
  assert.equal(fila.programa, 'calma');
  assert.equal(fila.luz_y_sonido, 'pantalla completa; binaural 174 Hz + programa');
  assert.ok(columnasHistorial.includes('luz_y_sonido'));
  const html = htmlMasMedidas({ sesion: r.sesion, segmentos: r.segmentos });
  assert.match(html, /Índigo/);
});
