"""Silkscreen pass: every reference designator legible, off pads, off other references and on the board.

Ported from Talos `silk_pass.py`. A reference that is already clear stays where it is. One that is not is
tried at spots around its part's courtyard (above, below, left, right, the corners, then a step further
out); the first spot that is on the board, clear of every pad, every printed outline or mark (the parts'
own silkscreen, which KiCad checks text against) and every other reference and, if possible,
off other parts' bodies, wins. A part with no free spot keeps its reference on the fab layer only (the
assembly drawing still shows it), which is what a hand layout does on a dense board.
Deterministic: parts are handled in reference order. Scope: {"refs": [...]} or every part.
"""
from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from layoutlib import as_list, emit, inside_outline, pad_box, r4, read_input  # noqa: E402

CLEAR_MM = 0.15
# KiCad's stroke font, as kicad-cli 10 draws it at 1 mm with a 0.15 mm stroke: capitals and digits about 0.88 mm
# a character (W and M 1.1 mm), 1.15 mm tall, stroke included. Rounded up, then the stroke added on every side.
CHAR_W = 0.87  # of the text height
WIDE_W = 1.1
STROKE = 0.15  # of the text height


def text_box(x, y, ref, size, rot):
    w = size * (sum(WIDE_W if c in "WM" else CHAR_W for c in ref) + STROKE)
    h = size * (1 + STROKE)
    if round(rot) % 180 == 90:
        w, h = h, w
    return (x - w / 2, y - h / 2, x + w / 2, y + h / 2)


def grow(b, g):
    return (b[0] - g, b[1] - g, b[2] + g, b[3] + g)


def hits(a, b) -> bool:
    return min(a[2], b[2]) > max(a[0], b[0]) and min(a[3], b[3]) > max(a[1], b[1])


def spots(cy, w, h, gap):
    """Centres to try around a courtyard box: sides first, then corners, then further out."""
    x0, y0, x1, y1 = cy
    cx, cyy = (x0 + x1) / 2, (y0 + y1) / 2
    for ring in range(3):
        g = gap + ring * (max(w, h) * 0.6 + gap)
        yield (cx, y0 - g - h / 2)
        yield (cx, y1 + g + h / 2)
        yield (x0 - g - w / 2, cyy)
        yield (x1 + g + w / 2, cyy)
        for sx, sy in ((x0 - g - w / 2, y0 - g - h / 2), (x1 + g + w / 2, y0 - g - h / 2), (x0 - g - w / 2, y1 + g + h / 2), (x1 + g + w / 2, y1 + g + h / 2)):
            yield (sx, sy)


def seg_hits(b, seg, g) -> bool:
    """A printed stroke (a segment with a width) within g of box b: the segment is clipped to the grown box."""
    x0, y0, x1, y1 = b[0] - g - seg["width_mm"] / 2, b[1] - g - seg["width_mm"] / 2, b[2] + g + seg["width_mm"] / 2, b[3] + g + seg["width_mm"] / 2
    (ax, ay), (bx, by) = seg["a"], seg["b"]
    t0, t1, dx, dy = 0.0, 1.0, bx - ax, by - ay
    for p, q in ((-dx, ax - x0), (dx, x1 - ax), (-dy, ay - y0), (dy, y1 - ay)):  # Liang-Barsky
        if p == 0:
            if q < 0:
                return False
        else:
            t = q / p
            if p < 0:
                t0 = max(t0, t)
            else:
                t1 = min(t1, t)
            if t0 > t1:
                return False
    return True


def on_board(board, b, edge):
    return all(inside_outline(board, x, y) for x, y in ((b[0] - edge, b[1] - edge), (b[2] + edge, b[1] - edge), (b[0] - edge, b[3] + edge), (b[2] + edge, b[3] + edge)))


def main() -> int:
    data = read_input()
    board, s, scope = data["board"], data["settings"], data["scope"]
    refs = set(as_list(scope.get("refs")))
    fps = sorted((f for f in board["footprints"] if f.get("ref_text") and not f["ref_text"]["hidden"] and "SilkS" in f["ref_text"]["layer"]), key=lambda f: f["ref"])
    side = lambda layer: "B" if layer.startswith("B.") else "F"
    pads = {"F": [], "B": []}
    for f in board["footprints"]:
        for p in f["pads"]:
            ls = set(p.get("layers") or [])
            for sd in "FB":
                if p.get("drill_mm") or "*.Cu" in ls or f"{sd}.Cu" in ls:
                    pads[sd].append(grow(pad_box(p), CLEAR_MM))
    strokes = {"F": [], "B": []}
    for f in board["footprints"]:
        for sg in f.get("silk") or []:
            strokes[side(sg["layer"])].append(sg)
    bodies = {f["ref"]: (min(q[0] for q in f["courtyard"]), min(q[1] for q in f["courtyard"]), max(q[0] for q in f["courtyard"]), max(q[1] for q in f["courtyard"]))
              for f in board["footprints"] if f["courtyard"]}
    body_side = {f["ref"]: side(f["layer"]) for f in board["footprints"]}
    texts = {f["ref"]: (side(f["ref_text"]["layer"]), text_box(f["ref_text"]["x_mm"], f["ref_text"]["y_mm"], f["ref"], f["ref_text"]["size_mm"], f["ref_text"]["rot_deg"])) for f in fps}

    def clear(ref, sd, b, avoid_bodies):
        g = grow(b, CLEAR_MM)
        if not on_board(board, b, s["edge_mm"]) or any(hits(g, p) for p in pads[sd]):
            return False
        if any(seg_hits(b, sg, CLEAR_MM) for sg in strokes[sd]):  # printed outlines and marks, its own too
            return False
        if any(o != ref and osd == sd and hits(g, ob) for o, (osd, ob) in texts.items()):
            return False
        return not avoid_bodies or not any(o != ref and body_side[o] == sd and hits(b, bb) for o, bb in bodies.items())

    ops, moved, fab = [], 0, 0
    todo = [f for f in fps if not refs or f["ref"] in refs]
    emit("frame", ops=[], progress=0.0, score={"parts": len(todo)}, note=f"Checking {len(todo)} reference{'s' if len(todo) != 1 else ''}")
    pending = []
    for k, f in enumerate(todo):
        rt = f["ref_text"]
        sd, cur = texts[f["ref"]]
        if clear(f["ref"], sd, cur, False):
            continue
        w, h = cur[2] - cur[0], cur[3] - cur[1]
        found = None
        for avoid in (True, False):
            for x, y in spots(bodies.get(f["ref"], cur), w, h, CLEAR_MM + 0.05):
                b = text_box(x, y, f["ref"], rt["size_mm"], rt["rot_deg"])
                if clear(f["ref"], sd, b, avoid):
                    found = (x, y, b)
                    break
            if found:
                break
        if found:
            texts[f["ref"]] = (sd, found[2])
            op = {"kind": "move_ref_text", "ref": f["ref"], "x_mm": r4(found[0]), "y_mm": r4(found[1])}
            moved += 1
        else:
            texts.pop(f["ref"])
            op = {"kind": "move_ref_text", "ref": f["ref"], "x_mm": r4(rt["x_mm"]), "y_mm": r4(rt["y_mm"]), "layer": f"{sd}.Fab"}
            fab += 1
        ops.append(op)
        pending.append(op)
        if len(pending) >= 5 or k == len(todo) - 1:
            emit("frame", ops=pending, progress=round((k + 1) / len(todo), 3), score={"moved": moved, "to_fab": fab}, note=f["ref"])
            pending = []
    if pending:
        emit("frame", ops=pending, progress=1.0, score={"moved": moved, "to_fab": fab}, note="")
    summary = (f"Silkscreen: moved {moved} reference{'s' if moved != 1 else ''}" + (f", {fab} to the fab layer (no room)" if fab else "")) if ops else "Silkscreen: every reference is already clear"
    emit("result", ops=ops, summary=summary, score={"moved": moved, "to_fab": fab, "checked": len(todo)})
    return 0


if __name__ == "__main__":
    sys.exit(main())
