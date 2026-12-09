import math
import sys
import unittest

from layout_board import LAYOUT, board, pad, part, run

sys.path.insert(0, str(LAYOUT))
from layoutlib import islands  # noqa: E402
from route import Grid, path_items, violations  # noqa: E402

S = {"clearance_mm": 0.2, "track_mm": 0.25, "via_mm": 0.6, "drill_mm": 0.3, "edge_mm": 0.3, "grid_mm": 0.1}


def two_resistors(extra=()):
    return board([part("R1", 2, 5, [pad(1, "A", 2, 3), pad(2, "B", 2, 7)], w=1.2, h=5),
                  part("R2", 18, 5, [pad(1, "A", 18, 3), pad(2, "B", 18, 7)], w=1.2, h=5), *extra])


def apply(b, ops):
    b = dict(b, tracks=list(b["tracks"]), vias=list(b["vias"]))
    for i, o in enumerate(ops):
        if o["kind"] == "add_track":
            b["tracks"].append({**{k: v for k, v in o.items() if k != "kind"}, "uuid": f"n{i}"})
        elif o["kind"] == "add_via":
            b["vias"].append({**{k: v for k, v in o.items() if k != "kind"}, "uuid": f"v{i}", "layers": ["F.Cu", "B.Cu"]})
        elif o["kind"] == "delete_track":
            b["tracks"] = [t for t in b["tracks"] if t["uuid"] != o["uuid"]]
        elif o["kind"] == "delete_via":
            b["vias"] = [v for v in b["vias"] if v["uuid"] != o["uuid"]]
    return b


class Route(unittest.TestCase):
    def test_routes_every_open_connection_pad_to_pad_and_streams_each(self):
        b = two_resistors()
        frames, res = run("route.py", {"board": b, "settings": S})
        self.assertEqual(res["score"]["routed"], 2)
        self.assertEqual(res["score"]["failed"], 0)
        self.assertGreaterEqual(len(frames), 2)  # the plan, then the routes as they land
        self.assertEqual(sum(len(f["ops"]) for f in frames), len(res["ops"]))
        done = apply(b, res["ops"])
        for net in ("A", "B"):
            self.assertEqual(len(islands(done, net)), 1, net)
        self.assertEqual(violations(done, S), set())

    def test_goes_under_a_wall_with_vias(self):
        # A long pad of another net across the top layer between the two parts.
        wall = part("W1", 10, 5, [pad(1, "C", 10, 5, w=1.0, h=9.6)], w=1.2, h=9.8)
        b = two_resistors([wall])
        _, res = run("route.py", {"board": b, "settings": S, "scope": {"nets": ["A"]}})
        self.assertEqual(res["score"]["routed"], 1)
        self.assertGreaterEqual(res["score"]["vias"], 2)
        done = apply(b, res["ops"])
        self.assertEqual(len(islands(done, "A")), 1)
        self.assertEqual(violations(done, S), set())

    def test_leaves_poured_nets_to_the_pour(self):
        b = two_resistors()
        b["zones"] = [{"uuid": "z", "net": "B", "layer": "B.Cu", "layers": ["B.Cu"], "outline": [[0, 0], [20, 0], [20, 10], [0, 10]]}]
        _, res = run("route.py", {"board": b, "settings": S})
        self.assertEqual(res["score"]["routed"], 1)
        self.assertNotIn("B", {o["net"] for o in res["ops"] if o["kind"] == "add_track"})

    def test_rip_up_replaces_a_nets_routing(self):
        old = {"uuid": "old", "x1_mm": 2, "y1_mm": 3, "x2_mm": 18, "y2_mm": 3, "width_mm": 0.25, "layer": "F.Cu", "net": "A"}
        b = two_resistors()
        b["tracks"] = [old]
        _, plain = run("route.py", {"board": b, "settings": S, "scope": {"nets": ["A"]}})
        self.assertEqual(plain["score"]["open"], 0)  # already connected: nothing to do
        _, res = run("route.py", {"board": b, "settings": S, "scope": {"nets": ["A"], "rip_up": True}})
        self.assertIn({"kind": "delete_track", "uuid": "old"}, res["ops"])
        self.assertEqual(len(islands(apply(b, res["ops"]), "A")), 1)

    def test_repair_rips_up_a_track_through_another_nets_pad_and_reconnects(self):
        bad = {"uuid": "bad", "x1_mm": 2, "y1_mm": 3, "x2_mm": 2, "y2_mm": 3.01, "width_mm": 0.25, "layer": "F.Cu", "net": "A"}
        cross = [{"uuid": "x1", "x1_mm": 2, "y1_mm": 3, "x2_mm": 10, "y2_mm": 7, "width_mm": 0.25, "layer": "F.Cu", "net": "A"},
                 {"uuid": "x2", "x1_mm": 10, "y1_mm": 7, "x2_mm": 18, "y2_mm": 3, "width_mm": 0.25, "layer": "F.Cu", "net": "A"}]
        b = two_resistors([part("R3", 10, 7, [pad(1, "B", 10, 7)])])
        b["tracks"] = cross + [bad]
        self.assertTrue({"x1", "x2"} & violations(b, S))
        frames, res = run("route.py", {"board": b, "settings": S}, "--repair")
        self.assertTrue(any(o["kind"] == "delete_track" for o in res["ops"]))
        done = apply(b, res["ops"])
        self.assertEqual(violations(done, S), set())
        self.assertEqual(len(islands(done, "A")), 1)

    def test_no_part_of_a_track_enters_a_keepout_that_forbids_tracks(self):
        # A keep-out strip whose edge lies just beside the straight path: the track's edge, not only its centre, stays out.
        ko = {"uuid": "k", "net": "", "layer": "F.Cu", "layers": ["F.Cu", "B.Cu"], "outline": [[4, 3.05], [16, 3.05], [16, 4], [4, 4]],
              "keepout": {"tracks": False, "vias": False, "pads": True, "copperpour": False, "footprints": True}}
        b = two_resistors()
        b["zones"] = [ko]
        _, res = run("route.py", {"board": b, "settings": S})
        self.assertEqual(res["score"]["failed"], 0)
        for o in res["ops"]:
            if o["kind"] == "add_track" and max(o["x1_mm"], o["x2_mm"]) > 4 and min(o["x1_mm"], o["x2_mm"]) < 16:
                near = max(o["y1_mm"], o["y2_mm"]) + o["width_mm"] / 2
                far = min(o["y1_mm"], o["y2_mm"]) - o["width_mm"] / 2
                self.assertTrue(near <= 3.05 or far >= 4, o)
            if o["kind"] == "add_via":
                self.assertFalse(4 - 0.3 < o["x_mm"] < 16 + 0.3 and 3.05 - 0.3 < o["y_mm"] < 4 + 0.3, o)

    def test_no_via_in_a_keepout_that_forbids_vias_even_where_tracks_may_go(self):
        # A wall on F.Cu forces a via; the only room for it on the left is a no-vias area (tracks allowed).
        wall = {"uuid": "w", "net": "", "layer": "F.Cu", "layers": ["F.Cu"], "outline": [[9.5, 0], [10.5, 0], [10.5, 10], [9.5, 10]],
                "keepout": {"tracks": False, "vias": True, "pads": True, "copperpour": False, "footprints": True}}
        novia = {"uuid": "n", "net": "", "layer": "F.Cu", "layers": ["F.Cu", "B.Cu"], "outline": [[3, 0], [9.5, 0], [9.5, 10], [3, 10]],
                 "keepout": {"tracks": True, "vias": False, "pads": True, "copperpour": False, "footprints": True}}
        b = two_resistors()
        b["zones"] = [wall, novia]
        _, res = run("route.py", {"board": b, "settings": S})
        vias = [o for o in res["ops"] if o["kind"] == "add_via"]
        self.assertTrue(vias)
        for v in vias:
            self.assertFalse(3 - 0.3 < v["x_mm"] < 9.5 + 0.3, v)

    def test_pads_that_share_a_number_are_still_separate_copper(self):
        # A tactile switch: two pads numbered 2, joined only through the part, as KiCad counts them (not jumpers).
        sw = part("SW1", 10, 5, [pad(2, "A", 8, 3), pad(2, "A", 8, 7), pad(1, "B", 12, 3), pad(1, "B", 12, 7)], w=5, h=5)
        b = board([sw])
        self.assertEqual(len(islands(b, "A")), 2)
        _, res = run("route.py", {"board": b, "settings": S, "scope": {"nets": ["A"]}})
        self.assertEqual(res["score"]["routed"], 1)
        self.assertEqual(len(islands(apply(b, res["ops"]), "A")), 1)

    def test_a_via_keeps_hole_to_hole_spacing_and_reuses_a_via_of_its_net_on_the_same_spot(self):
        b = two_resistors()
        b["vias"] = [{"uuid": "v0", "x_mm": 10.0, "y_mm": 5.0, "size_mm": 0.6, "drill_mm": 0.3, "net": "A", "layers": ["F.Cu", "B.Cu"]}]
        s = {**S, "hole_to_hole_mm": 0.25}
        g = Grid(b, s, ["A", "B"], set(), set())
        nid = g.net_id["A"]
        at = lambda x, y: g.cell(x, y)
        # Holes 0.3 mm each: centres closer than 0.3 + 0.25 = 0.55 mm are too close, even on the same net.
        self.assertFalse(g.via_fits(*at(10.5, 5.0), nid))
        self.assertTrue(g.via_fits(*at(10.6, 5.0), nid))
        # Exactly on it: that via is used, no second one stacked.
        self.assertTrue(g.via_fits(*at(10.0, 5.0), nid))
        i, j = at(10.0, 5.0)
        _, vias = path_items(g, [(i - 5, j, "F.Cu"), (i, j, "F.Cu"), (i, j, "B.Cu"), (i + 5, j, "B.Cu")], "A", (9.5, 5.0, ["F.Cu"]), (10.5, 5.0, ["B.Cu"]))
        self.assertEqual(vias, [])

    def test_same_input_same_result(self):
        b = two_resistors()
        self.assertEqual(run("route.py", {"board": b, "settings": S})[1]["ops"], run("route.py", {"board": b, "settings": S})[1]["ops"])


if __name__ == "__main__":
    unittest.main()
