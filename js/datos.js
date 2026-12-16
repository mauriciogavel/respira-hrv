// Almacenamiento local en IndexedDB.
// Versión 2 (perfiles): cada sesión cuelga de un perfil con identificador (`perfilId`), no del nombre.
// El nombre de la base NO se cambia nunca: con otro nombre el celular perdería todo lo guardado.
import { migrarAPerfiles, prepararImportacion } from './perfiles.js';

const NOMBRE_BD = 'respira-hrv';
const VERSION_BD = 2;
// lo que se exporta y se carga en una copia (el almacén viejo `personas` queda en la base, sin uso)
const ALMACENES = ['perfiles', 'sesiones', 'segmentos', 'latidos', 'ajustes'];
const ALMACENES_V1 = ['personas', 'sesiones', 'segmentos', 'latidos', 'ajustes'];

const CLAVES = {
  perfiles: 'id', personas: 'nombre', sesiones: 'id', ajustes: 'clave', latidos: 'sesionId', segmentos: 'sesionId',
};

// Valida una copia de respaldo antes de tocar la base. No devuelve nada; lanza Error en español.
export function validarRespaldo(obj) {
  if (!obj || typeof obj !== 'object' || (obj.version !== 1 && obj.version !== 2)) {
    throw new Error('El archivo no es una copia válida (versión no reconocida).');
  }
  for (const a of obj.version === 1 ? ALMACENES_V1 : ALMACENES) {
    if (obj[a] === undefined) continue;
    if (!Array.isArray(obj[a])) {
      throw new Error(`El archivo está dañado: «${a}» debería ser una lista.`);
    }
    const k = CLAVES[a];
    obj[a].forEach((r, i) => {
      if (!r || typeof r !== 'object' || r[k] === undefined || r[k] === null || r[k] === '') {
        throw new Error(`El archivo está dañado: en «${a}», el registro ${i + 1} no tiene «${k}».`);
      }
    });
  }
}

const pedido = (req) =>
  new Promise((ok, fallo) => {
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fallo(req.error);
  });

const transaccion = (tx) =>
  new Promise((ok, fallo) => {
    tx.oncomplete = () => ok();
    tx.onerror = () => fallo(tx.error);
    tx.onabort = () => fallo(tx.error || new Error('Transacción cancelada'));
  });

function abrirBD() {
  return new Promise((ok, fallo) => {
    const req = indexedDB.open(NOMBRE_BD, VERSION_BD);
    req.onupgradeneeded = (ev) => {
      const bd = req.result;
      const tx = req.transaction;
      // cada versión nueva agrega aquí sus cambios, sin tocar lo que ya existe
      if (ev.oldVersion < 1) {
        bd.createObjectStore('personas', { keyPath: 'nombre' });
        bd.createObjectStore('sesiones', { keyPath: 'id' }).createIndex('persona', 'persona');
        bd.createObjectStore('segmentos', { autoIncrement: true }).createIndex('sesionId', 'sesionId');
        bd.createObjectStore('latidos', { autoIncrement: true }).createIndex('sesionId', 'sesionId');
        bd.createObjectStore('ajustes', { keyPath: 'clave' });
      }
      if (ev.oldVersion < 2) {
        bd.createObjectStore('perfiles', { keyPath: 'id' });
        tx.objectStore('sesiones').createIndex('perfilId', 'perfilId');
        if (ev.oldVersion >= 1) migrarV1(tx);
      }
    };
    req.onblocked = () => fallo(new Error(
      'La app está abierta en otra pestaña con una versión anterior. Ciérrala y vuelve a abrir esta.'));
    req.onsuccess = () => {
      const bd = req.result;
      bd.onversionchange = () => bd.close(); // deja actualizar a una pestaña con una versión nueva
      ok(bd);
    };
    req.onerror = () => fallo(req.error);
  });
}

/**
 * De la versión 1 a la 2, dentro de la misma transacción de la actualización: si algo falla, la
 * actualización entera se cancela y la base queda como estaba. Solo agrega: cada sesión gana
 * `perfilId` y se crean los perfiles y los ritmos por identificador; nada se borra.
 */
function migrarV1(tx) {
  const leer = (almacen) => tx.objectStore(almacen).getAll();
  const pedidos = { sesiones: leer('sesiones'), personas: leer('personas'), ajustes: leer('ajustes') };
  let faltan = 3;
  for (const r of Object.values(pedidos)) {
    r.onsuccess = () => {
      if (--faltan) return;
      try {
        const m = migrarAPerfiles({
          sesiones: pedidos.sesiones.result, personas: pedidos.personas.result, ajustes: pedidos.ajustes.result,
        });
        for (const p of m.perfiles) tx.objectStore('perfiles').put(p);
        for (const s of m.sesiones) tx.objectStore('sesiones').put(s);
        for (const a of m.ajustes) tx.objectStore('ajustes').put(a);
      } catch (e) {
        console.error('No se pudo pasar a perfiles', e);
        tx.abort();
      }
    };
  }
}

export async function abrirDatos() {
  try { await navigator.storage?.persist?.(); } catch { /* ignorar */ }
  const bd = await abrirBD();

  async function poner(almacen, valores) {
    const tx = bd.transaction(almacen, 'readwrite');
    const st = tx.objectStore(almacen);
    for (const v of valores) st.put(v);
    await transaccion(tx);
  }

  const todos = (almacen) => pedido(bd.transaction(almacen).objectStore(almacen).getAll());
  const porSesion = (almacen, sesionId) =>
    pedido(bd.transaction(almacen).objectStore(almacen).index('sesionId').getAll(sesionId));

  /** Dentro de `tx`: borra estas sesiones con sus latidos y segmentos. */
  async function borrarDentro(tx, ids) {
    const claves = await Promise.all(ids.flatMap((id) => ['latidos', 'segmentos'].map((a) => (
      pedido(tx.objectStore(a).index('sesionId').getAllKeys(IDBKeyRange.only(id))).then((ks) => [a, ks])))));
    for (const [a, ks] of claves) for (const k of ks) tx.objectStore(a).delete(k);
    for (const id of ids) tx.objectStore('sesiones').delete(id);
  }

  return {
    async guardarSesion(s) {
      if (!s?.perfilId) throw new Error('La sesión no tiene perfil: no se guarda para no mezclar datos.');
      await poner('sesiones', [s]);
    },

    agregarLatidos: (sesionId, lista) =>
      poner('latidos', lista.map((l) => ({ ...l, sesionId }))),

    guardarSegmentos: (lista) => poner('segmentos', lista),

    /** Cambia todos los segmentos de una sesión por `lista` (en una sola transacción). */
    async reemplazarSegmentos(sesionId, lista) {
      const tx = bd.transaction('segmentos', 'readwrite');
      const st = tx.objectStore('segmentos');
      const fin = transaccion(tx);
      fin.catch(() => {}); // si getAllKeys falla, el error sale por aquí abajo; sin promesa sin manejar
      const claves = await pedido(st.index('sesionId').getAllKeys(IDBKeyRange.only(sesionId)));
      for (const k of claves) st.delete(k);
      for (const g of lista) st.put(g);
      await fin;
    },

    /** Sesiones de un perfil, de la más nueva a la más vieja. Sin perfil, ninguna (nunca todas). */
    async listarSesiones(perfilId) {
      if (!perfilId) return [];
      const r = await pedido(
        bd.transaction('sesiones').objectStore('sesiones').index('perfilId').getAll(IDBKeyRange.only(perfilId)),
      );
      return r.sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0));
    },

    /** Todas las sesiones, de todos los perfiles (para completar las que quedaron en curso). */
    listarTodas: () => todos('sesiones'),

    /** Perfiles por nombre. */
    async listarPerfiles() {
      return (await todos('perfiles')).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    },

    /** Guarda un perfil. Si cambió el nombre, también se cambia en sus sesiones (para los CSV). */
    async guardarPerfil(p) {
      const tx = bd.transaction(['perfiles', 'sesiones'], 'readwrite');
      const fin = transaccion(tx);
      fin.catch(() => {});
      const st = tx.objectStore('perfiles');
      const antes = await pedido(st.get(p.id));
      st.put(p);
      if (antes && antes.nombre !== p.nombre) {
        const ss = tx.objectStore('sesiones');
        const lista = await pedido(ss.index('perfilId').getAll(IDBKeyRange.only(p.id)));
        for (const s of lista) ss.put({ ...s, persona: p.nombre });
      }
      await fin;
    },

    /** Borra una sesión con sus latidos y segmentos. */
    async borrarSesion(id) {
      const tx = bd.transaction(['sesiones', 'latidos', 'segmentos'], 'readwrite');
      const fin = transaccion(tx);
      fin.catch(() => {});
      await borrarDentro(tx, [id]);
      await fin;
    },

    /** Pasa una sesión a otro perfil (con su nombre). */
    async moverSesion(id, perfil) {
      const tx = bd.transaction('sesiones', 'readwrite');
      const fin = transaccion(tx);
      fin.catch(() => {});
      const st = tx.objectStore('sesiones');
      const s = await pedido(st.get(id));
      if (!s) throw new Error('La sesión ya no existe.');
      st.put({ ...s, perfilId: perfil.id, persona: perfil.nombre });
      await fin;
    },

    /** Borra un perfil con todas sus sesiones, latidos, segmentos y su ritmo. */
    async borrarPerfil(perfilId) {
      if (!perfilId) throw new Error('Falta el perfil.');
      const tx = bd.transaction(['perfiles', 'sesiones', 'latidos', 'segmentos', 'ajustes'], 'readwrite');
      const fin = transaccion(tx);
      fin.catch(() => {});
      const ids = await pedido(tx.objectStore('sesiones').index('perfilId').getAllKeys(IDBKeyRange.only(perfilId)));
      await borrarDentro(tx, ids);
      tx.objectStore('ajustes').delete(`ritmo:${perfilId}`);
      tx.objectStore('perfiles').delete(perfilId);
      await fin;
      return ids.length;
    },

    latidosDe: (sesionId) => porSesion('latidos', sesionId),
    segmentosDe: (sesionId) => porSesion('segmentos', sesionId),

    async miRitmo(perfilId) {
      if (!perfilId) return { actual: null, anterior: null };
      const reg = await pedido(
        bd.transaction('ajustes').objectStore('ajustes').get(`ritmo:${perfilId}`),
      );
      const h = reg?.historial || [];
      return {
        actual: h.length ? h[h.length - 1] : null,
        anterior: h.length > 1 ? h[h.length - 2] : null,
      };
    },

    async guardarMiRitmo(perfilId, ritmo, fecha) {
      if (!perfilId) throw new Error('Falta el perfil.');
      const clave = `ritmo:${perfilId}`;
      const tx = bd.transaction('ajustes', 'readwrite');
      const st = tx.objectStore('ajustes');
      const fin = transaccion(tx);
      const reg = (await pedido(st.get(clave))) || { clave, historial: [] };
      reg.historial.push({ ritmo, fecha });
      st.put(reg);
      await fin;
    },

    async leerAjuste(clave, porDefecto = null) {
      const reg = await pedido(bd.transaction('ajustes').objectStore('ajustes').get(clave));
      return reg && 'valor' in reg ? reg.valor : porDefecto;
    },

    guardarAjuste: (clave, valor) => poner('ajustes', [{ clave, valor }]),

    async exportarJSON() {
      const [perfiles, sesiones, segmentos, latidos, ajustes] = await Promise.all(
        ALMACENES.map(todos),
      );
      return {
        version: 2,
        exportado: new Date().toISOString(),
        perfiles, sesiones, segmentos, latidos, ajustes,
      };
    },

    /** Carga una copia (con perfiles o de antes). Devuelve {sesiones, perfilesNuevos}. */
    async importarJSON(original) {
      validarRespaldo(original);
      let obj;
      try {
        const duenos = new Map((await todos('sesiones')).map((x) => [x.id, x.perfilId]));
        obj = prepararImportacion(original, await todos('perfiles'), { duenos });
      } catch (e) {
        throw new Error('No se pudo importar la copia: ' + (e?.message || e));
      }
      let tx;
      let fin;
      try {
        tx = bd.transaction(ALMACENES, 'readwrite');
        fin = transaccion(tx);
      } catch (e) {
        throw new Error('No se pudo importar la copia: ' + (e?.message || e));
      }
      const abortar = (e) => {
        try { tx.abort(); } catch { /* ya cerrada */ }
        fin.catch(() => {});
        return new Error('No se pudo importar la copia: ' + (e?.message || e));
      };
      try {
        // 1) claves viejas de latidos/segmentos que el archivo reemplaza (sin cursores)
        const pendientes = [];
        for (const a of ['latidos', 'segmentos']) {
          const ids = new Set((obj[a] || []).map((x) => x.sesionId));
          const st = tx.objectStore(a);
          for (const id of ids) {
            pendientes.push({ st, req: st.index('sesionId').getAllKeys(IDBKeyRange.only(id)) });
          }
        }
        // 2) con todas las claves en mano: primero los delete, luego los put (orden de la cola)
        const aplicar = () => {
          try {
            for (const { st, req } of pendientes) for (const k of req.result) st.delete(k);
            for (const a of ALMACENES) {
              const st = tx.objectStore(a);
              for (const v of obj[a] || []) st.put(v);
            }
          } catch (e) {
            abortar(e);
          }
        };
        let faltan = pendientes.length;
        if (faltan === 0) aplicar();
        for (const { req } of pendientes) {
          req.onsuccess = () => { if (--faltan === 0) aplicar(); };
        }
      } catch (e) {
        throw abortar(e);
      }
      await fin;
      return { sesiones: obj.sesiones.length, perfilesNuevos: obj.perfiles.length };
    },
  };
}
