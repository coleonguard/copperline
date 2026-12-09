"""Shared bits for Copperline workers: read the project's check config, print one JSON result."""
from __future__ import annotations

import argparse
import json
import re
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


# ---- links from rows to the board ----------------------------------------------------------------------
_REF = re.compile(r"(?<![\w-])([A-Z]{1,3}\d{1,3})(?![\w-])")


def board(project: pathlib.Path) -> tuple[dict[str, str], list[str]]:
    """Parts {ref: value} and net names from the project's .kicad_pcb (first one found)."""
    pcbs = sorted(project.glob("*.kicad_pcb"))
    if not pcbs:
        return {}, []
    text = pcbs[0].read_text(encoding="utf-8")
    parts: dict[str, str] = {}
    for block in text.split("(footprint ")[1:]:
        ref = re.search(r'\(property "Reference" "([^"]+)"', block)
        val = re.search(r'\(property "Value" "([^"]*)"', block)
        if ref:
            parts[ref.group(1)] = val.group(1) if val else ""
    return parts, sorted(set(re.findall(r'\(net "([^"]+)"\)', text)))


def match_parts(text: str, parts: dict[str, str]) -> list[str]:
    """Parts a sentence names: by reference (R30) or by part number (LIS2DW12 matches LIS2DW12TR). Never by guess."""
    found = [r for r in _REF.findall(text) if r in parts]
    for tok in re.findall(r"[A-Za-z0-9]+", text):
        if len(tok) < 5 or tok in found or not re.search(r"\d", tok) or len(re.findall(r"[A-Za-z]", tok)) < 2:
            continue
        key = tok[:max(5, len(tok) - 2)].upper()
        found += [r for r, v in parts.items() if re.sub(r"[^A-Z0-9]", "", v.upper()).startswith(key) and r not in found]
    return sorted(set(found), key=lambda r: (re.sub(r"\d", "", r), int(re.sub(r"\D", "", r) or 0)))


def match_nets(text: str, nets: list[str]) -> list[str]:
    """Nets a sentence names exactly (VSYS names /VSYS; VBUS does not name /USB_VBUS)."""
    words = set(re.findall(r"[A-Za-z0-9_]+", text))
    return [n for n in nets if n.rsplit("/", 1)[-1] in words and not n.startswith("unconnected")]
