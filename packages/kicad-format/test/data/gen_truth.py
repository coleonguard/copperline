"""Ground truth for board.test.ts, from KiCad's own pcbnew (run with KiCad's bundled Python).

    ~/Applications/KiCad/KiCad.app/Contents/Frameworks/Python.framework/Versions/3.9/bin/python3 \
        packages/kicad-format/test/data/gen_truth.py > packages/kicad-format/test/data/truth.json
"""
import json, os, pcbnew

here = os.path.dirname(os.path.abspath(__file__))
board = pcbnew.LoadBoard(os.path.join(here, "../../../../fixtures/TL-SN-002/TL-SN-002.kicad_pcb"))
mm = pcbnew.ToMM
out = {"footprints": {}, "track_count": 0, "via_count": 0}
for fp in board.GetFootprints():
    out["footprints"][fp.GetReference()] = {
        "x_mm": mm(fp.GetPosition().x), "y_mm": mm(fp.GetPosition().y),
        "rot_deg": fp.GetOrientationDegrees(), "layer": fp.GetLayerName(),
        "pads": {p.GetNumber() + "#" + str(i): [mm(p.GetPosition().x), mm(p.GetPosition().y), p.GetNetname()]
                 for i, p in enumerate(fp.Pads())},
    }
for t in board.GetTracks():
    if t.GetClass() == "PCB_VIA":
        out["via_count"] += 1
    elif t.GetClass() == "PCB_TRACK":
        out["track_count"] += 1
bb = board.GetBoardEdgesBoundingBox()
out["edges_bbox_mm"] = [mm(bb.GetX()), mm(bb.GetY()), mm(bb.GetRight()), mm(bb.GetBottom())]
print(json.dumps(out, indent=1, sort_keys=True))
