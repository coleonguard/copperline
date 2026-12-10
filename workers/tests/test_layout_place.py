import copy
import math
import unittest

from layout_board import board, pad, part, run


def scattered():
    # U1 in the middle; two caps and a resistor that belong next to it, scattered to the corners.
    u1 = part("U1", 20, 15, [pad(i, n, 19 + (i % 2) * 2, 13.5 + (i // 2) * 1.5) for i, n in enumerate(["A", "B", "C", "D", "E", "F"])], w=3, h=5)
    return board([u1,
                  part("C1", 3, 3, [pad(1, "A", 2.5, 3), pad(2, "GND", 3.5, 3)]),
                  part("C2", 37, 27, [pad(1, "B", 36.5, 27), pad(2, "GND", 37.5, 27)]),
                  part("R1", 3, 27, [pad(1, "C", 2.5, 27), pad(2, "D", 3.5, 27)], locked=True)], size=(40, 30))


def moved(b, ops):
    """The board with a placement's moves applied: pads and courtyard turn about the part as KiCad turns them."""
    b = copy.deepcopy(b)
    for o in ops:
        if o["kind"] != "move_part":
            continue
        f = next(x for x in b["footprints"] if x["ref"] == o["ref"])
        d = math.radians(o["rot_deg"] - f["rot_deg"])
        c, s = math.cos(d), math.sin(d)
        tr = lambda x, y: (o["x_mm"] + (x - f["x_mm"]) * c + (y - f["y_mm"]) * s, o["y_mm"] - (x - f["x_mm"]) * s + (y - f["y_mm"]) * c)
        for p in f["pads"]:
            p["x_mm"], p["y_mm"] = tr(p["x_mm"], p["y_mm"])
            p["rot_deg"] = (p.get("rot_deg", 0) + o["rot_deg"] - f["rot_deg"]) % 360
        f["courtyard"] = [list(tr(*q)) for q in f["courtyard"]]
        f["x_mm"], f["y_mm"], f["rot_deg"] = o["x_mm"], o["y_mm"], o["rot_deg"]
    return b


def overlap(a, b):
    return min(a[2], b[2]) > max(a[0], b[0]) and min(a[3], b[3]) > max(a[1], b[1])


def two_big_one_connector():
    # Two 8 x 5 mm parts that cannot both fit on the top of a 16 x 8 mm board, and a through-hole connector.
    u = lambda r, x: part(r, x, 4, [pad(1, "A", x - 3, 4), pad(2, "B", x + 3, 4)], w=8, h=5)
    j = part("J1", 13, 4, [pad(1, "A", 12.5, 4, layers=("F.Cu", "B.Cu"), drill=0.8), pad(2, "B", 13.5, 4, layers=("F.Cu", "B.Cu"), drill=0.8)], w=3, h=3)
    return board([u("U1", 5), u("U2", 7), j], size=(16, 8))


class Place(unittest.TestCase):
    def test_a_legal_layout_is_never_traded_for_a_worse_one(self):
        # Start from a placement's own result: placing again either does better or moves nothing (and rips up nothing).
        _, first = run("place.py", {"board": scattered(), "settings": {"iterations": 6000}, "seed": 3})
        again = moved(scattered(), first["ops"])
        kept = 0
        for seed in range(1, 7):
            frames, res = run("place.py", {"board": again, "settings": {"iterations": 6000}, "seed": seed})
            self.assertEqual(frames[0]["score"]["overlap_mm2"], 0)
            if res["ops"]:
                self.assertLess(res["score"]["cost"], frames[0]["score"]["cost"], seed)
            else:
                kept += 1
                self.assertIn("nothing moved", res["summary"])
                self.assertEqual(frames[-1]["note"], "Kept the current layout")
        self.assertGreater(kept, 0)  # the guard is exercised, not only the improvements

    def test_with_both_sides_allowed_a_part_that_has_no_room_on_top_goes_to_the_bottom(self):
        _, res = run("place.py", {"board": two_big_one_connector(), "settings": {"iterations": 4000, "sides": "both"}, "seed": 2})
        self.assertEqual(res["score"]["overlap_mm2"], 0)
        side = {o["ref"]: o.get("side") for o in res["ops"] if o["kind"] == "move_part"}
        self.assertEqual(sorted(r for r in ("U1", "U2") if side.get(r) == "bottom"), ["U1"] if side.get("U1") == "bottom" else ["U2"])
        self.assertNotEqual(side.get("J1"), "bottom")  # through-hole: it is on both sides, and never flips
        self.assertIn("on the bottom", res["summary"])

    def test_top_only_by_default(self):
        _, res = run("place.py", {"board": two_big_one_connector(), "settings": {"iterations": 4000}, "seed": 2})
        self.assertFalse(any("side" in o for o in res["ops"]))
        self.assertGreater(res["score"]["overlap_mm2"], 0)
        self.assertIn("run it again with grow", res["summary"])
        self.assertFalse(any(o["kind"] == "set_outline" for o in res["ops"]))

    def test_with_grow_the_board_gets_bigger_until_every_part_fits(self):
        frames, res = run("place.py", {"board": two_big_one_connector(), "settings": {"iterations": 4000, "grow": True}, "seed": 2})
        self.assertEqual(res["score"]["overlap_mm2"], 0)
        self.assertEqual(res["failed"], [])
        o = res["ops"][0]
        self.assertEqual(o["kind"], "set_outline")  # first, so the moves land on the bigger board
        w, h = o["x1_mm"] - o["x0_mm"], o["y1_mm"] - o["y0_mm"]
        self.assertTrue(w > 16 and h > 8, (w, h))
        self.assertLess(w * h, 16 * 8 * 4)  # grown to what the parts need, not without bound
        self.assertIn("board grown from 16.0 × 8.0", res["summary"])
        self.assertEqual((res["score"]["board_w_mm"], res["score"]["board_h_mm"]), (round(w, 1), round(h, 1)))
        for m in (x for x in res["ops"] if x["kind"] == "move_part"):
            self.assertTrue(o["x0_mm"] < m["x_mm"] < o["x1_mm"] and o["y0_mm"] < m["y_mm"] < o["y1_mm"], m)
        # The person watches it on the bigger board: every frame carries the new outline.
        self.assertTrue(all(f["ops"] and f["ops"][0]["kind"] == "set_outline" for f in frames))


    def test_pulls_parts_to_what_they_connect_to_streams_positions_and_ends_legal(self):
        b = scattered()
        frames, res = run("place.py", {"board": b, "settings": {"iterations": 6000}, "seed": 3})
        self.assertGreater(len(frames), 5)
        self.assertTrue(all(f["replace"] for f in frames))
        self.assertTrue(any(f["note"].startswith("Annealing, ") and " of 40" in f["note"] for f in frames))
        self.assertEqual(frames[-1]["progress"], 1.0)
        self.assertLess(res["score"]["wirelength_mm"], res["score"]["start_wirelength_mm"])
        self.assertEqual(res["score"]["overlap_mm2"], 0)
        moved = {o["ref"]: o for o in res["ops"] if o["kind"] == "move_part"}
        self.assertNotIn("R1", moved)  # locked
        boxes = {}
        for f in b["footprints"]:
            m = moved.get(f["ref"])
            dx, dy = (m["x_mm"] - f["x_mm"], m["y_mm"] - f["y_mm"]) if m else (0, 0)
            xs, ys = [q[0] + dx for q in f["courtyard"]], [q[1] + dy for q in f["courtyard"]]
            boxes[f["ref"]] = (min(xs), min(ys), max(xs), max(ys))
            self.assertTrue(0 < boxes[f["ref"]][0] and boxes[f["ref"]][2] < 40 and 0 < boxes[f["ref"]][1] and boxes[f["ref"]][3] < 30, f["ref"])
        if "C1" in moved and moved["C1"]["rot_deg"] in (0, 180):
            refs = sorted(boxes)
            for i, r in enumerate(refs):
                for o in refs[i + 1:]:
                    self.assertFalse(overlap(boxes[r], boxes[o]), (r, o))

    def test_moves_only_the_parts_in_scope_and_rips_up_their_routing(self):
        b = scattered()
        b["tracks"] = [{"uuid": "t1", "x1_mm": 2.5, "y1_mm": 3, "x2_mm": 19, "y2_mm": 13.5, "width_mm": 0.25, "layer": "F.Cu", "net": "A"},
                       {"uuid": "t2", "x1_mm": 36.5, "y1_mm": 27, "x2_mm": 21, "y2_mm": 13.5, "width_mm": 0.25, "layer": "F.Cu", "net": "B"}]
        _, res = run("place.py", {"board": b, "scope": {"refs": ["C1"]}, "settings": {"iterations": 3000}})
        self.assertEqual({o["ref"] for o in res["ops"] if o["kind"] == "move_part"}, {"C1"})
        self.assertEqual([o["uuid"] for o in res["ops"] if o["kind"] == "delete_track"], ["t1"])

    def test_connectors_and_radio_modules_end_at_the_board_edge(self):
        # A USB connector placed mid-board, wired to a chip also mid-board: it still belongs on an edge.
        u1 = part("U1", 20, 15, [pad(i, n, 19 + (i % 2) * 2, 13.5 + (i // 2) * 1.5) for i, n in enumerate(["DP", "DN", "VB", "G", "E", "F"])], w=3, h=5)
        j1 = part("J1", 16, 15, [pad(1, "DP", 15.5, 15), pad(2, "DN", 16.5, 15), pad(3, "VB", 16, 16)], w=4, h=3)
        j1["lib"] = "Connector_USB:USB_C_Receptacle_GCT_USB4105"
        b = board([u1, j1], size=(40, 30))
        _, res = run("place.py", {"board": b, "settings": {"iterations": 6000}, "seed": 2})
        m = {o["ref"]: o for o in res["ops"] if o["kind"] == "move_part"}["J1"]
        edge = min(m["x_mm"] - 2, 40 - m["x_mm"] - 2, m["y_mm"] - 1.5, 30 - m["y_mm"] - 1.5, m["x_mm"] - 1.5, 40 - m["x_mm"] - 1.5, m["y_mm"] - 2, 30 - m["y_mm"] - 2)
        self.assertLess(edge, 1.5, m)

    def test_same_seed_same_placement(self):
        b = scattered()
        a = run("place.py", {"board": b, "settings": {"iterations": 2000}, "seed": 5})[1]["ops"]
        self.assertEqual(a, run("place.py", {"board": b, "settings": {"iterations": 2000}, "seed": 5})[1]["ops"])


    def test_a_parts_own_keepout_moves_with_it_and_stays_clear(self):
        # A radio module whose antenna keep-out (no parts allowed) sticks out 6 mm to its right. The keep-out belongs
        # to the module: it must not stay behind as an obstacle where it was drawn, and no other part may end up in it.
        u1 = part("U1", 12, 15, [pad(1, "A", 11, 15), pad(2, "B", 13, 15)], w=4, h=4)
        caps = [part(f"C{i}", 4 + i * 4, 4, [pad(1, "A" if i % 2 else "B", 3.5 + i * 4, 4), pad(2, "GND", 4.5 + i * 4, 4)]) for i in range(1, 7)]
        b = board([u1, *caps], size=(40, 30))
        b["zones"] = [{"uuid": "z1", "net": "", "layer": "F.Cu", "layers": ["F.Cu"], "ref": "U1",
                       "outline": [[14, 12], [20, 12], [20, 18], [14, 18]],
                       "keepout": {"tracks": False, "vias": False, "pads": False, "copperpour": False, "footprints": False}}]
        _, res = run("place.py", {"board": b, "settings": {"iterations": 6000}, "seed": 1})
        self.assertEqual(res["score"]["overlap_mm2"], 0)
        moved = {o["ref"]: o for o in res["ops"] if o["kind"] == "move_part"}
        u = moved.get("U1", {"x_mm": 12, "y_mm": 15, "rot_deg": 0})
        # The keep-out, carried along with U1 (local box 2..8 × -3..3 from U1's origin), turned with it.
        import math
        a = math.radians(u["rot_deg"])
        corners = [(x * math.cos(a) + y * math.sin(a), -x * math.sin(a) + y * math.cos(a)) for x, y in ((2, -3), (8, -3), (8, 3), (2, 3))]
        ko = (u["x_mm"] + min(c[0] for c in corners), u["y_mm"] + min(c[1] for c in corners), u["x_mm"] + max(c[0] for c in corners), u["y_mm"] + max(c[1] for c in corners))
        for c in caps:
            m = moved.get(c["ref"], {"x_mm": c["x_mm"], "y_mm": c["y_mm"]})
            box = (m["x_mm"] - 0.8, m["y_mm"] - 0.5, m["x_mm"] + 0.8, m["y_mm"] + 0.5)
            self.assertFalse(overlap(box, ko), (c["ref"], m, ko))
        self.assertTrue(0 <= ko[0] and ko[2] <= 40 and 0 <= ko[1] and ko[3] <= 30, ko)


if __name__ == "__main__":
    unittest.main()
