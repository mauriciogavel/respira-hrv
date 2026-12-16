// Pantallas Perfiles (lista, buscar, elegir) y Perfil (crear, editar, sus sesiones, borrar).
// Los perfiles siempre se leen del almacén del celular, también en modo demostración.
import { $, esc, fmtNum, NOMBRES_TIPO } from './util.js';
import { GENEROS, edad, validarPerfil, crearPerfil, claveNombre, LARGO_NOMBRE, LARGO_NOTAS } from './perfiles.js';

const BUSCAR_DESDE = 6; // con más perfiles que esto aparece el buscador

const fechaHora = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' })
    + ' · ' + d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
};
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
export const inicial = (nombre) => (String(nombre || '?').trim()[0] || '?').toLocaleUpperCase('es');

/**
 * Diálogo de confirmación. Con `opciones` ([{valor, texto}]) muestra una lista para elegir.
 * Devuelve una promesa: null si se cancela; true, o el valor elegido, si se acepta.
 */
export function confirmar({ titulo, texto, accion, peligro = false, opciones = null }) {
  const velo = $('dialogo-confirmar');
  $('dc-titulo').textContent = titulo;
  $('dc-texto').textContent = texto;
  const sel = $('dc-opciones');
  sel.hidden = !opciones;
  sel.innerHTML = (opciones || []).map((o) => `<option value="${esc(o.valor)}">${esc(o.texto)}</option>`).join('');
  const ok = $('dc-aceptar');
  ok.textContent = accion;
  ok.className = peligro ? 'boton peligro confirmar' : 'boton principal';
  velo.hidden = false;
  (opciones ? sel : $('dc-cancelar')).focus(); // lo destructivo nunca queda con el foco
  return new Promise((listo) => {
    const cerrar = (valor) => {
      velo.hidden = true;
      $('dc-cancelar').onclick = null;
      ok.onclick = null;
      velo.onkeydown = null;
      listo(valor);
    };
    $('dc-cancelar').onclick = () => cerrar(null);
    ok.onclick = () => cerrar(opciones ? sel.value : true);
    velo.onkeydown = (e) => { if (e.key === 'Escape') cerrar(null); };
  });
}

/**
 * `app`: estado de la app (app.datos, app.perfil). `activar(perfil)`: cambia el perfil activo.
 * `alBorrarActivo()`: se llama si se borró el perfil que estaba activo.
 */
export function crearPantallaPerfiles(app, { activar, alBorrarActivo }) {
  let perfiles = [];
  let conteo = new Map(); // perfilId → {n, ultima}
  let modo = null;        // 'primero' | 'quien' | null
  let ficha = null;       // perfil que se edita (null = nuevo)

  async function cargar() {
    perfiles = await app.datos.listarPerfiles();
    conteo = new Map();
    for (const s of await app.datos.listarTodas()) {
      const c = conteo.get(s.perfilId) || { n: 0, ultima: null };
      c.n++;
      if (!c.ultima || s.fecha > c.ultima) c.ultima = s.fecha;
      conteo.set(s.perfilId, c);
    }
  }

  function detalle(p) {
    const partes = [];
    const e = edad(p.nacimiento);
    if (e !== null) partes.push(`${e} años`);
    const c = conteo.get(p.id);
    partes.push(c ? plural(c.n, 'sesión', 'sesiones') : 'sin sesiones');
    if (c?.ultima) partes.push(`última ${new Date(c.ultima).toLocaleDateString('es', { day: 'numeric', month: 'short' })}`);
    return partes.join(' · ');
  }

  function pintarLista() {
    const q = claveNombre($('pf-buscar').value);
    const lista = perfiles.filter((p) => !q || claveNombre(p.nombre).includes(q));
    $('pf-buscar').hidden = perfiles.length <= BUSCAR_DESDE;
    const cont = $('pf-lista');
    if (!perfiles.length) {
      cont.innerHTML = '<p class="vacio">Aún no hay perfiles.</p>';
      return;
    }
    if (!lista.length) {
      cont.innerHTML = '<p class="vacio">Ningún perfil con ese nombre.</p>';
      return;
    }
    cont.innerHTML = lista.map((p) => {
      const activo = app.perfil?.id === p.id;
      return `<div class="fila-perfil${activo ? ' activo' : ''}">
        <button type="button" class="pf-elegir" data-id="${esc(p.id)}" aria-label="Usar el perfil de ${esc(p.nombre)}">
          <span class="avatar" aria-hidden="true">${esc(inicial(p.nombre))}</span>
          <span class="fila-texto"><span class="fila-titulo">${esc(p.nombre)}${activo ? ' <span class="insignia">En uso</span>' : ''}</span>
          <span class="fila-sub">${esc(detalle(p))}</span></span>
        </button>
        <a class="boton secundario chico" href="#perfil/${encodeURIComponent(p.id)}" aria-label="Ver y editar el perfil de ${esc(p.nombre)}">Ver</a>
      </div>`;
    }).join('');
    cont.querySelectorAll('.pf-elegir').forEach((b) => b.addEventListener('click', async () => {
      const p = perfiles.find((x) => x.id === b.dataset.id);
      if (!p) return;
      await activar(p);
      location.hash = '#inicio';
    }));
  }

  /** Lista de perfiles. `nuevoModo`: 'quien' (¿quién va a usar la app?) o null. */
  async function mostrarLista(nuevoModo = null) {
    modo = nuevoModo;
    $('pf-titulo').textContent = modo === 'quien' ? '¿Quién va a usar la app?' : 'Perfiles';
    $('pf-intro').textContent = modo === 'quien'
      ? 'Toca tu nombre. Lo que midas ahora se guarda en ese perfil.'
      : 'Cada perfil guarda solo lo suyo: sesiones, ritmo y tendencia. Toca un nombre para usarlo.';
    $('pf-buscar').value = '';
    $('pf-lista').innerHTML = '<p class="vacio">Cargando…</p>';
    try {
      await cargar();
    } catch (e) {
      console.error(e);
      $('pf-lista').innerHTML = '<p class="vacio">No se pudieron leer los perfiles.</p>';
      return;
    }
    pintarLista();
  }

  // ---------------------------------------------------------------- ficha

  function pintarEdad() {
    const e = edad($('pe-nacimiento').value);
    $('pe-edad').textContent = e === null ? '' : `${e} años`;
  }

  function filaSesion(s) {
    const tipo = NOMBRES_TIPO[s.tipo] || s.tipo;
    const dur = Number.isFinite(s.minutos) && s.minutos > 0 ? ` · ${fmtNum(s.minutos, 1)} min` : '';
    const estado = s.enCurso ? ' · sin terminar' : s.parcial ? ' · incompleta' : '';
    return `<div class="fila-sesion">
      <div class="fila-texto"><span class="fila-titulo">${esc(tipo)}</span>
      <span class="fila-sub">${esc(fechaHora(s.fecha))}${esc(dur)}${esc(estado)}</span></div>
      <div class="acciones">
        ${perfiles.length > 1 ? `<button type="button" class="boton secundario chico" data-mover="${esc(s.id)}">Mover</button>` : ''}
        <button type="button" class="boton secundario chico" data-borrar="${esc(s.id)}">Borrar</button>
      </div>
    </div>`;
  }

  async function pintarSesiones() {
    const cont = $('pe-sesiones');
    let sesiones = [];
    try { sesiones = await app.datos.listarSesiones(ficha.id); } catch (e) { console.error(e); }
    $('pe-sesiones-titulo').textContent = `Sesiones (${sesiones.length})`;
    $('pe-borrar-nota').textContent = `Se borran el perfil de ${ficha.nombre}, ${sesiones.length ? `sus ${plural(sesiones.length, 'sesión', 'sesiones')} con sus latidos y ` : ''}su ritmo. `
      + 'No se puede deshacer. Si quieres guardarlo, antes descarga una copia en Ajustes.';
    cont.innerHTML = sesiones.length ? sesiones.map(filaSesion).join('') : '<p class="vacio">Este perfil aún no tiene sesiones.</p>';
    const porId = new Map(sesiones.map((s) => [s.id, s]));
    cont.querySelectorAll('[data-borrar]').forEach((b) => b.addEventListener('click', async () => {
      const s = porId.get(b.dataset.borrar);
      const ok = await confirmar({
        titulo: 'Borrar sesión',
        texto: `${NOMBRES_TIPO[s.tipo] || s.tipo} del ${fechaHora(s.fecha)}, de ${ficha.nombre}. Se borran también sus latidos. No se puede deshacer.`,
        accion: 'Borrar', peligro: true,
      });
      if (!ok) return;
      try { await app.datos.borrarSesion(s.id); } catch (e) { mensaje(`No se pudo borrar: ${e?.message || e}`, true); return; }
      mensaje('Sesión borrada.');
      await cargar();
      await pintarSesiones();
    }));
    cont.querySelectorAll('[data-mover]').forEach((b) => b.addEventListener('click', async () => {
      const s = porId.get(b.dataset.mover);
      const otros = perfiles.filter((p) => p.id !== ficha.id);
      const destino = await confirmar({
        titulo: 'Mover sesión',
        texto: `${NOMBRES_TIPO[s.tipo] || s.tipo} del ${fechaHora(s.fecha)}. ¿A qué perfil pertenece?`,
        accion: 'Mover', opciones: otros.map((p) => ({ valor: p.id, texto: p.nombre })),
      });
      const p = otros.find((x) => x.id === destino);
      if (!p) return;
      try { await app.datos.moverSesion(s.id, p); } catch (e) { mensaje(`No se pudo mover: ${e?.message || e}`, true); return; }
      mensaje(`Sesión movida a ${p.nombre}.`);
      await cargar();
      await pintarSesiones();
    }));
  }

  function mensaje(texto, error = false) {
    $('pe-msg').textContent = texto;
    $('pe-msg').classList.toggle('aviso-suave', error);
  }

  /** Ficha de un perfil (`id`) o de uno nuevo (`id` = 'nuevo'). */
  async function mostrarFicha(id) {
    mensaje('');
    try { await cargar(); } catch (e) { console.error(e); }
    ficha = id === 'nuevo' ? null : perfiles.find((p) => p.id === id) || null;
    if (id !== 'nuevo' && !ficha) { location.replace('#perfiles'); return; }
    const primero = !perfiles.length;
    $('pe-volver').hidden = primero;
    $('btn-pe-copia').hidden = !primero; // celular nuevo: recuperar todo de una copia
    $('pe-titulo').textContent = ficha ? ficha.nombre : primero ? 'Crea tu perfil' : 'Nuevo perfil';
    $('pe-intro').textContent = primero
      ? 'Solo hace falta un nombre. Tus sesiones, tu ritmo y tu tendencia se guardan en este perfil, en este celular.'
      : ficha ? '' : 'Solo el nombre es obligatorio.';
    $('pe-nombre').value = ficha?.nombre ?? '';
    $('pe-nacimiento').value = ficha?.nacimiento ?? '';
    $('pe-nacimiento').max = new Date().toISOString().slice(0, 10);
    $('pe-genero').value = ficha?.genero ?? '';
    $('pe-notas').value = ficha?.notas ?? '';
    pintarEdad();
    $('btn-pe-guardar').textContent = ficha ? 'Guardar cambios' : 'Crear perfil';
    const activo = ficha && app.perfil?.id === ficha.id;
    $('btn-pe-usar').hidden = !ficha || activo;
    $('pe-en-uso').hidden = !activo;
    $('pe-sesiones-caja').hidden = !ficha;
    $('pe-borrar-caja').hidden = !ficha;
    if (ficha) {
      await pintarSesiones();
    } else if (primero) {
      $('pe-nombre').focus();
    }
  }

  async function guardar() {
    const r = validarPerfil({
      id: ficha?.id, nombre: $('pe-nombre').value, nacimiento: $('pe-nacimiento').value,
      genero: $('pe-genero').value, notas: $('pe-notas').value,
    }, perfiles);
    if (!r.ok) { mensaje(r.error, true); return; }
    const p = ficha
      ? { ...ficha, ...r.perfil, actualizado: new Date().toISOString() }
      : crearPerfil(r.perfil);
    try {
      await app.datos.guardarPerfil(p);
    } catch (e) {
      mensaje(`No se pudo guardar: ${e?.message || e}`, true);
      return;
    }
    if (!ficha) {
      // un perfil nuevo queda en uso: es lo que se quiere al crearlo
      await activar(p);
      location.hash = '#inicio';
      return;
    }
    if (app.perfil?.id === p.id) await activar(p); // nombre nuevo en la barra
    ficha = p;
    $('pe-titulo').textContent = p.nombre;
    await pintarSesiones(); // el aviso de borrar lleva el nombre
    mensaje('Guardado.');
  }

  async function borrarPerfil() {
    if (!ficha) return;
    const n = conteo.get(ficha.id)?.n ?? 0;
    const ok = await confirmar({
      titulo: `Borrar el perfil de ${ficha.nombre}`,
      texto: `Se borran ${plural(n, 'sesión', 'sesiones')} con sus latidos y su ritmo. No se puede deshacer.`,
      accion: 'Borrar perfil', peligro: true,
    });
    if (!ok) return;
    try {
      await app.datos.borrarPerfil(ficha.id);
    } catch (e) {
      mensaje(`No se pudo borrar: ${e?.message || e}`, true);
      return;
    }
    if (app.perfil?.id === ficha.id) await alBorrarActivo();
    else location.hash = '#perfiles';
  }

  // ---------------------------------------------------------------- una sola vez

  $('pe-genero').innerHTML = GENEROS.map((g) => `<option value="${esc(g.id)}">${esc(g.nombre)}</option>`).join('');
  $('pe-nombre').maxLength = LARGO_NOMBRE;
  $('pe-notas').maxLength = LARGO_NOTAS;
  $('pf-buscar').addEventListener('input', pintarLista);
  $('pe-nacimiento').addEventListener('input', pintarEdad);
  $('pe-nombre').addEventListener('input', () => mensaje(''));
  $('btn-pe-guardar').addEventListener('click', guardar);
  $('pe-nombre').addEventListener('keydown', (e) => { if (e.key === 'Enter') guardar(); });
  $('btn-pe-usar').addEventListener('click', async () => {
    if (!ficha) return;
    await activar(ficha);
    location.hash = '#inicio';
  });
  $('btn-pe-borrar').addEventListener('click', borrarPerfil);
  $('btn-pe-copia').addEventListener('click', () => $('aj-cargar').click());

  return { mostrarLista, mostrarFicha };
}
