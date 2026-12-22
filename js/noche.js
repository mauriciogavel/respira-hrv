// Noche: el pulso de toda una noche, grabado por la parte nativa de la APK con la pantalla apagada.
// Lógica sin DOM. Solo se informa lo que se mide (pulso, intervalos entre latidos) y promedios simples
// calculados con ellos; nada de fases del sueño.
import { crearFiltro, rmssd } from './calc.js';
import { VERSION_METRICAS } from './sesion.js';

const SALTO_RELOJ_S = 3;       // igual que sesion.js: atraso del reloj de latidos que se corrige con la hora real
const RR_MAX_RELOJ = 3000;     // R-R mayores no suman al reloj
export const VENTANA_S = 300;  // promedios de 5 minutos
export const COBERTURA_VENTANA = 0.6; // una ventana cuenta si tiene latidos buenos en ≥ 60 % de su tiempo
export const COBERTURA_PARCIAL = 0.5; // menos que esto en toda la noche: queda incompleta
const MIN_LATIDOS_VENTANA = 50;

const tres = (x) => Math.round(x * 1000) / 1000;
const media = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/**
 * Lee el archivo de la noche: una línea por paquete «llegada_ms,pulso,rr1;rr2», con los R-R en
 * 1/1024 s, tal como los manda la banda. Las líneas dañadas se saltan.
 */
export function leerPaquetes(texto) {
  const paquetes = [];
  for (const linea of String(texto || '').split('\n')) {
    const [llegada, pulso, rrs = ''] = linea.trim().split(',');
    const t = Number(llegada);
    const p = Number(pulso);
    if (!linea.trim() || !Number.isFinite(t) || !Number.isFinite(p)) continue;
    const rr = rrs ? rrs.split(';').map(Number).filter((x) => Number.isFinite(x) && x > 0).map((x) => x * 1000 / 1024) : [];
    paquetes.push({ llegada: t, pulso: p, rr });
  }
  return paquetes.sort((a, b) => a.llegada - b.llegada);
}

/** Promedios por ventana de 5 minutos: {t, pulso, rmssd, cobertura}; pulso y rmssd null si faltan datos. */
export function ventanasNoche(aceptados, duracion) {
  const n = Math.max(1, Math.ceil(duracion / VENTANA_S));
  const grupos = Array.from({ length: n }, () => []);
  for (const l of aceptados) {
    const i = Math.min(n - 1, Math.max(0, Math.floor(l.t / VENTANA_S)));
    grupos[i].push(l.rr);
  }
  return grupos.map((rr, i) => {
    const largo = Math.min(VENTANA_S, duracion - i * VENTANA_S);
    const cobertura = largo > 0 ? Math.min(1, rr.reduce((a, b) => a + b, 0) / 1000 / largo) : 0;
    const buena = cobertura >= COBERTURA_VENTANA && rr.length >= MIN_LATIDOS_VENTANA;
    return {
      t: i * VENTANA_S,
      pulso: buena ? 60000 / media(rr) : null,
      rmssd: buena ? rmssd(rr) : null,
      cobertura: tres(cobertura),
    };
  });
}

/**
 * Arma la sesión «noche» y sus latidos (con la misma forma que los de las demás sesiones).
 * `inicio` y `fin` en milisegundos de reloj; `paquetes` de leerPaquetes.
 */
export function armarNoche({ perfilId, persona = '', inicio, fin, paquetes }) {
  if (!perfilId) throw new Error('La noche no tiene perfil: no se guarda para no mezclar datos.');
  const id = `${new Date(inicio).toISOString()}_noche`;
  const filtro = crearFiltro();
  const latidos = [];
  const huecos = [];
  let reloj = 0;
  let descartados = 0;
  for (const p of paquetes) {
    const pared = (p.llegada - inicio) / 1000;
    if (pared < 0) continue;
    if (pared - reloj > SALTO_RELOJ_S) {
      huecos.push({ desde: tres(reloj), hasta: tres(pared) });
      reloj = pared;
    }
    const llegada = tres(pared);
    for (const rr of p.rr) {
      if (rr <= RR_MAX_RELOJ) reloj += rr / 1000;
      const aceptado = filtro(rr);
      if (!aceptado) descartados++;
      latidos.push({
        sesionId: id, t: tres(reloj), rr, aceptado, pulso: p.pulso,
        fase: 'libre', color: null, ritmo: null, llegada,
      });
    }
  }
  const ultimo = latidos.length ? latidos[latidos.length - 1].t : 0;
  // la duración la da el reloj (inicio → fin); un latido que tras un hueco cae un poco después cuenta en la última ventana
  const duracion = fin > inicio ? (fin - inicio) / 1000 : Math.max(ultimo, 0);
  const aceptados = latidos.filter((l) => l.aceptado);
  const cobertura = duracion > 0 ? Math.min(1, aceptados.reduce((a, l) => a + l.rr, 0) / 1000 / duracion) : 0;
  const serie = ventanasNoche(aceptados, duracion);
  const buenas = serie.filter((v) => v.pulso !== null);
  const masBaja = buenas.reduce((m, v) => (m === null || v.pulso < m.pulso ? v : m), null);
  const mediaRr = media(aceptados.map((l) => l.rr));
  const resumen = {
    pulsoMedio: mediaRr ? 60000 / mediaRr : null,
    rmssd: media(buenas.map((v) => v.rmssd)),     // promedio de los RMSSD de 5 minutos
    coherenciaMedia: null,
    descartados,
    noche: {
      pulsoMinimo: masBaja ? masBaja.pulso : null, // el promedio de 5 minutos más bajo
      pulsoMinimoT: masBaja ? masBaja.t : null,
      horasConDatos: (buenas.length * VENTANA_S) / 3600,
      serie,
    },
  };
  const sesion = {
    id, perfilId, persona,
    fecha: new Date(inicio).toISOString(),
    tipo: 'noche',
    inicio, fin,
    color: null, colores: null, ritmo: null, adaptativo: false,
    minutosPlan: null,
    minutos: Math.round(duracion / 6) / 10,
    duracion_s: Math.round(duracion * 10) / 10,
    cobertura: tres(cobertura),
    parcial: cobertura < COBERTURA_PARCIAL,
    faltaronDatos: cobertura < 0.8,
    coherenciasPorSegundo: [], huecos, cambiosRitmo: [], guia: [], marcas: [], coherenciaSerie: [],
    resumen,
    versionMetricas: VERSION_METRICAS, // ya calculada: el recálculo de sesiones viejas no la toca
  };
  return { sesion, latidos };
}
