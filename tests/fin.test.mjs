import test from 'node:test';
import assert from 'node:assert/strict';
import { MEDIDAS } from '../js/medidas-info.js';
import { htmlMasMedidas, htmlRecuperacion, htmlInterocepcion, textoDistracciones, textoSugerencia, tituloFin, avisoFin, textoRespuesta,
  cambioPulso, tituloGrupo } from '../js/fin-medidas.js';

test('MEDIDAS: 11 ids y explicaciones cortas', () => {
  const ids = ['coherencia', 'rmssd', 'reservaVagal', 'tiempoCoherencia', 'amplitud', 'desfase', 'frenado', 'entropia', 'dfaA1', 'distraccionesMin', 'respuesta'];
  assert.deepEqual(MEDIDAS.map((m) => m.id), ids);
  for (const m of MEDIDAS) assert.ok(m.explica.length <= 180, m.id);
});

test('Fin: sin línea base ni reserva vagal → frase de ayuda', () => {
  const s = { tipo: 'color', resumen: { medidas: { coherencia: 60, rmssd: 30, reservaVagal: null }, reservaVagal: null } };
  const h = htmlMasMedidas({ sesion: s, hayLineaBase: false });
  assert.match(h, /Haz una línea base antes para ver cuánto sube tu variabilidad sobre ella\./);
  assert.doesNotMatch(h, /reserva vagal/);
  assert.match(h, /<details class="mas-medidas">/);
  assert.doesNotMatch(h, /Sobre tu línea base/);
});

test('Fin: reserva vagal y desfase como tarjetas', () => {
  const s = { tipo: 'color', resumen: { reservaVagal: 12.4, medidas: { coherencia: 60, rmssd: 30, desfase: { grados: -20 } } } };
  const h = htmlMasMedidas({ sesion: s, hayLineaBase: true });
  assert.match(h, /Sobre tu línea base/);
  assert.match(h, /\+12/);
  assert.match(h, /−|-20/);
});

test('Fin: distracciones con N y M', () => {
  assert.equal(textoDistracciones({ marcas: 3, coincidencias: 2 }), 'Marcaste 3 distracciones; 2 coincidieron con una caída de coherencia.');
  assert.equal(textoDistracciones({ marcas: 0 }), 'No marcaste distracciones.');
});

test('Fin: sugerencia de resonancia redondea a 0,25', () => {
  assert.match(textoSugerencia(15, 5.6), /15° adelantado.*5,5 \/min/);
  assert.match(textoSugerencia(-8, 6.1), /8° atrasado.*6 \/min/);
  assert.equal(textoSugerencia(null, 6), '');
});

test('Fin: recuperación con vuelta null', () => {
  const s = { id: 'a', persona: 'M', tipo: 'recuperacion', reto: 'calculo', resumen: { recuperacion: { base: 70, reactividad: 8, reflejo: null, medioCamino: 20, vuelta: null, rebote: 5 } } };
  const h = htmlRecuperacion(s, []);
  assert.match(h, /no volvió/);
  assert.doesNotMatch(h, /<table/);
});

test('Fin: recuperación lista las últimas 5 del mismo reto, sin parciales ni la actual', () => {
  const mk = (id, reto, parcial) => ({ id, persona: 'M', tipo: 'recuperacion', reto, parcial, fecha: `2026-11-${10 + Number(id.slice(1))}T08:00:00`, resumen: { recuperacion: { medioCamino: 10, vuelta: 30, rebote: 4 } } });
  const s = mk('x9', 'calculo', false);
  const previas = [s, mk('x1', 'calculo'), mk('x2', 'frio'), mk('x3', 'calculo', true), mk('x4', 'calculo')];
  const h = htmlRecuperacion(s, previas);
  assert.equal((h.match(/<tr><td>/g) || []).length, 2);
});

test('Fin: interocepción sin pulso y con la nota del método', () => {
  const s = { id: 'a', persona: 'M', tipo: 'interocepcion', tandas: [{ dur: 30, valida: true, contado: 28, real: 32, precision: 0.875 }],
    resumen: { interocepcion: { precision: 87.5, confianza: 6, n: 1 } } };
  const h = htmlInterocepcion(s, []);
  assert.match(h, /88 %/);
  assert.match(h, /se puede acertar calculando en vez de sentir/);
});

test('Fin: título y aviso según cómo terminó', () => {
  assert.equal(tituloFin({ parcial: true }), 'Sesión terminada antes de tiempo');
  assert.equal(tituloFin({ parcial: true, faltaronDatos: true }), 'Sesión terminada con datos incompletos');
  assert.equal(tituloFin({ parcial: false }), 'Sesión terminada');
  assert.doesNotMatch(avisoFin({ parcial: true, tipo: 'color' }, true), /incompleta/);
  assert.doesNotMatch(avisoFin({ parcial: true, faltaronDatos: true }, true), /incompleta/);
  assert.match(avisoFin({ parcial: true }, false), /incompleta/);
});

test('Fin: bloques sin medidas → grupo por color con sus tarjetas', () => {
  const seg = (nombre, f) => ({ color: { nombre, hex: '#123456' }, metricas: { coherencia: 60, frenado: f } });
  const s = { tipo: 'bloques', resumen: { medidas: null } };
  const h = htmlMasMedidas({ sesion: s, segmentos: [seg('Rojo', 55), seg('Azul', 40)], hayLineaBase: true });
  assert.match(h, /Rojo/);
  assert.match(h, /Azul/);
  assert.equal((h.match(/Fuerza de frenado/g) || []).length, 3); // 2 tarjetas + 1 en la ayuda
});

test('Fin: «Haz una línea base» solo en color y bloques', () => {
  const r = { medidas: { coherencia: 50 } };
  assert.doesNotMatch(htmlMasMedidas({ sesion: { tipo: 'linea-base', resumen: r } }), /Haz una línea base/);
  assert.doesNotMatch(htmlMasMedidas({ sesion: { tipo: 'calibracion', resumen: r } }), /Haz una línea base/);
  assert.match(htmlMasMedidas({ sesion: { tipo: 'color', resumen: r } }), /Haz una línea base/);
});

test('Fin: texto de respuesta sin signos raros ni -0', () => {
  assert.equal(textoRespuesta({ tipo: 'frena', frena: -7.1, acelera: -0 }), 'frena 7,1 lpm');
  assert.equal(textoRespuesta({ tipo: 'acelera', frena: -0.2, acelera: 2.6 }), 'acelera 2,6 lpm');
  assert.equal(textoRespuesta({ tipo: 'sin cambio', frena: -0.3, acelera: 0.4 }), 'sin cambio');
  assert.doesNotMatch(textoRespuesta({ tipo: 'frena', frena: -0.01 }), /-/);
});

test('Fin: reflejo según el reto', () => {
  const mk = (reto) => ({ id: 'a', persona: 'M', tipo: 'recuperacion', reto, resumen: { recuperacion: { reactividad: 5, reflejo: 4, tReflejo: 10, vuelta: 20 } } });
  assert.match(htmlRecuperacion(mk('frio'), []), /Con el frío en la cara, tu pulso bajó/);
  assert.match(htmlRecuperacion(mk('inmersion'), []), /Al entrar al agua, tu pulso bajó/);
  assert.match(htmlRecuperacion(mk('calculo'), []), /Durante el cálculo mental/);
});

// --- revisión final ---------------------------------------------------------------

test('Fin: en calibración cada grupo se titula con su ritmo, no «Blanco»', () => {
  const blanco = { nombre: 'Blanco', hex: '#ffffff' };
  const seg = (ritmo) => ({ ritmo, color: blanco, etiqueta: `${String(ritmo).replace('.', ',')} /min`, metricas: { coherencia: 60 } });
  const h = htmlMasMedidas({ sesion: { tipo: 'calibracion', resumen: { medidas: null } }, segmentos: [seg(6.5), seg(6)] });
  assert.match(h, /6,5 \/min/);
  assert.match(h, /6 \/min/);
  assert.doesNotMatch(h, /Blanco/);
  assert.equal(tituloGrupo('calibracion', { ritmo: 5.5, color: blanco }), '5,5 /min');
  assert.equal(tituloGrupo('calibracion', { ritmo: null, color: blanco, etiqueta: 'Libre' }), 'Libre');
  assert.equal(tituloGrupo('bloques', { ritmo: 6, color: { nombre: 'Rojo' } }), 'Rojo');
});

test('cambioPulso: el verbo sigue el signo', () => {
  assert.equal(cambioPulso(12, 'sube'), 'subió 12 lpm');
  assert.equal(cambioPulso(-3, 'sube'), 'bajó 3 lpm');
  assert.equal(cambioPulso(4.5, 'baja'), 'bajó 4,5 lpm');
  assert.equal(cambioPulso(-3, 'baja'), 'subió 3 lpm');
  assert.equal(cambioPulso(null, 'baja'), '');
  assert.equal(cambioPulso(NaN, 'sube'), '');
});

test('Fin: reflejo o reactividad negativos se dicen con el verbo contrario', () => {
  const mk = (reto, rec) => ({ id: 'a', persona: 'M', tipo: 'recuperacion', reto, resumen: { recuperacion: rec } });
  const h = htmlRecuperacion(mk('frio', { reflejo: -3, tReflejo: 10 }), []);
  assert.match(h, /tu pulso subió 3 lpm en 10 s/);
  assert.doesNotMatch(h, /-3/);
  const c = htmlRecuperacion(mk('calculo', { reactividad: -2.5 }), []);
  assert.match(c, /tu pulso bajó 2,5 lpm/);
  assert.doesNotMatch(c, /-2/);
});

test('Fin: «Sobre tu línea base» usa la del segmento (como Comparar) y, sin ella, la de la sesión', () => {
  const uno = { tipo: 'color', ritmo: 6, resumen: { reservaVagal: 30, medidas: { coherencia: 60, reservaVagal: 12 } } };
  const h = htmlMasMedidas({ sesion: uno, hayLineaBase: true });
  assert.match(h, /\+12/);
  assert.doesNotMatch(h, /\+30/);
  // bloques (varios segmentos): no hay medidas únicas, se muestra la de la sesión
  const varios = { tipo: 'bloques', resumen: { reservaVagal: 30, medidas: null } };
  const h2 = htmlMasMedidas({ sesion: varios, segmentos: [], hayLineaBase: true });
  assert.match(h2, /Sobre tu línea base/);
  assert.match(h2, /\+30/);
});

test('Fin: tiempo hasta la coherencia «no llegó» en sesiones y segmentos guiados', () => {
  const guiada = { tipo: 'color', ritmo: 6, resumen: { medidas: { coherencia: 40, tiempoCoherencia: null } } };
  const h = htmlMasMedidas({ sesion: guiada, hayLineaBase: true });
  assert.match(h, /Tiempo hasta la coherencia<\/span><span class="valor-medio">no llegó<\/span>/);
  const libre = { tipo: 'linea-base', ritmo: null, resumen: { medidas: { coherencia: 40, tiempoCoherencia: null } } };
  assert.doesNotMatch(htmlMasMedidas({ sesion: libre }), /no llegó/);
  const seg = { ritmo: 6, color: { nombre: 'Rojo', hex: '#f00' }, metricas: { coherencia: 50, tiempoCoherencia: null } };
  const b = htmlMasMedidas({ sesion: { tipo: 'bloques', resumen: { medidas: null } }, segmentos: [seg], hayLineaBase: true });
  assert.match(b, /no llegó/);
  assert.match(b, /<strong>Tiempo hasta la coherencia:<\/strong>/);   // y su explicación
});

test('Fin: la sugerencia de resonancia dice que es aproximada', () => {
  assert.match(textoSugerencia(15, 5.6), /cerca de 5,5 \/min \(aproximado\)\./);
});
