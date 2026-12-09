"""Housing and keep-out marks: rectangles around parts on a user layer, from the project's marks file.

Generalised from Talos `housing_marks.py`. settings.marks (copperline/marks.json) holds sets:
  {"sets": [{"tag": "housing", "layer": "Eco1.User", "marks": [
      {"refs": ["SW4", "SW5"], "grow_mm": 1.0, "label": "SPRING"},
      {"prefix": ["J", "TP"], "label": "NO COAT"},
      {"refs": ["U1"], "extend_mm": {"top": 15}, "label": "ANTENNA"}]}]}
Each mark draws one rectangle per matching part: its courtyard, grown by grow_mm and extended per side
(top, bottom, left, right, in board directions), labelled with label or the reference. A set replaces every
drawing with its tag, so running it again redraws rather than piles up. It never moves a part or a track.
"""
from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from layoutlib import emit, r4, read_input  # noqa: E402


def matches(f, m) -> bool:
    return f["ref"] in (m.get("refs") or []) or any(f["ref"].startswith(p) and f["ref"][len(p):][:1].isdigit() for p in (m.get("prefix") or []))


def main() -> int:
    data = read_input()
    board, s = data["board"], data["settings"]
    sets = (s.get("marks") or {}).get("sets") or []
    if not sets:
        emit("result", ops=[], summary="No marks defined: add copperline/marks.json", score={})
        return 0
    ops, total = [], 0
    for k, st in enumerate(sets):
        rects = []
        for m in st.get("marks", []):
            g = float(m.get("grow_mm", 0.5))
            ext = m.get("extend_mm") or {}
            for f in sorted(board["footprints"], key=lambda f: f["ref"]):
                if not matches(f, m) or not f["courtyard"]:
                    continue
                xs, ys = [q[0] for q in f["courtyard"]], [q[1] for q in f["courtyard"]]
                rects.append({"x0_mm": r4(min(xs) - g - ext.get("left", 0)), "y0_mm": r4(min(ys) - g - ext.get("top", 0)),
                              "x1_mm": r4(max(xs) + g + ext.get("right", 0)), "y1_mm": r4(max(ys) + g + ext.get("bottom", 0)),
                              "label": m.get("label") or f["ref"]})
        op = {"kind": "set_marks", "tag": st["tag"], "layer": st.get("layer", "Eco1.User"), "rects": rects}
        ops.append(op)
        total += len(rects)
        emit("frame", ops=[op], progress=round((k + 1) / len(sets), 3), score={"marks": total}, note=f"{st['tag']}: {len(rects)}")
    emit("result", ops=ops, summary=f"Marks: {total} rectangle{'s' if total != 1 else ''} in {len(sets)} set{'s' if len(sets) != 1 else ''}", score={"marks": total})
    return 0


if __name__ == "__main__":
    sys.exit(main())
