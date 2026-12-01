// Alinea el reloj de latidos (t = suma de R-R) con la hora real de llegada de los paquetes.
// El reloj de latidos se desvía de la hora real; cada paquete trae la hora de llegada de su
// último latido, pero con una latencia variable. El mínimo de (llegada − t) en una ventana
// cercana es la mejor estimación del desfase, porque la latencia solo suma.

export function alinearLatidos(latidos, ventana_s = 15) {
  // Un paquete = latidos consecutivos con la misma llegada; su último latido da d.
  const paquetes = [];
  for (let i = 0; i < latidos.length; i++) {
    const l = latidos[i];
    if (l.llegada == null) continue;
    const sig = latidos[i + 1];
    if (sig && sig.llegada === l.llegada) continue;
    paquetes.push({ t: l.t, d: l.llegada - l.t });
  }
  return latidos.map((l) => {
    const copia = { ...l };
    if (l.llegada == null || paquetes.length === 0) {
      copia.tr = l.t;
      return copia;
    }
    let minimo = Infinity;
    let cercano = null;
    for (const p of paquetes) {
      const dist = Math.abs(p.t - l.t);
      if (cercano === null || dist < cercano.dist) cercano = { dist, d: p.d };
      if (dist <= ventana_s && p.d < minimo) minimo = p.d;
    }
    const d = Number.isFinite(minimo) ? minimo : cercano.d;
    copia.tr = l.t + d;
    return copia;
  });
}
