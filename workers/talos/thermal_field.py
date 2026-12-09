"""Steady-state board temperature field with KiCad Thermal Sim's solver, heated part by part.

Runs under KiCad's own Python (it needs pcbnew), started by thermal.py:

    THERMALSIM_HEADLESS=1 PYTHONNOUSERSITE=1 PYTHONPATH=<kpy-site> <kicad python> thermal_field.py < job.json

job: {"board": path, "thermal_sim": dir of the KiCad_Thermal_Sim clone, "heat_w": {ref: W}, "ambient_c": 25,
      "h_w_m2k": 10, "res_mm": 0.3}
out: one JSON object with the top and bottom copper-layer temperatures on the solver grid, downsampled.

Thermal Sim's own runner heats one pad at a fixed 2 W; this driver spreads each part's heat (from kisi's power
tree) over that part's pads by pad area and solves K T = Q + b directly (steady state, no time stepping).
Kept Python 3.9 compatible: that is KiCad's interpreter.
"""
from __future__ import annotations

import json
import os
import pathlib
import sys

os.environ.setdefault("THERMALSIM_HEADLESS", "1")


def main() -> int:
    job = json.load(sys.stdin)
    sim_dir = pathlib.Path(job["thermal_sim"]).resolve()
    sys.path.insert(0, str(sim_dir.parent))
    pkg = sim_dir.name
    import numpy as np
    import pcbnew
    import scipy.sparse.linalg as spla
    geometry = __import__(f"{pkg}.geometry_mapper", fromlist=["build_geometry_state"])
    stackup = __import__(f"{pkg}.stackup_parser", fromlist=["parse_stackup_from_board_file"])
    solver = __import__(f"{pkg}.thermal_solver", fromlist=["build_stiffness_matrix"])

    board = pcbnew.LoadBoard(job["board"])
    stack = stackup.parse_stackup_from_board_file(board)
    copper_ids = list(stack.get("copper_ids") or [])
    if not copper_ids:  # no saved stackup: the enabled copper layers, front to back (as Thermal Sim's benchmark)
        enabled = board.GetEnabledLayers()
        copper_ids = sorted((i for i in range(64) if pcbnew.IsCopperLayer(i) and enabled.Contains(i)),
                            key=lambda i: int(pcbnew.CopperLayerToOrdinal(i)))
    if not copper_ids:
        raise SystemExit("board has no copper layers")
    amb = float(job.get("ambient_c", 25.0))
    settings = {"res": job.get("res_mm", 0.3), "time": 1.0, "amb": amb, "thick": 1.6,
                "h_conv": float(job.get("h_w_m2k", 10.0)), "pad_th": 1.0, "pad_k": 3.0, "pad_cap_areal": 0.0,
                "ignore_traces": False, "ignore_polygons": False, "limit_area": False, "use_heatsink": False}
    edge = board.GetBoardEdgesBoundingBox()
    res = float(settings["res"])
    x0, y0 = edge.GetX() * 1e-6, edge.GetY() * 1e-6
    cols, rows = int(edge.GetWidth() * 1e-6 / res) + 1, int(edge.GetHeight() * 1e-6 / res) + 1
    pads = [p for fp in board.Footprints() for p in fp.Pads()]
    state = geometry.build_geometry_state(board=board, copper_ids=copper_ids, rows=rows, cols=cols, x_min=x0,
                                          y_min=y0, res=res, settings=settings, via_factor=390.0 / 0.3,
                                          pads_list=pads)
    layers = len(copper_ids)
    thick = {c.get("layer_id"): c.get("thickness_mm") for c in stack.get("copper", [])}
    t_cu = np.asarray([max(1e-9, float(thick.get(i) or 0.035) * 1e-3) for i in copper_ids])
    gaps_mm = list(stack.get("dielectric_gaps_mm") or []) or [1.6 / max(1, layers - 1)] * (layers - 1)
    gaps = [max(1e-9, g * 1e-3) for g in gaps_mm]
    t_fr4 = np.clip(np.asarray([gaps[0] if i == 0 else gaps[-1] for i in range(layers)] if layers > 1 else [1.6e-3]),
                    1e-6, 5e-3)
    dx = res * 1e-3
    K, b, hA, _ = solver.build_stiffness_matrix(layers, rows, cols, state.copper_mask, t_cu, t_fr4, 390.0, 0.3, dx,
                                                dx, state.via_map, gaps, np.zeros((rows, cols)), settings, amb)
    base = rows * cols
    Q = np.zeros(layers * base)
    placed, missing = {}, []
    for fp in board.Footprints():
        ref = fp.GetReference()
        watts = float(job["heat_w"].get(ref, 0.0))
        if watts <= 0:
            continue
        cells = []
        for pad in fp.Pads():
            bb = pad.GetBoundingBox()
            layer = copper_ids.index(pad.GetLayer()) if pad.GetLayer() in copper_ids else (
                0 if fp.GetLayer() == copper_ids[0] else layers - 1)
            cs = max(0, int((bb.GetX() * 1e-6 - x0) / res))
            rs = max(0, int((bb.GetY() * 1e-6 - y0) / res))
            ce = min(cols, int((bb.GetRight() * 1e-6 - x0) / res) + 1)
            re = min(rows, int((bb.GetBottom() * 1e-6 - y0) / res) + 1)
            cells += [layer * base + r * cols + c for r in range(rs, re) for c in range(cs, ce)]
        if not cells:
            missing.append(ref)
            continue
        idx = np.asarray(cells, dtype=np.int64)
        np.add.at(Q, idx, watts / len(idx))
        placed[ref] = watts
    for ref in job["heat_w"]:
        if ref not in placed and ref not in missing:
            missing.append(ref)
    T = spla.spsolve(K.tocsc(), Q + b)
    out_w = float(np.sum(hA * (T - amb)))
    T = T.reshape(layers, rows, cols)
    step = max(1, int(round(float(job.get("out_cell_mm", 0.6)) / res)))
    inside = np.zeros((rows, cols), dtype=bool)
    poly = board.GetBoardEdgesBoundingBox()  # the outline's box; cells outside the real outline are masked below
    shape = pcbnew.SHAPE_POLY_SET()
    has_outline = board.GetBoardPolygonOutlines(shape, False)
    for r in range(0, rows, step):
        for c in range(0, cols, step):
            x, y = x0 + (c + 0.5) * res, y0 + (r + 0.5) * res
            pt = pcbnew.VECTOR2I(int(x * 1e6), int(y * 1e6))
            inside[r, c] = shape.Contains(pt) if has_outline else poly.Contains(pt)

    def grid(layer: int) -> list:
        return [[round(float(T[layer, r, c]), 2) if inside[r, c] else None for c in range(0, cols, step)]
                for r in range(0, rows, step)]

    json.dump({"x0_mm": x0, "y0_mm": y0, "cell_mm": res * step, "solver_cell_mm": res, "rows": len(range(0, rows, step)),
               "cols": len(range(0, cols, step)), "top": grid(0), "bottom": grid(layers - 1),
               "t_max_c": round(float(T.max()), 2), "in_w": round(float(Q.sum()), 4), "out_w": round(out_w, 4),
               "heated": placed, "not_placed": sorted(missing)}, sys.stdout)
    return 0


if __name__ == "__main__":
    sys.exit(main())
