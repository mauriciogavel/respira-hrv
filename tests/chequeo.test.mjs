import test from 'node:test';
import assert from 'node:assert/strict';
import {
  indiceEstres, medidasChequeo, referenciaDe, puntajes, resumenChequeo, normalAcumulada, nivelPuntaje,
  chequeosPorDia, serieDiaria, cambioSemanal, textoCambio, REFERENCIA_GENERAL, DURACION_CHEQUEO_S,
} from '../js/chequeo.js';
import { htmlPuntajes, htmlChequeoFin, svgTendencia, htmlTabla, diasDelRango } from '../js/pantalla-tendencia.js';
import { crearSesion } from '../js/sesion.js';
import { crearDatosMemoria } from '../js/datos-memoria.js';
import { planSesion } from '../js/guia.js';
import { filaHistorial } from '../js/resumen.js';

/** Latidos de reposo: R-R alrededor de `base` con una oscilación respiratoria de `amp` ms. */
function latidosReposo({ base = 850, amp = 40, segundos = 120, ruido = 0, descartar = () => false } = {}) {
  const out = [];
  let t = 0;
  let i = 0;
  while (t < segundos) {
    const rr = base + amp * Math.sin((2 * Math.PI * t) / 5) + ruido * Math.sin(i * 12.9898);
    t += rr / 1000;
    out.push({ t, rr, aceptado: !descartar(i), pulso: Math.round(60000 / rr) });
    i++;
  }
  return out;
}

const chequeo = (id, fecha, medidas, extra = {}) => ({
  id, fecha, tipo: 'chequeo', perfilId: 'p-M', persona: 'M', parcial: false,
  resumen: { chequeo: { medidas, puntajes: { estres: 50, energia: 50, recuperacion: 50 }, referencia: { personal: false, dias: 0 } } },
  ...extra,
});
const med = (o = {}) => ({ lnRmssd: 3.5, lnSdnn: 3.8, lnEstres: 4.6, pulso: 70, rmssd: 33, ...o });

test('índice de estrés: menos variación da un índice mayor', () => {
  const poca = latidosReposo({ amp: 10 }).map((l) => l.rr);
  const mucha = latidosReposo({ amp: 80 }).map((l) => l.rr);
  assert.ok(indiceEstres(poca) > indiceEstres(mucha));
  assert.equal(indiceEstres([800, 800, 800]), null);
  assert.equal(indiceEstres([]), null);
});

test('medidas: usa solo después del asentamiento y pide latidos limpios', () => {
  const m = medidasChequeo(latidosReposo());
  assert.ok(m.latidos > 100 && m.latidos < 140);
  assert.ok(Math.abs(m.pulso - 60000 / 850) < 1);
  assert.ok(m.rmssd > 0 && m.sdnn > 0 && m.estres > 0);
  assert.equal(m.lnRmssd, Math.log(m.rmssd));
  assert.equal(medidasChequeo(latidosReposo({ segundos: 40 })), null, 'muy corto');
  assert.equal(medidasChequeo(latidosReposo({ descartar: (i) => i % 3 === 0 })), null, 'muchos descartados');
  assert.equal(medidasChequeo([]), null);
});

test('normal acumulada', () => {
  assert.ok(Math.abs(normalAcumulada(0) - 0.5) < 1e-7);
  assert.ok(Math.abs(normalAcumulada(1.96) - 0.975) < 1e-4);
  assert.ok(Math.abs(normalAcumulada(-1) - 0.1587) < 1e-4);
});

test('puntajes: en la referencia dan 50; más variabilidad y menos pulso suben energía y recuperación y bajan estrés', () => {
  const ref = { ...REFERENCIA_GENERAL };
  const medio = puntajes(med(), ref);
  assert.deepEqual(medio, { estres: 50, energia: 50, recuperacion: 50 });
  const bien = puntajes(med({ lnRmssd: 4, lnSdnn: 4.2, lnEstres: 4, pulso: 60 }), ref);
  assert.ok(bien.recuperacion > 75 && bien.energia > 75 && bien.estres < 25);
  const mal = puntajes(med({ lnRmssd: 2.9, lnSdnn: 3.3, lnEstres: 5.4, pulso: 85 }), ref);
  assert.ok(mal.recuperacion < 25 && mal.energia < 25 && mal.estres > 75);
  const extremo = puntajes(med({ lnRmssd: 9, lnSdnn: 9, lnEstres: 0, pulso: 30 }), ref);
  assert.equal(extremo.recuperacion, 99);
  assert.equal(extremo.estres, 1);
  assert.equal(puntajes(null, ref), null);
});

test('referencia: general con menos de 3 días; personal con 3, un valor por día y sin el día de hoy', () => {
  const hoy = '2026-12-10T08:00:00';
  const pocos = [chequeo('a', '2026-12-08T08:00:00', med()), chequeo('b', '2026-12-09T08:00:00', med())];
  assert.equal(referenciaDe(pocos, hoy).personal, false);
  assert.equal(referenciaDe(pocos, hoy).dias, 2);
  const lista = [
    ...pocos,
    chequeo('b2', '2026-12-09T20:00:00', med({ pulso: 200 })),            // segundo del día: no cuenta
    chequeo('c', '2026-12-07T08:00:00', med({ pulso: 76 })),
    chequeo('h', '2026-12-10T07:00:00', med({ pulso: 200 })),             // mismo día: no cuenta
    chequeo('viejo', '2026-10-01T08:00:00', med({ pulso: 200 })),         // más de 30 días
    chequeo('p', '2026-12-06T08:00:00', med({ pulso: 200 }), { parcial: true }),
  ];
  const r = referenciaDe(lista, hoy);
  assert.equal(r.personal, true);
  assert.equal(r.dias, 3);
  assert.equal(r.pulso.media, 72);
  assert.ok(r.lnRmssd.de >= 0.2, 'desviación mínima');
});

test('resumenChequeo: sin puntajes si es parcial; excluye la propia sesión', () => {
  const lat = latidosReposo();
  const s = { id: 'x', fecha: '2026-12-10T08:00:00', parcial: false };
  const r = resumenChequeo(lat, s, [chequeo('x', '2026-12-01T08:00:00', med())]);
  assert.ok(r.puntajes && r.medidas);
  assert.equal(r.referencia.dias, 0);
  assert.equal(resumenChequeo(lat, { ...s, parcial: true }).puntajes, null);
  assert.equal(resumenChequeo([], s).puntajes, null);
});

test('nivel: palabras por rango', () => {
  assert.equal(nivelPuntaje('estres', 80), 'alto');
  assert.equal(nivelPuntaje('estres', 50), 'normal');
  assert.equal(nivelPuntaje('energia', 20), 'baja');
  assert.equal(nivelPuntaje('recuperacion', 70), 'alta');
  assert.equal(nivelPuntaje('energia', null), '');
});

test('serie diaria, cambio semanal y su texto', () => {
  const hoy = '2026-12-14T12:00:00';
  const ses = [];
  for (let d = 1; d <= 14; d++) {
    const s = chequeo(`d${d}`, `2026-12-${String(d).padStart(2, '0')}T08:00:00`, med());
    s.resumen.chequeo.puntajes = { estres: d <= 7 ? 60 : 40, energia: 50, recuperacion: d <= 7 ? 40 : 52 };
    ses.push(s);
  }
  ses.push(chequeo('otro', '2026-12-14T21:00:00', med()));          // segundo del día
  const serie = serieDiaria(ses, 7, hoy);
  assert.equal(serie.length, 7);
  assert.equal(serie[0].dia, '2026-12-08');
  assert.equal(serie[6].dia, '2026-12-14');
  assert.equal(serieDiaria(ses, 30, hoy).length, 14);
  const c = cambioSemanal(serieDiaria(ses, 30, hoy), 'estres', hoy);
  assert.equal(c.delta, -20);
  assert.equal(textoCambio(c), 'Baja 20 frente a la semana anterior');
  assert.equal(textoCambio(cambioSemanal(serieDiaria(ses, 30, hoy), 'energia', hoy)), 'Estable frente a la semana anterior');
  assert.equal(cambioSemanal(serie, 'estres', hoy), null, 'sin semana anterior');
  assert.equal(chequeosPorDia(ses).length, 14);
});

test('plan: un segmento de 2 min, medido y sin guía', () => {
  const p = planSesion('chequeo', {});
  assert.equal(p.length, 1);
  assert.equal(p[0].fin_s, DURACION_CHEQUEO_S);
  assert.equal(p[0].ritmo, null);
  assert.equal(p[0].medir, true);
});

test('sesión de chequeo completa: guarda puntajes y la fila del CSV los trae', async () => {
  const datos = crearDatosMemoria();
  const r = { ms: Date.parse('2026-12-10T13:00:00Z') };
  const s = crearSesion({ tipo: 'chequeo', minutos: 2, perfilId: 'p-M', persona: 'M', datos, ahora: () => r.ms });
  for (const l of latidosReposo({ segundos: 125 })) {
    r.ms += l.rr;
    s.recibir(l.pulso, [l.rr]);
    s.tic();
  }
  const fin = await s.fin;
  assert.equal(fin.sesion.parcial, false);
  assert.equal(fin.sesion.ritmo, null);
  const c = fin.sesion.resumen.chequeo;
  assert.ok(c.puntajes);
  for (const k of ['estres', 'energia', 'recuperacion']) assert.ok(c.puntajes[k] >= 1 && c.puntajes[k] <= 99);
  const fila = filaHistorial(fin.sesion, fin.sesion.resumen);
  assert.equal(fila.estres, c.puntajes.estres);
  assert.equal(fila.modo, 'chequeo');
  const guardadas = await datos.listarSesiones('p-M');
  assert.ok(guardadas[0].resumen.chequeo.puntajes);
});

test('sesión de chequeo terminada antes: sin puntajes', async () => {
  const datos = crearDatosMemoria();
  const r = { ms: 1_700_000_000_000 };
  const s = crearSesion({ tipo: 'chequeo', minutos: 2, perfilId: 'p-M', persona: 'M', datos, ahora: () => r.ms });
  for (const l of latidosReposo({ segundos: 60 })) { r.ms += l.rr; s.recibir(l.pulso, [l.rr]); s.tic(); }
  const fin = await s.terminar(true);
  assert.equal(fin.sesion.resumen.chequeo.puntajes, null);
  assert.match(htmlChequeoFin(fin.sesion), /no se completó/);
});

test('html: puntajes, gráfico y tabla sin NaN ni undefined', () => {
  const p = { estres: 30, energia: 70, recuperacion: 55 };
  const h = htmlPuntajes(p);
  assert.match(h, /Estrés/);
  assert.match(h, />30</);
  assert.equal(htmlPuntajes(null), '');
  const hoy = '2026-12-14T12:00:00';
  const serie = [
    { dia: '2026-12-01', fecha: '2026-12-01T08:00:00', estres: 40, energia: 60, recuperacion: 55, pulso: 64, rmssd: 40 },
    { dia: '2026-12-02', fecha: '2026-12-02T08:00:00', estres: 45, energia: 58, recuperacion: 50, pulso: 66, rmssd: 38 },
    { dia: '2026-12-10', fecha: '2026-12-10T08:00:00', estres: 70, energia: 30, recuperacion: 25, pulso: 75, rmssd: 25 },
  ];
  const svg = svgTendencia(serie, { dias: 30, hoyIso: hoy });
  assert.doesNotMatch(svg, /NaN|undefined/);
  assert.equal((svg.match(/<path /g) || []).length, 3);
  assert.equal((svg.match(/ M/g) || []).length, 0);
  assert.equal((svg.match(/M/g) || []).length >= 6, true, 'la línea se corta tras un hueco de más de 3 días');
  const solo = svgTendencia(serie, { dias: 30, hoyIso: hoy, ids: ['estres'] });
  assert.equal((solo.match(/<path /g) || []).length, 1);
  assert.match(htmlTabla(serie), /<td>70<\/td>/);
  assert.equal(diasDelRango(7, hoy).length, 7);
  const ses = { id: 'z', fecha: '2026-12-10T08:00:00', tipo: 'chequeo', parcial: false,
    resumen: { chequeo: { medidas: med(), puntajes: p, referencia: { personal: false, dias: 1 } } } };
  assert.match(htmlChequeoFin(ses, []), /Con 2 días más/);
  const previa = { ...ses, id: 'antes', fecha: '2026-12-10T06:00:00' };
  assert.match(htmlChequeoFin(ses, [previa]), /cuenta el primero del día/);
});

test('recalcular sesiones viejas no borra los puntajes del chequeo', async () => {
  const { recalcularMetricas } = await import('../js/sesion.js');
  const datos = crearDatosMemoria();
  const s = chequeo('v', '2026-12-10T08:00:00', med());
  s.minutosPlan = 2;
  await datos.guardarSesion(s);                       // sin versionMetricas: se recalcula
  assert.equal(await recalcularMetricas(datos), 1);
  const [g] = await datos.listarSesiones('p-M');
  assert.deepEqual(g.resumen.chequeo.puntajes, { estres: 50, energia: 50, recuperacion: 50 });
  // con latidos guardados, se vuelven a calcular
  const s2 = { ...chequeo('w', '2026-12-11T08:00:00', med()), minutosPlan: 2 };
  await datos.guardarSesion(s2);
  await datos.agregarLatidos('w', latidosReposo());
  await recalcularMetricas(datos);
  const w = (await datos.listarSesiones('p-M')).find((x) => x.id === 'w');
  assert.ok(w.resumen.chequeo.medidas.latidos > 100);
});

test('calendario de coherencia: un cuadro por día, con el color del nivel y sin chequeos', async () => {
  const { htmlCalendarioCoherencia } = await import('../js/pantalla-tendencia.js');
  const hoy = '2026-12-03T15:00:00';
  const ses = [
    { tipo: 'libre', fecha: '2026-12-03T10:00:00', resumen: { coherenciaMedia: 80 } },
    { tipo: 'libre', fecha: '2026-12-02T10:00:00', resumen: { coherenciaMedia: 20 } },
    { tipo: 'chequeo', fecha: '2026-12-01T10:00:00', resumen: { coherenciaMedia: 90 } },
  ];
  const h = htmlCalendarioCoherencia(ses, hoy);
  assert.equal((h.match(/<i /g) || []).length, 28);
  assert.equal((h.match(/n-alta/g) || []).length, 1);
  assert.equal((h.match(/n-baja/g) || []).length, 1);
  assert.equal(htmlCalendarioCoherencia([], hoy), '');
});
