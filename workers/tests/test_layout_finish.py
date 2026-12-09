import unittest

from layout_board import board, pad, part, run


class Silk(unittest.TestCase):
    def test_moves_only_references_that_clash_and_puts_them_somewhere_clear(self):
        r1 = part("R1", 5, 5, [pad(1, "A", 4.5, 5), pad(2, "B", 5.5, 5)])
        r2 = part("R2", 9, 5, [pad(1, "A", 8.5, 5), pad(2, "B", 9.5, 5)])
        r2["ref_text"].update(x_mm=4.5, y_mm=5)  # printed right on R1's pad
        frames, res = run("silk.py", {"board": board([r1, r2])})
        self.assertEqual([o["ref"] for o in res["ops"]], ["R2"])
        op = res["ops"][0]
        self.assertNotIn("layer", op)
        self.assertGreater(abs(op["y_mm"] - 5) + abs(op["x_mm"] - 9), 0.5)
        self.assertEqual(sum(len(f["ops"]) for f in frames), 1)

    def test_no_room_means_the_fab_layer(self):
        r1 = part("R1", 1.2, 1.2, [pad(1, "A", 0.7, 1.2), pad(2, "B", 1.7, 1.2)], w=2.0, h=2.0)
        r1["ref_text"].update(x_mm=0.7, y_mm=1.2)
        _, res = run("silk.py", {"board": board([r1], size=(2.4, 2.4))})
        self.assertEqual(res["ops"], [{"kind": "move_ref_text", "ref": "R1", "x_mm": 0.7, "y_mm": 1.2, "layer": "F.Fab"}])

    def test_clear_board_needs_nothing(self):
        _, res = run("silk.py", {"board": board([part("R1", 5, 5, [pad(1, "A", 4.5, 5), pad(2, "B", 5.5, 5)])])})
        self.assertEqual(res["ops"], [])


class Marks(unittest.TestCase):
    def test_draws_one_set_per_tag_around_matching_parts(self):
        b = board([part("J1", 5, 5, [pad(1, "A", 5, 5)]), part("J12", 10, 5, [pad(1, "A", 10, 5)]), part("JP1", 15, 5, [pad(1, "A", 15, 5)]),
                   part("U1", 10, 8, [pad(1, "A", 10, 8)])])
        marks = {"sets": [{"tag": "no_coat", "layer": "Eco2.User", "marks": [{"prefix": ["J"], "label": "NO COAT", "grow_mm": 0}]},
                          {"tag": "housing", "marks": [{"refs": ["U1"], "extend_mm": {"top": 5}, "grow_mm": 0}]}]}
        _, res = run("marks.py", {"board": b, "settings": {"marks": marks}})
        coat, housing = res["ops"]
        self.assertEqual((coat["tag"], coat["layer"], len(coat["rects"])), ("no_coat", "Eco2.User", 2))  # J1, J12; not JP1
        self.assertEqual(housing["rects"], [{"x0_mm": 9.0, "y0_mm": 2.4, "x1_mm": 11.0, "y1_mm": 8.6, "label": "U1"}])

    def test_no_marks_file_says_so(self):
        _, res = run("marks.py", {"board": board([])})
        self.assertEqual(res["ops"], [])
        self.assertIn("marks.json", res["summary"])


if __name__ == "__main__":
    unittest.main()
