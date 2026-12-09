"""Shared bits for Copperline workers: read the project's check config, print one JSON result."""
from __future__ import annotations

import argparse
import json
import pathlib
import sys
from typing import Any

VENDOR = pathlib.Path(__file__).resolve().parent / "vendor"
if str(VENDOR) not in sys.path:
    sys.path.insert(0, str(VENDOR))


def args() -> argparse.Namespace:
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", required=True, type=pathlib.Path)
    ap.add_argument("--json", action="store_true", help="print the result as JSON (the only output format)")
    return ap.parse_args()


def config(project: pathlib.Path, check: str) -> dict:
    p = project / "copperline" / "checks.json"
    return (json.loads(p.read_text()) if p.exists() else {}).get(check, {})


def metric(value: float, unit: str, better: str, limit: float | None = None) -> dict:
    m: dict[str, Any] = {"value": value, "unit": unit, "better": better}
    if limit is not None:
        m["limit"] = limit
    return m


def table(columns: list, rows: list) -> dict:
    """A detail table for the results drawer; every row has one cell per column."""
    return {"columns": columns, "rows": rows}


def emit(verdict: str, metrics: dict, items: list, assumptions: list, **extra: Any) -> int:
    """extra: optional fields such as table= (see table()) or stock_checked=."""
    json.dump({"verdict": verdict, "metrics": metrics, "items": items, "assumptions": assumptions, **extra}, sys.stdout)
    sys.stdout.write("\n")
    return 0
