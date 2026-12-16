import test from 'node:test';
import assert from 'node:assert/strict';
import {
  crearSesionVas, hzVisible, parpadeoRiesgoso, estimuloDe, etiquetaEstimulo, pasadasDe, resumenVas,
  reconciliarVas, filasPasadas, columnasPasadas, compararVas, cambioEn, CHAKRAS,
} from '../js/vas.js';
import { crearDatosMemoria } from '../js/datos-memoria.js';
import { reconciliarAbandonadas } from '../js/sesion.js';

const VERDE = { nombre: 'Verde', hex: '#00e64d' };
const AMARILLO = { nombre: 'Amarillo', hex: '#ffe500' };

function reloj(inicio = 1_700_000_000_000) {
  const r = { ms: inicio };
  r.ahora = () => r.ms;
  return r;
}

/**
 * Simula latidos de 1 s (60 lpm) con la respiración a 6/min (±40 ms) y, si `frenos` trae tiempos,
 * el pulso baja 6 lpm durante 6 s después de cada uno. Manda un paquete por latido.
 */
function alimentar(motor, r, hasta_s, { frenos = () => false } = {}) {
  let t = (r.ms - r.inicio) / 1000;
  while (t < hasta_s) {
    let rr = 1000 + 40 * Math.sin((2 * Math.PI * t) / 10);
    if (frenos(t)) rr = 60000 / (60000 / rr - 6);
    rr = Math.round(rr);
    r.ms += rr;
    t += rr / 1000;
    motor.recibir(Math.round(60000 / rr), [rr]);
  }
}

function nuevo(opts = {}) {
  const r = reloj();
  r.inicio = r.ms;
  const datos = crearDatosMemoria();
  const motor = crearSesionVas({ perfilId: 'p-Mauro', persona: 'Mauro', datos, ahora: r.ahora, ...opts });
  motor.iniciar();
  return { r, datos, motor };
}

test('hzVisible baja por octavas por debajo de 30 Hz', () => {
  assert.equal(hzVisible(12), 12);
  assert.equal(hzVisible(96), 24);
  assert.equal(hzVisible(960), 15);
  assert.equal(hzVisible(972), 15.19);
  assert.equal(hzVisible(30), 15);
  assert.equal(hzVisible(null), 0);
  assert.equal(hzVisible(0), 0);
  assert.equal(parpadeoRiesgoso(4), true);
  assert.equal(parpadeoRiesgoso(2), false);
  assert.equal(parpadeoRiesgoso(null), false);
  assert.equal(CHAKRAS.length, 8);
});

test('estímulos y etiquetas', () => {
  const e = estimuloDe({ color: VERDE, hz: 12, origen: 'chakra', chakra: 'Corazón' });
  assert.equal(etiquetaEstimulo(e), 'Verde · 12 Hz (Corazón)');
  assert.equal(etiquetaEstimulo(estimuloDe({ color: VERDE, hz: 960, origen: 'chakra', chakra: 'Corona' })), 'Verde · 960 Hz → 15 (Corona)');
  assert.equal(etiquetaEstimulo(estimuloDe({ color: VERDE })), 'Verde · luz fija');
  assert.equal(etiquetaEstimulo(estimuloDe({ blanco: true, color: VERDE, hz: 4 })), 'En blanco');
  assert.equal(estimuloDe({ color: VERDE, hz: 7.5, origen: 'manual' }).chakra, null);
});

test('en la base no se puede elegir color ni marcar', () => {
  const { r, motor } = nuevo();
  alimentar(motor, r, 30);
  assert.equal(motor.elegir({ color: VERDE }), false);
  assert.equal(motor.senti(), false);
  assert.equal(motor.estado().enBase, true);
  assert.equal(motor.estado().estadoPulso, 'midiendo');
});

test('pasadas libres: cambiar de color sin esperar registra el contexto del anterior', async () => {
  const { r, motor } = nuevo();
  alimentar(motor, r, 125);
  assert.equal(motor.estado().enBase, false);
  assert.equal(motor.elegir({ color: VERDE, hz: 12, origen: 'chakra', chakra: 'Corazón' }), true);
  alimentar(motor, r, 128);
  motor.elegir({ color: AMARILLO });
  alimentar(motor, r, 131);
  assert.equal(motor.senti(), true);
  const ev = motor.sesion.eventos;
  const s = ev.find((e) => e.tipo === 'senti');
  assert.equal(s.estimulo.color.nombre, 'Amarillo');
  assert.equal(s.anterior.color.nombre, 'Verde');
  assert.ok(s.desdeEstimulo > 2 && s.desdeEstimulo < 4.5, String(s.desdeEstimulo));
  assert.ok(s.desdeAnterior > 5 && s.desdeAnterior < 8, String(s.desdeAnterior));
  // «No sentí nada» solo con una pasada abierta
  assert.equal(motor.nada(), false);
  motor.elegir({ blanco: true });
  alimentar(motor, r, 150);
  assert.equal(motor.nada(), true);
  const res = await motor.terminar();
  assert.equal(res.guardada, true);
  const ps = res.sesion.resumen.vas.pasadas;
  assert.equal(ps.length, 3);
  assert.equal(ps[0].respuesta, 'sin marcar');
  assert.equal(ps[1].respuesta, 'senti');
  assert.equal(ps[1].limpia, false);  // el verde empezó hace menos de 10 s
  assert.equal(ps[2].respuesta, 'nada');
  assert.equal(ps[2].estimulo.blanco, true);
});

test('el análisis encuentra el frenazo después del color y no después de «En blanco»', async () => {
  const { r, motor } = nuevo();
  const colores = [140, 200, 260];
  const blancos = [170, 230, 290];
  const frenos = (t) => colores.some((c) => t >= c && t < c + 6);
  alimentar(motor, r, 125, { frenos });
  for (const t of [...colores, ...blancos].sort((a, b) => a - b)) {
    alimentar(motor, r, t, { frenos });
    motor.elegir(colores.includes(t) ? { color: VERDE } : { blanco: true });
    alimentar(motor, r, t + 3, { frenos });
    if (colores.includes(t)) motor.senti(); else motor.nada();
  }
  alimentar(motor, r, 320, { frenos });
  const res = await motor.terminar();
  const v = res.sesion.resumen.vas;
  assert.ok(v.ruido !== null && v.ruido < 1.5, `ruido ${v.ruido}`);
  for (const p of v.pasadas) {
    if (p.estimulo.blanco) assert.ok(Math.abs(p.cambioLpm) < 1.5, `blanco ${p.cambioLpm}`);
    else {
      assert.ok(p.cambioLpm < -2, `color ${p.cambioLpm}`);
      assert.equal(p.claro, true);
    }
  }
  assert.equal(v.conColor.n, 3);
  assert.equal(v.conColor.sentidas, 3);
  assert.equal(v.enBlanco.sentidas, 0);
  assert.equal(v.sentidasClaras, 3);
  assert.ok(v.curvas.sentidas.valores.some((x) => x !== null && x < -4));
  assert.equal(v.porEstimulo.length, 2);
  // el CSV de pasadas
  const filas = filasPasadas(res.sesion);
  assert.equal(filas.length, 6);
  assert.deepEqual(Object.keys(filas[0]), columnasPasadas);
  // Comparar suma por estímulo, con «En blanco» al final
  const cmp = compararVas([res.sesion, res.sesion, { tipo: 'color' }]);
  assert.equal(cmp.nSesiones, 2);
  assert.equal(cmp.filas[0].n, 6);
  assert.equal(cmp.filas[1].estimulo.blanco, true);
});

test('cambioEn necesita latidos a ambos lados', () => {
  assert.equal(cambioEn([], 10, 10), null);
});

test('sin latidos no se guarda', async () => {
  const { motor } = nuevo();
  const res = await motor.terminar();
  assert.equal(res.guardada, false);
});

test('una sesión VAS abandonada se completa al abrir la app', async () => {
  const { r, datos, motor } = nuevo();
  alimentar(motor, r, 125);
  motor.elegir({ color: VERDE });
  alimentar(motor, r, 145);
  await motor.guardarAhora();
  const [guardada] = await datos.listarTodas();
  assert.equal(guardada.enCurso, true);
  assert.equal(await reconciliarAbandonadas(datos), 1);
  const [lista] = await datos.listarTodas();
  assert.equal(lista.enCurso, undefined);
  assert.equal(lista.parcial, true);
  assert.equal(lista.resumen.vas.pasadas.length, 1);
  // también directo
  const s = reconciliarVas(guardada, await datos.latidosDe(guardada.id));
  assert.equal(s.recuperada, true);
});

test('pasadasDe tolera sesiones sin eventos', () => {
  const { pasadas } = pasadasDe({ ritmo: 6, baseS: 120 }, []);
  assert.deepEqual(pasadas, []);
  assert.ok(resumenVas({ ritmo: 6 }, []).vas);
});

test('demo: frena solo tras un color', () => {
  const { r, motor } = nuevo();
  alimentar(motor, r, 125);
  motor.elegir({ color: VERDE });
  assert.equal(motor.estadoDemo().segmento.observar, true);
  motor.elegir({ blanco: true });
  assert.equal(motor.estadoDemo().segmento.observar, undefined);
});

test('anillo de color: tono, color puro y nombre', async () => {
  const { tonoDe, hexDeTono, colorDeHex } = await import('../js/pantalla-vas.js');
  assert.equal(hexDeTono(0), '#ff0000');
  assert.equal(hexDeTono(120), '#00ff00');
  assert.equal(hexDeTono(240), '#0000ff');
  assert.equal(tonoDe('#00ff00'), 120);
  assert.equal(tonoDe('#ffffff'), null);
  assert.equal(colorDeHex('#00e64d').nombre, 'Verde');
  assert.equal(colorDeHex('#ffe400').nombre, 'Amarillo #FFE400');
  assert.equal(colorDeHex('#777777').nombre, 'Gris #777777');
});
