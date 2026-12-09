"""Small synthetic boards for the layout job tests (the same JSON shape Copperline's board reader gives)."""
from __future__ import annotations

import json
import pathlib
import subprocess
import sys

LAYOUT = pathlib.Path(__file__).resolve().parents[1] / "layout"


def rect_outline(x0, y0, x1, y1):
    pts = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    return [{"a": list(pts[k]), "b": list(pts[(k + 1) % 4])} for k in range(4)]


def pad(number, net, x, y, w=0.8, h=0.8, layers=("F.Cu",), drill=None):
    p = {"number": str(number), "net": net, "x_mm": x, "y_mm": y, "w_mm": w, "h_mm": h, "rot_deg": 0, "shape": "rect", "layers": list(layers)}
    if drill:
        p["drill_mm"] = drill
    return p


def part(ref, x, y, pads, w=2.0, h=1.2, locked=False, rot=0):
    return {"uuid": ref, "ref": ref, "value": "", "layer": "F.Cu", "x_mm": x, "y_mm": y, "rot_deg": rot, "locked": locked,
            "courtyard": [[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]], "pads": pads,
            "ref_text": {"x_mm": x, "y_mm": y - h / 2 - 0.6, "rot_deg": 0, "layer": "F.SilkS", "size_mm": 0.8, "hidden": False}}


def board(parts, tracks=(), vias=(), zones=(), size=(20, 10)):
    nets = sorted({p["net"] for f in parts for p in f["pads"] if p["net"]})
    return {"layers": [], "outline": rect_outline(0, 0, *size), "footprints": list(parts), "tracks": list(tracks), "vias": list(vias),
            "zones": list(zones), "nets": nets, "marks": []}


def run(script, data, *args):
    """Run a layout job; its frames and its result."""
    out = subprocess.run([sys.executable, "-I", str(LAYOUT / script), *args], input=json.dumps(data), capture_output=True, text=True, timeout=300)
    assert out.returncode == 0, out.stderr
    lines = [json.loads(l) for l in out.stdout.splitlines() if l.strip()]
    return [l for l in lines if l["type"] == "frame"], next(l for l in lines if l["type"] == "result")
