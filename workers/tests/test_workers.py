"""Run each worker on the TL-SN-002 fixture: python3 -m unittest discover workers/tests"""
import json
import pathlib
import subprocess
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
FIXTURE = ROOT / "fixtures" / "TL-SN-002"


def board_names() -> tuple:
    text = (FIXTURE / "TL-SN-002.kicad_pcb").read_text()
    import re
    return set(re.findall(r'\(property "Reference" "([^"]+)"', text)), set(re.findall(r'\(net "([^"]+)"\)', text))


def run(worker: str) -> dict:
    out = subprocess.run([sys.executable, "-I", str(ROOT / "workers" / "talos" / worker), "--project", str(FIXTURE), "--json"],
                         capture_output=True, text=True, check=True, timeout=120)
    return json.loads(out.stdout)


class Contract:
    def check_contract(self, r: dict) -> None:
        self.assertIn(r["verdict"], ("pass", "fail", "needs_bench", "unknown"))
        for k, m in r["metrics"].items():
            self.assertIn(m["better"], ("higher", "lower"), k)
            self.assertIsInstance(m["value"], (int, float), k)
        for i in r["items"]:
            self.assertIn(i["severity"], ("error", "warning", "info"))
        self.assertTrue(r["assumptions"])
        t = r.get("table")
        self.assertIsNotNone(t, "every Talos worker reports a detail table")
        self.assertTrue(t["columns"])
        for row in t["rows"]:
            self.assertEqual(len(row), len(t["columns"]))
        board = board_names()
        for key, names in (("refs", board[0]), ("nets", board[1])):
            if key in t:
                self.assertEqual(len(t[key]), len(t["rows"]), key)
                for cell in t[key]:
                    self.assertTrue(set(cell) <= names, f"{key} not on the board: {set(cell) - names}")
        for c in r.get("charts", []):
            self.assertLess(c["row"], len(t["rows"]))
            for panel in c["panels"]:
                self.assertIn(panel["unit"], ("V", "A"))
                for s in panel["series"]:
                    self.assertLessEqual(len(s["points"]), 260)
                    xs = [p[0] for p in s["points"]]
                    self.assertEqual(xs, sorted(xs), "time runs forward")


class SpiceTest(unittest.TestCase, Contract):
    def test_sn2_benches_match_talos(self) -> None:
        r = run("spice.py")
        self.check_contract(r)
        # Verdicts committed in Talos hardware/results/spice.md (B10-B12) at the fixture's commit.
        self.assertEqual(r["verdict"], "pass")
        self.assertEqual(r["metrics"]["cases"]["value"], 8)
        self.assertEqual(r["metrics"]["failing_cases"]["value"], 0)
        self.assertTrue(any("B12" in i["message"] and "VDD 3.0 V" in i["message"] for i in r["items"]))
        self.assertEqual(r["table"]["columns"][:3], ["Bench", "Case", "Result"])
        self.assertEqual(len(r["table"]["rows"]), 8)

    def test_ngspice_cases_carry_waveforms_and_board_links(self) -> None:
        r = run("spice.py")
        t = r["table"]
        b12 = [i for i, row in enumerate(t["rows"]) if row[0] == "B12"]
        self.assertEqual(sorted(c["row"] for c in r["charts"]), b12, "only ngspice runs have waveforms")
        c = r["charts"][0]
        units = {p["unit"] for p in c["panels"]}
        self.assertEqual(units, {"V", "A"})
        volts = next(p for p in c["panels"] if p["unit"] == "V")
        self.assertIn("V(pv)", [s["name"] for s in volts["series"]])
        self.assertTrue(any(m["label"].startswith("2.7") for m in volts["marks"]), volts["marks"])
        amps = next(p for p in c["panels"] if p["unit"] == "A")
        self.assertEqual(len(amps["marks"]), 1, "the pin current peak is marked")
        self.assertRegex(amps["marks"][0]["label"], r"^lowest −8\.\d+ mA$")
        self.assertIn("/PIR_VDD", t["nets"][b12[0]])
        self.assertIn("/VSYS", t["nets"][next(i for i, row in enumerate(t["rows"]) if row[0] == "B11")])
        self.assertTrue(t["refs"][b12[0]], "TCA9535 names a part on the board")


class PowerTest(unittest.TestCase, Contract):
    def test_sleep_current_under_the_limit(self) -> None:
        r = run("power.py")
        self.check_contract(r)
        m = r["metrics"]["sleep_ua"]
        self.assertLess(m["value"], m["limit"])
        self.assertGreater(r["metrics"]["life_years"]["value"], 1)
        self.assertEqual(r["verdict"], "pass")
        self.assertEqual(r["table"]["columns"], ["Load", "Rail", "Sleep µA", "Source"])
        self.assertAlmostEqual(sum(row[2] for row in r["table"]["rows"]), m["value"], delta=m["value"])
        tamper = next(i for i, row in enumerate(r["table"]["rows"]) if row[0].startswith("Tamper loop"))
        self.assertEqual(sorted(r["table"]["refs"][tamper]), ["R30", "SW4", "SW5"])
        lis = next(i for i, row in enumerate(r["table"]["rows"]) if row[0].startswith("LIS2DW12"))
        self.assertEqual(len(r["table"]["refs"][lis]), 1)


class StockTest(unittest.TestCase, Contract):
    def test_reports_the_global_sourced_module(self) -> None:
        r = run("stock.py")
        self.check_contract(r)
        self.assertEqual(r["metrics"]["parts_short"]["value"], 0)
        u1 = [i for i in r["items"] if i.get("ref") == "U1"]
        self.assertEqual(len(u1), 1)
        self.assertIn("global", u1[0]["message"].lower())
        t = r["table"]
        self.assertEqual(t["columns"], ["LCSC", "Parts", "Value", "Footprint", "Library", "Stock", "Need", "Status"])
        row = next(x for x in t["rows"] if x[0] == "C1525")
        self.assertIn("C", row[1])
        self.assertGreater(row[5], row[6])
        self.assertEqual(row[7], "ok")
        self.assertTrue(any("U1" in x[1].split(",") and x[7] == "global" for x in t["rows"]), "parts JLCPCB sources globally still appear")
        self.assertEqual(t["refs"][t["rows"].index(row)], row[1].split(","))
        self.assertRegex(r["stock_checked"], r"^\d{4}-\d{2}-\d{2}$")


if __name__ == "__main__":
    unittest.main()
