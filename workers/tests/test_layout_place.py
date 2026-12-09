import unittest

from layout_board import board, pad, part, run


def scattered():
    # U1 in the middle; two caps and a resistor that belong next to it, scattered to the corners.
    u1 = part("U1", 20, 15, [pad(i, n, 19 + (i % 2) * 2, 13.5 + (i // 2) * 1.5) for i, n in enumerate(["A", "B", "C", "D", "E", "F"])], w=3, h=5)
    return board([u1,
                  part("C1", 3, 3, [pad(1, "A", 2.5, 3), pad(2, "GND", 3.5, 3)]),
                  part("C2", 37, 27, [pad(1, "B", 36.5, 27), pad(2, "GND", 37.5, 27)]),
                  part("R1", 3, 27, [pad(1, "C", 2.5, 27), pad(2, "D", 3.5, 27)], locked=True)], size=(40, 30))


def overlap(a, b):
    return min(a[2], b[2]) > max(a[0], b[0]) and min(a[3], b[3]) > max(a[1], b[1])


class Place(unittest.TestCase):
    def test_pulls_parts_to_what_they_connect_to_streams_positions_and_ends_legal(self):
        b = scattered()
        frames, res = run("place.py", {"board": b, "settings": {"iterations": 6000}, "seed": 3})
        self.assertGreater(len(frames), 5)
        self.assertTrue(all(f["replace"] for f in frames))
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

    def test_same_seed_same_placement(self):
        b = scattered()
        a = run("place.py", {"board": b, "settings": {"iterations": 2000}, "seed": 5})[1]["ops"]
        self.assertEqual(a, run("place.py", {"board": b, "settings": {"iterations": 2000}, "seed": 5})[1]["ops"])


if __name__ == "__main__":
    unittest.main()
