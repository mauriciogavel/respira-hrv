#!/usr/bin/env python3
"""Genera tests/fixtures/medidas.json: series sintéticas de R-R con su entropía
muestral (SampEn) y DFA alfa1 calculados con las definiciones de medidas.js.

Uso: ~/biofeedback/bin/python tests/referencia_medidas.py
Solo necesita numpy. Los datos son sintéticos (se publican).
"""
import json
from pathlib import Path

import numpy as np

AQUI = Path(__file__).resolve().parent
N = 300


def sampen(x, m=2, factor_r=0.2):
    x = np.asarray(x, dtype=float)
    n = len(x)
    r = factor_r * np.std(x)  # ddof 0

    def pares(largo):
        # n - m plantillas para ambos largos, sin contar la plantilla consigo misma
        plantillas = np.array([x[i:i + largo] for i in range(n - m)])
        cuenta = 0
        for i in range(len(plantillas)):
            d = np.max(np.abs(plantillas[i + 1:] - plantillas[i]), axis=1)
            cuenta += int(np.sum(d <= r))
        return cuenta

    b = pares(m)
    a = pares(m + 1)
    if a == 0 or b == 0:
        return None
    return float(-np.log(a / b))


def dfa_alfa1(x, n_min=4, n_max=16):
    x = np.asarray(x, dtype=float)
    y = np.cumsum(x - x.mean())
    logs_n, logs_f = [], []
    for n in range(n_min, n_max + 1):
        cajas = len(y) // n
        t = np.arange(n, dtype=float)
        residuos = 0.0
        for k in range(cajas):
            seg = y[k * n:(k + 1) * n]
            pend, ord_ = np.polyfit(t, seg, 1)
            residuos += np.sum((seg - (pend * t + ord_)) ** 2)
        f = np.sqrt(residuos / (cajas * n))
        logs_n.append(np.log10(n))
        logs_f.append(np.log10(f))
    return float(np.polyfit(logs_n, logs_f, 1)[0])


def series():
    rng = np.random.default_rng(20261201)
    blanco = 900 + rng.normal(0, 40, N)
    t = np.cumsum(np.full(N, 0.9))
    oscila = 900 + 40 * np.sin(2 * np.pi * t / 10) + rng.normal(0, 15, N)
    paso = rng.normal(0, 12, N)
    camina = np.empty(N)
    camina[0] = 900
    for i in range(1, N):
        camina[i] = np.clip(camina[i - 1] + paso[i], 750, 1050)
    return {"ruido_blanco": blanco, "oscilacion_10s": oscila, "caminata_acotada": camina}


def main():
    salida = []
    for nombre, rr in series().items():
        rr = np.round(rr, 3)
        salida.append({
            "nombre": nombre,
            "rr": rr.tolist(),
            "sampen": sampen(rr),
            "dfa_alfa1": dfa_alfa1(rr),
        })
    ruta = AQUI / "fixtures" / "medidas.json"
    ruta.write_text(json.dumps(salida))
    print(f"{ruta}: {len(salida)} series", [(s["nombre"], s["sampen"], s["dfa_alfa1"]) for s in salida])


if __name__ == "__main__":
    main()
