import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parsearHR, crearFiltro, rmssd, coherencia, nivelCoherencia, amplitudPorCiclo, NIVELES_RETO, nivelReto, NIVEL_RETO_POR_DEFECTO } from '../js/calc.js';

const aqui = dirname(fileURLToPath(import.meta.url));
const dv = (bytes) => new DataView(new Uint8Array(bytes).buffer);

function fixtures() {
  const lista = [];
  const sint = join(aqui, 'fixtures', 'sintetica.json');
  if (existsSync(sint)) lista.push(['sintetica', sint]);
  const dirReal = join(aqui, 'fixtures', 'real');
  if (existsSync(dirReal)) {
    for (const f of readdirSync(dirReal).filter((n) => n.endsWith('.json')).sort()) {
      lista.push([`real/${f}`, join(dirReal, f)]);
    }
  }
  return lista;
}

let maxPct = 0, maxRmssd = 0;
for (const [nombre, ruta] of fixtures()) {
  test(`paridad con Python: ${nombre}`, () => {
    const fx = JSON.parse(readFileSync(ruta, 'utf8'));
    assert.ok(fx.esperado.length > 0);
    for (const e of fx.esperado) {
      const ts = [], rr = [];
      fx.tiempos.forEach((t, i) => {
        if (t <= e.fin_s && t >= e.fin_s - 120) { ts.push(t); rr.push(fx.rr[i]); }
      });
      const c = coherencia(ts, rr);
      if (e.pct === null) assert.equal(c, null, `fin ${e.fin_s}`);
      else {
        assert.ok(c, `fin ${e.fin_s}: coherencia nula`);
        const d = Math.abs(c.pct - e.pct);
        maxPct = Math.max(maxPct, d);
        assert.ok(d <= 1, `pct fin ${e.fin_s}: ${c.pct} vs ${e.pct}`);
        assert.ok(Math.abs(c.ritmoPico - e.ritmoPico) < 0.01, `ritmo fin ${e.fin_s}`);
      }
      if (e.rmssd !== null) {
        const ult = ts[ts.length - 1];
        const rec = rr.filter((_, i) => ts[i] >= ult - 60);
        assert.ok(rec.length >= 10);
        const d = Math.abs(rmssd(rec) - e.rmssd);
        maxRmssd = Math.max(maxRmssd, d);
        assert.ok(d <= 1, `rmssd fin ${e.fin_s}`);
      }
    }
  });

  test(`filtro coincide con Python: ${nombre}`, () => {
    const fx = JSON.parse(readFileSync(ruta, 'utf8'));
    const f = crearFiltro();
    fx.crudos.forEach((c, i) => assert.equal(f(c.rr), c.ok === 1, `latido ${i}`));
  });
}

test.after(() => console.log(`# diferencia máxima: pct ${maxPct.toExponential(2)}, rmssd ${maxRmssd.toExponential(2)}`));

test('parsearHR: 8 bits con R-R', () => {
  const r = parsearHR(dv([0x10, 72, 0x00, 0x04, 0x00, 0x03]));
  assert.equal(r.pulso, 72);
  assert.equal(r.rr.length, 2);
  assert.ok(Math.abs(r.rr[0] - 1000) < 1e-9);
  assert.ok(Math.abs(r.rr[1] - 768 * 1000 / 1024) < 1e-9);
});

test('parsearHR: 16 bits con energía y R-R', () => {
  const r = parsearHR(dv([0x19, 0x2c, 0x01, 0x10, 0x00, 0x00, 0x04]));
  assert.equal(r.pulso, 300);
  assert.deepEqual(r.rr, [1000]);
});

test('parsearHR: sin R-R', () => {
  assert.deepEqual(parsearHR(dv([0x00, 65])), { pulso: 65, rr: [] });
});

test('filtro: rechaza 250, 2100 y salto de 25 %', () => {
  const f = crearFiltro();
  assert.equal(f(800), true);
  assert.equal(f(250), false);
  assert.equal(f(2100), false);
  assert.equal(f(800), true);
  assert.equal(f(1000), false);   // +25 %
  assert.equal(f(1000), true);    // la referencia pasó a 1000
});

test('filtro: fuera de rango no actualiza la referencia', () => {
  const f = crearFiltro();
  f(800);
  f(250);
  assert.equal(f(850), true);     // sigue comparando contra 800
});

test('rmssd: vacío y un solo valor dan null; valor conocido', () => {
  assert.equal(rmssd([]), null);
  assert.equal(rmssd([800]), null);
  assert.ok(Math.abs(rmssd([800, 810, 800]) - 10) < 1e-9);
});

test('coherencia: null con 40 s; null o finito con hueco de 20 s', () => {
  const gen = (hasta) => {
    const ts = [], rr = [];
    let t = 0;
    while (t < hasta) { const r = 900 + 50 * Math.sin(2 * Math.PI * 0.1 * t); t += r / 1000; ts.push(t); rr.push(r); }
    return [ts, rr];
  };
  const [t40, r40] = gen(40);
  assert.equal(coherencia(t40, r40), null);
  const [t, r] = gen(90);
  const ts = [], rs = [];
  t.forEach((x, i) => { if (x < 30 || x > 50) { ts.push(x); rs.push(r[i]); } });
  const c = coherencia(ts, rs);
  assert.ok(c === null || (Number.isFinite(c.pct) && Number.isFinite(c.ritmoPico)));
});

test('nivelCoherencia', () => {
  assert.equal(nivelCoherencia(null), '');
  assert.equal(nivelCoherencia(10), 'baja');
  assert.equal(nivelCoherencia(40), 'media');
  assert.equal(nivelCoherencia(70), 'alta');
});

test('amplitudPorCiclo: media de máx−mín por ventanas completas', () => {
  const lat = [];
  // 2 ciclos de 10 s completos: rr 1000 (60) y 600 (100) -> amplitud 40
  for (let i = 0; i < 20; i++) lat.push({ t: i, rr: i % 2 ? 600 : 1000 });
  lat.push({ t: 20.5, rr: 1000 });     // ventana incompleta
  assert.ok(Math.abs(amplitudPorCiclo(lat, 10) - 40) < 1e-9);
  assert.equal(amplitudPorCiclo([{ t: 0, rr: 800 }, { t: 3, rr: 800 }], 10), null);
  assert.equal(amplitudPorCiclo([], 10), null);
});

test('niveles de reto: cuatro, con umbrales que suben y «fácil» igual al comportamiento de siempre', () => {
  assert.deepEqual(NIVELES_RETO.map((n) => n.id), ['muy-facil', 'facil', 'medio', 'dificil']);
  assert.deepEqual(NIVELES_RETO.map((n) => n.nombre), ['Muy fácil', 'Fácil', 'Medio', 'Difícil']);
  for (let i = 1; i < NIVELES_RETO.length; i++) {
    assert.ok(NIVELES_RETO[i].media > NIVELES_RETO[i - 1].media);
    assert.ok(NIVELES_RETO[i].alta > NIVELES_RETO[i - 1].alta);
  }
  for (const n of NIVELES_RETO) assert.ok(n.media < n.alta && n.alta <= 100);
  assert.equal(NIVEL_RETO_POR_DEFECTO, 'facil');
  assert.deepEqual({ ...nivelReto('facil') }, { id: 'facil', nombre: 'Fácil', media: 40, alta: 70 });
  assert.equal(nivelReto('no-existe').id, 'facil');
  assert.equal(nivelReto(undefined).id, 'facil');
});

test('nivelCoherencia con nivel de reto: el mismo porcentaje cambia de nivel al subir la dificultad', () => {
  assert.equal(nivelCoherencia(75), 'alta');                 // sin nivel: como siempre (40 y 70)
  assert.equal(nivelCoherencia(75, 'muy-facil'), 'alta');
  assert.equal(nivelCoherencia(75, 'medio'), 'media');
  assert.equal(nivelCoherencia(75, 'dificil'), 'media');
  assert.equal(nivelCoherencia(55, 'dificil'), 'baja');
  assert.equal(nivelCoherencia(35, 'muy-facil'), 'media');
  assert.equal(nivelCoherencia(35, 'facil'), 'baja');
  assert.equal(nivelCoherencia(null, 'dificil'), '');
  assert.equal(nivelCoherencia(88, 'dificil'), 'alta');      // el umbral cuenta (≥)
  assert.equal(nivelCoherencia(50, 'medio'), 'media');
});
