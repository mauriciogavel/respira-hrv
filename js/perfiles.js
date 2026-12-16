// Perfiles de usuario: cada persona que usa la app tiene un identificador propio, y sus sesiones,
// su ritmo y su tendencia cuelgan de ese identificador (nunca del nombre). Sin DOM: se prueba en Node.

export const GENEROS = [
  { id: '', nombre: 'Sin indicar' },
  { id: 'femenino', nombre: 'Femenino' },
  { id: 'masculino', nombre: 'Masculino' },
  { id: 'otro', nombre: 'Otro' },
];

export const LARGO_NOMBRE = 40;
export const LARGO_NOTAS = 1000;
export const NOMBRE_SIN_NOMBRE = 'Sin nombre';

/** Identificador único. En navegadores sin randomUUID, uno al azar de 128 bits con el mismo formato. */
export function nuevoId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const b = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Nombre limpio: sin espacios de sobra y con el largo máximo. */
export const limpiarNombre = (n) => String(n ?? '').trim().replace(/\s+/g, ' ').slice(0, LARGO_NOMBRE);

/** Para comparar nombres: sin mayúsculas ni tildes («Andrés» = «andres»). */
export const claveNombre = (n) => limpiarNombre(n).toLocaleLowerCase('es').normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Edad cumplida en años a la fecha `hoy`, o null si la fecha no sirve (vacía, futura o de hace más de 120 años). */
export function edad(nacimiento, hoy = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(nacimiento ?? ''));
  if (!m) return null;
  const [a, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const f = new Date(a, mes - 1, dia);
  if (f.getFullYear() !== a || f.getMonth() !== mes - 1 || f.getDate() !== dia) return null; // 31 de febrero
  let e = hoy.getFullYear() - a;
  if (hoy.getMonth() < mes - 1 || (hoy.getMonth() === mes - 1 && hoy.getDate() < dia)) e--;
  return e >= 0 && e <= 120 ? e : null;
}

/**
 * Revisa los datos de un perfil antes de guardarlo. Devuelve {ok, error, perfil} con los campos limpios.
 * `otros`: los perfiles que ya existen (para no repetir nombre).
 */
export function validarPerfil(datos, otros = [], hoy = new Date()) {
  const nombre = limpiarNombre(datos?.nombre);
  if (!nombre) return { ok: false, error: 'Escribe un nombre.' };
  const repetido = otros.find((p) => p.id !== datos?.id && claveNombre(p.nombre) === claveNombre(nombre));
  if (repetido) {
    return { ok: false, error: `Ya hay un perfil llamado ${repetido.nombre}. Usa otro nombre (por ejemplo, con la inicial del apellido).` };
  }
  const nacimiento = String(datos?.nacimiento ?? '').trim();
  if (nacimiento && edad(nacimiento, hoy) === null) return { ok: false, error: 'Revisa la fecha de nacimiento.' };
  const genero = GENEROS.some((g) => g.id === datos?.genero) ? datos.genero : '';
  const notas = String(datos?.notas ?? '').trim().slice(0, LARGO_NOTAS);
  return { ok: true, perfil: { nombre, nacimiento: nacimiento || null, genero, notas } };
}

/** Perfil nuevo con su identificador y fechas. */
export function crearPerfil(campos, { ahora = new Date(), id = nuevoId() } = {}) {
  const t = ahora.toISOString();
  return { id, nombre: limpiarNombre(campos.nombre), nacimiento: campos.nacimiento ?? null, genero: campos.genero ?? '',
    notas: campos.notas ?? '', creado: t, actualizado: t };
}

/** Si dos sesiones son del mismo perfil. Las que aún no tienen perfil se comparan por el nombre. */
export function mismoPerfil(a, b) {
  if (a?.perfilId || b?.perfilId) return !!a?.perfilId && a.perfilId === b?.perfilId;
  return (a?.persona ?? '') === (b?.persona ?? '');
}

/**
 * Pasa los datos de antes de los perfiles (todo colgado del nombre) a perfiles con identificador.
 * No borra nada: solo agrega. Entra lo que hay en la base:
 *   {sesiones, personas: [{nombre}], ajustes: [{clave, valor | historial}]}
 * y devuelve {perfiles, sesiones (solo las que cambian), ajustes (solo los nuevos), activoId}.
 *  - Un perfil por cada nombre distinto (sin importar mayúsculas ni tildes) de sesiones, personas,
 *    el nombre activo y los ritmos guardados. Sesiones sin nombre → perfil «Sin nombre».
 *  - Cada sesión recibe `perfilId`; su `persona` (el nombre) queda igual.
 *  - `ritmo:<nombre>` se copia a `ritmo:<id>`; `perfil-activo` apunta al perfil del nombre activo.
 */
export function migrarAPerfiles({ sesiones = [], personas = [], ajustes = [] }, { ahora = new Date(), crearId = nuevoId } = {}) {
  const porClave = new Map(); // claveNombre → perfil
  const perfilDe = (nombre) => {
    const n = limpiarNombre(nombre) || NOMBRE_SIN_NOMBRE;
    const k = claveNombre(n);
    if (!porClave.has(k)) porClave.set(k, crearPerfil({ nombre: n }, { ahora, id: crearId() }));
    return porClave.get(k);
  };

  const ajuste = (clave) => ajustes.find((a) => a?.clave === clave);
  const activo = ajuste('persona')?.valor;
  if (typeof activo === 'string' && limpiarNombre(activo)) perfilDe(activo);
  for (const p of personas) if (limpiarNombre(p?.nombre)) perfilDe(p.nombre);

  const sesionesNuevas = [];
  for (const s of sesiones) {
    if (!s || s.perfilId) continue;
    sesionesNuevas.push({ ...s, perfilId: perfilDe(s.persona).id });
  }

  const ajustesNuevos = [];
  for (const a of ajustes) {
    const m = /^ritmo:(.*)$/s.exec(a?.clave ?? '');
    if (!m || !limpiarNombre(m[1])) continue;
    const p = perfilDe(m[1]);
    if (ajustes.some((x) => x?.clave === `ritmo:${p.id}`)) continue;
    ajustesNuevos.push({ ...structuredClone(a), clave: `ritmo:${p.id}` });
  }

  const perfiles = [...porClave.values()];
  let activoId = null;
  if (typeof activo === 'string' && limpiarNombre(activo)) activoId = porClave.get(claveNombre(activo)).id;
  else if (perfiles.length === 1) activoId = perfiles[0].id;
  if (activoId) ajustesNuevos.push({ clave: 'perfil-activo', valor: activoId });
  return { perfiles, sesiones: sesionesNuevas, ajustes: ajustesNuevos, activoId };
}

/**
 * Prepara una copia de seguridad para cargarla en una base con perfiles. Cargar una copia suma, nunca
 * cambia de dueño lo que ya está en el celular:
 * - Una sesión que ya existe (mismo id) se queda en el perfil que tiene ahora (`duenos`: id → perfilId).
 * - Un perfil que ya existe (mismo id) no se reemplaza por el de la copia.
 * - Copia con perfiles (versión 2): los perfiles nuevos van tal cual.
 * - Copia de antes (versión 1): cada nombre va al perfil existente con ese nombre o a uno nuevo (solo si
 *   trae sesiones nuevas); `ritmo:<nombre>` pasa a `ritmo:<id>` si hay un perfil con ese nombre.
 * - No se cargan `persona` ni `perfil-activo`: cargar una copia no cambia quién está usando la app.
 * Devuelve el objeto listo para escribir: {perfiles (solo los nuevos), sesiones, segmentos, latidos, ajustes}.
 */
export function prepararImportacion(obj, existentes = [], { ahora = new Date(), crearId = nuevoId, duenos = new Map() } = {}) {
  const fuera = (a) => a?.clave === 'persona' || a?.clave === 'perfil-activo';
  const base = { segmentos: obj.segmentos || [], latidos: obj.latidos || [] };
  const idsExistentes = new Set(existentes.map((p) => p.id));
  const nombreDe = new Map(existentes.map((p) => [p.id, p.nombre]));
  const conDueno = (s) => {
    const id = duenos.get(s.id);
    return id ? { ...s, perfilId: id, persona: nombreDe.get(id) ?? s.persona } : null;
  };

  if (obj.version >= 2) {
    const perfiles = (obj.perfiles || []).filter((p) => !idsExistentes.has(p.id));
    const conocidos = new Set([...idsExistentes, ...perfiles.map((p) => p.id)]);
    const sesiones = (obj.sesiones || []).map((s) => conDueno(s) || s);
    // una sesión sin perfil en una copia nueva no debería existir: se rechaza en vez de mezclarla
    const huerfana = sesiones.find((s) => !s.perfilId || !conocidos.has(s.perfilId));
    if (huerfana) throw new Error(`El archivo está dañado: la sesión ${huerfana.id} no tiene un perfil conocido.`);
    return { ...base, perfiles, sesiones, ajustes: (obj.ajustes || []).filter((a) => !fuera(a)) };
  }

  const porClave = new Map(existentes.map((p) => [claveNombre(p.nombre), p]));
  const nuevos = [];
  const perfilDe = (nombre, crear) => {
    const n = limpiarNombre(nombre) || NOMBRE_SIN_NOMBRE;
    const k = claveNombre(n);
    if (!porClave.has(k) && crear) {
      const p = crearPerfil({ nombre: n }, { ahora, id: crearId() });
      porClave.set(k, p);
      nuevos.push(p);
    }
    return porClave.get(k) || null;
  };
  const sesiones = (obj.sesiones || []).map((s) => conDueno(s) || { ...s, perfilId: perfilDe(s.persona, true).id });
  const ajustes = [];
  for (const a of obj.ajustes || []) {
    if (fuera(a)) continue;
    const m = /^ritmo:(.*)$/s.exec(a?.clave ?? '');
    if (m) {
      const p = limpiarNombre(m[1]) ? perfilDe(m[1], false) : null;
      if (p) ajustes.push({ ...a, clave: `ritmo:${p.id}` });
      continue;
    }
    ajustes.push(a);
  }
  return { ...base, perfiles: nuevos, sesiones, ajustes };
}
