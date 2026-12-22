// Noche (solo en la APK): tarjeta en Inicio para empezar y terminar, y el resumen de la mañana.
import { $, esc, fmtEntero, fmtNum } from './util.js';
import { esNativo, banda } from './ble-nativo.js';
import { leerPaquetes, armarNoche } from './noche.js';
import { confirmar } from './pantalla-perfiles.js';

const LOTE_LATIDOS = 2000;
const hora = (ms) => new Date(ms).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
const duracionTexto = (min) => {
  const m = Math.max(0, Math.round(min));
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
};

/** Curva simple de una serie de 5 minutos (null = sin datos: la línea se corta). */
function curva(serie, campo, clase, unidad, rangoMin) {
  const pts = serie.map((v) => v[campo]);
  const validos = pts.filter((x) => Number.isFinite(x));
  if (validos.length < 2) return '';
  const min = Math.min(...validos);
  const max = Math.max(...validos);
  // un rango mínimo para que 1 ms o 1 lpm de diferencia no parezca un salto enorme
  const rango = Math.max(max - min, rangoMin);
  const piso = (min + max) / 2 - rango / 2;
  const an = 320;
  const al = 90;
  const x = (i) => (pts.length === 1 ? 0 : (i / (pts.length - 1)) * an);
  const y = (v) => 8 + (1 - (v - piso) / rango) * (al - 16);
  const tramos = [];
  let tramo = [];
  pts.forEach((v, i) => {
    if (Number.isFinite(v)) tramo.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`);
    else if (tramo.length) { tramos.push(tramo); tramo = []; }
  });
  if (tramo.length) tramos.push(tramo);
  const lineas = tramos.map((t) => (t.length === 1
    ? `<circle cx="${t[0].split(',')[0]}" cy="${t[0].split(',')[1]}" r="2" />`
    : `<polyline points="${t.join(' ')}" />`)).join('');
  return `<svg class="curva-noche ${clase}" viewBox="0 0 ${an} ${al}" preserveAspectRatio="none" role="img"
      aria-label="${esc(`${unidad}: de ${fmtEntero(min)} a ${fmtEntero(max)}`)}">${lineas}</svg>
    <div class="curva-escala"><span>${fmtEntero(min)}–${fmtEntero(max)} ${esc(unidad)}</span></div>`;
}

/** El resumen de una noche guardada (pantalla Fin). */
export function htmlNoche(s) {
  const r = s.resumen || {};
  const n = r.noche || {};
  const metrica = (rotulo, valor, unidad) =>
    `<div class="metrica"><span class="rotulo">${rotulo}</span><span class="valor-grande">${valor}</span><span class="unidad">${unidad}</span></div>`;
  let html = `<h2 class="fin-titulo">Tu noche</h2>
    <p class="fin-sub">${esc(hora(s.inicio))} → ${esc(hora(s.fin))} · ${esc(duracionTexto(s.minutos))}</p>
    <div class="resumen">
      ${metrica('Pulso medio', fmtEntero(r.pulsoMedio), 'lpm')}
      ${metrica('Pulso más bajo', fmtEntero(n.pulsoMinimo), Number.isFinite(n.pulsoMinimoT) ? `lpm · ${esc(hora(s.inicio + n.pulsoMinimoT * 1000))}` : 'lpm')}
      ${metrica('Variabilidad media', fmtNum(r.rmssd, 1), 'ms (RMSSD)')}
      ${metrica('Con datos buenos', fmtEntero((s.cobertura ?? 0) * 100), `% · ${esc(fmtNum(n.horasConDatos, 1))} h`)}
    </div>`;
  if (s.faltaronDatos) {
    html += '<p class="nota aviso-suave">Hubo ratos sin datos: la banda se movió, se secó o se desconectó. Los promedios usan solo los tramos buenos.</p>';
  }
  const serie = n.serie || [];
  const cPulso = curva(serie, 'pulso', 'pulso', 'lpm', 10);
  const cVfc = curva(serie, 'rmssd', 'vfc', 'ms', 10);
  if (cPulso || cVfc) {
    html += `<div class="tarjeta">
      ${cPulso ? `<div class="titulo-fila">Pulso, cada 5 minutos</div>${cPulso}` : ''}
      ${cVfc ? `<div class="titulo-fila">Variabilidad (RMSSD), cada 5 minutos</div>${cVfc}` : ''}
    </div>`;
  }
  html += `<p class="nota">Medido con la banda: el pulso y el tiempo entre latidos. Calculado: los promedios
    de 5 minutos. Esto no dice en qué fase del sueño estabas.</p>`;
  return html;
}

/**
 * Tarjeta «Noche» de Inicio. `conectar()`: abre la conexión con la banda como el botón Conectar.
 * `hayPerfil()`: false (y lleva a elegir uno) si no hay perfil en uso.
 */
export function crearPantallaNoche(app, { conectar, hayPerfil, mostrarResultado }) {
  let estado = null; // lo último que dijo el plugin
  let reloj = null;

  async function leerEstado() {
    try { estado = await banda('estadoNoche'); } catch (e) { console.error(e); estado = null; }
    return estado;
  }

  async function pintar() {
    const caja = $('ini-noche');
    if (!esNativo() || app.demo) { caja.hidden = true; return; }
    caja.hidden = false;
    await leerEstado();
    const nota = $('ini-noche-nota');
    const boton = $('btn-noche');
    if (estado?.grabando) {
      const min = (Date.now() - estado.inicio) / 60000;
      const de = estado.perfilId && estado.perfilId !== app.perfil?.id ? ` · de ${estado.persona}` : '';
      nota.textContent = `Grabando desde las ${hora(estado.inicio)} · ${duracionTexto(min)}${de}`;
      boton.textContent = 'Terminar';
    } else if (estado?.pendiente) {
      nota.textContent = 'Hay una noche grabada sin guardar';
      boton.textContent = 'Guardar';
    } else {
      nota.textContent = 'Graba tu pulso mientras duermes, con la pantalla apagada';
      boton.textContent = 'Grabar';
    }
    clearInterval(reloj);
    reloj = estado?.grabando ? setInterval(() => { if (!$('p-inicio').hidden) pintar(); }, 60000) : null;
  }

  /** Espera a que el servicio diga «conectada» (hasta `ms`). */
  async function esperarBanda(ms) {
    const hasta = Date.now() + ms;
    while (Date.now() < hasta) {
      const e = await banda('estado');
      if (e.conectada) return true;
      await new Promise((r) => setTimeout(r, 1000));
    }
    return false;
  }

  async function empezar() {
    if (!hayPerfil()) return;
    const ok = await confirmar({
      titulo: 'Grabar la noche',
      texto: `Se guarda en el perfil de ${app.persona}. Ponte la banda con los electrodos húmedos y deja el celular `
        + 'cargando, cerca de la cama. Puedes apagar la pantalla. En la mañana abre Samay y toca Terminar.',
      accion: 'Empezar',
    });
    if (!ok) return;
    const nota = $('ini-noche-nota');
    let e = await banda('estado');
    if (!e.activa) { await conectar(); e = await banda('estado'); }
    if (!e.activa) { nota.textContent = 'Primero conecta la banda.'; return; }
    nota.textContent = 'Esperando la banda…';
    if (!(await esperarBanda(20000))) {
      nota.textContent = 'La banda no responde. Revisa que esté puesta, con los electrodos húmedos, y vuelve a intentar.';
      return;
    }
    try {
      await banda('empezarNoche', { perfilId: app.perfil.id, persona: app.persona });
    } catch (err) {
      nota.textContent = err?.message || 'No se pudo empezar.';
      return;
    }
    await pintar();
  }

  /** Termina (si sigue grabando), guarda la noche en el perfil y solo entonces borra el archivo. */
  async function terminar() {
    const grabando = estado?.grabando;
    const ok = await confirmar({
      titulo: grabando ? 'Terminar la noche' : 'Guardar la noche',
      texto: grabando ? 'Se deja de grabar y se guarda lo de esta noche.' : 'Se guarda la noche que quedó grabada.',
      accion: grabando ? 'Terminar' : 'Guardar',
    });
    if (!ok) return;
    const nota = $('ini-noche-nota');
    nota.textContent = 'Guardando la noche…';
    try {
      if (grabando) await banda('terminarNoche');
      const crudo = await banda('leerNoche');
      const perfiles = await app.datos.listarPerfiles();
      // la noche es de quien la empezó; si ese perfil ya no existe, del que está en uso
      const dueno = perfiles.find((p) => p.id === crudo.perfilId) || app.perfil;
      if (!dueno) { nota.textContent = 'Elige un perfil para guardar la noche.'; hayPerfil(); return; }
      const paquetes = leerPaquetes(crudo.texto);
      const fin = crudo.fin || Date.now();
      if (!paquetes.length) {
        await banda('borrarNoche');
        nota.textContent = 'No llegaron latidos en la noche: no se guardó nada.';
        return;
      }
      const { sesion, latidos } = armarNoche({ perfilId: dueno.id, persona: dueno.nombre, inicio: crudo.inicio, fin, paquetes });
      await app.datos.guardarSesion(sesion);
      for (let i = 0; i < latidos.length; i += LOTE_LATIDOS) {
        await app.datos.agregarLatidos(sesion.id, latidos.slice(i, i + LOTE_LATIDOS));
      }
      await banda('borrarNoche'); // ya está en el celular: ahora sí se puede borrar el archivo
      await pintar();
      mostrarResultado({ ok: true, guardada: true, sesion, segmentos: [], datos: app.datos, demo: false });
    } catch (err) {
      console.error(err);
      nota.textContent = `No se pudo guardar la noche (el archivo sigue en el celular): ${err?.message || err}`;
    }
  }

  $('btn-noche').addEventListener('click', () => {
    if (estado?.grabando || estado?.pendiente) terminar(); else empezar();
  });

  return { pintar };
}
