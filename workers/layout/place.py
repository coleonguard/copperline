"""Place parts by simulated annealing (Talos place_opt.py), streaming positions while it anneals.

Cost: per-net minimum-spanning-tree wire length, each small part's distance to the IC it serves (decoupling
caps at their pins), routing congestion, and overlap and leaving the board (removed exactly by a final
legalisation pass). Locked parts and parts outside the scope stay where they are and are obstacles; so are
keep-outs that forbid footprints.

Scope: {"refs": [...]} moves those parts; nothing moves every unlocked part. Settings: iterations (default
scaled to the number of parts), seed.

Moving a part breaks the routing on it: the result also rips up the tracks and vias of the moved parts' nets
(only the ones touching the moved pads, for nets with a copper pour), so a route job can redo them.
"""
from __future__ import annotations

import math
import os
import random
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from layoutlib import as_list, box_dist, emit, outline_box, pad_box, pad_layers, plane_nets, r4, read_input, rotate  # noqa: E402
import place_opt  # noqa: E402  (vendored, byte-identical to Talos)

CHUNKS = 40


def nearest_rot(deg: float) -> int | None:
    r = round(deg) % 360
    return r if r in place_opt.ROTS else None


def problem(board: dict, scope: dict, s: dict) -> tuple[place_opt.Problem, dict]:
    planes = plane_nets(board)
    refs = set(as_list(scope.get("refs")))
    parts: dict = {}
    for f in board["footprints"]:
        rot = nearest_rot(f["rot_deg"])
        local = [rotate((x - f["x_mm"], y - f["y_mm"]), -f["rot_deg"]) for x, y in f["courtyard"]]
        pads = [(rotate((p["x_mm"] - f["x_mm"], p["y_mm"] - f["y_mm"]), -f["rot_deg"]), p["net"]) for p in f["pads"]]
        shapes = {}
        for R in place_opt.ROTS:
            pts = [rotate(q, R) for q in local] or [(0.0, 0.0)]
            xs, ys = [q[0] for q in pts], [q[1] for q in pts]
            shapes[R] = ((min(xs), min(ys), max(xs), max(ys)), [(*rotate(q, R), n) for q, n in pads])
        movable = rot is not None and not f["locked"] and (f["ref"] in refs if refs else True)
        parts[f["ref"]] = place_opt.Part(ref=f["ref"], movable=movable, shapes=shapes, x=f["x_mm"], y=f["y_mm"],
                                         rot=rot if rot is not None else 0, halo=0.4 if movable else 0.0)
        if rot is None:  # an odd angle: keep its true box as a fixed obstacle
            xs, ys = [q[0] for q in f["courtyard"]], [q[1] for q in f["courtyard"]]
            box = (min(xs) - f["x_mm"], min(ys) - f["y_mm"], max(xs) - f["x_mm"], max(ys) - f["y_mm"])
            parts[f["ref"]].shapes = {R: (box, shapes[0][1]) for R in place_opt.ROTS}
    # Small parts sit by the IC they share the most signal nets with (decoupling caps, pull-ups).
    big = [f for f in board["footprints"] if len(f["pads"]) >= 6]
    for f in board["footprints"]:
        if len(f["pads"]) > 3 or not parts[f["ref"]].movable:
            continue
        mine = {p["net"] for p in f["pads"] if p["net"] and p["net"] not in planes}
        scored = sorted(((len(mine & {p["net"] for p in g["pads"]}), g["ref"]) for g in big if g["ref"] != f["ref"]), key=lambda t: (-t[0], t[1]))
        if scored and scored[0][0]:
            parts[f["ref"]].anchor = scored[0][1]
    # Keep-outs that forbid footprints are fixed obstacles.
    for k, z in enumerate(board.get("zones", [])):
        ko = z.get("keepout")
        if ko and not ko.get("footprints", True) and z["outline"]:
            xs, ys = [q[0] for q in z["outline"]], [q[1] for q in z["outline"]]
            cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
            box = (min(xs) - cx, min(ys) - cy, max(xs) - cx, max(ys) - cy)
            parts[f"~keepout{k}"] = place_opt.Part(ref=f"~keepout{k}", movable=False, shapes={R: (box, []) for R in place_opt.ROTS}, x=cx, y=cy, rot=0, halo=0.0)
    x0, y0, x1, y1 = outline_box(board)
    e = s["edge_mm"] + 0.2
    return place_opt.Problem(parts=parts, area=(x0 + e, y0 + e, x1 - e, y1 - e), plane_nets=planes), parts


def moves(board, sol) -> list[dict]:
    out = []
    for f in board["footprints"]:
        if f["ref"] in sol:
            x, y, rot = sol[f["ref"]]
            if abs(x - f["x_mm"]) > 1e-6 or abs(y - f["y_mm"]) > 1e-6 or (nearest_rot(f["rot_deg"]) or 0) != rot:
                out.append({"kind": "move_part", "ref": f["ref"], "x_mm": r4(x), "y_mm": r4(y), "rot_deg": rot})
    return out


def rip_up(board, moved: set[str]) -> list[dict]:
    """The routing a placement breaks: every track and via of the moved parts' nets, or for poured nets only
    the copper touching a moved pad."""
    planes = plane_nets(board)
    pads = [p for f in board["footprints"] if f["ref"] in moved for p in f["pads"] if p["net"]]
    nets = {p["net"] for p in pads if p["net"] not in planes}
    boxes = [(pad_box(p), pad_layers(p)) for p in pads if p["net"] in planes]
    on_moved = lambda x, y, layer: any(layer in ls and box_dist(b, x, y) == 0 for b, ls in boxes)
    ts = [t["uuid"] for t in board["tracks"] if t["net"] in nets or on_moved(t["x1_mm"], t["y1_mm"], t["layer"]) or on_moved(t["x2_mm"], t["y2_mm"], t["layer"])]
    vs = [v["uuid"] for v in board["vias"] if v["net"] in nets or any(box_dist(b, v["x_mm"], v["y_mm"]) == 0 for b, _ in boxes)]
    return [{"kind": "delete_track", "uuid": u} for u in sorted(ts)] + [{"kind": "delete_via", "uuid": u} for u in sorted(vs)]


def main() -> int:
    data = read_input()
    board, s, scope = data["board"], data["settings"], data["scope"]
    prob, parts = problem(board, scope, s)
    movable = [r for r, p in parts.items() if p.movable]
    if not movable:
        emit("result", ops=[], summary="Nothing to place: every part in scope is locked", score={})
        return 0
    iterations = int(s.get("iterations") or min(150_000, 600 * len(movable) + 4000))
    pl = place_opt.Placer(prob, int(data["seed"]))
    start = pl.total()
    score = lambda c: {"wirelength_mm": round(c["wirelength"], 1), "overlap_mm2": round(c["overlap"], 2), "congestion": round(c["congestion"], 1),
                       "cost": round(c["cost"], 1), "start_wirelength_mm": round(start["wirelength"], 1), "parts": len(movable)}
    emit("frame", ops=[], replace=True, progress=0.0, score=score(start), note=f"Placing {len(movable)} part{'s' if len(movable) != 1 else ''}, {iterations} steps")
    # The annealer cools over one call; run it in chunks along the same schedule so the board can watch.
    t0, t1, step0 = 4.0, 0.02, 12.0
    per = max(1, iterations // CHUNKS)
    last = 0.0
    for k in range(CHUNKS):
        a, b = k / CHUNKS, (k + 1) / CHUNKS
        pl.anneal(per, t0=t0 * (t1 / t0) ** a, t1=t0 * (t1 / t0) ** b, step0=max(0.5, step0 * (1 - a)))
        now = time.time()
        if now - last > 0.1 or k == CHUNKS - 1:
            emit("frame", ops=moves(board, pl.solution()), replace=True, progress=round(0.9 * b, 3), score=score(pl.total()), note="Annealing")
            last = now
    failed = pl.legalize()
    final = pl.total()
    mv = moves(board, pl.solution())
    emit("frame", ops=mv, replace=True, progress=1.0, score=score(final), note="Legal" if not failed else f"Could not make {', '.join(failed)} legal")
    moved = {m["ref"] for m in mv}
    rips = rip_up(board, moved)
    sc = score(final)
    sc["ripped"] = len(rips)
    summary = (f"Place {len(moved)} part{'s' if len(moved) != 1 else ''}: wire length {start['wirelength']:.0f} → {final['wirelength']:.0f} mm"
               + (f", {sum(1 for r in rips if r['kind'] == 'delete_track')} tracks to re-route" if rips else "")
               + (f"; {', '.join(failed)} still overlap" if failed else ""))
    emit("result", ops=mv + rips if mv else [], summary=summary, score=sc, failed=failed)
    return 0


if __name__ == "__main__":
    random.seed(0)
    sys.exit(main())
