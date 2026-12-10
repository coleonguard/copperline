#!/usr/bin/env python3
"""SPICE benches (libngspice) from the Talos behavioural models, as one Copperline evidence JSON.

    python3 workers/talos/spice.py --project DIR --json

copperline/checks.json {"spice": {"benches": [...]}} picks the benches (vendor/spice_sim.py function names).
Cases simulated in ngspice also carry their waveforms (the vectors the measurements read), thinned for the UI.
"""
from __future__ import annotations

import inspect
import os
import re
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
import spice_sim  # noqa: E402  (vendor, kept byte-identical to Talos)

POINTS = 120  # buckets; each keeps its min and max, so dips survive thinning


def thin(xs: list[float], ys: list[float]) -> list[list[float]]:
    if len(xs) <= POINTS * 2:
        return [[x, y] for x, y in zip(xs, ys)]
    out = []
    step = len(xs) / POINTS
    for b in range(POINTS):
        lo, hi = int(b * step), max(int((b + 1) * step), int(b * step) + 1)
        idx = range(lo, min(hi, len(xs)))
        i_min = min(idx, key=lambda i: ys[i])
        i_max = max(idx, key=lambda i: ys[i])
        out += [[xs[i], ys[i]] for i in sorted({i_min, i_max})]
    return out


class Capture(spice_sim.NgSpice):
    """NgSpice that also keeps, per run, the vectors its measurements read."""

    def __init__(self) -> None:
        super().__init__()
        self.runs: list[dict] = []

    def run(self, netlist: str, measures: dict[str, str]) -> dict[str, float]:
        res = super().run(netlist, measures)
        vecs: list[str] = []
        for expr in measures.values():
            for kind, node in re.findall(r"\b([VI])\(([^)]+)\)", expr):
                name = f"{kind}({node})"
                if name not in vecs:
                    vecs.append(name)
        series = {}
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "w.txt")
            self.cmd(f"wrdata {path} {' '.join(vecs)}")
            if os.path.exists(path):
                cols = [list(map(float, ln.split())) for ln in open(path) if ln.strip() and not ln.lstrip().startswith(("#", "I", "t"))]
                for k, name in enumerate(vecs):
                    if cols and len(cols[0]) > 2 * k + 1:
                        xs = [c[2 * k] for c in cols]
                        ys = [c[2 * k + 1] for c in cols]
                        series[name] = (xs, ys)
        self.runs.append({"measures": measures, "values": res, "series": series})
        return res


def si(x: float, unit: str) -> str:
    a = abs(x)
    k, pre = next(((k, p) for k, p in ((1, ""), (1e-3, "m"), (1e-6, "µ"), (1e-9, "n")) if a >= k * 0.9995), (1e-9, "n"))
    return f"{'−' if x < 0 else ''}{a / k:.3g} {pre}{unit}"


def marks(run: dict, name: str) -> list[dict]:
    """Where a measurement landed on this vector: the min/max it found, or the crossing it timed."""
    xs, ys = run["series"][name]
    out = []
    for key, expr in run["measures"].items():
        m = re.match(r"\s*(MIN|MAX)\s+" + re.escape(name) + r"(?!\w)", expr)
        if m:
            i = (min if m.group(1) == "MIN" else max)(range(len(ys)), key=lambda j: ys[j])
            out.append({"x": xs[i], "y": ys[i], "label": f"{'lowest' if m.group(1) == 'MIN' else 'highest'} {si(ys[i], 'A' if name.startswith('I(') else 'V')}"})
        t = re.search(r"TARG\s+" + re.escape(name) + r"\s+VAL=([-\d.eE+]+)", expr)
        if t:
            val = float(t.group(1))
            i = next((j for j in range(len(ys)) if ys[j] >= val), None)
            if i is not None:
                out.append({"x": xs[i], "y": val, "label": f"{val:g} V at {xs[i] * 1e3:.3g} ms"})
    return out


def chart(row: int, run: dict) -> dict | None:
    panels = []
    for unit, kind in (("V", "V"), ("A", "I")):
        names = [n for n in run["series"] if n.startswith(kind + "(")]
        if names:
            panels.append({"unit": unit, "series": [{"name": n, "points": thin(*run["series"][n])} for n in names],
                           "marks": [m for n in names for m in marks(run, n)]})
    return {"row": row, "x_unit": "s", "panels": panels} if panels else None


def main() -> int:
    a = common.args()
    parts, nets = common.board(a.project)
    names = common.config(a.project, "spice").get("benches")
    if not names:  # the benches model Talos's circuits: run them only for a project that names them as its own
        return common.emit("unknown", {}, [{"severity": "warning", "message": "No SPICE benches named for this board: add \"spice\": {\"benches\": [...]} to copperline/checks.json"}],
                           ["The benches are behavioural models of the Talos circuits (vendor/spice_sim.py); they say nothing about another board"])
    funcs = [getattr(spice_sim, n) for n in names]
    ng = None
    items, cases, failing, rows, refs, row_nets, charts = [], 0, 0, [], [], [], []
    for f in funcs:
        before = len(ng.runs) if ng else 0
        if inspect.signature(f).parameters:
            ng = ng or Capture()
            b = f(ng)
        else:
            b = f()
        runs = ng.runs[before:] if ng else []
        paired = len(runs) == len(b.results)  # a waveform only where one run gave one result
        bench_id = b.name.split(" ")[0]
        for k, r in enumerate(b.results):
            cases += 1
            ok = r.verdict == "pass"
            failing += 0 if ok else 1
            values = ", ".join(f"{key} {x:.3f}" for key, x in r.values.items())
            items.append({"severity": "info" if ok else "error", "message": f"{bench_id} {r.case}: {r.verdict} ({values})", "from_design": {"question": b.question}})
            if paired:
                c = chart(len(rows), runs[k])
                if c:
                    charts.append(c)
            text = f"{b.name} {b.question} {r.case}"
            rows.append([bench_id, r.case, r.verdict, values])
            refs.append(common.match_parts(text, parts))
            row_nets.append(common.match_nets(text, nets))
    version = ng.version() if ng else "no ngspice needed"
    return common.emit("pass" if failing == 0 else "fail",
                       {"cases": common.metric(cases, "", "higher"), "failing_cases": common.metric(failing, "", "lower", 0)},
                       items,
                       [f"Behavioural models from datasheet numbers, defined in workers/talos/vendor/spice_sim.py; not derived "
                        f"from the schematic ({version})", "EST parameters are assumptions the bench must replace",
                        "Arithmetic benches have numbers, not waveforms"],
                       table={**common.table(["Bench", "Case", "Result", "Values"], rows), "refs": refs, "nets": row_nets},
                       charts=charts)


if __name__ == "__main__":
    sys.exit(main())
