#!/usr/bin/env python3
"""Genera los fixtures de paridad para calc.js a partir de la implementación Python.

Uso: ~/biofeedback/bin/python app/tests/referencia.py
Escribe tests/fixtures/real/<sesion>.json (ignorado por git) y tests/fixtures/sintetica.json.
"""
import json
import sys
from pathlib import Path

import numpy as np

RAIZ = Path(__file__).resolve().parents[2]          # ~/biofeedback-proyecto
sys.path.insert(0, str(RAIZ))
from hrv_coospo import rmssd  # noqa: E402
from respiracion import coherencia  # noqa: E402

AQUI = Path(__file__).resolve().parent
PASO_S = 10
VENTANA_RMSSD = 60


def serie_aceptada(filas):
    """filas: [(rr_ms, aceptado)] -> (tiempos, rr) como Sesion.recibir."""
    reloj, tiempos, rr_acep = 0.0, [], []
    for rr, ok in filas:
        if rr <= 3000:
            reloj += rr / 1000
        if ok:
            tiempos.append(reloj)
            rr_acep.append(rr)
    return tiempos, rr_acep


def esperados(tiempos, rr):
    salida = []
    if not tiempos:
        return salida
    fin = PASO_S
    while fin <= tiempos[-1]:
        idx = [i for i, t in enumerate(tiempos) if t <= fin and t >= fin - 120]
        ts = [tiempos[i] for i in idx]
        rs = [rr[i] for i in idx]
        if ts:
            reciente = [r for t, r in zip(ts, rs) if t >= ts[-1] - VENTANA_RMSSD]
            rm = rmssd(reciente) if len(reciente) >= 10 else None
            c = coherencia(ts, rs)
            if rm is not None or c is not None:
                salida.append({"fin_s": fin,
                               "pct": c[0] if c else None,
                               "ritmoPico": c[1] if c else None,
                               "rmssd": rm})
        fin += PASO_S
    return salida


def escribir(ruta, crudos, tiempos, rr):
    ruta.write_text(json.dumps({"crudos": crudos, "tiempos": tiempos, "rr": rr,
                                "esperado": esperados(tiempos, rr)}))
    print("escrito", ruta)


def main():
    (AQUI / "fixtures" / "real").mkdir(parents=True, exist_ok=True)
    for csv in sorted((RAIZ / "sesiones").glob("*_rr.csv")):
        filas = []
        for linea in csv.read_text().splitlines()[1:]:
            c = linea.split(",")
            filas.append((float(c[1]), int(c[2])))
        tiempos, rr = serie_aceptada(filas)
        crudos = [{"rr": r, "ok": ok} for r, ok in filas]
        escribir(AQUI / "fixtures" / "real" / f"{csv.stem}.json", crudos, tiempos, rr)

    rng = np.random.default_rng(1)
    reloj, tiempos, rr = 0.0, [], []
    while reloj < 180:
        r = 900 + 60 * np.sin(2 * np.pi * 0.1 * reloj) + rng.normal(0, 15)
        reloj += r / 1000
        tiempos.append(reloj)
        rr.append(float(r))
    crudos = [{"rr": r, "ok": 1} for r in rr]
    escribir(AQUI / "fixtures" / "sintetica.json", crudos, tiempos, rr)


main()
