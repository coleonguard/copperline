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


def run(worker: str, project: pathlib.Path = FIXTURE) -> dict:
    out = subprocess.run([sys.executable, "-I", str(ROOT / "workers" / "talos" / worker), "--project", str(project), "--json"],
                         capture_output=True, text=True, check=True, timeout=300)
    return json.loads(out.stdout)


def has_tool(path: str) -> bool:
    import os
    return pathlib.Path(os.path.expanduser(path)).exists()


SIM_PY = "~/.cache/talos-tools/venv-sim/bin/python"
KISI = "~/.cache/talos-tools/kisi-bin/kisi.mjs"
THERMAL_SIM = "~/.cache/talos-tools/KiCad_Thermal_Sim"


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
                self.assertIn(panel["unit"], ("V", "A", "mT"))
                for s in panel["series"]:
                    self.assertLessEqual(len(s["points"]), 260)
                    xs = [p[0] for p in s["points"]]
                    self.assertEqual(xs, sorted(xs), "the x axis runs forward")
        for it in r["items"]:
            self.assertTrue(it.get("key"), f"every finding has a key: {it}")
        self.assertEqual(len({it["key"] for it in r["items"]}), len(r["items"]), "keys are unique")
        f = r.get("field")
        if f:
            self.assertIn(f["unit"], ("°C", "mT", "mV"))
            for layer in f["layers"]:
                self.assertEqual(len(layer["values"]), f["rows"] * f["cols"], layer["name"])
                vals = [v for v in layer["values"] if v is not None]
                self.assertTrue(vals)
                self.assertGreaterEqual(min(vals), f["min"])
                self.assertLessEqual(max(vals), f["max"])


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


@unittest.skipUnless(has_tool(SIM_PY), "magpylib venv not installed")
class MagnetTest(unittest.TestCase, Contract):
    def test_matches_talos_magnet_md(self) -> None:
        r = run("magnet.py")
        self.check_contract(r)
        # Talos hardware/results/magnet.md, TL-SN-002 table, aligned rows.
        rows = {row[0].lstrip("▸ "): row for row in r["table"]["rows"]}
        self.assertEqual(rows["block 20 × 5 × 3 mm"][2:5], [6.4, 10.4, 90.4])
        self.assertEqual(rows["disc 6 × 3 mm"][2:5], [3.4, 5.9, 72.8])
        self.assertEqual(rows["disc 10 × 3 mm"][2:5], [6.6, 10.2, 113.9])
        self.assertEqual(r["verdict"], "pass")
        self.assertEqual(r["table"]["refs"][0], ["U6"])
        f = r["field"]
        self.assertEqual([l["value"] for l in f["levels"]], [10, 20, 133])
        rect = f["shapes"][0]
        self.assertGreater(rect["x_mm"], 196 + 1.5, "the magnet sits past the right edge and the wall")
        marks = r["charts"][0]["panels"][0]["marks"]
        self.assertEqual([m["x"] for m in marks], [6.4, 10.4])

    def test_moving_the_sensor_inward_fails(self) -> None:
        import shutil
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            proj = pathlib.Path(d) / "p"
            shutil.copytree(FIXTURE, proj, ignore=shutil.ignore_patterns(".copperline-cache", "out"))
            pcb = proj / "TL-SN-002.kicad_pcb"
            pcb.write_text(pcb.read_text().replace("(at 193.6 122.5 90)", "(at 190.6 122.5 90)", 1))
            r = run("magnet.py", proj)
        self.assertEqual(r["verdict"], "fail")
        self.assertEqual(r["metrics"]["close_gap_mm"]["value"], 3.4, "3 mm further from the edge closes 3 mm sooner")
        self.assertTrue(any(i["severity"] == "error" and i.get("ref") == "U6" for i in r["items"]))


@unittest.skipUnless(has_tool(KISI) and has_tool(THERMAL_SIM), "kisi or KiCad Thermal Sim not installed")
class ThermalTest(unittest.TestCase, Contract):
    def test_kisi_parts_and_a_balanced_map(self) -> None:
        r = run("thermal.py")
        self.check_contract(r)
        self.assertEqual(r["verdict"], "pass")
        self.assertEqual(r["table"]["rows"][0][0], "U1", "the ESP32 module is the hottest part")
        self.assertAlmostEqual(r["metrics"]["hottest_tj_c"]["value"], 46.9, delta=0.2)  # Talos pi-tl-sn-002.md
        f = r["field"]
        self.assertEqual([l["name"] for l in f["layers"]], ["top", "bottom"])
        self.assertGreater(f["min"], 25, "nothing is colder than ambient")
        self.assertTrue(any("disagree" in a for a in r["assumptions"]), "both tools' maxima are stated")
        # The hottest map cell is over U1 (128.5, 110.7), not somewhere invented.
        top = f["layers"][0]["values"]
        i = max(range(len(top)), key=lambda k: top[k] or 0)
        x = f["x0_mm"] + (i % f["cols"] + 0.5) * f["cell_mm"]
        y = f["y0_mm"] + (i // f["cols"] + 0.5) * f["cell_mm"]
        self.assertLess(abs(x - 128.5) + abs(y - 110.7), 12)
        self.assertTrue(all("x_mm" in i for i in r["items"] if i["message"].startswith("Hot spot")))


class RailTerminalsTest(unittest.TestCase):
    """Who feeds and who draws from each rail, from the board's power tree (no tools needed)."""

    def test_sources_and_sinks_per_rail(self) -> None:
        sys.path.insert(0, str(ROOT / "workers" / "talos"))
        import rails
        fields = [
            {"name": "PI_REG", "ref": "BT1", "value": "/BATT_RAW@2.2V input"},
            {"name": "PI_REG", "ref": "Q1", "value": "/BATT_RAW > /VBAT pass r=60m"},
            {"name": "PI_REG", "ref": "U5", "value": "/VBAT > /V3V3 buck-boost 85% 400mA"},
            {"name": "PI_LOAD", "ref": "U1", "value": "/V3V3=153mA"},
            {"name": "PI_LOAD", "ref": "U9", "value": "/V3V3=0.5mA"},
            {"name": "PI_THERMAL", "ref": "U5", "value": "p=0.09W"},
        ]
        balance = [{"id": "BT1", "i_in": 0.3, "i_out": 0.3}, {"id": "Q1", "i_in": 0.3, "i_out": 0.3},
                   {"id": "U5", "i_in": 0.3, "i_out": 0.1535}]
        t = {n["net"]: n for n in rails.terminals(fields, balance)}
        self.assertEqual(sorted(t), ["/BATT_RAW", "/V3V3", "/VBAT"])
        self.assertEqual(t["/BATT_RAW"]["sources"], ["BT1"])
        self.assertEqual(t["/BATT_RAW"]["sinks"], [{"ref": "Q1", "a": 0.3}])
        self.assertEqual(t["/VBAT"]["sources"], ["Q1"])
        self.assertEqual(t["/V3V3"]["sources"], ["U5"])
        self.assertEqual(t["/V3V3"]["sinks"], [{"ref": "U1", "a": 0.153}, {"ref": "U9", "a": 0.0005}])


@unittest.skipUnless(has_tool(KISI) and has_tool("~/.cache/talos-tools/KiCad_Thermal_Sim")
                     and has_tool("~/Applications/KiCad/KiCad.app"), "kisi, KiCad or Thermal Sim not installed")
class RailsTest(unittest.TestCase, Contract):
    def test_drop_map_per_rail_against_kisi(self) -> None:
        r = run("rails.py")
        self.check_contract(r)
        self.assertIn(r["verdict"], ("pass", "fail"))
        f = r["field"]
        self.assertEqual((f["kind"], f["unit"]), ("voltage", "mV"))
        self.assertEqual([l["name"] for l in f["layers"]], ["top", "bottom"])
        self.assertGreaterEqual(f["min"], 0, "drop is measured from each rail's source, never negative")
        rows = {row[0]: row for row in r["table"]["rows"]}
        cols = r["table"]["columns"]
        self.assertIn("/VSYS", rows)
        # The map's worst drop on /VSYS lands within a factor of two of kisi's own IR drop (53.9 mV).
        ours = rows["/VSYS"][cols.index("Drop mV")]
        kisi = rows["/VSYS"][cols.index("kisi mV")]
        self.assertAlmostEqual(kisi, 53.9, delta=0.5)
        self.assertLess(abs(ours - kisi), kisi, f"map {ours} mV against kisi {kisi} mV")
        # Copper of a rail has a value; the board between rails has none.
        top = f["layers"][0]["values"]
        self.assertTrue(any(v is None for v in top) and any(v for v in top))
        self.assertTrue(all(n for n in r["table"]["nets"]))


class FindingKeyTest(unittest.TestCase):
    def test_same_as_typescript(self):
        import sys as _s
        _s.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "talos"))
        import common
        self.assertEqual(common.finding_key({"ref": "R70", "message": "/VSYS sags 60.5 mV (2.8 % of 2.2 V), over 3 %"}),
                         common.finding_key({"ref": "R70", "message": "/VSYS sags 91.2 mV (4.1 % of 2.2 V), over 3 %"}))
        self.assertEqual(common.finding_key({"message": "U6 is 3.4 mm from H2"}), "u6-is-from-h2")
        self.assertEqual([i["key"] for i in common.with_keys([{"message": "Clearance 0.1 mm", "ref": "U6"}, {"message": "Clearance 0.12 mm", "ref": "U6"}])],
                         ["u6-clearance", "u6-clearance-2"])
        # The same string packages/checks/src/keys.ts gives for this DRC message.
        drc = "Clearance violation (netclass 'Default' clearance 0.2000 mm; actual 0.15 mm) Rectangle on F.Cu, Pad 3 [I2C_SDA] of U6 on F.Cu and track [GND] on F.Cu"
        self.assertEqual(common.finding_key({"ref": "U6", "message": drc}), "u6-pad3-clearance-violation-netclass-default-clearance-actual-rectangle-on-f-cu")


class NotSetUpTest(unittest.TestCase):
    """A project that names no SPICE benches or power model gets "unknown", never Talos's own results as its own."""

    def test_spice_and_power_are_unknown_until_the_project_names_its_models(self) -> None:
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            p = pathlib.Path(d)
            (p / "other.kicad_pcb").write_text("(kicad_pcb (version 20260206) (generator \"x\"))\n")
            for worker, key in (("spice.py", "benches"), ("power.py", "model")):
                r = run(worker, p)
                self.assertEqual(r["verdict"], "unknown", worker)
                self.assertEqual(r["metrics"], {}, worker)
                self.assertIn("copperline/checks.json", r["items"][0]["message"] + " ".join(r["assumptions"]), worker)
                self.assertIn(key, r["items"][0]["message"], worker)
