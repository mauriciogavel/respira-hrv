// Motor de sesión sin DOM: reloj de latidos, métricas por segundo, segmentos,
// guía sin saltos, ritmo adaptativo y guardado. Se prueba en Node.
import { crearFiltro, rmssd, coherencia, nivelCoherencia, nivelReto as buscarNivelReto, NIVEL_RETO_POR_DEFECTO } from './calc.js';
import { faseGuia, planSesion, metricasSegmento, elegirRitmo } from './guia.js';
import { crearAdaptativo } from './adaptativo.js';
import { resumenSesion } from './resumen.js';
import { alinearLatidos } from './alinear.js';
import { reconciliarVas } from './vas.js';
import { lineaBaseDe, ajusteResonancia, cicloEn } from './medidas.js';
import { resumenChequeo } from './chequeo.js';
import {
  conPlanVivo, segundosFijos, planGuardable, planDeGuardada, cerrarSegmento, repetirTanda, tandaConSenal,
  coberturaDe, medidasRetos, confianzaDe, REPETICIONES_MAX,
} from './sesion-retos.js';

const SALTO_RELOJ_S = 3;      // atraso del reloj de latidos que se corrige con la hora real
const RR_MAX_RELOJ = 3000;    // R-R mayores no suman al reloj (como respiracion.py)
const VENTANA_RMSSD = 60;
const VENTANA_SERIE = 120;    // como `serie` en respiracion.py; coherencia() recorta a 64 s
const MIN_RMSSD = 10;         // latidos mínimos para dar RMSSD (como respiracion.py)
const GUARDAR_CADA_S = 10;
const MARGEN_CALIBRACION = 0.25;
const COBERTURA_MIN = 0.8;    // menos tiempo con latidos aceptados → la sesión queda incompleta
const RITMOS_MIN_CALIBRACION = 4; // de los 5 ritmos, cuántos deben tener coherencia
const ALTA_SEGUIDOS = 10;     // coherencia alta en vivo (umbral del nivel de reto) durante estos segundos seguidos
export const VERSION_METRICAS = 2;
const VERSION_PLAN = 2;

const tresDecimales = (x) => Math.round(x * 1000) / 1000;

/**
 * Crea una sesión.
 * opts: {tipo, minutos, color, colores, ritmo, adaptativo, perfilId, persona, datos, ahora, rng, id, fabricaAdaptativo,
 * versionPlan, reto, guiada, programa, estimulos}. Programa: `programa` ('calma' | 'sueno') y `minutos` (10, 20, 30). `ahora()` devuelve milisegundos (reloj de pared). `datos` es el objeto de abrirDatos().
 * `versionPlan` (por defecto 2) solo cambia el plan de bloques; la 1 es el plan anterior.
 * Interocepción: `color` es el fondo (null = oscuro). Recuperación: `reto` ('calculo' | 'frio' | 'inmersion'),
 * y si `guiada`, la recuperación lleva `ritmo` y `color`. Estos dos tipos tienen segmentos abiertos: la
 * duración es Infinity hasta cerrarlos (cerrarAbierto, responderTanda).
 */
export function crearSesion({
  tipo, minutos = 5, color = null, colores = null, ritmo = 6, adaptativo = false, perfilId = null, persona = '',
  datos, ahora = () => Date.now(), rng = Math.random, id, fabricaAdaptativo = crearAdaptativo,
  versionPlan = VERSION_PLAN, reto = null, guiada = false, programa = null, estimulos = null,
  nivelReto = NIVEL_RETO_POR_DEFECTO,
}) {
  const nivel = buscarNivelReto(nivelReto); // umbrales de coherencia media y alta para los avisos en vivo
  const vivo = conPlanVivo(tipo);
  const opcionesPlan = tipo === 'color' || tipo === 'programa' || tipo === 'libre' ? { minutos, color, ritmo, programa }
    : tipo === 'bloques' ? { colores, ritmo, version: versionPlan }
      : tipo === 'interocepcion' ? { color }
        : tipo === 'recuperacion' ? { reto, guiada, ritmo, ...(color ? { color } : {}) } : { minutos };
  const plan = planSesion(tipo, opcionesPlan, rng);
  // en interocepción y recuperación el plan cambia (abiertos que se cierran, tandas repetidas)
  const duracion = () => plan[plan.length - 1].fin_s;
  const conRitmoSesion = tipo === 'color' || tipo === 'bloques' || tipo === 'programa' || tipo === 'libre';
  const esAdaptativa = tipo === 'libre' || (tipo === 'color' && !!adaptativo); // el modo libre siempre adapta
  const creada = ahora();

  const sesion = {
    id: id ?? `${new Date(creada).toISOString()}_${tipo}`,
    perfilId, // de quién es: las búsquedas van por aquí
    persona,  // el nombre, para leer los CSV
    fecha: new Date(creada).toISOString(),
    tipo,
    color: tipo === 'color' || tipo === 'interocepcion' ? (color ?? null) : null,
    colores: tipo === 'bloques' ? plan.filter((s) => s.medir).map((s) => s.color) : null,
    ritmo: conRitmoSesion || (tipo === 'recuperacion' && guiada) ? ritmo : null,
    adaptativo: esAdaptativa,
    nivelReto: nivel.id,
    minutosPlan: (vivo ? segundosFijos(plan) : duracion()) / 60,
    minutos: 0,
    parcial: false,
    coherenciasPorSegundo: [],
    huecos: [],
    cambiosRitmo: [],
    resumen: null,
    versionMetricas: VERSION_METRICAS,
    versionPlan,
    guia: [],             // {t, ciclos, ritmo}: línea de tiempo de la guía
    marcas: [],           // {t, tipo: 'distraccion'}
    coherenciaSerie: [],  // {s, pct}, en paralelo a coherenciasPorSegundo
    estimulos: estimulos ?? null, // luz y sonido elegidos (programas.js: estimulosDeSesion)
  };
  if (tipo === 'programa') sesion.programa = programa;
  if (tipo === 'recuperacion') {
    Object.assign(sesion, { reto, guiada: !!guiada, colorRecuperacion: guiada ? plan[plan.length - 1].color : null });
  }
  if (tipo === 'interocepcion') sesion.tandas = []; // {dur, inicio, fin, valida, contado, confianza, real, precision}
  if (vivo) sesion.plan = planGuardable(plan);       // plan con tiempos reales; null = abierto

  const filtro = crearFiltro();
  const adapt = esAdaptativa
    ? fabricaAdaptativo(ritmo, tipo === 'libre' ? { sigueRitmo: true, umbralMedia: nivel.media } : undefined) : null;
  const latidos = [];
  const aceptados = [];
  let porGuardar = [];

  let t0 = null;            // ms de pared del inicio
  let reloj = 0;            // s, reloj de latidos
  let ultimoPulso = null;
  const m = { rmssd: null, coherencia: null, ritmoPico: null };
  let sigSegundo = 1;
  let sigGuardado = GUARDAR_CADA_S;

  // guía: acumulador de fase en ciclos
  let fase = 0;
  let tGuia = 0;
  let ritmoGuia = null;
  let pendiente = null;

  // coherencia alta sostenida en el segmento guiado en curso
  let altaIndice = -1;
  let altaRacha = null;     // {desde, ultimo}: segundos seguidos con coherencia ≥ umbral alto del nivel
  let coherenciaAlta = null;

  // interocepción: tandas ya revisadas (segmento → su registro en sesion.tandas) y repeticiones
  const tandasRevisadas = new Map();
  let repeticiones = 0;

  let terminada = false;
  let promesaFin = null;
  let cola = Promise.resolve();
  let errorGuardado = null;
  let resolverFin, rechazarFin;
  const fin = new Promise((ok, mal) => { resolverFin = ok; rechazarFin = mal; });
  fin.catch(() => {}); // quien la espere verá el error; sin aviso de promesa sin manejar

  const tiempo = () => (t0 === null ? 0 : (ahora() - t0) / 1000);

  function indiceEn(t) {
    for (let i = 0; i < plan.length; i++) if (t < plan[i].fin_s) return i;
    return plan.length - 1;
  }

  // en «Observa el color» el círculo queda quieto: sin guía. En los bloques nuevos (plan ≥ 2) tampoco
  // hay guía en Prepárate ni en Pausa: se respira libre, así el color no aparece siempre en la misma
  // fase de la respiración. Las sesiones de plan 1 siguen como antes.
  const sinGuiaEnGris = tipo === 'bloques' && versionPlan >= 2;
  const ritmoBase = (seg) => (seg.observar || (sinGuiaEnGris && !seg.medir) ? null
    : conRitmoSesion ? ritmo : seg.ritmo);

  function avanzar(t) {
    if (t <= tGuia) return;
    const seg = plan[indiceEn(t)];
    const base = ritmoBase(seg);
    let dt = t - tGuia;
    if (base === null) {
      if (ritmoGuia !== null) {             // punto de cierre: la guía corrió hasta el inicio de este segmento
        const tAlto = Math.max(tGuia, seg.inicio_s);
        sesion.guia.push({ t: tAlto, ciclos: fase + (tAlto - tGuia) * ritmoGuia / 60, ritmo: ritmoGuia });
      }
      tGuia = t;
      ritmoGuia = null; pendiente = null; fase = 0;
      return;
    }
    tGuia = t;
    if (ritmoGuia === null) {               // la guía arranca al inicio del segmento, en Inhala
      ritmoGuia = base;
      fase = 0;
      dt = Math.min(dt, t - seg.inicio_s);
      sesion.guia.push({ t: t - dt, ciclos: 0, ritmo: ritmoGuia });
    } else if (!esAdaptativa) {
      ritmoGuia = base;
    }
    if (pendiente !== null) {               // el cambio entra al final de la exhalación
      const dtHasta = (Math.floor(fase) + 1 - fase) * 60 / ritmoGuia;
      if (dt >= dtHasta) {
        fase = Math.floor(fase) + 1;
        dt -= dtHasta;
        ritmoGuia = pendiente;
        pendiente = null;
        sesion.cambiosRitmo.push({ t: t - dt, ritmo: ritmoGuia });
        sesion.guia.push({ t: t - dt, ciclos: fase, ritmo: ritmoGuia });
      }
    }
    fase += dt * ritmoGuia / 60;
  }

  /** Estado de la guía en este momento, o null si no hay guía. */
  function guia() {
    const seg = plan[indiceEn(tGuia)];
    const base = ritmoBase(seg);
    if (base === null) return null;
    const r = ritmoGuia ?? base;
    return { ...faseGuia((fase % 1) * 60 / r, r), ritmo: r };
  }

  function iniciar() {
    if (t0 === null) t0 = ahora();
  }

  function recibir(pulso, rrLista) {
    if (terminada) return;
    iniciar();
    const pared = tiempo();
    avanzar(pared);
    if (pared - reloj > SALTO_RELOJ_S) {
      sesion.huecos.push({ desde: reloj, hasta: pared });
      reloj = pared;
    }
    ultimoPulso = pulso;
    const seg = plan[indiceEn(pared)];
    const g = guia();
    const llegada = tresDecimales(pared); // todos los R-R de un paquete llegan juntos
    for (const rr of rrLista || []) {
      // un R-R > 3000 ms no suma (como respiracion.py): ese latido repite el t anterior;
      // siempre queda rechazado por el filtro, así que los aceptados tienen t estrictamente creciente
      if (rr <= RR_MAX_RELOJ) reloj += rr / 1000;
      const aceptado = filtro(rr);
      const l = {
        sesionId: sesion.id, t: reloj, rr, aceptado, pulso,
        fase: g ? g.fase : 'libre', color: seg.color.hex, ritmo: g ? g.ritmo : null, llegada,
      };
      latidos.push(l);
      porGuardar.push(l);
      if (aceptado) aceptados.push(l);
    }
    quizaGuardar(pared); // también aquí: con la pantalla oculta no hay fotogramas
  }

  /** Foto de la sesión en curso: si la app se cierra, queda con lo que lleva. */
  function instantanea() {
    const t = Math.min(tiempo(), duracion());
    const extra = vivo ? { plan: planGuardable(plan) } : {};
    if (sesion.tandas) extra.tandas = sesion.tandas.map((x) => ({ ...x }));
    return {
      ...sesion,
      ...extra,
      coherenciasPorSegundo: sesion.coherenciasPorSegundo.slice(),
      huecos: sesion.huecos.slice(),
      cambiosRitmo: sesion.cambiosRitmo.slice(),
      guia: sesion.guia.slice(),
      marcas: sesion.marcas.slice(),
      coherenciaSerie: sesion.coherenciaSerie.slice(),
      minutos: Math.round(t / 6) / 10,
      duracion_s: Math.round(t * 10) / 10,
      parcial: true,
      enCurso: true,
    };
  }

  /** El plan cambió: la copia que se guarda también. */
  function planCambiado() {
    sesion.plan = planGuardable(plan);
  }

  /**
   * Interocepción: al pasar el fin de cada tanda se mira si tuvo señal. Si no, y van menos de 2
   * repeticiones, la pregunta se cambia por un aviso y la misma tanda otra vez.
   */
  function revisarTandas(pared) {
    if (tipo !== 'interocepcion') return;
    for (let i = 0; i < plan.length; i++) {
      const g = plan[i];
      if (g.clase !== 'tanda' || tandasRevisadas.has(g) || !(g.fin_s <= pared)) continue;
      const valida = tandaConSenal(latidos, g.inicio_s, g.fin_s);
      const registro = { dur: g.dur_s, inicio: g.inicio_s, fin: g.fin_s, valida, contado: null, confianza: null,
        real: null, precision: null };
      sesion.tandas.push(registro);
      tandasRevisadas.set(g, registro);
      if (!valida && repeticiones < REPETICIONES_MAX && repetirTanda(plan, i)) {
        repeticiones++;
        planCambiado();
      }
    }
  }

  /** Cierra el segmento abierto en curso en este momento (botones «Entré», «Salí»). */
  function cerrarAbierto() {
    if (terminada || t0 === null) return false;
    const t = tiempo();
    revisarTandas(t);
    const i = indiceEn(t);
    if (!plan[i].abierto) return false;
    cerrarSegmento(plan, i, t);
    planCambiado();
    tic();
    return true;
  }

  /** Interocepción: respuesta de la tanda recién hecha; cierra la pregunta. */
  function responderTanda({ contado = null, confianza = null } = {}) {
    if (terminada || t0 === null || tipo !== 'interocepcion') return false;
    const t = tiempo();
    revisarTandas(t);
    const i = indiceEn(t);
    const g = plan[i];
    const registro = tandasRevisadas.get(plan[i - 1]);
    if (g.clase !== 'pregunta' || !g.abierto || !registro) return false;
    registro.contado = contado;
    registro.confianza = confianzaDe(confianza);
    return cerrarAbierto();
  }

  /** Guarda los latidos nuevos y vuelve a escribir la sesión en curso. */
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
        porGuardar = lote.concat(porGuardar); // se reintenta en el próximo guardado
        errorGuardado = e;
      });
    return cola;
  }

  function porSegundo(s, pared) {
    const fresco = pared - reloj <= SALTO_RELOJ_S;
    if (fresco && aceptados.length) {
      const desde = reloj - VENTANA_SERIE;
      let i = aceptados.length;
      while (i > 0 && aceptados[i - 1].t >= desde) i--;
      const serie = aceptados.slice(i);
      const r60 = serie.filter((l) => l.t >= reloj - VENTANA_RMSSD).map((l) => l.rr);
      m.rmssd = r60.length >= MIN_RMSSD ? rmssd(r60) : null;
      const c = coherencia(serie.map((l) => l.t), serie.map((l) => l.rr));
      m.coherencia = c ? c.pct : null;
      m.ritmoPico = c ? c.ritmoPico : null;
      if (c) {
        sesion.coherenciasPorSegundo.push(c.pct);
        sesion.coherenciaSerie.push({ s, pct: c.pct });
      }
    } else {
      m.rmssd = null; m.coherencia = null; m.ritmoPico = null;
    }
    seguirCoherenciaAlta(s, fresco);
    if (adapt && plan[indiceEn(s)].ritmo !== null) {
      const r = adapt.evaluar(s, m.coherencia, m.ritmoPico);
      if (r !== (pendiente ?? ritmoGuia)) pendiente = r === ritmoGuia ? null : r;
    }
    quizaGuardar(pared);
  }

  /**
   * Primer momento del segmento guiado en curso con 10 s seguidos de coherencia ≥ umbral alto del nivel, con la misma
   * regla que tiempoHastaCoherencia: la coherencia se calcula solo con los latidos aceptados del
   * segmento (t ≥ inicio_s), no con la ventana en vivo, que mira hacia el segmento anterior.
   */
  function seguirCoherenciaAlta(s, fresco) {
    const i = indiceEn(s);
    if (i !== altaIndice) { altaIndice = i; altaRacha = null; coherenciaAlta = null; }
    const seg = plan[i];
    if (coherenciaAlta !== null || !seg.medir || ritmoBase(seg) === null) return;
    let pct = null;
    if (fresco && aceptados.length) {
      const desde = Math.max(seg.inicio_s, reloj - VENTANA_SERIE);
      let k = aceptados.length;
      while (k > 0 && aceptados[k - 1].t >= desde) k--;
      const propios = aceptados.slice(k);
      const c = coherencia(propios.map((l) => l.t), propios.map((l) => l.rr));
      pct = c ? c.pct : null;
    }
    if (pct === null || !(pct >= nivel.alta)) { altaRacha = null; return; }
    if (altaRacha && s === altaRacha.ultimo + 1) altaRacha.ultimo = s;
    else altaRacha = { desde: s, ultimo: s };
    if (altaRacha.ultimo - altaRacha.desde + 1 >= ALTA_SEGUIDOS) coherenciaAlta = altaRacha.desde - seg.inicio_s;
  }

  function quizaGuardar(pared) {
    if (terminada || pared < sigGuardado) return;
    sigGuardado = Math.floor(pared) + GUARDAR_CADA_S;
    volcar();
  }

  /** Guardar ya (al ocultar o cerrar la página). No hace nada si la sesión terminó. */
  function guardarAhora() {
    return terminada ? cola : volcar();
  }

  /** Llamar a menudo (cada fotograma y con un temporizador): avanza la guía, mide y termina sola. */
  function tic() {
    if (terminada || t0 === null) return;
    const pared = tiempo();
    revisarTandas(pared);
    avanzar(Math.min(pared, duracion()));
    const s = Math.floor(pared);
    if (s >= sigSegundo) {
      sigSegundo = s + 1;
      if (ritmoGuia !== null) sesion.guia.push({ t: tGuia, ciclos: fase, ritmo: ritmoGuia });
      porSegundo(s, pared);
    }
    if (pared >= duracion()) terminar(false);
  }

  async function cerrar(parcial, tFin) {
    // hueco final: la página pudo congelarse y volver cuando ya había pasado la hora de fin
    if (tFin - reloj > SALTO_RELOJ_S && latidos.length) sesion.huecos.push({ desde: reloj, hasta: tFin });
    sesion.cobertura = coberturaDe(aceptados, tFin, plan);
    if (!parcial && latidos.length && sesion.cobertura < COBERTURA_MIN) {
      parcial = true;
      sesion.faltaronDatos = true;
    }
    sesion.parcial = !!parcial;
    sesion.minutos = Math.round(tFin / 6) / 10;
    sesion.duracion_s = Math.round(tFin * 10) / 10;
    if (esAdaptativa) sesion.ritmoFinal = ritmoGuia ?? ritmo;
    if (!latidos.length) return { guardada: false, sesion, segmentos: [], calibracion: null };

    await volcar();
    if (porGuardar.length) throw errorGuardado || new Error('No se pudieron guardar los latidos');

    const rmssdBase = await rmssdLineaBase(datos, perfilId, sesion);
    const segmentos = medirSegmentos(plan, latidos, tFin, sesion, { rmssdBase });
    if (segmentos.length) await datos.guardarSegmentos(segmentos);

    let calibracion = null;
    if (tipo === 'calibracion') {
      const { resultados, resonanciaFase } = resultadosCalibracion(segmentos);
      const { valida, elegido } = decidirCalibracion(resultados, parcial);
      let anterior = null;
      if (valida) {
        await datos.guardarMiRitmo(perfilId, elegido, sesion.fecha);
        anterior = (await datos.miRitmo(perfilId)).anterior;
      }
      const coincide = anterior ? Math.abs(anterior.ritmo - elegido) <= MARGEN_CALIBRACION + 1e-9 : null;
      calibracion = { resultados, elegido, guardado: valida, anterior, coincide, resonanciaFase };
      sesion.calibracion = calibracion;
    }

    sesion.resumen = resumenSesion(sesion, latidos, segmentos, { rmssdBase });
    if (vivo) agregarMedidasRetos(sesion, plan, latidos, tFin);
    if (tipo === 'chequeo') await agregarChequeo(datos, perfilId, sesion, latidos);
    await datos.guardarSesion(sesion);
    return { guardada: true, sesion, segmentos, calibracion };
  }

  /** Termina la sesión. Con el botón Terminar es parcial. Devuelve siempre la misma promesa. */
  function terminar(parcial = true) {
    if (promesaFin) return promesaFin;
    const pared = tiempo();
    if (vivo && t0 !== null) {
      // un abierto en curso se cierra ahora: la sesión queda con una duración finita
      revisarTandas(pared);
      const i = indiceEn(pared);
      if (plan[i].abierto) cerrarSegmento(plan, i, pared);
      planCambiado();
    }
    terminada = true;
    const tFin = Math.min(pared, duracion());
    promesaFin = cerrar(parcial, tFin);
    promesaFin.then(resolverFin, rechazarFin);
    return promesaFin;
  }

  /** Botón «Me distraje»: una marca con la hora de pared. Solo con la sesión en curso. */
  function marcarDistraccion() {
    if (t0 === null || terminada) return;
    sesion.marcas.push({ t: tresDecimales(tiempo()), tipo: 'distraccion' });
  }

  function estado() {
    const dur = duracion();
    const t = Math.min(tiempo(), dur);
    const indice = indiceEn(t);
    const segmento = plan[indice];
    let bloque = null;
    if (tipo === 'bloques') {
      const medidos = plan.filter((g) => g.medir);
      const actual = medidos.filter((g) => g.inicio_s <= t).length;
      bloque = { actual, total: medidos.length, faltan: medidos.length - actual };
    }
    const g = guia();
    return {
      iniciada: t0 !== null,
      terminada,
      t,
      duracion: dur,
      restante: Number.isFinite(dur) ? dur - t : null, // null mientras quede un segmento abierto
      indice,
      segmento,
      enPausa: tipo === 'bloques' && !segmento.medir,
      observando: !!segmento.observar,
      coherenciaAlta,
      bloque,
      ritmo: g ? g.ritmo : null,
      pulso: ultimoPulso,
      rmssd: m.rmssd,
      coherencia: m.coherencia,
      ritmoPico: m.ritmoPico,
      nivel: nivelCoherencia(m.coherencia, nivel.id),
      umbrales: { media: nivel.media, alta: nivel.alta },
      errorGuardado: errorGuardado ? String(errorGuardado.message || errorGuardado) : null,
    };
  }

  /** Pulso latido a latido de los últimos `segundos` (solo aceptados). */
  function curva(segundos = 60) {
    const desde = reloj - segundos;
    const out = [];
    for (let i = aceptados.length - 1; i >= 0 && aceptados[i].t >= desde; i--) {
      out.push({ t: aceptados[i].t, pulso: 60000 / aceptados[i].rr });
    }
    return out.reverse();
  }

  return {
    sesion,
    plan,
    get duracion() { return duracion(); },
    latidos,
    fin,
    iniciar,
    recibir,
    tic,
    tiempo,
    guia,
    estado,
    curva,
    terminar,
    marcarDistraccion,
    cerrarAbierto,
    responderTanda,
    guardando: () => cola,
    guardarAhora,
    get terminada() { return terminada; },
  };
}

// --- medidas al cerrar ---------------------------------------------------------------

/** Interocepción y recuperación: tandas puntuadas y medidas propias en el resumen. Nunca lanza. */
function agregarMedidasRetos(sesion, plan, latidos, tFin) {
  try {
    const m = medidasRetos(sesion, plan, [...latidos].sort((a, b) => a.t - b.t), tFin);
    if (m.tandas) sesion.tandas = m.tandas;
    if (m.recuperacion) sesion.resumen.recuperacion = m.recuperacion;
    if (m.interocepcion) sesion.resumen.interocepcion = m.interocepcion;
  } catch (e) {
    console.error('No se pudieron calcular las medidas del reto', e);
  }
}

/** Chequeo diario: medidas y puntajes contra tus chequeos anteriores. Nunca lanza. */
async function agregarChequeo(datos, perfilId, sesion, latidos) {
  let previas = [];
  try { if (typeof datos?.listarSesiones === 'function') previas = (await datos.listarSesiones(perfilId)) || []; } catch { previas = []; }
  try {
    sesion.resumen.chequeo = resumenChequeo([...latidos].sort((a, b) => a.t - b.t), sesion, previas);
  } catch (e) {
    console.error('No se pudieron calcular los puntajes del chequeo', e);
  }
}

/** RMSSD de la línea base de las 12 h anteriores, o null (sin listarSesiones o si falla). */
async function rmssdLineaBase(datos, perfilId, sesion) {
  try {
    if (typeof datos?.listarSesiones !== 'function') return null;
    const rmssdBase = lineaBaseDe(await datos.listarSesiones(perfilId), sesion)?.resumen?.rmssd;
    return Number.isFinite(rmssdBase) ? rmssdBase : null;
  } catch {
    return null;
  }
}

/**
 * Segmentos medidos y completos con sus métricas. Los latidos se alinean una vez con la hora
 * real; la respuesta al color se mide desde el inicio del «Observa el color» anterior.
 */
function medirSegmentos(plan, latidos, tFin, sesion, ctxBase = {}) {
  let alineados = latidos;
  try { alineados = alinearLatidos(latidos); } catch { alineados = latidos; }
  const v2 = sesion.versionMetricas >= VERSION_METRICAS;
  const out = [];
  plan.forEach((g, i) => {
    if (!g.medir || g.fin_s > tFin + 1e-6) return;
    const previo = plan[i - 1];
    const ctx = {
      ...ctxBase,
      guia: v2 ? sesion.guia : undefined,
      marcas: v2 ? sesion.marcas : undefined,
      tAparicion: previo && previo.observar ? previo.inicio_s : undefined,
    };
    out.push({ sesionId: sesion.id, ...g, metricas: metricasSegmento(alineados, g, ctx) });
  });
  return out;
}

/** Resultados de la calibración por ritmo (con su desfase) y el ritmo donde el desfase cruza 0°. */
function resultadosCalibracion(segmentos) {
  const resultados = segmentos.filter((g) => g.ritmo !== null).map((g) => ({
    ritmo: g.ritmo, coherencia: g.metricas.coherencia, amplitud: g.metricas.amplitud,
    desfase: g.metricas.desfase ?? null,
  }));
  let resonanciaFase = null;
  try {
    resonanciaFase = ajusteResonancia(resultados.filter((r) => r.desfase)
      .map((r) => ({ ritmo: r.ritmo, grados: r.desfase.grados, acople: r.desfase.acople })));
  } catch {
    resonanciaFase = null;
  }
  return { resultados, resonanciaFase };
}

/**
 * La calibración vale solo si se completó y al menos 4 de los 5 ritmos tienen coherencia.
 * resultados: [{ritmo, coherencia, amplitud}].
 */
export function decidirCalibracion(resultados, parcial) {
  const conDatos = resultados.filter((r) => r.coherencia !== null && r.coherencia !== undefined).length;
  const valida = !parcial && conDatos >= RITMOS_MIN_CALIBRACION;
  return { valida, elegido: valida ? elegirRitmo(resultados) : null };
}

// --- sesiones abandonadas ---------------------------------------------------------

/** Vuelve a armar el plan de una sesión guardada (los bloques ya traen el orden sorteado). */
export function reconstruirPlan(s) {
  if (conPlanVivo(s.tipo)) return planDeGuardada(s); // el plan final guardado (null = abierto)
  if (s.tipo === 'bloques') {
    const sinCambiarOrden = () => 0.999999; // el sorteo de planSesion deja la lista igual
    return planSesion('bloques', { colores: s.colores, ritmo: s.ritmo, version: s.versionPlan ?? 1 }, sinCambiarOrden);
  }
  if (s.tipo === 'color') return planSesion('color', { minutos: s.minutosPlan, color: s.color, ritmo: s.ritmo });
  if (s.tipo === 'libre') return planSesion('libre', { minutos: s.minutosPlan, ritmo: s.ritmo });
  if (s.tipo === 'programa') return planSesion('programa', { programa: s.programa, minutos: s.minutosPlan, ritmo: s.ritmo });
  return planSesion(s.tipo, { minutos: s.minutosPlan });
}

/**
 * Completa una sesión que quedó «en curso» (la app se cerró): minutos hasta el último latido,
 * métricas de los segmentos que alcanzaron a terminar y resumen. Queda parcial.
 */
export function reconciliarSesion(s, latidos = [], segmentosExistentes = []) {
  const lat = [...latidos].sort((a, b) => a.t - b.t);
  const tFin = lat.length ? lat[lat.length - 1].t : 0;
  const ya = new Set(segmentosExistentes.map((g) => g.inicio_s));
  const plan = reconstruirPlan(s);
  const segmentos = medirSegmentos(plan, lat, tFin, s)
    .filter((g) => !ya.has(g.inicio_s));
  const todos = [...segmentosExistentes, ...segmentos];
  const sesion = {
    ...s, parcial: true, recuperada: true,
    minutos: Math.round(tFin / 6) / 10, duracion_s: Math.round(tFin * 10) / 10,
    cobertura: coberturaDe(lat, tFin, plan),
  };
  delete sesion.enCurso;
  if (s.tipo === 'calibracion') {
    const { resultados, resonanciaFase } = resultadosCalibracion(todos);
    sesion.calibracion = { resultados, elegido: null, guardado: false, anterior: null, coincide: null, resonanciaFase };
  }
  sesion.resumen = resumenSesion(sesion, lat, todos);
  if (conPlanVivo(s.tipo)) agregarMedidasRetos(sesion, plan, lat, tFin);
  if (s.tipo === 'chequeo') sesion.resumen.chequeo = resumenChequeo(lat, sesion); // incompleto: medidas sin puntajes
  return { sesion, segmentos };
}

/** Al abrir la app: completa todas las sesiones que quedaron en curso. Devuelve cuántas. */
export async function reconciliarAbandonadas(datos) {
  const enCurso = (await datos.listarTodas()).filter((s) => s.enCurso);
  for (const s of enCurso) {
    if (s.tipo === 'vas') { await datos.guardarSesion(reconciliarVas(s, await datos.latidosDe(s.id))); continue; }
    const [lat, segs] = await Promise.all([datos.latidosDe(s.id), datos.segmentosDe(s.id)]);
    const r = reconciliarSesion(s, lat, segs);
    if (r.segmentos.length) await datos.guardarSegmentos(r.segmentos);
    await datos.guardarSesion(r.sesion);
  }
  return enCurso.length;
}

/**
 * Al abrir (y tras importar una copia): vuelve a calcular las medidas de las sesiones guardadas con
 * una versión de métricas anterior a la 2. No toca las que están en curso; una sesión que falla se
 * deja como estaba. Devuelve cuántas recalculó.
 */
export async function recalcularMetricas(datos) {
  let n = 0;
  const viejas = (await datos.listarTodas()).filter((s) => !s.enCurso && (s.versionMetricas ?? 1) < VERSION_METRICAS);
  for (const s of viejas) {
    try {
      const [lat, existentes] = await Promise.all([datos.latidosDe(s.id), datos.segmentosDe(s.id)]);
      const latidos = [...lat].sort((a, b) => a.t - b.t);
      // sin `marcas` (sesión de antes del botón «Me distraje»): las distracciones quedan null, no 0
      const sesion = { ...s, versionMetricas: VERSION_METRICAS, marcas: Array.isArray(s.marcas) ? s.marcas : undefined };
      const ultimo = latidos.length ? latidos[latidos.length - 1].t : 0;
      const tFin = Number.isFinite(s.duracion_s) ? Math.max(s.duracion_s, ultimo) : ultimo;
      const rmssdBase = await rmssdLineaBase(datos, s.perfilId, sesion);
      let segmentos = [];
      try { segmentos = medirSegmentos(reconstruirPlan(s), latidos, tFin, sesion, { rmssdBase }); } catch { segmentos = []; }
      if (!segmentos.length) segmentos = existentes; // plan que no se pudo rehacer: se conservan
      if (segmentos !== existentes && typeof datos.reemplazarSegmentos === 'function') {
        await datos.reemplazarSegmentos(s.id, segmentos);
      }
      sesion.resumen = resumenSesion(sesion, latidos, segmentos, { rmssdBase });
      if (s.tipo === 'chequeo') {
        // sin latidos no se puede rehacer: se conservan los puntajes que tenía
        sesion.resumen.chequeo = latidos.length
          ? resumenChequeo(latidos, sesion, await datos.listarSesiones?.(s.perfilId) ?? [])
          : (s.resumen?.chequeo ?? null);
      }
      await datos.guardarSesion(sesion);
      n++;
    } catch (e) {
      console.error(`No se pudo recalcular la sesión ${s?.id}`, e);
    }
  }
  return n;
}

/** La línea base completa más reciente (las sesiones vienen de la más nueva a la más vieja). */
export function ultimaLineaBase(sesiones, excluirId = null) {
  const ord = [...sesiones].sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0));
  return ord.find((s) => s.tipo === 'linea-base' && !s.parcial && s.resumen && s.id !== excluirId) || null;
}

// --- filas para exportar ------------------------------------------------------

const num = (x) => typeof x === 'number' && Number.isFinite(x);
const red = (x, d) => (num(x) ? Number(x.toFixed(d)) : '');

export const columnasSegmentos = ['sesion_id', 'fecha', 'persona', 'tipo_sesion', 'etiqueta', 'color', 'hex',
  'ritmo', 'inicio_s', 'fin_s', 'medir', 'pulso_medio', 'rmssd_ms', 'coherencia', 'amplitud', 'latidos',
  'tiempo_coherencia_s', 'desfase_grados', 'desfase_s', 'acople', 'frenado_pct', 'entropia', 'dfa_a1',
  'respuesta_color', 'respuesta_frena_lpm', 'respuesta_acelera_lpm', 'distracciones_min', 'reserva_vagal_pct'];

export function filaSegmento(g, sesion = {}) {
  const mt = g.metricas || {};
  return {
    sesion_id: g.sesionId,
    fecha: sesion.fecha ?? '',
    persona: sesion.persona ?? '',
    tipo_sesion: sesion.tipo ?? '',
    etiqueta: g.etiqueta ?? '',
    color: g.color?.nombre ?? '',
    hex: g.color?.hex ?? '',
    ritmo: g.ritmo ?? '',
    inicio_s: g.inicio_s,
    fin_s: g.fin_s,
    medir: g.medir ? 1 : 0,
    pulso_medio: red(mt.pulso, 0),
    rmssd_ms: red(mt.rmssd, 1),
    coherencia: red(mt.coherencia, 0),
    amplitud: red(mt.amplitud, 1),
    latidos: mt.n ?? '',
    tiempo_coherencia_s: red(mt.tiempoCoherencia, 1),
    desfase_grados: red(mt.desfase?.grados, 0),
    desfase_s: red(mt.desfase?.segundos, 1),
    acople: red(mt.desfase?.acople, 2),
    frenado_pct: red(mt.frenado, 0),
    entropia: red(mt.entropia, 3),
    dfa_a1: red(mt.dfaA1, 3),
    respuesta_color: mt.respuesta?.tipo ?? '',
    respuesta_frena_lpm: red(mt.respuesta?.frena, 1),
    respuesta_acelera_lpm: red(mt.respuesta?.acelera, 1),
    distracciones_min: red(mt.distraccionesMin, 2),
    reserva_vagal_pct: red(mt.reservaVagal, 0),
  };
}

export const columnasLatidos = ['sesion_id', 't_s', 'rr_ms', 'aceptado', 'pulso', 'fase', 'color', 'ritmo',
  'llegada_s', 't_real_s', 'ciclo'];

export function filaLatido(l) {
  return {
    sesion_id: l.sesionId,
    t_s: red(l.t, 3),
    rr_ms: red(l.rr, 1),
    aceptado: l.aceptado ? 1 : 0,
    pulso: l.pulso ?? '',
    fase: l.fase ?? '',
    color: l.color ?? '',
    ritmo: l.ritmo ?? '',
    llegada_s: red(l.llegada, 3),
    t_real_s: red(l.tr, 3),
    ciclo: '',
  };
}

/** Filas de latidos de una sesión: alinea con la hora real y pone la fracción de ciclo de la guía. */
export function filasLatidosSesion(sesion, latidos) {
  const lista = [...(latidos || [])].sort((a, b) => a.t - b.t);
  let alineados;
  try { alineados = alinearLatidos(lista); } catch { alineados = lista; }
  return alineados.map((l) => {
    const fila = filaLatido(l);
    if (l.llegada == null) fila.t_real_s = '';
    const c = cicloEn(sesion?.guia, l.tr ?? l.t);
    fila.ciclo = num(c) ? red(((c % 1) + 1) % 1, 3) : '';
    return fila;
  });
}
