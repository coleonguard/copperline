#!/usr/bin/env python3
"""SPICE benches (libngspice) from the Talos behavioural models, as one Copperline evidence JSON.

    python3 workers/talos/spice.py --project DIR --json

copperline/checks.json {"spice": {"benches": [...]}} picks the benches (vendor/spice_sim.py function names).
"""
from __future__ import annotations

import inspect
import sys

sys.path.insert(0, __import__('os').path.dirname(__import__('os').path.abspath(__file__)))
import common  # noqa: E402
import spice_sim  # noqa: E402  (vendor)


def main() -> int:
    a = common.args()
    names = common.config(a.project, "spice").get("benches")
    funcs = [getattr(spice_sim, n) for n in names] if names else [
        spice_sim.slot_inrush, spice_sim.radio_burst, spice_sim.sw_short, spice_sim.i2c_rise, spice_sim.priority_divider,
        spice_sim.lamps, spice_sim.tamper, spice_sim.spi_pulldowns, spice_sim.aon_discharge, spice_sim.sn2_switchover,
        spice_sim.sn2_unplug, spice_sim.sn2_pir_rail]
    ng = None
    benches = []
    for f in funcs:
        if inspect.signature(f).parameters:
            ng = ng or spice_sim.NgSpice()
            benches.append(f(ng))
        else:
            benches.append(f())
    items, cases, failing, rows = [], 0, 0, []
    for b in benches:
        bench_id = b.name.split(" ")[0]
        for r in b.results:
            cases += 1
            ok = r.verdict == "pass"
            failing += 0 if ok else 1
            values = ", ".join(f"{k} {x:.3f}" for k, x in r.values.items())
            items.append({"severity": "info" if ok else "error", "message": f"{bench_id} {r.case}: {r.verdict} ({values}). {b.question}"})
            rows.append([bench_id, r.case, r.verdict, values])
    version = ng.version() if ng else "no ngspice needed"
    return common.emit("pass" if failing == 0 else "fail",
                       {"cases": common.metric(cases, "", "higher"), "failing_cases": common.metric(failing, "", "lower", 0)},
                       items,
                       [f"Behavioural models from datasheet numbers, defined in workers/talos/vendor/spice_sim.py; not derived "
                        f"from the schematic ({version})", "EST parameters are assumptions the bench must replace"],
                       table=common.table(["Bench", "Case", "Result", "Values"], rows))


if __name__ == "__main__":
    sys.exit(main())
