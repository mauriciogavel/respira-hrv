// Catálogo de medidas: nombre, unidad y explicación para Fin y Comparar.
export const MEDIDAS = [
  { id: 'coherencia', nombre: 'Coherencia', unidad: '%', decimales: 0, explica: 'Qué tanto tu pulso sube y baja en una sola ola tranquila.' },
  { id: 'rmssd', nombre: 'Variabilidad (RMSSD)', unidad: 'ms', decimales: 1, explica: 'Cuánto cambia el tiempo entre un latido y el siguiente; suele subir con la calma.' },
  { id: 'reservaVagal', nombre: 'Sobre tu línea base', unidad: '%', decimales: 0, explica: 'Cuánto subió tu variabilidad comparada con tu línea base de las últimas 12 h.' },
  { id: 'tiempoCoherencia', nombre: 'Tiempo hasta la coherencia', unidad: 's', decimales: 0, explica: 'Cuánto tardaste en llegar a coherencia alta (lo mínimo posible son unos 45 s).' },
  { id: 'amplitud', nombre: 'Amplitud de la ola', unidad: 'lpm', decimales: 1, explica: 'Cuánto sube y baja tu pulso en cada respiración.' },
  { id: 'desfase', nombre: 'Desfase pulso-respiración', unidad: '°', decimales: 0, explica: 'Cuánto se adelanta (+) o se atrasa (−) tu pulso frente a tu respiración; en tu ritmo ideal se acerca a 0.' },
  { id: 'frenado', nombre: 'Fuerza de frenado', unidad: '%', decimales: 0, explica: 'Qué parte del cambio de tu pulso es frenar; más de 50 % = frenas con más fuerza de la que aceleras.' },
  { id: 'entropia', nombre: 'Complejidad', unidad: '—', decimales: 2, explica: 'Qué tan variada y poco predecible es la secuencia de tus latidos. Compárala solo entre sesiones con el mismo ritmo.' },
  { id: 'dfaA1', nombre: 'Patrón fractal (α1)', unidad: '—', decimales: 2, explica: 'Cómo se parecen los cambios cortos de tu pulso a los largos. Respirar lento lo sube. Compáralo solo con el mismo ritmo.' },
  { id: 'distraccionesMin', nombre: 'Distracciones', unidad: '/min', decimales: 1, explica: 'Cuántas veces por minuto marcaste «Me distraje».' },
  { id: 'respuesta', nombre: 'Respuesta al color', unidad: 'lpm', decimales: 1, explica: 'Cómo cambió tu pulso en los primeros segundos de ver el color: frenar suele indicar atención; acelerar, alerta. Solo dice algo con muchas repeticiones.' },
];
export const MEDIDA_POR_ID = Object.fromEntries(MEDIDAS.map((m) => [m.id, m]));
