// Arranque, rutas por hash, pantallas Inicio y Ajustes, y aviso del primer uso.
import { abrirDatos } from './datos.js';
import { conectarBanda } from './ble.js';
import { iniciarDemo } from './demo.js';
import { ESPECTRO } from './colores.js';
import { NIVELES_RETO, NIVEL_RETO_POR_DEFECTO, nivelReto } from './calc.js';
import { crearSesion, columnasSegmentos, filaSegmento, columnasLatidos, filasLatidosSesion, reconciliarAbandonadas,
  recalcularMetricas } from './sesion.js';
import { columnasHistorial, filaHistorial, aCSV, resumenSesion } from './resumen.js';
import { crearDatosMemoria, datosDeSesion } from './datos-memoria.js';
import { crearPantallaSesion } from './pantalla-sesion.js';
import { crearPantallaComparar } from './pantalla-comparar.js';
import { crearPantallaTendencia, htmlPuntajes } from './pantalla-tendencia.js';
import { chequeosPorDia, diaDe, DURACION_CHEQUEO_S } from './chequeo.js';
import { prepararAudio } from './sonido.js';
import { $, fmtNum, fmtFecha, esc, FRIO_COMO } from './util.js';
import { crearSesionVas, filasPasadas, columnasPasadas } from './vas.js';
import { crearPantallaVas } from './pantalla-vas.js';
import { crearPantallaPerfiles, inicial } from './pantalla-perfiles.js';
import { crearPantallaNoche } from './pantalla-noche.js';
import { esNativo, banda } from './ble-nativo.js';
import {
  PROGRAMAS, MINUTOS_PROGRAMA, SOLFEGGIO, ESTIMULOS_POR_DEFECTO, normalizarEstimulos,
  estimulosDeSesion, bandaHz,
} from './programas.js';

export const AVISO = 'Esta app es una herramienta de bienestar y relajación. No diagnostica ni trata enfermedades. '
  + 'Si tienes una condición del corazón, consulta a tu médico antes de usarla.';

// Advertencias antes de una recuperación: siempre la de «Todos» y, además, la del reto.
export const ADVERTENCIA_TODOS = 'No lo hagas si te sientes mal. Detente si sientes mareo, dolor en el pecho o falta de aire.';
export const ADVERTENCIAS_RETO = {
  calculo: [],
  frio: [
    'Puede bajar mucho el pulso. Evítalo si te desmayas con facilidad o tienes alteraciones del ritmo cardíaco.',
    'Ten a mano una toalla mojada en agua con hielo.',
    FRIO_COMO,
  ],
  inmersion: [
    'Nunca lo hagas solo. No lo hagas si tienes una enfermedad del corazón, presión alta no controlada, embarazo o marcapasos. '
    + 'Entra despacio y controla la respiración. Sal si sientes mareo, dolor en el pecho o entumecimiento fuerte. '
    + 'La app no vigila tu seguridad. Que se pierda la señal en el agua es normal.',
  ],
};
const MINUTOS_LIBRE = [5, 10, 20, 30];
const TIPOS = ['linea-base', 'calibracion', 'libre', 'color', 'bloques', 'programa', 'interocepcion', 'recuperacion', 'vas'];
const RETOS = ['calculo', 'frio', 'inmersion'];

const RUTAS = ['inicio', 'sesion', 'vas', 'fin', 'tendencia', 'comparar', 'ajustes', 'perfiles', 'perfil'];
// Perfil de mentira para probar la demostración sin haber creado uno: nada suyo se guarda.
const PERFIL_DEMO = { id: 'demo', nombre: 'Demostración' };
// Si la app estuvo cerrada más que esto y hay varios perfiles, al abrirla pregunta quién la va a usar.
const PREGUNTAR_QUIEN_TRAS_MS = 2 * 3600e3;

const app = {
  datos: null,
  perfil: null, // {id, nombre, …}: de quién son las sesiones que se miden ahora
  get persona() { return this.perfil?.nombre ?? ''; },
  demoDireccion: false,
  demoAjuste: false,
  get demo() { return this.demoDireccion || this.demoAjuste; },
  banda: null,
  bandaConectada: false,
  estadoBanda: 'Sin conectar',
  datosDemo: null, // almacén en memoria: lo de la demostración nunca toca el del celular
  pulsoVivo: null,
  motor: null,
  motorDemo: false,
  demoActivo: null,
  resultado: null,
  miRitmo: { actual: null, anterior: null },
  rutaMotor: 'sesion',   // 'vas' mientras corre una Prueba VAS
  vasLuz: true,
  vasVolumen: 0.5,
};

const eleccion = {
  tipo: 'color',
  minutos: 10,
  color: ESPECTRO[0],
  adaptativo: false,
  minutosLibre: 10,       // respiración libre
  nivelReto: NIVEL_RETO_POR_DEFECTO, // dificultad de los umbrales de coherencia
  colores: [],
  fondo: null,            // interocepción: color de fondo (null = oscuro)
  reto: 'calculo',        // recuperación
  guiada: false,
  colorGuia: ESPECTRO[0], // recuperación guiada
  programa: 'calma',
  minutosPrograma: 20,
  estimulos: { ...ESTIMULOS_POR_DEFECTO }, // luz y sonido
  vasLuz: true,
  vasVolumen: 50,
};

const AVISO_LUZ_VAS = 'Si eliges una frecuencia, la luz pulsa entre 3 y 30 veces por segundo. Eso puede provocar convulsiones '
  + 'en personas con epilepsia fotosensible. No la uses con ellas, pide que mantengan los ojos cerrados y no apuntes la luz a la cara.';

const NOTA_PROGRAMA = {
  calma: 'La frecuencia binaural va de 12 a 7 Hz y vuelve a 10.',
  sueno: 'La frecuencia binaural baja de 10 a 3 Hz. Al final, la luz y el sonido se apagan solos. No lo uses manejando.',
};
const HZ_PROGRAMA = 'En los programas, la frecuencia la marca el programa (Calma: de 12 a 7 Hz; Sueño: de 10 a 3 Hz).';
const SENTIDO_BANDA = { delta: 'sueño profundo', theta: 'relajación profunda', alfa: 'relajación tranquila', SMR: 'calma atenta', beta: 'alerta' };
const fmtHz = (hz) => `${fmtNum(hz, 1)} Hz · ${bandaHz(hz)}, ${SENTIDO_BANDA[bandaHz(hz)]}`;

// ---------------------------------------------------------------- utilidades locales

function guardarLocal(clave, valor) {
  try { localStorage.setItem(clave, JSON.stringify(valor)); } catch { /* sin almacenamiento local */ }
}
function leerLocal(clave) {
  try { const v = localStorage.getItem(clave); return v ? JSON.parse(v) : null; } catch { return null; }
}

function descargar(nombre, texto, tipo) {
  const blob = new Blob([texto], { type: tipo });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const hoy = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

// ---------------------------------------------------------------- paleta

function colorDeHex(hex) {
  const h = hex.toLowerCase();
  return ESPECTRO.find((c) => c.hex.toLowerCase() === h) || { nombre: `Otro ${h.toUpperCase()}`, hex: h };
}

/** Selector de color: 13 muestras + «Otro color». `multiple`: de 2 a 4, en orden de elección. */
function crearPaleta(contenedor, { multiple = false, max = 4, alCambiar }) {
  let elegidos = [];
  let otro = null; // color libre actual

  function botonMuestra(color, etiqueta, esOtro = false) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'muestra' + (esOtro ? ' otro' : '');
    b.setAttribute('role', multiple ? 'checkbox' : 'radio');
    b.innerHTML = `<span class="disco"></span><span class="nombre"></span>`;
    b.querySelector('.nombre').textContent = etiqueta;
    if (color) b.querySelector('.disco').style.background = color.hex;
    return b;
  }

  function pintar() {
    contenedor.innerHTML = '';
    // las 13 de la paleta y, si ya se escogió, el color libre como una muestra más
    for (const c of otro ? [...ESPECTRO, otro] : ESPECTRO) {
      const b = botonMuestra(c, c.nombre);
      marcar(b, c);
      b.addEventListener('click', () => alternar(c));
      contenedor.appendChild(b);
    }
    // «Otro color» siempre abre el selector libre
    const entrada = document.createElement('input');
    entrada.type = 'color';
    entrada.tabIndex = -1;
    entrada.value = otro ? otro.hex : '#ffffff';
    entrada.setAttribute('aria-hidden', 'true');
    entrada.addEventListener('change', () => {
      const c = colorDeHex(entrada.value);
      if (!ESPECTRO.includes(c)) {
        if (otro) elegidos = elegidos.filter((x) => x.hex !== otro.hex);
        otro = c;
      }
      alternar(c, true);
    });
    const b = botonMuestra(null, 'Otro color', true);
    b.removeAttribute('role');
    b.querySelector('.disco').textContent = '+';
    b.addEventListener('click', () => entrada.click());
    contenedor.appendChild(b);
    contenedor.appendChild(entrada);
  }

  function marcar(b, c) {
    const i = elegidos.findIndex((x) => x.hex === c.hex);
    b.setAttribute('aria-checked', String(i >= 0));
    if (multiple && i >= 0) {
      const o = document.createElement('span');
      o.className = 'orden';
      o.textContent = String(i + 1);
      b.appendChild(o);
    }
  }

  function alternar(c, soloPoner = false) {
    const ya = elegidos.some((x) => x.hex === c.hex);
    if (!multiple) elegidos = [c];
    else if (ya && !soloPoner) elegidos = elegidos.filter((x) => x.hex !== c.hex);
    else if (!ya && elegidos.length < max) elegidos = [...elegidos, c];
    pintar();
    alCambiar?.(multiple ? elegidos.slice() : elegidos[0]);
  }

  return {
    poner(lista) {
      elegidos = (Array.isArray(lista) ? lista : [lista]).filter(Boolean).map((c) => colorDeHex(c.hex));
      const libre = elegidos.find((c) => !ESPECTRO.includes(c));
      if (libre) otro = libre;
      pintar();
    },
  };
}

// ---------------------------------------------------------------- Inicio

let paletaColor;
let paletaBloques;
let paletaFondo;
let paletaGuia;

function pintarEleccion() {
  document.querySelectorAll('.tipo').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.tipo === eleccion.tipo
    && (!b.dataset.programa || b.dataset.programa === eleccion.programa))));
  $('op-libre').hidden = eleccion.tipo !== 'libre';
  $('op-color').hidden = eleccion.tipo !== 'color';
  $('op-bloques').hidden = eleccion.tipo !== 'bloques';
  $('op-interocepcion').hidden = eleccion.tipo !== 'interocepcion';
  $('op-recuperacion').hidden = eleccion.tipo !== 'recuperacion';
  $('op-vas').hidden = eleccion.tipo !== 'vas';
  $('op-vas-luz').checked = eleccion.vasLuz;
  $('op-vas-volumen').value = String(eleccion.vasVolumen);
  $('op-vas-volumen-valor').textContent = `${eleccion.vasVolumen} %`;
  pintarProgramaYEstimulos();
  $('chip-fondo-oscuro').setAttribute('aria-checked', String(!eleccion.fondo));
  document.querySelectorAll('#op-retos .chip').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.reto === eleccion.reto)));
  $('op-guiada').checked = eleccion.guiada;
  $('op-guia-color').hidden = !eleccion.guiada;
  document.querySelectorAll('#op-minutos .chip').forEach((b) => b.setAttribute('aria-checked', String(Number(b.dataset.min) === eleccion.minutos)));
  document.querySelectorAll('#op-minutos-libre .chip').forEach((b) => b.setAttribute('aria-checked', String(Number(b.dataset.min) === eleccion.minutosLibre)));
  document.querySelectorAll('#op-niveles .chip').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.nivel === eleccion.nivelReto)));
  const nv = nivelReto(eleccion.nivelReto);
  $('aj-sub-nivel').textContent = `${nv.nombre} · media desde ${nv.media} %, alta desde ${nv.alta} %`;
  $('op-nivel-valor').textContent = `· coherencia media desde ${nv.media} %, alta desde ${nv.alta} %`;
  $('op-nivel-nota').textContent = 'Cuanto más difícil, más regular debe ser tu ritmo para llegar a coherencia media y alta. Sube de nivel cuando casi todo el tiempo estés en alta.';
  $('op-adaptativo').checked = eleccion.adaptativo;
  const n = eleccion.colores.length;
  $('op-bloques-cuenta').textContent = `· llevas ${n} de 2 a 4`;
  $('ini-aviso').hidden = true;
  const { adaptativo, ...recordar } = eleccion; // el ritmo adaptativo empieza apagado siempre
  guardarLocal('eleccion', recordar);
}

function pintarProgramaYEstimulos() {
  const marcar = (sel, attr, valor) => document.querySelectorAll(sel)
    .forEach((b) => b.setAttribute('aria-checked', String(b.dataset[attr] === String(valor))));
  // programa
  $('op-programa').hidden = eleccion.tipo !== 'programa';
  marcar('#op-programas .chip', 'programa', eleccion.programa);
  marcar('#op-minutos-programa .chip', 'min', eleccion.minutosPrograma);
  marcar('#op-tonos .chip', 'tonos', eleccion.estimulos.tonosCoh);
  const P = PROGRAMAS[eleccion.programa];
  const total = P.pasos.reduce((a, x) => a + x.min, 0);
  const barra = $('op-programa-colores');
  barra.innerHTML = '';
  for (const x of P.pasos) {
    const sp = document.createElement('span');
    sp.style.flex = String(x.min);
    sp.style.background = x.color.hex;
    sp.title = x.color.nombre;
    barra.appendChild(sp);
  }
  $('op-programa-nota').textContent = `${P.pasos.map((x) => `${x.color.nombre} (${Math.round(100 * x.min / total)} %)`).join(' → ')}. `
    + NOTA_PROGRAMA[eleccion.programa];
  // luz y sonido
  const est = eleccion.estimulos;
  marcar('#op-pantalla .chip', 'pantalla', est.pantalla);
  $('op-pantalla-nota').textContent = est.pantalla === 'normal' ? ''
    : `${est.pantalla === 'completa' ? 'Toda la pantalla se enciende al inhalar y se oscurece al exhalar; en un cuarto oscuro ilumina el cuarto. ' : ''}`
      + 'Sin cifras: toca la pantalla para ver «Terminar». La luz cambia despacio, al ritmo de la respiración: no parpadea.'
      + (eleccion.tipo === 'recuperacion' ? ' En la recuperación se usa solo en la vuelta a la calma; el reto se ve normal.' : '');
  $('op-vibracion').checked = est.vibracion;
  $('op-sonido').checked = est.sonido;
  $('op-binaural').checked = est.binaural;
  $('op-binaural-detalle').hidden = !est.binaural;
  $('op-volumen-caja').hidden = !est.binaural && !est.sonido && est.tonosCoh === 'no';
  marcar('#op-base .chip', 'base', est.base);
  $('op-hz-caja').hidden = eleccion.tipo === 'programa';
  $('op-hz-programa').hidden = eleccion.tipo !== 'programa';
  $('op-hz-programa').textContent = HZ_PROGRAMA;
  $('aj-sub-sonido').textContent = `Tonos: ${{ no: 'no', cada5: 'cada 5 s', cambio: 'al cambiar' }[est.tonosCoh]}${est.sonido ? ' · campana' : ''}${est.vibracion ? ' · vibración' : ''}${est.binaural ? ' · binaurales' : ''}`;
  $('op-hz').value = String(est.hz);
  $('op-hz-valor').textContent = fmtHz(est.hz);
  $('op-volumen').value = String(est.volumen);
  $('op-volumen-valor').textContent = `${est.volumen} %`;
}

function pintarBanda() {
  const demo = app.demo;
  $('etiqueta-demo').hidden = !demo;
  $('ini-banda-punto').classList.toggle('conectada', !!(demo || app.banda));
  const btn = $('btn-conectar');
  if (demo) {
    $('ini-banda').textContent = 'Modo demostración';
    $('ini-pulso').textContent = 'Latidos simulados, sin banda.';
    btn.hidden = true;
  } else {
    btn.hidden = false;
    $('ini-banda').textContent = app.estadoBanda;
    $('ini-pulso').textContent = app.banda && app.pulsoVivo ? `Pulso ahora: ${app.pulsoVivo} lpm` : '';
    btn.textContent = app.banda ? 'Desconectar' : 'Conectar';
    btn.disabled = app.estadoBanda === 'Conectando…';
  }
  pantallaSesion?.actualizarBanda();
}

async function cargarMiRitmo() {
  try { app.miRitmo = await app.datos.miRitmo(app.perfil?.id); } catch { app.miRitmo = { actual: null, anterior: null }; }
  const a = app.miRitmo.actual;
  if (a) {
    $('ini-ritmo').textContent = `${fmtNum(a.ritmo)} /min`;
    $('ini-ritmo-nota').textContent = `Calibrado el ${fmtFecha(a.fecha)}.`;
  } else {
    $('ini-ritmo').textContent = '6 /min · aún sin calibrar';
    $('ini-ritmo-nota').textContent = 'Haz una calibración para encontrar tu ritmo.';
  }
}

const ritmoSesion = () => app.miRitmo.actual?.ritmo ?? 6;

/** Almacén que se muestra: el de la demostración (en memoria) o el del celular. */
function datosVista() {
  if (!app.demo) return app.datos;
  if (!app.datosDemo) app.datosDemo = crearDatosMemoria();
  return app.datosDemo;
}

async function pintarChequeoHoy() {
  let sesiones = [];
  try { sesiones = (await datosVista().listarSesiones(app.perfil?.id)) || []; } catch { /* sin historial */ }
  const hoyDia = diaDe(new Date().toISOString());
  const dias = chequeosPorDia(sesiones);
  const deHoy = dias.find((s) => diaDe(s.fecha) === hoyDia && s.resumen.chequeo.puntajes);
  const nota = $('ini-chequeo-nota');
  $('ini-ver-tendencia').hidden = !dias.length;
  if (deHoy) {
    nota.textContent = 'Ya lo hiciste hoy';
    $('btn-chequeo').textContent = 'Repetir';
    $('ini-puntajes').innerHTML = htmlPuntajes(deHoy.resumen.chequeo.puntajes, { compacto: true });
  } else {
    nota.textContent = 'Aún no lo hiciste hoy · sentado y quieto';
    $('btn-chequeo').textContent = 'Medir';
    $('ini-puntajes').innerHTML = htmlPuntajes({ estres: null, energia: null, recuperacion: null }, { compacto: true });
  }
}

function pintarPerfil() {
  $('ini-persona').textContent = app.persona;
  $('ini-inicial').textContent = inicial(app.persona);
  const g = $('ini-guarda-en');
  if (app.demo) g.textContent = 'Demostración: nada se guarda.';
  else g.innerHTML = `Se guarda en el perfil de <strong>${esc(app.persona)}</strong>`;
}

async function pintarInicio() {
  pintarPerfil();
  pintarBanda();
  pintarEleccion();
  await Promise.all([cargarMiRitmo(), pintarChequeoHoy(), pantallaNoche?.pintar()]);
}

function mensajeErrorBanda(e) {
  if (e?.name === 'NotFoundError') return 'No se eligió ninguna banda.';
  if (esNativo() && e?.message) return e.message; // en la APK los mensajes ya vienen en español
  if (e?.message && /^Este navegador/.test(e.message)) return e.message;
  return 'No se pudo conectar con la banda.';
}

async function conectar() {
  const ayuda = $('ini-banda-ayuda');
  ayuda.hidden = true;
  if (app.banda) {
    const b = app.banda;
    app.banda = null;
    app.bandaConectada = false;
    app.pulsoVivo = null;
    app.estadoBanda = 'Sin conectar';
    pintarBanda();
    try { await b.desconectar(); } catch { /* ignorar */ }
    return;
  }
  app.estadoBanda = 'Conectando…';
  pintarBanda();
  try {
    app.banda = await conectarBanda({
      onLatidos: (pulso, rr) => {
        app.pulsoVivo = pulso;
        if (app.motor && !app.motorDemo) app.motor.recibir(pulso, rr);
        if (!$('p-inicio').hidden) $('ini-pulso').textContent = `Pulso ahora: ${pulso} lpm`;
      },
      onEstado: (texto) => {
        app.estadoBanda = texto;
        app.bandaConectada = /^Conectado/.test(texto);
        if (/^No pude reconectar/.test(texto) && app.banda) {
          const b = app.banda;
          app.banda = null;
          b.desconectar().catch(() => {});
        }
        pintarBanda();
      },
    });
  } catch (e) {
    app.banda = null;
    app.bandaConectada = false;
    app.estadoBanda = mensajeErrorBanda(e);
    if (e?.name !== 'NotFoundError' && !/^Este navegador/.test(e?.message || '')) {
      ayuda.textContent = esNativo()
        ? 'Revisa que la banda esté puesta con los electrodos húmedos y que el Bluetooth esté activo.'
        : 'Revisa que la banda esté puesta con los electrodos húmedos y que el Bluetooth esté activo. '
        + 'En Android 12 o más nuevo, Chrome necesita el permiso de «Dispositivos cercanos»; en versiones anteriores, la ubicación debe estar activada.';
      ayuda.hidden = false;
    }
  }
  pintarBanda();
}

function avisoInicio(texto) {
  const p = $('ini-aviso');
  p.textContent = texto;
  p.hidden = false;
}

/** Velo con las advertencias del reto; `alAceptar` se llama solo con «Entiendo, empezar». */
function pedirAdvertencia(reto, alAceptar) {
  const velo = $('aviso-reto');
  $('aviso-reto-titulo').textContent = 'Antes de empezar';
  const cont = $('aviso-reto-texto');
  cont.innerHTML = '';
  for (const texto of [ADVERTENCIA_TODOS, ...(ADVERTENCIAS_RETO[reto] || [])]) {
    const p = document.createElement('p');
    p.className = 'aviso-texto';
    p.textContent = texto;
    cont.appendChild(p);
  }
  const cerrar = () => { velo.hidden = true; };
  $('btn-reto-volver').onclick = cerrar;
  $('btn-reto-ok').onclick = () => { cerrar(); alAceptar(); };
  velo.hidden = false;
  $('btn-reto-ok').focus();
}

/** Sin perfil no se mide nada: así ninguna sesión queda sin dueño ni en el perfil de otro. */
function hayPerfil() {
  if (app.perfil) return true;
  location.hash = '#perfiles';
  return false;
}

function empezar() {
  if (app.motor) { location.hash = `#${app.rutaMotor}`; return; }
  if (!hayPerfil()) return;
  if (!app.demo && !app.banda) {
    avisoInicio('Primero conecta la banda. Para probar sin banda, activa el modo demostración en Ajustes.');
    return;
  }
  if (eleccion.tipo === 'bloques' && (eleccion.colores.length < 2 || eleccion.colores.length > 4)) {
    avisoInicio('Escoge de 2 a 4 colores.');
    return;
  }
  prepararAudio(); // dentro del toque: así los pitidos suenan después
  if (eleccion.tipo === 'recuperacion') pedirAdvertencia(eleccion.reto, () => lanzarSesion());
  else if (eleccion.tipo === 'vas') {
    if (eleccion.vasLuz) pedirAvisos('Antes de empezar', [AVISO_LUZ_VAS], lanzarVas);
    else lanzarVas();
  } else lanzarSesion();
}

/** Chequeo diario: no cambia la sesión elegida abajo. */
function empezarChequeo() {
  if (app.motor) { location.hash = `#${app.rutaMotor}`; return; }
  if (!hayPerfil()) return;
  if (!app.demo && !app.banda) {
    avisoInicio('Primero conecta la banda. Para probar sin banda, activa el modo demostración en Ajustes.');
    $('ini-aviso').scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    return;
  }
  lanzarSesion('chequeo');
}

/** Prueba VAS: su propio motor y su propia pantalla. */
function lanzarVas() {
  if (app.motor) { location.hash = `#${app.rutaMotor}`; return; }
  if (app.demo && !app.datosDemo) app.datosDemo = crearDatosMemoria();
  const datos = datosDeSesion(app.demo, app.datos, app.datosDemo);
  const motor = crearSesionVas({ perfilId: app.perfil.id, persona: app.persona, datos, luz: eleccion.vasLuz });
  app.motor = motor;
  app.motorDemo = app.demo;
  app.rutaMotor = 'vas';
  app.vasLuz = eleccion.vasLuz;
  app.vasVolumen = eleccion.vasVolumen / 100;
  app.resultado = null;
  motor.iniciar();
  if (!app.motorDemo) app.banda?.modoSesion(true);
  if (app.motorDemo) {
    app.demoActivo = iniciarDemo({
      onLatidos: (pulso, rr) => motor.recibir(pulso, rr),
      faseActual: () => motor.guia()?.apertura ?? null,
      estadoActual: () => motor.estadoDemo(),
    });
  }
  motor.fin
    .then((r) => { app.resultado = { ok: true, ...r, datos, demo: app.motorDemo }; },
      (e) => { console.error(e); app.resultado = { ok: false, error: e, sesion: motor.sesion, datos, demo: app.motorDemo }; })
    .finally(() => {
      app.banda?.modoSesion(false);
      app.demoActivo?.parar();
      app.demoActivo = null;
      app.motor = null;
      app.rutaMotor = 'sesion';
      pantallaVas.detener();
      if (location.hash === '#vas') location.replace('#fin');
      else location.hash = '#fin';
    });
  location.hash = '#vas';
  history.pushState({ guardia: true }, '', '#vas');
}

function lanzarSesion(tipoForzado = null) {
  if (app.motor) { location.hash = `#${app.rutaMotor}`; return; }
  if (app.demo && !app.datosDemo) app.datosDemo = crearDatosMemoria();
  const datos = datosDeSesion(app.demo, app.datos, app.datosDemo);
  let motor;
  try {
    motor = tipoForzado === 'chequeo' ? crearSesion({
      tipo: 'chequeo',
      minutos: DURACION_CHEQUEO_S / 60,
      ritmo: ritmoSesion(),
      perfilId: app.perfil.id,
      persona: app.persona,
      datos,
    }) : crearSesion({
      tipo: eleccion.tipo,
      minutos: eleccion.tipo === 'linea-base' ? 5 : eleccion.tipo === 'programa' ? eleccion.minutosPrograma
        : eleccion.tipo === 'libre' ? eleccion.minutosLibre : eleccion.minutos,
      nivelReto: eleccion.nivelReto,
      programa: eleccion.tipo === 'programa' ? eleccion.programa : null,
      estimulos: estimulosDeSesion(eleccion.tipo, eleccion.estimulos, { guiada: eleccion.guiada }),
      color: eleccion.tipo === 'interocepcion' ? eleccion.fondo
        : eleccion.tipo === 'recuperacion' ? (eleccion.guiada ? eleccion.colorGuia : null) : eleccion.color,
      colores: eleccion.colores,
      reto: eleccion.tipo === 'recuperacion' ? eleccion.reto : null,
      guiada: eleccion.tipo === 'recuperacion' && eleccion.guiada,
      ritmo: ritmoSesion(),
      adaptativo: eleccion.tipo === 'color' && eleccion.adaptativo,
      perfilId: app.perfil.id,
      persona: app.persona,
      datos,
    });
  } catch (e) {
    avisoInicio('No se pudo preparar la sesión.');
    console.error(e);
    return;
  }
  app.motor = motor;
  app.motorDemo = app.demo;
  app.rutaMotor = 'sesion';
  // modo luz: pantalla completa del celular (necesita el toque de «Empezar»)
  if (motor.sesion.estimulos && motor.sesion.estimulos.pantalla !== 'normal') {
    try { document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })?.catch(() => {}); } catch { /* sin pantalla completa */ }
  }
  app.resultado = null;
  if (!app.motorDemo) app.banda?.modoSesion(true); // durante la sesión, reconectar sin límite
  if (app.motorDemo) {
    motor.iniciar();
    app.demoActivo = iniciarDemo({
      onLatidos: (pulso, rr) => motor.recibir(pulso, rr),
      faseActual: () => { const g = motor.guia(); return g ? g.apertura : null; },
      estadoActual: () => motor.estado(),
    });
  }
  motor.fin
    .then((r) => { app.resultado = { ok: true, ...r, datos, demo: app.motorDemo }; },
      (e) => { console.error(e); app.resultado = { ok: false, error: e, sesion: motor.sesion, datos, demo: app.motorDemo }; })
    .finally(() => {
      app.banda?.modoSesion(false);
      app.demoActivo?.parar();
      app.demoActivo = null;
      app.motor = null;
      eleccion.adaptativo = false;
      pantallaSesion.detener();
      cargarMiRitmo();
      if (location.hash === '#sesion') location.replace('#fin');
      else location.hash = '#fin';
    });
  location.hash = '#sesion';
  history.pushState({ guardia: true }, '', '#sesion'); // «atrás» no sale de la sesión sin confirmar
}

/** Intento de salir de la sesión (atrás o cambio de dirección). Solo termina al confirmar. */
function intentoSalir() {
  const p = app.rutaMotor === 'vas' ? pantallaVas : pantallaSesion;
  if (p.confirmando()) {
    app.motor.terminar(true);
    return true;
  }
  p.pedirConfirmacion();
  return false;
}

/** Velo de avisos genérico; `alAceptar` se llama solo con «Entiendo, empezar». */
function pedirAvisos(titulo, textos, alAceptar) {
  const velo = $('aviso-reto');
  $('aviso-reto-titulo').textContent = titulo;
  const cont = $('aviso-reto-texto');
  cont.innerHTML = '';
  for (const texto of textos) {
    const p = document.createElement('p');
    p.className = 'aviso-texto';
    p.textContent = texto;
    cont.appendChild(p);
  }
  const cerrar = () => { velo.hidden = true; };
  $('btn-reto-volver').onclick = cerrar;
  $('btn-reto-ok').onclick = () => { cerrar(); alAceptar(); };
  velo.hidden = false;
  $('btn-reto-ok').focus();
}

function prepararInicio() {
  const guardada = leerLocal('eleccion');
  if (guardada && typeof guardada === 'object') {
    if (TIPOS.includes(guardada.tipo)) eleccion.tipo = guardada.tipo;
    if (RETOS.includes(guardada.reto)) eleccion.reto = guardada.reto;
    eleccion.guiada = guardada.guiada === true;
    if (typeof guardada.vasLuz === 'boolean') eleccion.vasLuz = guardada.vasLuz;
    if (Number.isFinite(guardada.vasVolumen)) eleccion.vasVolumen = Math.max(0, Math.min(100, guardada.vasVolumen));
    if (guardada.fondo?.hex) eleccion.fondo = colorDeHex(guardada.fondo.hex);
    if (guardada.colorGuia?.hex) eleccion.colorGuia = colorDeHex(guardada.colorGuia.hex);
    if ([5, 10, 15].includes(guardada.minutos)) eleccion.minutos = guardada.minutos;
    if (MINUTOS_LIBRE.includes(guardada.minutosLibre)) eleccion.minutosLibre = guardada.minutosLibre;
    if (NIVELES_RETO.some((n) => n.id === guardada.nivelReto)) eleccion.nivelReto = guardada.nivelReto;
    if (guardada.color?.hex) eleccion.color = colorDeHex(guardada.color.hex);
    if (Object.hasOwn(PROGRAMAS, guardada.programa)) eleccion.programa = guardada.programa;
    if (MINUTOS_PROGRAMA.includes(guardada.minutosPrograma)) eleccion.minutosPrograma = guardada.minutosPrograma;
    eleccion.estimulos = normalizarEstimulos(guardada.estimulos);
    if (Array.isArray(guardada.colores)) eleccion.colores = guardada.colores.filter((c) => c?.hex).slice(0, 4).map((c) => colorDeHex(c.hex));
  }
  document.querySelectorAll('.tipo').forEach((b) => b.addEventListener('click', () => {
    eleccion.tipo = b.dataset.tipo;
    if (b.dataset.programa) eleccion.programa = b.dataset.programa;
    pintarEleccion();
  }));
  document.querySelectorAll('#op-minutos .chip').forEach((b) => {
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => { eleccion.minutos = Number(b.dataset.min); pintarEleccion(); });
  });
  document.querySelectorAll('#op-retos .chip').forEach((b) => b.addEventListener('click', () => { eleccion.reto = b.dataset.reto; pintarEleccion(); }));
  $('op-guiada').addEventListener('change', (e) => { eleccion.guiada = e.target.checked; pintarEleccion(); });
  $('chip-fondo-oscuro').addEventListener('click', () => { eleccion.fondo = null; paletaFondo.poner([]); pintarEleccion(); });
  $('op-adaptativo').addEventListener('change', (e) => { eleccion.adaptativo = e.target.checked; pintarEleccion(); });
  $('op-vas-luz').addEventListener('change', (e) => { eleccion.vasLuz = e.target.checked; pintarEleccion(); });
  $('op-vas-volumen').addEventListener('input', (e) => { $('op-vas-volumen-valor').textContent = `${e.target.value} %`; });
  $('op-vas-volumen').addEventListener('change', (e) => { eleccion.vasVolumen = Number(e.target.value); pintarEleccion(); });
  // programas
  document.querySelectorAll('#op-programas .chip').forEach((b) => b.addEventListener('click', () => { eleccion.programa = b.dataset.programa; pintarEleccion(); }));
  document.querySelectorAll('#op-minutos-libre .chip').forEach((b) => b.addEventListener('click', () => { eleccion.minutosLibre = Number(b.dataset.min); pintarEleccion(); }));
  document.querySelectorAll('#op-tonos .chip').forEach((b) => b.addEventListener('click', () => { eleccion.estimulos.tonosCoh = b.dataset.tonos; pintarEleccion(); }));
  const niveles = $('op-niveles');
  for (const n of NIVELES_RETO) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.setAttribute('role', 'radio');
    b.dataset.nivel = n.id;
    b.textContent = n.nombre;
    b.addEventListener('click', () => { eleccion.nivelReto = n.id; pintarEleccion(); });
    niveles.appendChild(b);
  }
  document.querySelectorAll('#op-minutos-programa .chip').forEach((b) => b.addEventListener('click', () => { eleccion.minutosPrograma = Number(b.dataset.min); pintarEleccion(); }));
  // luz y sonido
  document.querySelectorAll('#op-pantalla .chip').forEach((b) => b.addEventListener('click', () => { eleccion.estimulos.pantalla = b.dataset.pantalla; pintarEleccion(); }));
  for (const [id, clave] of [['op-vibracion', 'vibracion'], ['op-sonido', 'sonido'], ['op-binaural', 'binaural']]) {
    $(id).addEventListener('change', (e) => { eleccion.estimulos[clave] = e.target.checked; pintarEleccion(); });
  }
  const bases = $('op-base');
  for (const f of SOLFEGGIO) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.setAttribute('role', 'radio');
    b.dataset.base = String(f);
    b.textContent = `${f} Hz`;
    b.addEventListener('click', () => { eleccion.estimulos.base = f; pintarEleccion(); });
    bases.appendChild(b);
  }
  // los deslizadores solo actualizan su número mientras se mueven; al soltar se guarda
  $('op-hz').addEventListener('input', (e) => { $('op-hz-valor').textContent = fmtHz(Number(e.target.value)); });
  $('op-hz').addEventListener('change', (e) => { eleccion.estimulos.hz = Number(e.target.value); pintarEleccion(); });
  $('op-volumen').addEventListener('input', (e) => { $('op-volumen-valor').textContent = `${e.target.value} %`; });
  $('op-volumen').addEventListener('change', (e) => { eleccion.estimulos.volumen = Number(e.target.value); pintarEleccion(); });
  paletaColor = crearPaleta($('paleta-color'), { alCambiar: (c) => { eleccion.color = c; pintarEleccion(); } });
  paletaBloques = crearPaleta($('paleta-bloques'), { multiple: true, alCambiar: (l) => { eleccion.colores = l; pintarEleccion(); } });
  paletaFondo = crearPaleta($('paleta-fondo'), { alCambiar: (c) => { eleccion.fondo = c; pintarEleccion(); } });
  paletaGuia = crearPaleta($('paleta-guia'), { alCambiar: (c) => { eleccion.colorGuia = c; pintarEleccion(); } });
  paletaFondo.poner(eleccion.fondo ? [eleccion.fondo] : []);
  paletaGuia.poner(eleccion.colorGuia);
  paletaColor.poner(eleccion.color);
  paletaBloques.poner(eleccion.colores);
  $('btn-conectar').addEventListener('click', conectar);
  $('btn-empezar').addEventListener('click', empezar);
  $('btn-chequeo').addEventListener('click', empezarChequeo);
}

// ---------------------------------------------------------------- Ajustes

function mensaje(id, texto) { $(id).textContent = texto; }

async function todoExportado() {
  const todo = await app.datos.exportarJSON();
  todo.sesiones.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
  return todo;
}

async function exportarCSV(cual) {
  mensaje('aj-csv-msg', 'Preparando…');
  try {
    const todo = await todoExportado();
    const porId = new Map(todo.sesiones.map((s) => [s.id, s]));
    let filas, columnas, nombre;
    if (cual === 'historial') {
      const latidosPor = new Map();
      for (const l of todo.latidos) {
        if (!latidosPor.has(l.sesionId)) latidosPor.set(l.sesionId, []);
        latidosPor.get(l.sesionId).push(l);
      }
      filas = todo.sesiones.map((s) => filaHistorial(s, s.resumen || resumenSesion(s, latidosPor.get(s.id) || [])));
      columnas = columnasHistorial;
      nombre = 'sesiones';
    } else if (cual === 'vas') {
      filas = todo.sesiones.filter((s) => s.tipo === 'vas').flatMap(filasPasadas);
      columnas = columnasPasadas;
      nombre = 'pasadas-vas';
    } else if (cual === 'segmentos') {
      filas = todo.segmentos.map((g) => filaSegmento(g, porId.get(g.sesionId)));
      columnas = columnasSegmentos;
      nombre = 'segmentos';
    } else {
      const porSesion = new Map();
      for (const l of todo.latidos) {
        if (!porSesion.has(l.sesionId)) porSesion.set(l.sesionId, []);
        porSesion.get(l.sesionId).push(l);
      }
      filas = [];
      for (const [id, lista] of porSesion) filas.push(...filasLatidosSesion(porId.get(id), lista));
      columnas = columnasLatidos;
      nombre = 'latidos';
    }
    if (!filas.length) { mensaje('aj-csv-msg', 'Aún no hay datos para exportar.'); return; }
    descargar(`respira-${nombre}-${hoy()}.csv`, aCSV(filas, columnas), 'text/csv;charset=utf-8');
    mensaje('aj-csv-msg', `Listo: ${filas.length} ${filas.length === 1 ? 'fila' : 'filas'}.`);
  } catch (e) {
    console.error(e);
    mensaje('aj-csv-msg', 'No se pudo exportar.');
  }
}

async function descargarCopia() {
  try {
    const todo = await app.datos.exportarJSON();
    descargar(`respira-copia-${hoy()}.json`, JSON.stringify(todo), 'application/json');
    mensaje('aj-copia-msg', `Copia descargada: ${todo.sesiones.length} ${todo.sesiones.length === 1 ? 'sesión' : 'sesiones'}.`);
  } catch (e) {
    console.error(e);
    mensaje('aj-copia-msg', 'No se pudo hacer la copia.');
  }
}

/** Mensaje de la copia: en Ajustes y, si se cargó desde la ficha de un perfil nuevo, también ahí. */
function avisoCopia(texto) {
  mensaje('aj-copia-msg', texto);
  if (!$('p-perfil').hidden) $('pe-msg').textContent = texto;
}

async function cargarCopia(ev) {
  const archivo = ev.target.files?.[0];
  ev.target.value = '';
  if (!archivo) return;
  avisoCopia('Cargando…');
  let obj;
  try {
    obj = JSON.parse(await archivo.text());
  } catch {
    avisoCopia('No se puede leer el archivo: no es una copia de esta app.');
    return;
  }
  try {
    const r = await app.datos.importarJSON(obj);
    recalcularMetricas(app.datos).catch((e) => console.error('No se pudieron recalcular las sesiones', e));
    const n = r.sesiones;
    const extra = r.perfilesNuevos === 1 ? ' Se creó 1 perfil nuevo.'
      : r.perfilesNuevos > 1 ? ` Se crearon ${r.perfilesNuevos} perfiles nuevos.` : '';
    avisoCopia(`Copia cargada: ${n} ${n === 1 ? 'sesión' : 'sesiones'}.${extra}`);
    if (!app.perfil) {
      // celular nuevo: con la copia ya hay perfiles para elegir
      const ruta = await elegirPerfilInicial(false);
      location.hash = app.perfil ? '#inicio' : ruta === '#perfiles' ? '#perfiles/quien' : (ruta || '#inicio');
      return;
    }
    await cargarMiRitmo();
    pintarAjustes();
  } catch (e) {
    avisoCopia(e?.message || 'No se pudo cargar la copia.');
  }
}

// ---------------------------------------------------------------- perfiles

/** Pone `p` como perfil en uso (y lo recuerda para la próxima vez). */
async function activarPerfil(p) {
  app.perfil = p;
  if (p && p !== PERFIL_DEMO) {
    try { await app.datos.guardarAjuste('perfil-activo', p.id); } catch { /* ignorar */ }
  }
  marcarUso();
  await cargarMiRitmo();
}

function marcarUso() { guardarLocal('ultimo-uso', Date.now()); }

/**
 * Al abrir la app: el perfil que estaba en uso. Devuelve la ruta a la que hay que ir si hace falta
 * elegir o crear uno ('#perfil/nuevo' o '#perfiles'), o null.
 * `preguntar`: con varios perfiles y la app cerrada hace rato, pregunta quién la va a usar.
 */
async function elegirPerfilInicial(preguntar = true) {
  let perfiles = [];
  try { perfiles = await app.datos.listarPerfiles(); } catch (e) { console.error(e); }
  const idActivo = await app.datos.leerAjuste('perfil-activo', null);
  const activo = perfiles.find((p) => p.id === idActivo) || (perfiles.length === 1 ? perfiles[0] : null);
  app.perfil = activo || null;
  if (activo && activo.id !== idActivo) await app.datos.guardarAjuste('perfil-activo', activo.id);
  if (!perfiles.length) {
    if (app.demo) { app.perfil = PERFIL_DEMO; return null; }
    return '#perfil/nuevo';
  }
  if (!activo) return '#perfiles';
  const ultimo = leerLocal('ultimo-uso');
  if (preguntar && perfiles.length > 1 && Number.isFinite(ultimo) && Date.now() - ultimo > PREGUNTAR_QUIEN_TRAS_MS) {
    return '#perfiles/quien';
  }
  return null;
}

/** Se borró el perfil en uso: si quedan otros, se elige; si no, se crea uno. */
async function alBorrarPerfilActivo() {
  app.perfil = null;
  try { await app.datos.guardarAjuste('perfil-activo', null); } catch { /* ignorar */ }
  const ruta = await elegirPerfilInicial(false);
  location.hash = ruta === '#perfiles' ? '#perfiles/quien' : ruta || '#inicio';
}

function pintarAjustes() {
  pintarEleccion();
  $('aj-perfil').textContent = app.persona || 'Ninguno';
  $('aj-demo').checked = app.demo;
  $('aj-demo').disabled = app.demoDireccion;
  $('aj-demo-nota').textContent = app.demoDireccion ? 'Activado desde la dirección (#demo).' : '';
}

function prepararAjustes() {
  $('btn-csv-historial').addEventListener('click', () => exportarCSV('historial'));
  $('btn-csv-segmentos').addEventListener('click', () => exportarCSV('segmentos'));
  $('btn-csv-latidos').addEventListener('click', () => exportarCSV('latidos'));
  $('btn-csv-vas').addEventListener('click', () => exportarCSV('vas'));
  $('btn-copia').addEventListener('click', descargarCopia);
  $('aj-cargar').addEventListener('change', cargarCopia);
  $('aj-demo').addEventListener('change', async (e) => {
    app.demoAjuste = e.target.checked;
    if (app.demo && !app.perfil) app.perfil = PERFIL_DEMO;
    if (!app.demo && app.perfil === PERFIL_DEMO) app.perfil = null;
    pintarBanda();
    try { await app.datos.guardarAjuste('demo', app.demoAjuste); } catch { /* ignorar */ }
  });
}

// ---------------------------------------------------------------- rutas

let pantallaSesion;
let pantallaComparar;
let pantallaTendencia;
let pantallaVas;
let pantallaPerfiles;
let pantallaNoche;

function activarDemoDireccion() {
  app.demoDireccion = true;
  try { sessionStorage.setItem('demo-direccion', '1'); } catch { /* ignorar */ }
  pintarBanda();
}

async function mostrar() {
  // «#perfil/<id>» y «#perfiles/quien» llevan un dato después de la barra
  const [base, ...resto] = location.hash.replace(/^#/, '').split('/');
  let ruta = base;
  const param = decodeURIComponent(resto.join('/'));
  if (ruta === 'demo') { activarDemoDireccion(); location.replace('#inicio'); return; }
  if (!RUTAS.includes(ruta)) ruta = 'inicio';
  if (app.motor && !app.motor.terminada && ruta !== app.rutaMotor) {
    // salir con «atrás» o cambiando la dirección pide la misma confirmación que Terminar
    if (!intentoSalir()) {
      location.replace(`#${app.rutaMotor}`);
      history.pushState({ guardia: true }, '', `#${app.rutaMotor}`);
    }
    return;
  }
  if ((ruta === 'sesion' || ruta === 'vas') && (!app.motor || app.rutaMotor !== ruta)) { location.replace('#inicio'); return; }
  if (ruta === 'fin' && !app.resultado) { location.replace('#inicio'); return; }
  // sin ningún perfil (primera vez), lo único que se puede hacer es crear uno
  if (!app.perfil && !['perfil', 'perfiles'].includes(ruta) && !app.motor) {
    const destino = await elegirPerfilInicial(false); // en demostración sin perfiles pone el de mentira
    if (!app.perfil) { location.replace(destino || '#perfiles'); return; }
  }

  for (const r of RUTAS) $(`p-${r}`).hidden = r !== ruta;
  const enSesion = ruta === 'sesion' || ruta === 'vas';
  document.body.classList.toggle('en-sesion', enSesion);
  $('navegacion').hidden = enSesion || !app.perfil;
  document.querySelectorAll('#navegacion a').forEach((a) => {
    if (a.dataset.ruta === ruta) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);

  if (ruta === 'inicio') await pintarInicio();
  else if (ruta === 'sesion') pantallaSesion.mostrar();
  else if (ruta === 'fin') await pantallaSesion.mostrarFin(app.resultado);
  else if (ruta === 'tendencia') await pantallaTendencia.mostrar();
  else if (ruta === 'vas') pantallaVas.mostrar();
  else if (ruta === 'fin') {
    if (app.resultado?.sesion?.tipo === 'vas') await pantallaVas.mostrarFin(app.resultado);
    else await pantallaSesion.mostrarFin(app.resultado);
  }
  else if (ruta === 'comparar') await pantallaComparar.mostrar();
  else if (ruta === 'ajustes') pintarAjustes();
  else if (ruta === 'perfiles') await pantallaPerfiles.mostrarLista(param === 'quien' ? 'quien' : null);
  else if (ruta === 'perfil') await pantallaPerfiles.mostrarFicha(param || 'nuevo');
}

// ---------------------------------------------------------------- arranque

function mostrarAvisoInicial() {
  const velo = $('aviso-inicial');
  velo.hidden = false;
  $('btn-aviso-ok').focus();
  $('btn-aviso-ok').addEventListener('click', async () => {
    velo.hidden = true;
    try { await app.datos?.guardarAjuste('aviso-visto', true); } catch { /* ignorar */ }
  }, { once: true });
}

async function arrancar() {
  let rutaPerfil = null;
  document.querySelectorAll('.aviso-texto').forEach((p) => { p.textContent = AVISO; });
  if (location.hash === '#demo') activarDemoDireccion();
  try { if (sessionStorage.getItem('demo-direccion') === '1') app.demoDireccion = true; } catch { /* ignorar */ }

  try {
    app.datos = await abrirDatos();
    app.demoAjuste = !!(await app.datos.leerAjuste('demo', false));
    rutaPerfil = await elegirPerfilInicial(true);
    try {
      const n = await reconciliarAbandonadas(app.datos);
      if (n) console.info(`Se completaron ${n} sesiones que quedaron sin terminar.`);
    } catch (e) { console.error('No se pudieron completar las sesiones sin terminar', e); }
    recalcularMetricas(app.datos).catch((e) => console.error('No se pudieron recalcular las sesiones', e));
    if (!(await app.datos.leerAjuste('aviso-visto', false))) mostrarAvisoInicial();
  } catch (e) {
    console.error(e);
    document.querySelector('main').insertAdjacentHTML('afterbegin',
      `<p class="aviso-suave">No se pudo abrir el almacenamiento del celular. ${esc(e?.message || '')}</p>`);
    mostrarAvisoInicial();
    return;
  }

  pantallaSesion = crearPantallaSesion(app);
  pantallaComparar = crearPantallaComparar(app);
  pantallaTendencia = crearPantallaTendencia(app, datosVista);
  pantallaVas = crearPantallaVas(app);
  pantallaPerfiles = crearPantallaPerfiles(app, { activar: activarPerfil, alBorrarActivo: alBorrarPerfilActivo });
  pantallaNoche = crearPantallaNoche(app, {
    conectar: () => (app.banda ? null : conectar()),
    hayPerfil,
    mostrarResultado: (r) => { app.resultado = r; location.hash = '#fin'; },
  });
  prepararInicio();
  prepararAjustes();
  $('btn-fin-inicio').addEventListener('click', () => { location.hash = '#inicio'; });
  $('btn-fin-comparar').addEventListener('click', () => { location.hash = '#comparar'; });

  window.addEventListener('hashchange', () => { mostrar(); });
  window.addEventListener('popstate', () => {
    // atrás desde la entrada de guardia: la dirección sigue en #sesion, no hay hashchange
    if (!app.motor || app.motor.terminada || location.hash !== `#${app.rutaMotor}`) return;
    if (!intentoSalir()) history.pushState({ guardia: true }, '', `#${app.rutaMotor}`);
  });
  const guardarYa = () => { if (app.motor && !app.motor.terminada) app.motor.guardarAhora(); };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { guardarYa(); if (app.perfil) marcarUso(); }
  });
  window.addEventListener('pagehide', guardarYa);
  window.addEventListener('beforeunload', guardarYa);
  if (rutaPerfil) location.replace(rutaPerfil);
  else if (!location.hash || location.hash === '#demo' || ['#sesion', '#vas', '#fin'].includes(location.hash)) {
    location.replace('#inicio');
  }
  if (app.perfil) marcarUso();
  await mostrar();

  if (esNativo()) {
    // la APK trae sus archivos adentro: no hace falta el modo sin conexión. Si el servicio nativo
    // ya tiene la banda (por ejemplo, grabando la noche), la página se vuelve a enganchar.
    banda('estado').then((e) => { if (e.activa && !app.banda) conectar(); }).catch(() => {});
  } else if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Sin modo sin conexión:', e));
  }
}

arrancar();
