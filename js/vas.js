// Prueba VAS (señal vascular autonómica): motor sin DOM y análisis. Se prueba en Node.
//
// La sesión tiene una base de 2 min (solo respiración guiada) y luego pasadas libres: cada vez que
// se elige un color (o «En blanco», o una frecuencia nueva) empieza una pasada. «Sentí el cambio» y
// «No sentí nada» cierran la pasada en curso. Al final se mira, para cada pasada, cuánto cambió el
// pulso en el ciclo de respiración siguiente frente al anterior, contra el ruido propio de la base.
import { crearFiltro, rmssd } from './calc.js';
import { faseGuia } from './guia.js';
import { alinearLatidos } from './alinear.js';

export const RITMO_VAS = 6;         // respiraciones por minuto: igual para todas las personas
export const BASE_S = 120;          // base sin estímulos
export const TOPE_PULSO_HZ = 30;    // la luz no pulsa más rápido: se baja por octavas (como ChromoFreq)
export const Z_CLARO = 2;           // cambio «claro»: al menos 2 veces el ruido de la base
const SALTO_RELOJ_S = 3;
const RR_MAX_RELOJ = 3000;
const GUARDAR_CADA_S = 10;
const MIN_LATIDOS_VENTANA = 3;
const PASO_CURVA_S = 0.5;
const DEMO_FRENO_S = 6;

// Pétalos de los chakras (Leadbeater 1927 y Bailey), como en ChromoFreq.
export const CHAKRAS = [
  { n: 4, nombre: 'Raíz', hex: '#ff0000' },
  { n: 6, nombre: 'Sacro', hex: '#ff7f00' },
  { n: 10, nombre: 'Plexo solar', hex: '#ffff00' },
  { n: 12, nombre: 'Corazón', hex: '#00ff00' },
  { n: 16, nombre: 'Garganta', hex: '#007fff' },
  { n: 96, nombre: 'Tercer ojo', hex: '#4b0082' },
  { n: 960, nombre: 'Corona', hex: '#8b00ff' },
  { n: 972, nombre: 'Corona + alma', hex: '#ffd700' },
];

const tres = (x) => Math.round(x * 1000) / 1000;
const num = (x) => typeof x === 'number' && Number.isFinite(x);
const media = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
function desviacion(xs) {
  if (xs.length < 2) return null;
  const m = media(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

/** Frecuencia que se ve: se divide entre 2 hasta quedar por debajo de 30 Hz. 0 o nada = luz fija. */
export function hzVisible(hz) {
  if (!num(hz) || hz <= 0) return 0;
  let h = hz;
  while (h >= TOPE_PULSO_HZ) h /= 2;
  return Math.round(h * 100) / 100;
}

/** ¿Parpadea en el rango de riesgo por fotosensibilidad (3 a 30 Hz)? */
export const parpadeoRiesgoso = (hz) => { const v = hzVisible(hz); return v >= 3 && v < TOPE_PULSO_HZ; };

/**
 * Estímulo normalizado. `color` {nombre, hex} o null; `blanco` true = pasada sin color (control);
 * `hz` frecuencia nominal (null = luz fija); `origen` 'chakra' | 'manual' | null; `chakra` nombre.
 */
export function estimuloDe({ color = null, blanco = false, hz = null, origen = null, chakra = null } = {}) {
  if (blanco) return { blanco: true, color: null, hz: null, hzVisto: 0, origen: null, chakra: null };
  const h = num(hz) && hz > 0 ? hz : null;
  return {
    blanco: false,
    color: color ? { nombre: color.nombre, hex: color.hex } : null,
    hz: h,
    hzVisto: hzVisible(h),
    origen: h ? origen : null,
    chakra: h && origen === 'chakra' ? chakra : null,
  };
}

/** Texto corto: «Verde · 12 Hz (Corazón)», «En blanco». */
export function etiquetaEstimulo(e) {
  if (!e) return '—';
  if (e.blanco) return 'En blanco';
  const nombre = e.color?.nombre ?? 'Sin color';
  if (!e.hz) return `${nombre} · luz fija`;
  const hz = `${String(e.hz).replace('.', ',')} Hz`;
  const visto = e.hzVisto !== e.hz ? ` → ${String(e.hzVisto).replace('.', ',')}` : '';
  return `${nombre} · ${hz}${visto}${e.chakra ? ` (${e.chakra})` : ''}`;
}

/** Clave para agrupar pasadas del mismo estímulo. */
export const claveEstimulo = (e) => (e?.blanco ? 'blanco' : `${e?.color?.hex ?? ''}|${e?.hz ?? 0}`);

// ---------------------------------------------------------------- motor

/**
 * Crea una sesión VAS. `ahora()` da milisegundos de pared. `datos` es el almacén (datos.js o
 * datos-memoria.js). `luz`: si la luz sale de esta pantalla.
 */
export function crearSesionVas({
  perfilId = null, persona = '', datos, ahora = () => Date.now(), ritmo = RITMO_VAS, baseS = BASE_S, luz = true, id,
}) {
  const creada = ahora();
  const sesion = {
    id: id ?? `${new Date(creada).toISOString()}_vas`,
    perfilId,
    persona,
    fecha: new Date(creada).toISOString(),
    tipo: 'vas',
    ritmo,
    baseS,
    luz: !!luz,
    color: null,
    colores: null,
    adaptativo: false,
    minutos: 0,
    parcial: false,
    huecos: [],
    eventos: [],          // {t, tipo: 'estimulo' | 'senti' | 'nada', ...}
    guia: [{ t: 0, ciclos: 0, ritmo }],
    marcas: [],
    coherenciasPorSegundo: [],
    coherenciaSerie: [],
    resumen: null,
    versionMetricas: 2,
    estimulos: null,
  };

  const filtro = crearFiltro();
  const latidos = [];
  const aceptados = [];
  let porGuardar = [];
  let t0 = null;
  let reloj = 0;
  let ultimoPulso = null;
  let actual = null;          // estímulo en curso
  let tActual = null;         // cuándo empezó la pasada en curso
  let pasadaAbierta = false;
  let anterior = null;        // {estimulo, t} de la pasada anterior
  let base = null;            // {media, sd} de las medias por ciclo en la base
  let sigGuardado = GUARDAR_CADA_S;
  let terminada = false;
  let cola = Promise.resolve();
  let errorGuardado = null;
  let resolverFin, rechazarFin;
  const fin = new Promise((ok, mal) => { resolverFin = ok; rechazarFin = mal; });
  fin.catch(() => {});

  const W = 60 / ritmo;
  const tiempo = () => (t0 === null ? 0 : (ahora() - t0) / 1000);
  const enBase = () => tiempo() < baseS;

  function iniciar() { if (t0 === null) t0 = ahora(); }

  function guiaAhora() { return { ...faseGuia(tiempo(), ritmo), ritmo }; }

  function recibir(pulso, rrLista) {
    if (terminada) return;
    iniciar();
    const pared = tiempo();
    if (pared - reloj > SALTO_RELOJ_S) {
      sesion.huecos.push({ desde: reloj, hasta: pared });
      reloj = pared;
    }
    ultimoPulso = pulso;
    const g = faseGuia(pared, ritmo);
    const llegada = tres(pared);
    for (const rr of rrLista || []) {
      if (rr <= RR_MAX_RELOJ) reloj += rr / 1000;
      const aceptado = filtro(rr);
      const l = {
        sesionId: sesion.id, t: reloj, rr, aceptado, pulso, fase: g.fase, ritmo,
        color: pared < baseS || !actual ? '' : actual.blanco ? 'blanco' : (actual.color?.hex ?? ''), llegada,
      };
      latidos.push(l);
      porGuardar.push(l);
      if (aceptado) aceptados.push(l);
    }
    tic();
  }

  /** Medias de R-R por ciclo de respiración en la base: el «nivel normal» de esta persona. */
  function calcularBase() {
    const xs = [];
    for (let t = W; t <= baseS; t += 1) {
      const sel = aceptados.filter((l) => l.t >= t - W && l.t < t).map((l) => l.rr);
      if (sel.length >= MIN_LATIDOS_VENTANA) xs.push(media(sel));
    }
    if (xs.length < 10) return null;
    return { media: media(xs), sd: desviacion(xs) };
  }

  /** 'midiendo' (aún en la base o sin datos), 'base' (el pulso volvió a su nivel) o 'moviendo'. */
  function estadoPulso() {
    if (enBase()) return 'midiendo';
    if (!base) base = calcularBase();
    if (!base) return 'midiendo';
    const sel = aceptados.filter((l) => l.t >= reloj - W).map((l) => l.rr);
    if (sel.length < MIN_LATIDOS_VENTANA || tiempo() - reloj > SALTO_RELOJ_S) return 'midiendo';
    const margen = Math.max(2 * (base.sd || 0), 10);
    return Math.abs(media(sel) - base.media) <= margen ? 'base' : 'moviendo';
  }

  function registrar(ev) {
    const g = faseGuia(ev.t, ritmo);
    const e = { ...ev, t: tres(ev.t), fase: g.fase, apertura: tres(g.apertura) };
    sesion.eventos.push(e);
    return e;
  }

  /** Empieza una pasada con este estímulo. En la base no se puede. */
  function elegir(estimulo) {
    if (terminada || t0 === null || enBase()) return false;
    const t = tiempo();
    if (actual) anterior = { estimulo: actual, t: tActual };
    actual = estimuloDe(estimulo);
    tActual = t;
    pasadaAbierta = true;
    registrar({
      t, tipo: 'estimulo', estimulo: actual,
      desdeAnterior: anterior ? tres(t - anterior.t) : null,
      estadoPulso: estadoPulso(),
    });
    return true;
  }

  function contexto(t) {
    return {
      estimulo: actual,
      desdeEstimulo: actual ? tres(t - tActual) : null,
      anterior: anterior ? anterior.estimulo : null,
      desdeAnterior: anterior ? tres(t - anterior.t) : null,
    };
  }

  /** «Sentí el cambio». */
  function senti() {
    if (terminada || t0 === null || enBase()) return false;
    const t = tiempo();
    registrar({ t, tipo: 'senti', ...contexto(t), enPasada: pasadaAbierta });
    pasadaAbierta = false;
    return true;
  }

  /** «No sentí nada». */
  function nada() {
    if (terminada || t0 === null || enBase() || !pasadaAbierta) return false;
    const t = tiempo();
    registrar({ t, tipo: 'nada', ...contexto(t) });
    pasadaAbierta = false;
    return true;
  }

  function instantanea() {
    const t = tiempo();
    return {
      ...sesion,
      eventos: sesion.eventos.map((e) => ({ ...e })),
      huecos: sesion.huecos.slice(),
      minutos: Math.round(t / 6) / 10,
      duracion_s: Math.round(t * 10) / 10,
      parcial: true,
      enCurso: true,
    };
  }

  function volcar() {
    if (!latidos.length) return cola;
    const lote = porGuardar;
    porGuardar = [];
    const foto = instantanea();
    cola = cola
      .then(async () => {
        await datos.guardarSesion(foto);
        if (lote.length) await datos.agregarLatidos(sesion.id, lote);
        errorGuardado = null;
      })
      .catch((e) => {
        porGuardar = lote.concat(porGuardar);
        errorGuardado = e;
      });
    return cola;
  }

  function tic() {
    if (terminada || t0 === null) return;
    const t = tiempo();
    if (!base && t >= baseS) base = calcularBase();
    if (t >= sigGuardado) {
      sigGuardado = Math.floor(t / GUARDAR_CADA_S) * GUARDAR_CADA_S + GUARDAR_CADA_S;
      volcar();
    }
  }

  function estado() {
    const t = tiempo();
    return {
      t,
      enBase: t < baseS,
      faltaBase: Math.max(0, baseS - t),
      guia: guiaAhora(),
      pulso: ultimoPulso,
      fresco: t0 !== null && t - reloj <= SALTO_RELOJ_S,
      estimulo: actual,
      desdeEstimulo: actual ? t - tActual : null,
      pasadaAbierta,
      estadoPulso: estadoPulso(),
      pasadas: sesion.eventos.filter((e) => e.tipo === 'estimulo').length,
      sentidas: sesion.eventos.filter((e) => e.tipo === 'senti').length,
      errorGuardado,
    };
  }

  /** Para el modo demostración: el pulso frena unos segundos tras un color (no tras «En blanco»). */
  function estadoDemo() {
    const t = tiempo();
    if (actual && !actual.blanco && t - tActual < DEMO_FRENO_S) return { t, segmento: { observar: true, inicio_s: tActual } };
    return { t, segmento: { inicio_s: 0 } };
  }

  async function terminar() {
    if (terminada) return fin;
    terminada = true;
    try {
      const t = tiempo();
      await volcar();
      await cola;
      if (errorGuardado) throw errorGuardado;
      if (!latidos.length) {
        resolverFin({ sesion: { ...sesion }, guardada: false, segmentos: [] });
        return fin;
      }
      const final = {
        ...sesion,
        eventos: sesion.eventos.map((e) => ({ ...e })),
        minutos: Math.round(t / 6) / 10,
        duracion_s: Math.round(t * 10) / 10,
        parcial: t < baseS,
      };
      final.resumen = resumenVas(final, latidos);
      await datos.guardarSesion(final);
      resolverFin({ sesion: final, guardada: true, segmentos: [], latidos: latidos.slice() });
    } catch (e) {
      rechazarFin(e);
    }
    return fin;
  }

  return {
    sesion, fin, iniciar, recibir, tic, estado, estadoDemo, elegir, senti, nada, terminar,
    guia: () => (t0 === null ? null : guiaAhora()),
    guardarAhora: () => volcar(),
    get terminada() { return terminada; },
  };
}

// ---------------------------------------------------------------- análisis

/** Latidos aceptados con su hora real (tr), en orden. */
function latidosAlineados(latidos) {
  const ord = [...(latidos || [])].sort((a, b) => a.t - b.t);
  return alinearLatidos(ord).filter((l) => l.aceptado).sort((a, b) => a.tr - b.tr);
}

function mediaRR(lat, desde, hasta) {
  const sel = [];
  for (const l of lat) if (l.tr >= desde && l.tr < hasta) sel.push(l.rr);
  return sel.length >= MIN_LATIDOS_VENTANA ? media(sel) : null;
}

/** Cambio de pulso (lpm) del ciclo de respiración después de `t` frente al ciclo antes. + = se aceleró. */
export function cambioEn(lat, t, W) {
  const pre = mediaRR(lat, t - W, t);
  const post = mediaRR(lat, t, t + W);
  if (pre === null || post === null) return null;
  return 60000 / post - 60000 / pre;
}

/** Ruido de la base: cuánto varía ese mismo cambio, segundo a segundo, sin ningún estímulo. */
export function ruidoBase(lat, baseS, W) {
  const xs = [];
  for (let t = W; t <= baseS - W; t += 1) {
    const d = cambioEn(lat, t, W);
    if (d !== null) xs.push(d);
  }
  if (xs.length < 10) return null;
  return desviacion(xs);
}

/** Pulso (lpm) en el instante `t`: el del latido que lo contiene. */
function lpmEn(lat, t) {
  for (let i = 0; i < lat.length; i++) {
    const fin = lat[i].tr;
    const ini = fin - lat[i].rr / 1000;
    if (t >= ini && t < fin) return 60000 / lat[i].rr;
  }
  return null;
}

/** Curva del pulso alrededor de cada pasada (−W a +1,5 W), restando el nivel del ciclo anterior. */
function curvaPromedio(lat, tiempos, W) {
  const desde = -W;
  const hasta = 1.5 * W;
  const n = Math.round((hasta - desde) / PASO_CURVA_S) + 1;
  const suma = new Array(n).fill(0);
  const cuenta = new Array(n).fill(0);
  for (const t0 of tiempos) {
    const pre = mediaRR(lat, t0 - W, t0);
    if (pre === null) continue;
    const ref = 60000 / pre;
    for (let i = 0; i < n; i++) {
      const v = lpmEn(lat, t0 + desde + i * PASO_CURVA_S);
      if (v !== null) { suma[i] += v - ref; cuenta[i]++; }
    }
  }
  if (!cuenta.some((c) => c > 0)) return null;
  return {
    desde, paso: PASO_CURVA_S, n: tiempos.length,
    valores: suma.map((s, i) => (cuenta[i] ? Math.round((s / cuenta[i]) * 100) / 100 : null)),
  };
}

/**
 * Pasadas de una sesión VAS con su respuesta y su cambio de pulso.
 * respuesta: 'senti' | 'nada' | 'sin marcar'. `limpia`: la pasada anterior empezó hace al menos un
 * ciclo de respiración (W), así su efecto no se mezcla con esta.
 */
export function pasadasDe(sesion, latidos) {
  const ritmo = sesion.ritmo || RITMO_VAS;
  const W = 60 / ritmo;
  const lat = latidosAlineados(latidos);
  const ruido = ruidoBase(lat, sesion.baseS ?? BASE_S, W);
  const ev = [...(sesion.eventos || [])];
  const out = [];
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    if (e.tipo !== 'estimulo') continue;
    // los eventos se guardan en el orden en que pasaron: la respuesta es la primera antes del siguiente estímulo
    const j = ev.findIndex((x, k) => k > i && x.tipo === 'estimulo');
    const resp = ev.slice(i + 1, j === -1 ? undefined : j).find((x) => x.tipo === 'senti' || x.tipo === 'nada');
    const desdeAnterior = num(e.desdeAnterior) ? e.desdeAnterior : null;
    const delta = cambioEn(lat, e.t, W);
    const z = delta !== null && num(ruido) && ruido > 0 ? delta / ruido : null;
    out.push({
      n: out.length + 1,
      t: e.t,
      estimulo: e.estimulo,
      fase: e.fase,
      respuesta: resp ? resp.tipo : 'sin marcar',
      latencia: resp ? tres(resp.t - e.t) : null,
      desdeAnterior,
      limpia: desdeAnterior === null || desdeAnterior >= W,
      cambioLpm: delta === null ? null : Math.round(delta * 100) / 100,
      z: z === null ? null : Math.round(z * 100) / 100,
      claro: z !== null && Math.abs(z) >= Z_CLARO,
    });
  }
  return { pasadas: out, ruido: ruido === null ? null : Math.round(ruido * 100) / 100, W, lat };
}

/** Resumen de grupo: cuántas, cuántas sentidas, cambio medio, cuántas con cambio claro. */
function grupo(ps) {
  const cambios = ps.map((p) => p.cambioLpm).filter(num);
  return {
    n: ps.length,
    sentidas: ps.filter((p) => p.respuesta === 'senti').length,
    cambioMedio: cambios.length ? Math.round(media(cambios) * 100) / 100 : null,
    cambioAbsMedio: cambios.length ? Math.round(media(cambios.map(Math.abs)) * 100) / 100 : null,
    claros: ps.filter((p) => p.claro).length,
    latenciaMedia: (() => {
      const l = ps.filter((p) => p.respuesta === 'senti' && num(p.latencia)).map((p) => p.latencia);
      return l.length ? Math.round(media(l) * 10) / 10 : null;
    })(),
  };
}

/** Resumen guardado con la sesión (y lo que muestra la pantalla final). */
export function resumenVas(sesion, latidos) {
  const lat = latidos || [];
  const pulsos = lat.filter((l) => num(l.pulso)).map((l) => l.pulso);
  const rr = lat.filter((l) => l.aceptado).map((l) => l.rr);
  const { pasadas, ruido, W, lat: al } = pasadasDe(sesion, lat);
  const conColor = pasadas.filter((p) => !p.estimulo?.blanco);
  const enBlanco = pasadas.filter((p) => p.estimulo?.blanco);
  const porEstimulo = new Map();
  for (const p of pasadas) {
    const k = claveEstimulo(p.estimulo);
    if (!porEstimulo.has(k)) porEstimulo.set(k, { estimulo: p.estimulo, pasadas: [] });
    porEstimulo.get(k).pasadas.push(p);
  }
  const t = (ps) => ps.map((p) => p.t);
  const sentidas = conColor.filter((p) => p.respuesta === 'senti');
  const noSentidas = conColor.filter((p) => p.respuesta !== 'senti');
  return {
    pulsoMedio: media(pulsos),
    rmssd: rr.length ? rmssd(rr) : null,
    coherenciaMedia: null,
    pctAlta: null,
    descartados: lat.filter((l) => !l.aceptado).length,
    parcial: !!sesion.parcial,
    vas: {
      ruido,
      ventana_s: W,
      pasadas,
      conColor: grupo(conColor),
      enBlanco: grupo(enBlanco),
      limpias: grupo(conColor.filter((p) => p.limpia)),
      sentidasClaras: sentidas.filter((p) => p.claro).length,
      noSentidasClaras: noSentidas.filter((p) => p.claro).length,
      porEstimulo: [...porEstimulo.values()].map((x) => ({ estimulo: x.estimulo, ...grupo(x.pasadas) })),
      curvas: {
        sentidas: curvaPromedio(al, t(sentidas), W),
        noSentidas: curvaPromedio(al, t(noSentidas), W),
        enBlanco: curvaPromedio(al, t(enBlanco), W),
      },
    },
  };
}

/** Sesión VAS que quedó en curso (la app se cerró): se completa con lo que alcanzó a guardar. */
export function reconciliarVas(s, latidos = []) {
  const lat = [...latidos].sort((a, b) => a.t - b.t);
  const tFin = lat.length ? lat[lat.length - 1].t : 0;
  const sesion = {
    ...s, parcial: true, recuperada: true,
    minutos: Math.round(tFin / 6) / 10, duracion_s: Math.round(tFin * 10) / 10,
  };
  delete sesion.enCurso;
  sesion.resumen = resumenVas(sesion, lat);
  return sesion;
}

// ---------------------------------------------------------------- exportar

export const columnasPasadas = ['fecha', 'persona', 'sesion', 'pasada', 't_s', 'estimulo', 'color', 'hex', 'hz',
  'hz_visto', 'origen_hz', 'chakra', 'en_blanco', 'fase_respiracion', 'respuesta', 'latencia_s',
  'desde_anterior_s', 'limpia', 'cambio_lpm', 'z', 'cambio_claro', 'ruido_base_lpm'];

export function filasPasadas(sesion) {
  const v = sesion.resumen?.vas;
  if (!v) return [];
  const vacio = (x) => (x === null || x === undefined ? '' : x);
  return v.pasadas.map((p) => ({
    fecha: sesion.fecha,
    persona: sesion.persona ?? '',
    sesion: sesion.id,
    pasada: p.n,
    t_s: p.t,
    estimulo: etiquetaEstimulo(p.estimulo),
    color: p.estimulo?.color?.nombre ?? '',
    hex: p.estimulo?.color?.hex ?? '',
    hz: vacio(p.estimulo?.hz),
    hz_visto: p.estimulo?.blanco ? '' : vacio(p.estimulo?.hzVisto),
    origen_hz: vacio(p.estimulo?.origen),
    chakra: vacio(p.estimulo?.chakra),
    en_blanco: p.estimulo?.blanco ? 1 : 0,
    fase_respiracion: p.fase ?? '',
    respuesta: p.respuesta,
    latencia_s: vacio(p.latencia),
    desde_anterior_s: vacio(p.desdeAnterior),
    limpia: p.limpia ? 1 : 0,
    cambio_lpm: vacio(p.cambioLpm),
    z: vacio(p.z),
    cambio_claro: p.claro ? 1 : 0,
    ruido_base_lpm: vacio(v.ruido),
  }));
}

/** Suma las pasadas de varias sesiones VAS por estímulo (para Comparar). */
export function compararVas(sesiones) {
  const mapa = new Map();
  let nSesiones = 0;
  for (const s of sesiones) {
    const ps = s?.tipo === 'vas' ? s.resumen?.vas?.pasadas : null;
    if (!Array.isArray(ps) || !ps.length) continue;
    nSesiones++;
    for (const p of ps) {
      const k = claveEstimulo(p.estimulo);
      if (!mapa.has(k)) mapa.set(k, { estimulo: p.estimulo, pasadas: [] });
      mapa.get(k).pasadas.push(p);
    }
  }
  const filas = [...mapa.values()].map((x) => ({ estimulo: x.estimulo, ...grupo(x.pasadas) }))
    .sort((a, b) => (a.estimulo?.blanco ? 1 : 0) - (b.estimulo?.blanco ? 1 : 0) || b.n - a.n);
  return { nSesiones, filas };
}
