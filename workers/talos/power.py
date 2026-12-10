#!/usr/bin/env python3
"""Battery power budget from the Talos TL-SN-002 model, as one Copperline evidence JSON.

    python3 workers/talos/power.py --project DIR --json
"""
from __future__ import annotations

import importlib
import sys

sys.path.insert(0, __import__('os').path.dirname(__import__('os').path.abspath(__file__)))
import common  # noqa: E402


def main() -> int:
    a = common.args()
    parts, _ = common.board(a.project)
    model = common.config(a.project, "power").get("model")
    if not model:  # the budgets model Talos's sensor nodes: use one only for a project that names it as its own
        return common.emit("unknown", {}, [{"severity": "warning", "message": "No power model named for this board: add \"power\": {\"model\": \"...\"} to copperline/checks.json"}],
                           ["The power budgets model the Talos sensor nodes (vendor/power_budget*.py); they say nothing about another board"])
    m = importlib.import_module(model)
    sleep = m.battery_ua(m.SLEEP_LOADS, m.V_PAIR_NOM, m.REG_EFF_LIGHT)
    radio = m.radio_avg_ua_3v3(m.CHECKINS_PER_DAY + m.EVENTS_PER_DAY) * m.V_RAIL / (m.V_PAIR_NOM * m.REG_EFF_ACTIVE)
    deep = sleep + radio
    worst = max(m.tx_min_ocv(r) for r in m.PAIR_R_OHM.values())
    life = m.life_years(deep, m.CELL_MAH)
    cold = m.life_years(deep, m.CELL_MAH * m.COLD_CAPACITY)
    ok = sleep < m.SLEEP_LIMIT_UA and worst < m.V_PAIR_NOM
    items = [{"severity": "info", "message": f"{l.name}: {l.ua:.2f} uA on {l.rail} ({l.tag})"} for l in m.SLEEP_LOADS]
    est = [l.name for l in m.SLEEP_LOADS if l.tag.startswith("EST")]
    return common.emit("pass" if ok else "fail", {
        "sleep_ua": common.metric(round(sleep, 3), "uA", "lower", m.SLEEP_LIMIT_UA),
        "life_years": common.metric(round(life, 2), "years", "higher"),
        "life_years_cold": common.metric(round(cold, 2), "years", "higher"),
        "eol_min_ocv_v": common.metric(round(worst, 3), "V", "lower", m.V_PAIR_NOM),
    }, items, [f"A model, not a measurement (workers/talos/vendor/{m.__name__}.py)",
               f"Estimated loads that need a bench: {', '.join(est) or 'none'}"],
        table={**common.table(["Load", "Rail", "Sleep µA", "Source"], [[l.name, l.rail, round(l.ua, 3), l.tag] for l in m.SLEEP_LOADS]),
               "refs": [common.match_parts(l.name, parts) for l in m.SLEEP_LOADS]})


if __name__ == "__main__":
    sys.exit(main())
