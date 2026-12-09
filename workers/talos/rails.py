#!/usr/bin/env python3
"""Voltage drop along each power rail: where on the copper a rail sags, and by how much.

    python3 workers/talos/rails.py --project DIR --json

1. kisi (`power`, pinned v0.3.3) reads the board's power tree (<board>.kisi.json: PI_REG and PI_LOAD fields) and
   gives each regulator, switch and load its current, plus its own worst DC drop per rail.
2. For every rail net, the part that feeds it is the source and the parts it feeds are sinks. rails_field.py, under
   KiCad's Python, draws that net's copper (tracks, pads, pours, vias) on a 0.1 mm grid with KiCad Thermal Sim's
   electrical mapper, holds the source pads at 0 V, draws each sink's current from its pads and solves the copper's
   resistor network. The map is the drop below the source, in mV.
Ground return is not in the map (kisi's ground figure is reported); pass elements' own resistance is not copper.
Settings (copperline/checks.json "rails"): max_drop_pct (default 3), res_mm (default 0.025).
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
import thermal  # noqa: E402  (pinned kisi, KiCad-Python launcher)

AMPS = {"": 1.0, "m": 1e-3, "u": 1e-6, "µ": 1e-6}


def unknown(why: str, fix: str) -> int:
    return common.emit("unknown", {}, [{"severity": "warning", "message": why}], [fix],
                       table=common.table(["Rail"], []))


def terminals(fields: list, balance: list) -> list:
    """Per rail net: the parts that feed it (sources) and the parts that draw from it with their current (sinks)."""
    cur = {b["id"]: b for b in balance}
    nets: dict = {}

    def net(n: str) -> dict:
        return nets.setdefault(n, {"net": n, "sources": [], "sinks": []})

    for f in fields:
        v = str(f.get("value", ""))
        if f.get("name") == "PI_REG":
            m = re.match(r"\s*(\S+)\s*@", v)
            if m and "input" in v:
                net(m.group(1))["sources"].append(f["ref"])
                continue
            m = re.match(r"\s*(\S+)\s*>\s*(\S+)", v)
            if m:
                a = cur.get(f["ref"], {})
                net(m.group(1))["sinks"].append({"ref": f["ref"], "a": round(float(a.get("i_in", 0.0)), 6)})
                net(m.group(2))["sources"].append(f["ref"])
        elif f.get("name") == "PI_LOAD":
            m = re.match(r"\s*(\S+)\s*=\s*([\d.]+)\s*([muµ]?)A", v)
            if m:
                net(m.group(1))["sinks"].append({"ref": f["ref"], "a": round(float(m.group(2)) * AMPS[m.group(3)], 6)})
    return [n for n in nets.values() if n["sources"] and n["sinks"]]


def nice_levels(top: float) -> list:
    steps = [1, 2, 5, 10, 20, 50, 100, 200, 500]
    out = [s for s in steps if s < top * 0.95]
    return out[-4:]


def main() -> int:
    a = common.args()
    cfg = common.config(a.project, "rails")
    limit_pct = float(cfg.get("max_drop_pct", 3))
    boards = sorted(p for p in a.project.glob("*.kicad_pcb"))
    if not boards:
        return unknown("no .kicad_pcb in the project", "Add the board")
    board = boards[0]
    tree = board.with_suffix(".kisi.json")
    if not tree.exists():
        return unknown(f"no {tree.name} power tree", "Rails need the board's power tree (PI_REG / PI_LOAD fields)")
    kisi = thermal.path("KISI_MJS", thermal.TOOLS + "/kisi-bin/kisi.mjs")
    if not kisi.exists():
        return unknown("kisi is not installed", "Download kisi v0.3.3 (kisi.mjs) and set KISI_MJS")
    if hashlib.sha256(kisi.read_bytes()).hexdigest() != thermal.KISI_SHA256:
        return unknown("kisi.mjs is not the pinned v0.3.3", "Use the kisi v0.3.3 release file")
    p = subprocess.run(["node", str(kisi), "power", str(board)], capture_output=True, text=True, timeout=300)
    if p.returncode != 0:
        return unknown("kisi power failed: " + (p.stderr.strip().splitlines() or ["no output"])[-1], "Run kisi by hand to see why")
    k = json.loads(p.stdout)
    fields = json.loads(tree.read_text()).get("fields", [])
    nets = terminals(fields, k["balance"]["elements"] if isinstance(k.get("balance"), dict) else k.get("balance", []))
    volts = {r["rail"]: r for r in k.get("rails", [])}
    out, err = thermal.run_kicad_python("rails_field.py", {"board": str(board), "nets": nets, "res_mm": float(cfg.get("res_mm", 0.025)), "out_cell_mm": 0.4})
    if err:
        return unknown(err, "Install KiCad and KiCad Thermal Sim (see README)")

    items, rows, refs, netcol = [], [], [], []
    worst_pct, worst_mv = 0.0, 0.0
    for n in sorted(out["nets"], key=lambda n: -n["max_drop_mv"]):
        rail = volts.get(n["net"], {})
        v = float(rail.get("voltage") or 0)
        pct = 100 * n["max_drop_mv"] / (v * 1000) if v else 0.0
        worst_pct, worst_mv = max(worst_pct, pct), max(worst_mv, n["max_drop_mv"])
        sink = max(n["sinks"], key=lambda s: s["drop_mv"]) if n["sinks"] else None
        kmv = round(float(rail.get("max_drop_mv", 0)), 1) if rail else None
        rows.append([n["net"], v or "?", round(1000 * sum(s["a"] for s in n["sinks"]), 1), round(n["max_drop_mv"], 1),
                     kmv if kmv is not None else "–", round(pct, 2), sink["ref"] if sink else "–"])
        refs.append(sorted({*n["sources"], *(s["ref"] for s in n["sinks"])}))
        netcol.append([n["net"]])
        if pct > limit_pct:
            items.append({"severity": "error", "message": f"{n['net']} sags {n['max_drop_mv']:.1f} mV ({pct:.1f} % of {v:g} V), over {limit_pct:g} %",
                          "x_mm": n["worst_x_mm"], "y_mm": n["worst_y_mm"]})
        if sink:
            items.append({"severity": "info", "ref": sink["ref"],
                          "message": f"{n['net']}: {sink['ref']} sees {sink['drop_mv']:.1f} mV less than {'/'.join(n['sources'])} puts out"})
        for w in n.get("warnings", []):
            items.append({"severity": "warning", "message": f"{n['net']}: {w}"})
        if kmv and n["max_drop_mv"] > 0 and not (0.5 <= n["max_drop_mv"] / kmv <= 2):
            items.append({"severity": "info", "message": f"{n['net']}: the map gives {n['max_drop_mv']:.1f} mV, kisi {kmv:.1f} mV"})
    for w in out.get("skipped", []):
        items.append({"severity": "warning", "message": w})
    g = out["grid"]
    top = max([v for layer in ("top", "bottom") for row in g[layer] for v in row if v is not None] or [0])
    field = common.field("voltage", "mV", g["x0_mm"], g["y0_mm"], g["cell_mm"], g["rows"], g["cols"],
                         {"top": g["top"], "bottom": g["bottom"]}, [(v, f"{v:g} mV") for v in nice_levels(top)],
                         "Drop below each rail's source, on that rail's copper (ground return not included)")
    gnd = k.get("losses", {}).get("copper_ground_w")
    assumptions = [
        "Currents from the board's power tree at its stated operating point (kisi v0.3.3 power): the radio's peak, not its average",
        "DC only, 35 µm copper, 1.72e-8 Ω·m at 20 °C; vias at 1 mΩ each; source pads held at 0 V, each sink's current spread over its pads",
        f"Copper drawn at {out['res_mm']} mm with KiCad Thermal Sim's electrical mapper; shown at {g['cell_mm']} mm, worst cell kept. "
        "A grid this fine still reads thin tracks a little narrow: on TL-SN-002 /VSYS (0.15 mm track) gives 90, 68 and 61 mV "
        "at 0.1, 0.05 and 0.025 mm, against kisi's 54 mV",
        "Ground return is not in the map" + (f" (kisi: {1000 * gnd:.2f} mW lost in ground copper)" if gnd is not None else ""),
        f"Limit: {limit_pct:g} % of the rail voltage (copperline/checks.json rails.max_drop_pct)",
    ]
    metrics = {"worst_drop_pct": common.metric(round(worst_pct, 2), "%", "lower", limit_pct),
               "worst_drop_mv": common.metric(round(worst_mv, 1), "mV", "lower")}
    verdict = "fail" if any(i["severity"] == "error" for i in items) else "pass"
    return common.emit(verdict, metrics, items, assumptions,
                       table={**common.table(["Rail", "Volts", "Current mA", "Drop mV", "kisi mV", "% of rail", "Worst at"], rows),
                              "refs": refs, "nets": netcol},
                       field=field)


if __name__ == "__main__":
    sys.exit(main())
