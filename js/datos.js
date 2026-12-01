// Almacenamiento local en IndexedDB.
const NOMBRE_BD = 'respira-hrv';
const VERSION_BD = 1;
const ALMACENES = ['personas', 'sesiones', 'segmentos', 'latidos', 'ajustes'];

const CLAVES = { personas: 'nombre', sesiones: 'id', ajustes: 'clave', latidos: 'sesionId', segmentos: 'sesionId' };

// Valida una copia de respaldo antes de tocar la base. No devuelve nada; lanza Error en español.
export function validarRespaldo(obj) {
  if (!obj || typeof obj !== 'object' || obj.version !== 1) {
    throw new Error('El archivo no es una copia válida (versión no reconocida).');
  }
  for (const a of ALMACENES) {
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
    req.onupgradeneeded = () => {
      const bd = req.result;
      bd.createObjectStore('personas', { keyPath: 'nombre' });
      bd.createObjectStore('sesiones', { keyPath: 'id' }).createIndex('persona', 'persona');
      bd.createObjectStore('segmentos', { autoIncrement: true }).createIndex('sesionId', 'sesionId');
      bd.createObjectStore('latidos', { autoIncrement: true }).createIndex('sesionId', 'sesionId');
      bd.createObjectStore('ajustes', { keyPath: 'clave' });
    };
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fallo(req.error);
  });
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

  return {
    async guardarSesion(s) {
      await poner('sesiones', [s]);
      if (s.persona) await poner('personas', [{ nombre: s.persona }]);
    },

    agregarLatidos: (sesionId, lista) =>
      poner('latidos', lista.map((l) => ({ ...l, sesionId }))),

    guardarSegmentos: (lista) => poner('segmentos', lista),

    async listarSesiones(persona) {
      const r = await pedido(
        bd.transaction('sesiones').objectStore('sesiones').index('persona').getAll(persona),
      );
      return r.sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0));
    },

    latidosDe: (sesionId) => porSesion('latidos', sesionId),
    segmentosDe: (sesionId) => porSesion('segmentos', sesionId),

    async miRitmo(persona) {
      const reg = await pedido(
        bd.transaction('ajustes').objectStore('ajustes').get(`ritmo:${persona}`),
      );
      const h = reg?.historial || [];
      return {
        actual: h.length ? h[h.length - 1] : null,
        anterior: h.length > 1 ? h[h.length - 2] : null,
      };
    },

    async guardarMiRitmo(persona, ritmo, fecha) {
      const clave = `ritmo:${persona}`;
      const tx = bd.transaction('ajustes', 'readwrite');
      const st = tx.objectStore('ajustes');
      const fin = transaccion(tx);
      const reg = (await pedido(st.get(clave))) || { clave, historial: [] };
      reg.historial.push({ ritmo, fecha });
      st.put(reg);
      await fin;
    },

    async exportarJSON() {
      const [personas, sesiones, segmentos, latidos, ajustes] = await Promise.all(
        ALMACENES.map(todos),
      );
      return {
        version: 1,
        exportado: new Date().toISOString(),
        personas, sesiones, segmentos, latidos, ajustes,
      };
    },

    async importarJSON(obj) {
      validarRespaldo(obj);
      const tx = bd.transaction(ALMACENES, 'readwrite');
      const fin = transaccion(tx);
      try {
        // latidos y segmentos usan clave automática: se reemplazan solo las sesiones que el archivo trae
        for (const a of ['latidos', 'segmentos']) {
          const ids = new Set((obj[a] || []).map((x) => x.sesionId));
          const st = tx.objectStore(a);
          for (const id of ids) {
            st.index('sesionId').openKeyCursor(IDBKeyRange.only(id)).onsuccess = (e) => {
              const c = e.target.result;
              if (c) { st.delete(c.primaryKey); c.continue(); }
            };
          }
        }
        for (const a of ALMACENES) {
          const st = tx.objectStore(a);
          for (const v of obj[a] || []) st.put(v);
        }
      } catch (e) {
        try { tx.abort(); } catch { /* ya cerrada */ }
        fin.catch(() => {});
        throw new Error('No se pudo importar la copia: ' + (e?.message || e));
      }
      await fin;
    },
  };
}
