#!/usr/bin/env python3
"""Board temperature: kisi for each part's heat and junction temperature, KiCad Thermal Sim for the map.

    python3 workers/talos/thermal.py --project DIR --json

1. kisi (`thermal`, pinned v0.3.3) reads the routed board and its <board>.kisi.json power tree: the heat in each
   part, the junction temperatures and the board's hot spots.
2. KiCad Thermal Sim's solver, run under KiCad's Python by thermal_field.py, spreads the same heat over each
   part's pads and solves the steady-state temperature of both copper layers. That is the board overlay.
The two are separate models of the same board; both maxima are reported, and the larger one is the
headline. Tools: $KISI_MJS, $COPPERLINE_KICAD_PYTHON, $COPPERLINE_THERMAL_SIM, $COPPERLINE_KPY_SITE.
"""
from __future__ import annotations

import hashlib
import json
import os
import pathlib
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402

KISI_SHA256 = "951e5c82d2564be290c2050c345c088697dd9d1a167adf06dc80e8c9abc40cd1"  # v0.3.3, as Talos pins it
KICAD_APP = "~/Applications/KiCad/KiCad.app/Contents"
TOOLS = "~/.cache/talos-tools"


def path(env: str, default: str) -> pathlib.Path:
    return pathlib.Path(os.path.expanduser(os.environ.get(env, default)))


def unknown(why: str, fix: str) -> int:
    return common.emit("unknown", {}, [{"severity": "warning", "message": why}], [fix])


def run_kicad_python(script: str, job: dict, timeout: int = 600) -> tuple[dict | None, str | None]:
    """Run a worker under KiCad's own Python (it has pcbnew, numpy and scipy) with Thermal Sim importable."""
    py = path("COPPERLINE_KICAD_PYTHON", KICAD_APP + "/Frameworks/Python.framework/Versions/Current/bin/python3")
    sim = path("COPPERLINE_THERMAL_SIM", TOOLS + "/KiCad_Thermal_Sim")
    site = path("COPPERLINE_KPY_SITE", TOOLS + "/kpy-site")
    if not py.exists() or not (sim / "thermal_solver.py").exists():
        return None, "KiCad Thermal Sim or KiCad's Python not found"
    env = {**os.environ, "THERMALSIM_HEADLESS": "1", "PYTHONNOUSERSITE": "1", "PYTHONPATH": str(site)}
    # KiCad's Python is universal: started from an x86_64 (Rosetta) Python it runs as x86_64 and cannot load
    # an arm64 numpy. On Apple silicon, ask for arm64.
    arm = sys.platform == "darwin" and subprocess.run(["sysctl", "-n", "hw.optional.arm64"], capture_output=True,
                                                       text=True).stdout.strip() == "1"
    p = subprocess.run((["/usr/bin/arch", "-arm64"] if arm else []) + [str(py), os.path.join(os.path.dirname(os.path.abspath(__file__)), script)],
                       input=json.dumps({**job, "thermal_sim": str(sim)}), capture_output=True, text=True, env=env, timeout=timeout)
    if p.returncode != 0:
        return None, f"{script} failed: " + (p.stderr.strip().splitlines() or ["no output"])[-1]
    return json.loads(p.stdout), None


def field_map(board: pathlib.Path, heat: dict, ambient: float, h: float) -> tuple[dict | None, str | None]:
    out, err = run_kicad_python("thermal_field.py", {"board": str(board), "heat_w": heat, "ambient_c": ambient,
                                                     "h_w_m2k": h, "res_mm": 0.3, "out_cell_mm": 0.6})
    if err and "not found" in err:
        return None, err + ": no temperature map"
    if err:
        return None, err.replace("thermal_field.py failed", "Thermal Sim failed")
    return out, None


def main() -> int:
    a = common.args()
    cfg = common.config(a.project, "thermal")
    ambient = float(cfg.get("ambient_c", 25))
    margin_k = float(cfg.get("margin_k", 10))
    pcbs = sorted(a.project.glob("*.kicad_pcb"))
    if not pcbs:
        return unknown("no board", "The thermal check needs a .kicad_pcb")
    board = pcbs[0]
    if not board.with_suffix(".kisi.json").exists():
        return unknown(f"no {board.stem}.kisi.json power tree", "kisi needs the board's power tree (PI_REG fields or <board>.kisi.json)")
    kisi = path("KISI_MJS", TOOLS + "/kisi-bin/kisi.mjs")
    if not kisi.exists():
        return unknown("kisi is not installed", "Download kisi v0.3.3 (kisi.mjs) and set KISI_MJS")
    if hashlib.sha256(kisi.read_bytes()).hexdigest() != KISI_SHA256:
        return unknown("kisi.mjs is not the pinned v0.3.3", "Use the kisi v0.3.3 release file")
    p = subprocess.run(["node", str(kisi), "thermal", str(board), "--ambient", f"{ambient:g}"], capture_output=True,
                       text=True, timeout=300)
    if p.returncode != 0:
        return unknown("kisi thermal failed: " + (p.stderr.strip().splitlines() or ["no output"])[-1], "Run kisi by hand to see why")
    t = json.loads(p.stdout)
    parts = sorted(t["parts"], key=lambda q: -q["tj_c"])
    heat = {q["ref"]: q["heat_w"] for q in parts if q["heat_w"] > 0}
    h = (t["cooling"]["h_top_w_m2k"] + t["cooling"]["h_bottom_w_m2k"]) / 2
    fm, why = field_map(board, heat, ambient, h)

    worst = min(parts, key=lambda q: q["tj_max_c"] - q["tj_c"])
    over = [q for q in parts if q["tj_c"] >= q["tj_max_c"] - margin_k]
    items = [{"severity": "error" if q["tj_c"] >= q["tj_max_c"] else "warning", "ref": q["ref"],
              "message": f"{q['ref']} {q['part']}: Tj {q['tj_c']:.1f} °C, limit {q['tj_max_c']:g} °C"} for q in over]
    items += [{"severity": "info", **({"ref": s["near"]} if s.get("near") else {}), "x_mm": s["at"][0], "y_mm": s["at"][1],
               "message": f"Hot spot {s['t_c']:.1f} °C on {s['layer']}" + (f" near {s['near']}" if s.get("near") else "")}
              for s in t["hot_spots"][:5]]
    metrics = {
        "hottest_tj_c": common.metric(round(worst["tj_c"], 1), "°C", "lower", worst["tj_max_c"] - margin_k),
        "board_max_c": common.metric(round(t["summary"]["t_board_max_c"], 1), "°C", "lower"),
        "heat_w": common.metric(round(t["heat_w"]["total"], 3), "W", "lower"),
    }
    assumptions = [f"Steady state at {ambient:g} °C ambient, still air, board horizontal (kisi v0.3.3)",
                   "Estimates, not measurements: most θ values are kisi package defaults until the parts carry datasheet "
                   "PI_THERMAL rows; the radio's heat is a burst, so steady state overstates it",
                   f"Heat per part from the board's power tree ({board.stem}.kisi.json)"]
    extra: dict = {}
    if fm:
        metrics["map_max_c"] = common.metric(round(fm["t_max_c"], 1), "°C", "lower")
        assumptions.append(
            f"Map: KiCad Thermal Sim's solver, steady state, {fm['solver_cell_mm']:g} mm grid, each part's heat spread "
            f"over its pads, h = {h:.1f} W/m²K (kisi's convection and radiation, both sides averaged). Its maximum is "
            f"{fm['t_max_c']:.1f} °C against kisi's {t['summary']['t_board_max_c']:.1f} °C: the two models disagree by "
            f"{abs(fm['t_max_c'] - t['summary']['t_board_max_c']):.1f} K; the bench decides")
        top = max(v for r in fm["top"] for v in r if v is not None)
        step = 2 if top - ambient <= 16 else 5
        levels = [(ambient + k, f"{ambient + k:g} °C") for k in range(step, int(top - ambient) + 1, step)]
        extra["field"] = common.field("temperature", "°C", fm["x0_mm"], fm["y0_mm"], fm["cell_mm"], fm["rows"], fm["cols"],
                                      {"top": fm["top"], "bottom": fm["bottom"]}, levels,
                                      f"Copper temperature at {ambient:g} °C ambient (KiCad Thermal Sim)")
    else:
        assumptions.append(why or "No temperature map")
    rows = [[q["ref"], q["part"], round(q["heat_w"] * 1000, 1), round(q["tj_c"], 1), round(q["tj_max_c"] - q["tj_c"], 1),
             "estimate" if q.get("estimate") else "datasheet"] for q in parts]
    return common.emit("fail" if over else "pass", metrics, items, assumptions,
                       table={**common.table(["Part", "Value", "Heat mW", "Tj °C", "Margin K", "Source"], rows),
                              "refs": [[q["ref"]] for q in parts]}, **extra)


if __name__ == "__main__":
    sys.exit(main())
