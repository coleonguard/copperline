#!/usr/bin/env python3
"""JLCPCB stock check for one project, from the offline snapshot (no network), as one Copperline evidence JSON.

    python3 workers/talos/stock.py --project DIR --json

Reads intended-netlist.json, sourcing/jlc-parts.csv and sourcing/jlc-stock.json in the project. Same rules as
Talos hardware/scripts/jlc_sourcing.py check: every fitted part matches exactly one sourcing row; jlc parts must be
in the snapshot with matching MPN and stock for build_qty boards; not_placed and jlc_global rows need a risk ID.
"""
from __future__ import annotations

import csv
import datetime
import fnmatch
import json
import re
import sys

sys.path.insert(0, __import__('os').path.dirname(__import__('os').path.abspath(__file__)))
import common  # noqa: E402

LOW_STOCK_FACTOR = 3
STALE_DAYS = 30


def natural(ref: str) -> tuple:
    return re.sub(r"\d", "", ref), int(re.sub(r"\D", "", ref) or 0)


def main() -> int:
    a = common.args()
    qty = int(common.config(a.project, "stock").get("build_qty", 5))
    with open(a.project / "sourcing" / "jlc-parts.csv", newline="") as f:
        rows = list(csv.DictReader(f))
    snap = json.load(open(a.project / "sourcing" / "jlc-stock.json"))
    intended = json.load(open(a.project / "intended-netlist.json"))
    parts = {ref: (p["value"], (p["footprint"] or "TBD").split(":")[-1]) for ref, p in intended["parts"].items() if not p.get("dnp")}
    items, need, short = [], {}, 0
    other: dict[tuple, list[str]] = {}  # (value, fp, assembly label) -> refs, for parts JLCPCB does not place from stock
    by_code = {r["lcsc"]: r for r in rows if r["assembly"] == "jlc"}
    refs_by_code: dict[str, list[str]] = {}
    for ref, (value, fp) in sorted(parts.items(), key=lambda kv: natural(kv[0])):
        m = [r for r in rows if fnmatch.fnmatchcase(value, r["value"]) and fnmatch.fnmatchcase(fp, r["footprint"])]
        if len(m) != 1:
            items.append({"severity": "error", "ref": ref, "message": f"{ref}: {'no' if not m else len(m)} sourcing rows match its value and footprint",
                          "from_design": {"value": value, "footprint": fp}})
            continue
        r = m[0]
        if r["assembly"] == "jlc":
            need[r["lcsc"]] = need.get(r["lcsc"], 0) + qty
            refs_by_code.setdefault(r["lcsc"], []).append(ref)
        elif r["assembly"] in ("not_placed", "jlc_global"):
            sev = "info" if r["risk"] else "error"
            what = "not placed by JLCPCB" if r["assembly"] == "not_placed" else "global sourcing (JLCPCB buys, then places)"
            items.append({"severity": sev, "ref": ref, "message": f"{ref}: {what} ({r['risk'] or 'no risk ID'})",
                          "from_design": {"value": value, "note": r["note"]}})
            label = "not placed" if r["assembly"] == "not_placed" else "global"
            other.setdefault((r["lcsc"] or "", value, fp, label), []).append(ref)
        elif r["assembly"] != "board_feature":
            items.append({"severity": "error", "ref": ref, "message": f"{ref}: unknown assembly '{r['assembly']}'"})
    rows = []
    for code, n in sorted(need.items()):
        s, r = snap["parts"].get(code), by_code[code]
        ref = refs_by_code[code][0]
        value, fp = parts[ref]
        status = "ok"
        if not s or s.get("missing"):
            status = "missing"
        elif s["mpn"] != r["mpn"]:
            status = "mismatch"
        elif s["stock"] < n:
            status = "short"
        elif s["stock"] < n * LOW_STOCK_FACTOR:
            status = "low"
        rows.append([code, ",".join(refs_by_code[code]), value, fp, (s or {}).get("library", ""), (s or {}).get("stock", 0), n, status])
        if not s or s.get("missing"):
            short += 1
            items.append({"severity": "error", "ref": ref, "message": f"{code} ({r['mpn']}): not in the JLCPCB snapshot"})
        elif s["mpn"] != r["mpn"]:
            items.append({"severity": "error", "ref": ref, "message": f"{code}: JLCPCB lists {s['mpn']}, sourcing file says {r['mpn']}"})
        elif s["stock"] < n:
            short += 1
            items.append({"severity": "error", "ref": ref, "message": f"{code} ({r['mpn']}): stock {s['stock']} < {n} needed for {qty} boards"})
        elif s["stock"] < n * LOW_STOCK_FACTOR:
            items.append({"severity": "warning", "ref": ref, "message": f"{code} ({r['mpn']}): low stock {s['stock']} (need {n} per run)"})
    age = (datetime.date.today() - datetime.date.fromisoformat(snap["checked"])).days
    if age > STALE_DAYS:
        items.append({"severity": "warning", "message": f"stock snapshot is {age} days old; refresh before ordering"})
    all_rows = (sorted(rows, key=lambda x: natural(x[1].split(",")[0]))
                + [[code, ",".join(refs), v, f, "", "", "", label] for (code, v, f, label), refs in sorted(other.items(), key=lambda kv: natural(kv[1][0]))])
    table = {**common.table(["LCSC", "Parts", "Value", "Footprint", "Library", "Stock", "Need", "Status"], all_rows),
             "refs": [[x for x in row[1].split(",") if x] for row in all_rows]}
    extended = sum(1 for c in need if snap["parts"].get(c, {}).get("library") == "extended")
    errors = sum(1 for i in items if i["severity"] == "error")
    return common.emit("pass" if errors == 0 else "fail", {
        "parts_short": common.metric(short, "", "lower", 0),
        "distinct_parts": common.metric(len(need), "", "lower"),
        "extended_parts": common.metric(extended, "", "lower"),
    }, items, [f"JLCPCB stock snapshot of {snap['checked']} (offline); {qty} boards per run"],
        table=table, stock_checked=snap["checked"])


if __name__ == "__main__":
    sys.exit(main())
