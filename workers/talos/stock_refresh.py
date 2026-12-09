"""Refresh sourcing/jlc-stock.json from JLCPCB's public parts search (the endpoint Talos uses).

    python3 workers/talos/stock_refresh.py --project DIR --json

COPPERLINE_JLC_API overrides the endpoint (tests); COPPERLINE_JLC_DELAY_S the pause between parts (default 0.8 s).
"""
from __future__ import annotations

import csv
import datetime
import json
import os
import sys
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402

API = os.environ.get("COPPERLINE_JLC_API") or "https://jlcpcb.com/api/overseas-pcb-order/v1/shoppingCart/smtGood/selectSmtComponentList"
DELAY_S = float(os.environ.get("COPPERLINE_JLC_DELAY_S", "0.8"))


def query(code: str) -> dict | None:
    body = json.dumps({"keyword": code, "currentPage": 1, "pageSize": 10}).encode()
    req = urllib.request.Request(API, data=body, headers={"Content-Type": "application/json", "User-Agent": "Mozilla/5.0"})
    data = json.load(urllib.request.urlopen(req, timeout=30)).get("data") or {}
    for c in (data.get("componentPageInfo") or {}).get("list") or []:
        if c.get("componentCode") == code:
            return {"mpn": c["componentModelEn"], "manufacturer": c["componentBrandEn"],
                    "library": "basic" if c["componentLibraryType"] == "base" else "extended",
                    "stock": int(c["stockCount"] or 0), "package": c.get("componentSpecificationEn") or ""}
    return None


def main() -> int:
    a = common.args()
    with open(a.project / "sourcing" / "jlc-parts.csv", newline="") as f:
        codes = sorted({r["lcsc"] for r in csv.DictReader(f) if r["lcsc"]})
    parts = {}
    for i, code in enumerate(codes):
        parts[code] = query(code) or {"missing": True}
        if DELAY_S and i < len(codes) - 1:
            time.sleep(DELAY_S)  # be polite to the public endpoint
    path = a.project / "sourcing" / "jlc-stock.json"
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps({"checked": datetime.date.today().isoformat(), "source": API, "parts": parts}, indent=1, sort_keys=True) + "\n")
    tmp.replace(path)
    json.dump({"parts": len(parts), "missing": [c for c, p in parts.items() if p.get("missing")], "checked": datetime.date.today().isoformat()}, sys.stdout)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
