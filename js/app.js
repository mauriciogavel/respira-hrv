// Arranque, rutas por hash, pantallas Inicio y Ajustes, y aviso del primer uso.
import { abrirDatos } from './datos.js';
import { conectarBanda } from './ble.js';
import { iniciarDemo } from './demo.js';
import { ESPECTRO } from './colores.js';
import { crearSesion, columnasSegmentos, filaSegmento, columnasLatidos, filasLatidosSesion, reconciliarAbandonadas,
  recalcularMetricas } from './sesion.js';
import { columnasHistorial, filaHistorial, aCSV, resumenSesion } from './resumen.js';
import { crearDatosMemoria, datosDeSesion } from './datos-memoria.js';
import { crearPantallaSesion } from './pantalla-sesion.js';
import { crearPantallaComparar } from './pantalla-comparar.js';
import { prepararAudio } from './sonido.js';
import { $, fmtNum, fmtFecha, esc, FRIO_COMO } from './util.js';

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
const TIPOS = ['linea-base', 'calibracion', 'color', 'bloques', 'interocepcion', 'recuperacion'];
const RETOS = ['calculo', 'frio', 'inmersion'];

const RUTAS = ['inicio', 'sesion', 'fin', 'comparar', 'ajustes'];
const PERSONA_POR_DEFECTO = 'Mauro';

const app = {
  datos: null,
  persona: PERSONA_POR_DEFECTO,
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
};

const eleccion = {
  tipo: 'color',
  minutos: 10,
  color: ESPECTRO[0],
  adaptativo: false,
  colores: [],
  fondo: null,            // interocepción: color de fondo (null = oscuro)
  reto: 'calculo',        // recuperación
  guiada: false,
  colorGuia: ESPECTRO[0], // recuperación guiada
};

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
  document.querySelectorAll('.tipo').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.tipo === eleccion.tipo)));
  $('op-color').hidden = eleccion.tipo !== 'color';
  $('op-bloques').hidden = eleccion.tipo !== 'bloques';
  $('op-interocepcion').hidden = eleccion.tipo !== 'interocepcion';
  $('op-recuperacion').hidden = eleccion.tipo !== 'recuperacion';
  $('chip-fondo-oscuro').setAttribute('aria-checked', String(!eleccion.fondo));
  document.querySelectorAll('#op-retos .chip').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.reto === eleccion.reto)));
  $('op-guiada').checked = eleccion.guiada;
  $('op-guia-color').hidden = !eleccion.guiada;
  document.querySelectorAll('#op-minutos .chip').forEach((b) => b.setAttribute('aria-checked', String(Number(b.dataset.min) === eleccion.minutos)));
  $('op-adaptativo').checked = eleccion.adaptativo;
  const n = eleccion.colores.length;
  $('op-bloques-cuenta').textContent = `· llevas ${n} de 2 a 4`;
  $('ini-aviso').hidden = true;
  const { adaptativo, ...recordar } = eleccion; // el ritmo adaptativo empieza apagado siempre
  guardarLocal('eleccion', recordar);
}

function pintarBanda() {
  const demo = app.demo;
  $('etiqueta-demo').hidden = !demo;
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
  try { app.miRitmo = await app.datos.miRitmo(app.persona); } catch { app.miRitmo = { actual: null, anterior: null }; }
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

async function pintarInicio() {
  $('ini-persona').textContent = app.persona;
  pintarBanda();
  pintarEleccion();
  await cargarMiRitmo();
}

function mensajeErrorBanda(e) {
  if (e?.name === 'NotFoundError') return 'No se eligió ninguna banda.';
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
      ayuda.textContent = 'Revisa que la banda esté puesta con los electrodos húmedos y que el Bluetooth esté activo. '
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

function empezar() {
  if (app.motor) { location.hash = '#sesion'; return; }
  if (!app.demo && !app.banda) {
    avisoInicio('Primero conecta la banda. Para probar sin banda, activa el modo demostración en Ajustes.');
    return;
  }
  if (eleccion.tipo === 'bloques' && (eleccion.colores.length < 2 || eleccion.colores.length > 4)) {
    avisoInicio('Escoge de 2 a 4 colores.');
    return;
  }
  prepararAudio(); // dentro del toque: así los pitidos suenan después
  if (eleccion.tipo === 'recuperacion') pedirAdvertencia(eleccion.reto, lanzarSesion);
  else lanzarSesion();
}

function lanzarSesion() {
  if (app.motor) { location.hash = '#sesion'; return; }
  if (app.demo && !app.datosDemo) app.datosDemo = crearDatosMemoria();
  const datos = datosDeSesion(app.demo, app.datos, app.datosDemo);
  let motor;
  try {
    motor = crearSesion({
      tipo: eleccion.tipo,
      minutos: eleccion.tipo === 'linea-base' ? 5 : eleccion.minutos,
      color: eleccion.tipo === 'interocepcion' ? eleccion.fondo
        : eleccion.tipo === 'recuperacion' ? (eleccion.guiada ? eleccion.colorGuia : null) : eleccion.color,
      colores: eleccion.colores,
      reto: eleccion.tipo === 'recuperacion' ? eleccion.reto : null,
      guiada: eleccion.tipo === 'recuperacion' && eleccion.guiada,
      ritmo: ritmoSesion(),
      adaptativo: eleccion.tipo === 'color' && eleccion.adaptativo,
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
  if (pantallaSesion.confirmando()) {
    app.motor.terminar(true);
    return true;
  }
  pantallaSesion.pedirConfirmacion();
  return false;
}

function prepararInicio() {
  const guardada = leerLocal('eleccion');
  if (guardada && typeof guardada === 'object') {
    if (TIPOS.includes(guardada.tipo)) eleccion.tipo = guardada.tipo;
    if (RETOS.includes(guardada.reto)) eleccion.reto = guardada.reto;
    eleccion.guiada = guardada.guiada === true;
    if (guardada.fondo?.hex) eleccion.fondo = colorDeHex(guardada.fondo.hex);
    if (guardada.colorGuia?.hex) eleccion.colorGuia = colorDeHex(guardada.colorGuia.hex);
    if ([5, 10, 15].includes(guardada.minutos)) eleccion.minutos = guardada.minutos;
    if (guardada.color?.hex) eleccion.color = colorDeHex(guardada.color.hex);
    if (Array.isArray(guardada.colores)) eleccion.colores = guardada.colores.filter((c) => c?.hex).slice(0, 4).map((c) => colorDeHex(c.hex));
  }
  document.querySelectorAll('.tipo').forEach((b) => b.addEventListener('click', () => { eleccion.tipo = b.dataset.tipo; pintarEleccion(); }));
  document.querySelectorAll('#op-minutos .chip').forEach((b) => {
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => { eleccion.minutos = Number(b.dataset.min); pintarEleccion(); });
  });
  document.querySelectorAll('#op-retos .chip').forEach((b) => b.addEventListener('click', () => { eleccion.reto = b.dataset.reto; pintarEleccion(); }));
  $('op-guiada').addEventListener('change', (e) => { eleccion.guiada = e.target.checked; pintarEleccion(); });
  $('chip-fondo-oscuro').addEventListener('click', () => { eleccion.fondo = null; paletaFondo.poner([]); pintarEleccion(); });
  $('op-adaptativo').addEventListener('change', (e) => { eleccion.adaptativo = e.target.checked; pintarEleccion(); });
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

async function cargarCopia(ev) {
  const archivo = ev.target.files?.[0];
  ev.target.value = '';
  if (!archivo) return;
  mensaje('aj-copia-msg', 'Cargando…');
  let obj;
  try {
    obj = JSON.parse(await archivo.text());
  } catch {
    mensaje('aj-copia-msg', 'No se puede leer el archivo: no es una copia de esta app.');
    return;
  }
  try {
    await app.datos.importarJSON(obj);
    recalcularMetricas(app.datos).catch((e) => console.error('No se pudieron recalcular las sesiones', e));
    const n = Array.isArray(obj.sesiones) ? obj.sesiones.length : 0;
    mensaje('aj-copia-msg', `Copia cargada: ${n} ${n === 1 ? 'sesión' : 'sesiones'}.`);
    app.persona = (await app.datos.leerAjuste('persona', null)) || app.persona;
    $('aj-persona').value = app.persona;
    await cargarMiRitmo();
  } catch (e) {
    mensaje('aj-copia-msg', e?.message || 'No se pudo cargar la copia.');
  }
}

async function guardarPersona() {
  const nombre = $('aj-persona').value.trim().replace(/\s+/g, ' ');
  if (!nombre) { mensaje('aj-persona-msg', 'Escribe un nombre.'); return; }
  try {
    await app.datos.guardarAjuste('persona', nombre);
    app.persona = nombre;
    mensaje('aj-persona-msg', 'Guardado.');
    await cargarMiRitmo();
  } catch {
    mensaje('aj-persona-msg', 'No se pudo guardar.');
  }
}

async function pintarPersonas() {
  let nombres = [];
  try { nombres = await app.datos.listarPersonas(); } catch { /* sin lista */ }
  const lista = $('aj-personas');
  lista.innerHTML = '';
  for (const n of [...new Set([app.persona, ...nombres])].sort((a, b) => a.localeCompare(b, 'es'))) {
    const o = document.createElement('option');
    o.value = n;
    lista.appendChild(o);
  }
}

function pintarAjustes() {
  pintarPersonas();
  $('aj-persona').value = app.persona;
  mensaje('aj-persona-msg', '');
  $('aj-demo').checked = app.demo;
  $('aj-demo').disabled = app.demoDireccion;
  $('aj-demo-nota').textContent = app.demoDireccion ? 'Activado desde la dirección (#demo).' : '';
}

function prepararAjustes() {
  $('btn-persona').addEventListener('click', guardarPersona);
  $('aj-persona').addEventListener('keydown', (e) => { if (e.key === 'Enter') guardarPersona(); });
  $('btn-csv-historial').addEventListener('click', () => exportarCSV('historial'));
  $('btn-csv-segmentos').addEventListener('click', () => exportarCSV('segmentos'));
  $('btn-csv-latidos').addEventListener('click', () => exportarCSV('latidos'));
  $('btn-copia').addEventListener('click', descargarCopia);
  $('aj-cargar').addEventListener('change', cargarCopia);
  $('aj-demo').addEventListener('change', async (e) => {
    app.demoAjuste = e.target.checked;
    pintarBanda();
    try { await app.datos.guardarAjuste('demo', app.demoAjuste); } catch { /* ignorar */ }
  });
}

// ---------------------------------------------------------------- rutas

let pantallaSesion;
let pantallaComparar;

function activarDemoDireccion() {
  app.demoDireccion = true;
  try { sessionStorage.setItem('demo-direccion', '1'); } catch { /* ignorar */ }
  pintarBanda();
}

async function mostrar() {
  let ruta = location.hash.replace(/^#/, '');
  if (ruta === 'demo') { activarDemoDireccion(); location.replace('#inicio'); return; }
  if (!RUTAS.includes(ruta)) ruta = 'inicio';
  if (app.motor && !app.motor.terminada && ruta !== 'sesion') {
    // salir con «atrás» o cambiando la dirección pide la misma confirmación que Terminar
    if (!intentoSalir()) {
      location.replace('#sesion');
      history.pushState({ guardia: true }, '', '#sesion');
    }
    return;
  }
  if (ruta === 'sesion' && !app.motor) { location.replace('#inicio'); return; }
  if (ruta === 'fin' && !app.resultado) { location.replace('#inicio'); return; }

  for (const r of RUTAS) $(`p-${r}`).hidden = r !== ruta;
  const enSesion = ruta === 'sesion';
  document.body.classList.toggle('en-sesion', enSesion);
  $('navegacion').hidden = enSesion;
  document.querySelectorAll('#navegacion a').forEach((a) => {
    if (a.dataset.ruta === ruta) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);

  if (ruta === 'inicio') await pintarInicio();
  else if (ruta === 'sesion') pantallaSesion.mostrar();
  else if (ruta === 'fin') await pantallaSesion.mostrarFin(app.resultado);
  else if (ruta === 'comparar') await pantallaComparar.mostrar();
  else if (ruta === 'ajustes') pintarAjustes();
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
  document.querySelectorAll('.aviso-texto').forEach((p) => { p.textContent = AVISO; });
  if (location.hash === '#demo') activarDemoDireccion();
  try { if (sessionStorage.getItem('demo-direccion') === '1') app.demoDireccion = true; } catch { /* ignorar */ }

  try {
    app.datos = await abrirDatos();
    app.persona = (await app.datos.leerAjuste('persona', null)) || PERSONA_POR_DEFECTO;
    app.demoAjuste = !!(await app.datos.leerAjuste('demo', false));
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
  prepararInicio();
  prepararAjustes();
  $('btn-fin-inicio').addEventListener('click', () => { location.hash = '#inicio'; });
  $('btn-fin-comparar').addEventListener('click', () => { location.hash = '#comparar'; });

  window.addEventListener('hashchange', () => { mostrar(); });
  window.addEventListener('popstate', () => {
    // atrás desde la entrada de guardia: la dirección sigue en #sesion, no hay hashchange
    if (!app.motor || app.motor.terminada || location.hash !== '#sesion') return;
    if (!intentoSalir()) history.pushState({ guardia: true }, '', '#sesion');
  });
  const guardarYa = () => { if (app.motor && !app.motor.terminada) app.motor.guardarAhora(); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') guardarYa(); });
  window.addEventListener('pagehide', guardarYa);
  window.addEventListener('beforeunload', guardarYa);
  if (!location.hash || location.hash === '#demo' || ['#sesion', '#fin'].includes(location.hash)) {
    location.replace('#inicio');
  }
  await mostrar();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Sin modo sin conexión:', e));
  }
}

arrancar();
