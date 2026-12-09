"""DC voltage drop on each rail's copper, solved with KiCad Thermal Sim's electrical mapper.

Runs under KiCad's own Python (pcbnew, numpy, scipy), started by rails.py:

    THERMALSIM_HEADLESS=1 PYTHONNOUSERSITE=1 PYTHONPATH=<kpy-site> <kicad python> rails_field.py < job.json

job: {"board": path, "thermal_sim": dir, "res_mm": 0.1, "out_cell_mm": 0.4,
      "nets": [{"net": "/VSYS", "sources": ["U3"], "sinks": [{"ref": "R70", "a": 0.27}]}]}
out: per net the worst drop and each sink's drop (mV), and the drop on both copper layers on one grid.

Thermal Sim's own electrical solve returns Joule heat only; this keeps its copper rasterizer and edge builder
(tracks, arcs, pads, filled zones, vias, net by net) and solves for the potentials itself: source pads fixed at
0 V, sink currents drawn from their pads. Kept Python 3.9 compatible: that is KiCad's interpreter.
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
    import numpy as np
    import pcbnew
    import scipy.sparse as sp
    import scipy.sparse.linalg as spla
    from scipy.sparse.csgraph import connected_components
    es = __import__(f"{sim_dir.name}.electrical_solver", fromlist=["ElectricalConfig"])

    board = pcbnew.LoadBoard(job["board"])
    enabled = board.GetEnabledLayers()
    copper_ids = sorted((i for i in range(64) if pcbnew.IsCopperLayer(i) and enabled.Contains(i)),
                        key=lambda i: int(pcbnew.CopperLayerToOrdinal(i)))
    res = float(job.get("res_mm", 0.025))
    edge = board.GetBoardEdgesBoundingBox()
    x0, y0 = edge.GetX() * 1e-6, edge.GetY() * 1e-6
    cols, rows = int(edge.GetWidth() * 1e-6 / res) + 1, int(edge.GetHeight() * 1e-6 / res) + 1
    cfg = es.ElectricalConfig(copper_ids=copper_ids, rows=rows, cols=cols, x_min=x0, y_min=y0, res=res,
                              t_cu=np.full(len(copper_ids), 35e-6), via_resistance_ohm=1.0e-3)
    pads_by_ref = {}
    for fp in board.Footprints():
        pads_by_ref.setdefault(fp.GetReference(), []).extend(fp.Pads())

    keys, skipped = {}, []
    for n in job["nets"]:
        info = board.FindNet(n["net"])
        if info is None or info.GetNetCode() <= 0:
            skipped.append(f"{n['net']}: not a net on the board")
            continue
        keys[es.net_key_from_values(info.GetNetCode(), n["net"])] = n
    masks, vias, _, _ = es._build_relevant_net_masks(board, cfg, set(keys))

    drop = np.full((len(copper_ids), rows, cols), np.nan)
    nets_out = []
    for key, n in keys.items():
        mask = masks.get(key)
        if mask is None or not mask.any():
            skipped.append(f"{n['net']}: no copper mapped")
            continue
        flat = np.flatnonzero(mask.reshape(-1))
        ids = np.full(mask.size, -1, dtype=np.int64)
        ids[flat] = np.arange(flat.size)
        ids = ids.reshape(mask.shape)
        ei, ej, eg, _ = es._build_net_edges(mask, vias.get(key), ids, cfg)
        count = flat.size
        lap = sp.coo_matrix((np.concatenate([eg, eg, -eg, -eg]),
                             (np.concatenate([ei, ej, ei, ej]), np.concatenate([ei, ej, ej, ei]))),
                            shape=(count, count)).tocsr()

        def pad_nodes(ref: str):
            got = [es._pad_node_indices(p, ids, cfg) for p in pads_by_ref.get(ref, []) if p.GetNetname() == n["net"]]
            got = [g for g in got if g.size]
            return np.unique(np.concatenate(got)) if got else np.empty(0, dtype=np.int64)

        src = np.unique(np.concatenate([pad_nodes(r) for r in n["sources"]] + [np.empty(0, dtype=np.int64)]))
        if src.size == 0:
            skipped.append(f"{n['net']}: the source pads ({', '.join(n['sources'])}) have no copper on the net")
            continue
        _, labels = connected_components(sp.coo_matrix((np.ones(ei.size), (ei, ej)), shape=(count, count)), directed=False)
        live = np.isin(labels, np.unique(labels[src]))
        rhs = np.zeros(count)
        sinks, warnings = [], []
        for s in n["sinks"]:
            nodes = pad_nodes(s["ref"])
            nodes = nodes[live[nodes]] if nodes.size else nodes
            if nodes.size == 0:
                warnings.append(f"{s['ref']}'s pads are not connected to {', '.join(n['sources'])} on this net")
                continue
            rhs[nodes] -= float(s["a"]) / nodes.size
            sinks.append((s, nodes))
        free = np.flatnonzero(live & ~np.isin(np.arange(count), src))
        v = np.zeros(count)
        if free.size:
            v[free] = spla.spsolve(lap[free][:, free].tocsc(), rhs[free])
        mv = -1000.0 * v
        mv[~live] = np.nan
        d = drop.reshape(len(copper_ids), -1)
        for li in range(len(copper_ids)):
            sel = ids[li].reshape(-1)
            hit = sel >= 0
            d[li, np.flatnonzero(hit)] = mv[sel[hit]]
        worst = int(np.nanargmax(mv))
        wl, wr, wc = np.unravel_index(flat[worst], mask.shape)
        nets_out.append({
            "net": n["net"], "sources": n["sources"], "max_drop_mv": round(float(np.nanmax(mv)), 3),
            "worst_x_mm": round(x0 + (wc + 0.5) * res, 2), "worst_y_mm": round(y0 + (wr + 0.5) * res, 2),
            "sinks": [{"ref": s["ref"], "a": s["a"], "drop_mv": round(float(np.mean(mv[nodes])), 3)} for s, nodes in sinks],
            "warnings": warnings, "cells": int(live.sum()),
        })

    step = max(1, int(round(float(job.get("out_cell_mm", 0.4)) / res)))
    r2, c2 = -(-rows // step), -(-cols // step)
    pad = np.full((len(copper_ids), r2 * step, c2 * step), np.nan)
    pad[:, :rows, :cols] = drop
    blocks = pad.reshape(len(copper_ids), r2, step, c2, step)
    with np.errstate(all="ignore"):
        import warnings as _w
        with _w.catch_warnings():
            _w.simplefilter("ignore")
            worst = np.nanmax(blocks, axis=(2, 4))

    def grid(li: int) -> list:
        return [[None if np.isnan(x) else round(float(max(0.0, x)), 2) for x in row] for row in worst[li]]

    json.dump({"res_mm": res, "nets": nets_out, "skipped": skipped,
               "grid": {"x0_mm": x0, "y0_mm": y0, "cell_mm": res * step, "rows": r2, "cols": c2,
                        "top": grid(0), "bottom": grid(len(copper_ids) - 1)}}, sys.stdout)
    return 0


if __name__ == "__main__":
    sys.exit(main())
