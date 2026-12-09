"""Shared bits for Copperline workers: read the project's check config, print one JSON result."""
from __future__ import annotations

import argparse
import json
import re
import unicodedata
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


# A number with an optional unit, not part of a name (U6, R70 and /V3V3 keep their digits). Same rule as keys.ts.
_NUMBER = re.compile(r"(?<![\w/])[-−+]?\d+(?:[.,]\d+)?\s*(?:%|[a-zA-Zµ°Ω²³/·]+)?")


_PAD = re.compile(r"\b(pad|pin)s?\s+#?([A-Za-z0-9]+)", re.I)


def finding_key(item: dict) -> str:
    """What a finding is about, never its measured numbers, so a re-run with new values keeps the key."""
    message = str(item.get("message", ""))
    # A pad or pin number names what the finding is about: kept (as "pad3") and put up front.
    pads = [f"{m.group(1).lower()}{m.group(2).lower()}" for m in _PAD.finditer(message)]
    text = f"{item.get('ref') or ''} {' '.join(pads)} {_NUMBER.sub(' ', _PAD.sub(' ', message))}"
    text = unicodedata.normalize("NFKD", text.lower())
    words = [w for w in re.split(r"[^a-z0-9]+", text) if w]
    words = [w for i, w in enumerate(words) if i == 0 or w != words[0] or i > 1]
    return "-".join(words)[:80].rstrip("-") or "finding"


def with_keys(items: list) -> list:
    """Every item gets a key: its own if set, else finding_key, made unique with -2, -3..."""
    seen: dict = {}
    out = []
    for it in items:
        base = it.get("key") or finding_key(it)
        seen[base] = seen.get(base, 0) + 1
        out.append({**it, "key": base if seen[base] == 1 else f"{base}-{seen[base]}"})
    return out


def emit(verdict: str, metrics: dict, items: list, assumptions: list, **extra: Any) -> int:  # extra: table, charts, field
    """extra: optional fields such as table= (see table()) or stock_checked=."""
    json.dump({"verdict": verdict, "metrics": metrics, "items": with_keys(items), "assumptions": assumptions, **extra}, sys.stdout)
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


# ---- board geometry (only what physics workers need) -----------------------------------------------------
def pcb_text(project: pathlib.Path) -> str:
    pcbs = sorted(project.glob("*.kicad_pcb"))
    return pcbs[0].read_text(encoding="utf-8") if pcbs else ""


def footprint_at(text: str, ref: str) -> tuple[float, float, float] | None:
    """(x_mm, y_mm, rot_deg) of a footprint's origin, read from the board file."""
    for block in text.split("(footprint ")[1:]:
        if f'(property "Reference" "{ref}"' in block:
            m = re.search(r"\(at ([-\d.]+) ([-\d.]+)(?: ([-\d.]+))?\)", block)
            if m:
                return float(m.group(1)), float(m.group(2)), float(m.group(3) or 0)
    return None


def outline_box(text: str) -> tuple[float, float, float, float] | None:
    """(x0, y0, x1, y1) of the Edge.Cuts lines, rectangles and arcs' end points."""
    xs: list[float] = []
    ys: list[float] = []
    for block in re.split(r"\n\t\(gr_", text)[1:]:
        if '(layer "Edge.Cuts")' not in block:
            continue
        for x, y in re.findall(r"\((?:start|end|mid|center) ([-\d.]+) ([-\d.]+)\)", block):
            xs.append(float(x))
            ys.append(float(y))
    return (min(xs), min(ys), max(xs), max(ys)) if xs else None


def tool_python(env: str, default: str, probe: str) -> str | None:
    """An interpreter that can import `probe` (a sim library the system Python lacks): $env, else default."""
    import os
    import subprocess
    exe = os.path.expanduser(os.environ.get(env, default))
    if not os.path.exists(exe):
        return None
    ok = subprocess.run([exe, "-c", f"import {probe}"], capture_output=True).returncode == 0
    return exe if ok else None


def field(kind: str, unit: str, x0: float, y0: float, cell: float, rows: int, cols: int, layers: dict,
          levels: list[tuple[float, str]], note: str, shapes: list | None = None) -> dict:
    """A scalar map over the board for the board overlay. layers: {name: rows x cols list, None outside}."""
    flat = {k: [None if v is None else round(v, 2) for r in g for v in r] for k, g in layers.items()}
    vals = [v for g in flat.values() for v in g if v is not None]
    return {"kind": kind, "unit": unit, "x0_mm": round(x0, 3), "y0_mm": round(y0, 3), "cell_mm": cell, "rows": rows,
            "cols": cols, "layers": [{"name": k, "values": v} for k, v in flat.items()],
            "min": min(vals) if vals else 0, "max": max(vals) if vals else 0,
            "levels": [{"value": v, "label": l} for v, l in levels], "shapes": shapes or [], "note": note}
