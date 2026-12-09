#!/usr/bin/env python3
"""Door magnet against the board's Hall sensor (magpylib), as one Copperline evidence JSON.

    python3 workers/talos/magnet.py --project DIR --json

The sensor's position comes from the board: the die is taken at the footprint origin, and the magnet sits
outside the nearest board edge, past the housing wall and the door gap, facing the die. Moving the sensor
changes the result. magpylib is not in the system Python; this re-runs itself with $COPPERLINE_SIM_PYTHON
(default ~/.cache/talos-tools/venv-sim/bin/python). Model from Talos hardware/scripts/magnet_sim.py.
"""
from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402

BR = {"N35": 1.17, "N42": 1.29, "N52": 1.42}  # T, low end of each grade
CANDIDATES = [  # alternatives shown beside the configured magnet (Talos magnet.md)
    {"label": "disc 6 × 3 mm", "shape": "disc", "dims_mm": [6, 3], "grade": "N35"},
    {"label": "disc 10 × 3 mm", "shape": "disc", "dims_mm": [10, 3], "grade": "N35"},
    {"label": "block 20 × 5 × 3 mm", "shape": "block", "dims_mm": [20, 5, 3], "grade": "N35"},
]
DEFAULTS = {"sensor": "U6", "wall_mm": 1.5, "door_gap_mm": 3.0, "close_mt": 20.0, "open_mt": 10.0, "range_mt": 133.0,
            "min_close_gap_mm": 5.0, "magnet": CANDIDATES[2]}


def ensure_magpylib() -> None:
    try:
        import magpylib  # noqa: F401
    except ImportError:
        exe = common.tool_python("COPPERLINE_SIM_PYTHON", "~/.cache/talos-tools/venv-sim/bin/python", "magpylib")
        if exe is None or os.environ.get("COPPERLINE_MAGNET_REEXEC"):
            common.args()
            sys.exit(common.emit("unknown", {}, [{"severity": "warning", "message": "magpylib is not installed"}],
                                 ["Set COPPERLINE_SIM_PYTHON to a Python with magpylib, numpy and scipy"]))
        os.environ["COPPERLINE_MAGNET_REEXEC"] = "1"
        os.execv(exe, [exe, "-I", os.path.abspath(__file__), *sys.argv[1:]])


def build(m: dict, axis: str, sign: float):
    """The magnet with its pole face toward -sign along `axis` (x or y), centred at the origin."""
    import magpylib as magpy
    from scipy.spatial.transform import Rotation as R
    mm, br = 1e-3, BR[m["grade"]]
    rot = R.from_rotvec([0, sign * 90, 0], degrees=True) if axis == "x" else R.from_rotvec([-sign * 90, 0, 0], degrees=True)
    if m["shape"] == "disc":
        d, h = m["dims_mm"]
        src = magpy.magnet.Cylinder(polarization=(0, 0, br), dimension=(d * mm, h * mm))
        thick = h
    else:
        length, height, thick = m["dims_mm"]  # length along the edge, height off the board, thickness toward it
        src = magpy.magnet.Cuboid(polarization=(0, 0, br), dimension=(length * mm, height * mm, thick * mm))
        if axis == "x":  # after the turn about y, local x is vertical: lay the length along the edge (y)
            src.rotate_from_angax(90, "z")
    src.rotate(rot, anchor=None)
    return src, thick


def strongest_mt(src, pts_m):
    import numpy as np
    return np.max(np.abs(np.atleast_2d(src.getB(pts_m))), axis=-1) * 1e3


def main() -> int:
    ensure_magpylib()
    import numpy as np
    a = common.args()
    cfg = {**DEFAULTS, **common.config(a.project, "magnet")}
    text = common.pcb_text(a.project)
    at, box = common.footprint_at(text, cfg["sensor"]), common.outline_box(text)
    if at is None or box is None:
        return common.emit("unknown", {}, [{"severity": "warning", "message": f"no {cfg['sensor']} or board outline"}],
                           ["The magnet check needs the sensor footprint and an Edge.Cuts outline"])
    sx, sy, _ = at
    x0, y0, x1, y1 = box
    edges = {"right": (x1 - sx, "x", 1.0), "left": (sx - x0, "x", -1.0), "bottom": (y1 - sy, "y", 1.0), "top": (sy - y0, "y", -1.0)}
    edge = min(edges, key=lambda k: edges[k][0])
    to_edge, axis, sign = edges[edge]
    face0 = to_edge + cfg["wall_mm"]  # die to the housing's outer face

    def at_gaps(src, thick, gaps_mm):
        """Field at the die with the magnet face `gaps_mm` from the housing (door gaps); the magnet is at the origin."""
        c = (face0 + np.asarray(gaps_mm, dtype=float) + thick / 2) * 1e-3
        z = np.zeros_like(c)
        return strongest_mt(src, np.stack([-sign * c, z, z] if axis == "x" else [z, -sign * c, z], axis=1))

    def at_gap(src, thick, gap_mm):
        return float(at_gaps(src, thick, [gap_mm])[0])

    gaps = np.round(np.arange(0.0, 25.01, 0.1), 2)

    def crossing(src, thick, level):
        vals = at_gaps(src, thick, gaps)
        above = np.where(vals >= level)[0]
        return float(gaps[above[-1]]) if len(above) else 0.0, vals

    rows, refs, chart = [], [], None
    magnets = [cfg["magnet"]] + [c for c in CANDIDATES if c != cfg["magnet"]]
    for i, m in enumerate(magnets):
        src, thick = build(m, axis, sign)
        close, curve = crossing(src, thick, cfg["close_mt"])
        opn, _ = crossing(src, thick, cfg["open_mt"])
        touch = at_gap(src, thick, 0.0)
        rows.append([("▸ " if i == 0 else "") + m["label"], m["grade"], close, opn, round(touch, 1),
                     "clips" if touch > cfg["range_mt"] else "ok"])
        refs.append([cfg["sensor"]])
        if i == 0:
            first = {"src": src, "thick": thick, "close": close, "open": opn, "touch": touch,
                     "at_door": at_gap(src, thick, cfg["door_gap_mm"])}
            keep = slice(0, None, 2)
            marks = [{"x": g, "y": cfg[k], "label": f"{lbl} ≤ {g:g} mm" if k == "close_mt" else f"{lbl} > {g:g} mm"}
                     for g, k, lbl in ((close, "close_mt", "closes"), (opn, "open_mt", "opens")) if g > 0]
            chart = {"row": 0, "x_unit": "mm", "panels": [{"unit": "mT", "series": [
                {"name": "field at sensor", "points": [[float(g), round(float(v), 2)] for g, v in zip(gaps[keep], curve[keep])]}],
                "marks": marks}]}

    # The map: the board plane at the die's height, the magnet at the configured door gap.
    src, thick = first["src"], first["thick"]
    c = face0 + cfg["door_gap_mm"] + thick / 2
    mx, my = (sx + sign * c, sy) if axis == "x" else (sx, sy + sign * c)
    src.move((mx * 1e-3, my * 1e-3, 0))
    cell = 0.5
    gx0, gy0 = min(x0, mx - 12), min(y0, my - 12)
    gx1, gy1 = max(x1, mx + 12), max(y1, my + 12)
    cols, nrows = int((gx1 - gx0) / cell) + 1, int((gy1 - gy0) / cell) + 1
    xs = gx0 + (np.arange(cols) + 0.5) * cell
    ys = gy0 + (np.arange(nrows) + 0.5) * cell
    X, Y = np.meshgrid(xs, ys)
    B = strongest_mt(src, np.stack([X.ravel() * 1e-3, Y.ravel() * 1e-3, np.zeros(X.size)], axis=1)).reshape(nrows, cols)
    m = cfg["magnet"]
    length = m["dims_mm"][0]
    w, h = (thick, length) if axis == "x" else (length, thick)
    inside = (np.abs(X - mx) <= w / 2) & (np.abs(Y - my) <= h / 2)
    # Below 0.5 mT draws nothing; inside the magnet the field is not a reading.
    grid = [[round(float(v), 2) if v > 0.5 and not ins else None for v, ins in zip(row, irow)] for row, irow in zip(B, inside)]
    shapes = [{"kind": "rect", "x_mm": round(mx - w / 2, 3), "y_mm": round(my - h / 2, 3), "w_mm": w, "h_mm": h,
               "label": f"magnet, {cfg['door_gap_mm']:g} mm door gap"}]
    fmap = common.field("magnetic", "mT", gx0, gy0, cell, nrows, cols, {"plane": grid},
                        [(cfg["open_mt"], f"{cfg['open_mt']:g} mT opens"), (cfg["close_mt"], f"{cfg['close_mt']:g} mT closes"),
                         (cfg["range_mt"], f"{cfg['range_mt']:g} mT clips")],
                        f"Strongest axis in the board plane, magnet at a {cfg['door_gap_mm']:g} mm door gap", shapes)

    ok = first["close"] >= cfg["min_close_gap_mm"] and first["touch"] <= cfg["range_mt"] and first["at_door"] >= cfg["close_mt"]
    items = [{"severity": "info", "ref": cfg["sensor"], "x_mm": sx, "y_mm": sy,
              "message": f"{cfg['sensor']} is {to_edge:.1f} mm from the {edge} edge; {first['at_door']:.1f} mT at a "
                         f"{cfg['door_gap_mm']:g} mm door gap"}]
    if first["close"] < cfg["min_close_gap_mm"]:
        items.append({"severity": "error", "ref": cfg["sensor"], "x_mm": sx, "y_mm": sy,
                      "message": f"Closes only within {first['close']:g} mm of door gap; needs {cfg['min_close_gap_mm']:g} mm"})
    import magpylib as magpy
    return common.emit("pass" if ok else "fail", {
        "close_gap_mm": common.metric(first["close"], "mm", "higher", cfg["min_close_gap_mm"]),
        "open_gap_mm": common.metric(first["open"], "mm", "higher"),
        "touching_mt": common.metric(round(first["touch"], 1), "mT", "lower", cfg["range_mt"]),
    }, items, [f"magpylib {magpy.__version__}: free-space analytic field, no steel door, frame or enclosure (they can "
               "bend or shunt it by tens of percent). A model, not a measurement: the bench decides (Talos C1-06).",
               f"The die is taken at {cfg['sensor']}'s footprint origin, level with the magnet's centre; the magnet "
               f"faces it square on, past a {cfg['wall_mm']:g} mm housing wall",
               f"Closed above {cfg['close_mt']:g} mT, open below {cfg['open_mt']:g} mT on the strongest axis (firmware thresholds)"],
        table={**common.table(["Magnet", "Grade", "Closes ≤ mm", "Opens > mm", "Touching mT", "Range"], rows), "refs": refs},
        charts=[chart] if chart else [], field=fmap)


if __name__ == "__main__":
    sys.exit(main())
