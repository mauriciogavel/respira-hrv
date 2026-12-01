// Almacén en memoria con la misma interfaz que datos.js. Lo usa el modo demostración:
// nada de una sesión de demostración se escribe en el almacenamiento del celular.

const copia = (x) => structuredClone(x);
const masNuevaPrimero = (a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0);

export function crearDatosMemoria() {
  const sesiones = new Map();
  const latidos = [];
  const segmentos = [];
  const ajustes = new Map();
  const personas = new Set();

  return {
    async guardarSesion(s) {
      sesiones.set(s.id, copia(s));
      if (s.persona) personas.add(s.persona);
    },
    async agregarLatidos(sesionId, lista) {
      for (const l of lista) latidos.push({ ...copia(l), sesionId });
    },
    async guardarSegmentos(lista) { segmentos.push(...copia(lista)); },
    async reemplazarSegmentos(sesionId, lista) {
      for (let i = segmentos.length - 1; i >= 0; i--) if (segmentos[i].sesionId === sesionId) segmentos.splice(i, 1);
      segmentos.push(...copia(lista));
    },
    async listarSesiones(persona) {
      return [...sesiones.values()].filter((s) => s.persona === persona).map(copia).sort(masNuevaPrimero);
    },
    async listarTodas() { return [...sesiones.values()].map(copia); },
    async listarPersonas() { return [...personas]; },
    async latidosDe(sesionId) { return latidos.filter((l) => l.sesionId === sesionId).map(copia); },
    async segmentosDe(sesionId) { return segmentos.filter((g) => g.sesionId === sesionId).map(copia); },
    async miRitmo(persona) {
      const h = ajustes.get(`ritmo:${persona}`)?.historial || [];
      return {
        actual: h.length ? copia(h[h.length - 1]) : null,
        anterior: h.length > 1 ? copia(h[h.length - 2]) : null,
      };
    },
    async guardarMiRitmo(persona, ritmo, fecha) {
      const clave = `ritmo:${persona}`;
      const reg = ajustes.get(clave) || { clave, historial: [] };
      reg.historial.push({ ritmo, fecha });
      ajustes.set(clave, reg);
    },
    async leerAjuste(clave, porDefecto = null) {
      const reg = ajustes.get(clave);
      return reg && 'valor' in reg ? copia(reg.valor) : porDefecto;
    },
    async guardarAjuste(clave, valor) { ajustes.set(clave, { clave, valor: copia(valor) }); },
    async exportarJSON() {
      return copia({
        version: 1, exportado: new Date().toISOString(), personas: [...personas].map((nombre) => ({ nombre })),
        sesiones: [...sesiones.values()], segmentos, latidos, ajustes: [...ajustes.values()],
      });
    },
    async importarJSON() { throw new Error('En el modo demostración no se cargan copias.'); },
  };
}

/** Qué almacén usa una sesión: en demostración, siempre el de memoria. */
export const datosDeSesion = (demo, reales, memoria) => (demo ? memoria : reales);
