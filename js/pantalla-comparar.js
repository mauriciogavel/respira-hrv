// Pantalla Comparar colores.
import { compararColores } from './comparar.js';
import { $, fmtEntero, fmtNum, esc } from './util.js';

const POCOS = 'aún pocos datos para concluir';

export function crearPantallaComparar(app) {
  let fuente = 'ambas';
  let incluirAdaptativas = false;
  let datosCargados = null;

  document.querySelectorAll('#cmp-fuente .chip').forEach((b) => {
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => { fuente = b.dataset.fuente; pintar(); });
  });
  $('cmp-adaptativas').addEventListener('change', (e) => { incluirAdaptativas = e.target.checked; pintar(); });

  async function mostrar() {
    $('cmp-lista').innerHTML = '<p class="vacio">Cargando…</p>';
    try {
      const sesiones = await app.datos.listarSesiones(app.persona);
      const bloques = sesiones.filter((s) => s.tipo === 'bloques');
      const segmentos = (await Promise.all(bloques.map((s) => app.datos.segmentosDe(s.id)))).flat();
      datosCargados = { sesiones, segmentos };
    } catch (e) {
      console.error(e);
      $('cmp-lista').innerHTML = '<p class="vacio">No se pudieron leer las sesiones.</p>';
      return;
    }
    pintar();
  }

  function pintar() {
    document.querySelectorAll('#cmp-fuente .chip').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.fuente === fuente)));
    $('cmp-adaptativas').checked = incluirAdaptativas;
    if (!datosCargados) return;
    const { sesiones, segmentos } = datosCargados;
    const opciones = { incluirAdaptativas };
    const filas = compararColores(sesiones, segmentos, { ...opciones, fuente });
    if (!filas.length) {
      $('cmp-lista').innerHTML = `<p class="vacio">Aún no hay datos para comparar. Haz sesiones de «Un color» con ritmo fijo, o de «Bloques de color».</p>`;
      return;
    }
    const cuenta = (lista) => new Map(lista.map((f) => [f.hex.toLowerCase(), f.n]));
    const nSes = cuenta(compararColores(sesiones, segmentos, { ...opciones, fuente: 'entre' }));
    const nBlo = cuenta(compararColores(sesiones, segmentos, { ...opciones, fuente: 'dentro' }));
    const maxRmssd = Math.max(1, ...filas.map((f) => f.rmssd.max ?? 0)) * 1.1;

    $('cmp-lista').innerHTML = filas.map((f) => {
      const clave = f.hex.toLowerCase();
      const partes = [];
      if (fuente !== 'dentro') partes.push(plural(nSes.get(clave) || 0, 'sesión', 'sesiones'));
      if (fuente !== 'entre') partes.push(plural(nBlo.get(clave) || 0, 'bloque', 'bloques'));
      if (f.ritmos?.length) partes.push(`a ${listaRitmos(f.ritmos)} /min`);
      const pocos = f.coherencia.pocosDatos || f.rmssd.pocosDatos;
      return `<div class="tarjeta cmp-color">
        <div class="cmp-cabeza">
          <span class="cmp-nombre"><span class="punto" style="background:${esc(f.hex)}"></span>${esc(f.color)}</span>
          <span class="nota">${partes.join(' · ')}</span>
        </div>
        ${barra('Coherencia', f.coherencia, 100, f.hex, (v) => `${fmtEntero(v)} %`)}
        ${barra('Variabilidad', f.rmssd, maxRmssd, f.hex, (v) => `${fmtNum(v, 1)} ms`)}
        ${pocos ? `<p class="cmp-pocos">${POCOS}</p>` : ''}
      </div>`;
    }).join('');
  }

  function barra(rotulo, est, escala, hex, fmt) {
    const pct = (v) => Math.max(0, Math.min(100, 100 * v / escala));
    const tenue = est.pocosDatos ? ' tenue' : '';
    if (est.media === null) {
      return `<div class="cmp-barra-fila${tenue}"><span class="rotulo">${rotulo}</span><div class="cmp-pista"></div>
        <span class="cmp-texto">sin datos</span></div>`;
    }
    const rango = est.n > 1
      ? `<div class="cmp-rango" style="left:${pct(est.min)}%;width:${Math.max(0.8, pct(est.max) - pct(est.min))}%"></div>` : '';
    const texto = est.n > 1 ? `media ${fmt(est.media)} · de ${fmt(est.min)} a ${fmt(est.max)} · n ${est.n}`
      : `${fmt(est.media)} · n ${est.n}`;
    return `<div class="cmp-barra-fila${tenue}">
        <span class="rotulo">${rotulo}</span>
        <div class="cmp-pista"><div class="cmp-relleno" style="width:${pct(est.media)}%;background:${esc(hex)}"></div>${rango}</div>
        <span class="cmp-texto">${texto}</span>
      </div>`;
  }

  return { mostrar };
}

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

/** [5.5, 6] → «5,5 y 6»; con más, separados por punto y coma (la coma es decimal). */
function listaRitmos(ritmos) {
  const t = ritmos.map((r) => fmtNum(r));
  return t.length === 1 ? t[0] : `${t.slice(0, -1).join('; ')} y ${t[t.length - 1]}`;
}
