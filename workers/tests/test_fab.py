"""Fab export and live stock refresh: python3 -m unittest discover workers/tests"""
import csv
import http.server
import io
import json
import pathlib
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[2]
FIXTURE = ROOT / "fixtures" / "TL-SN-002"


def copy() -> pathlib.Path:
    d = pathlib.Path(tempfile.mkdtemp(prefix="cl-fab-")) / "p"
    shutil.copytree(FIXTURE, d)
    return d


class FabTest(unittest.TestCase):
    def test_a_board_without_part_numbers_still_exports_and_says_which_parts_have_none(self) -> None:
        # A board built in the studio has no sourcing table yet: the package is still made from the board, with the
        # LCSC column blank, and the result names every part JLCPCB cannot place until it gets a part number.
        d = copy()
        (d / "sourcing" / "jlc-parts.csv").unlink()
        (d / "intended-netlist.json").unlink()
        out = subprocess.run([sys.executable, "-I", str(ROOT / "workers/talos/fab.py"), "--project", str(d), "--json"], capture_output=True, text=True, timeout=300)
        self.assertEqual(out.returncode, 0, out.stderr)
        r = json.loads(out.stdout)
        z = zipfile.ZipFile(d / r["zip"])
        bom = list(csv.DictReader(io.TextIOWrapper(z.open("bom.csv"), "utf-8")))
        refs = sorted(x for row in bom for x in row["Designator"].split(","))
        self.assertGreater(len(refs), 50)  # the placeable parts (KiCad leaves out test points and holes)
        self.assertTrue(all(row["LCSC Part #"] == "" for row in bom))
        self.assertEqual(sorted(r["unsourced"]), refs)
        self.assertEqual(r["parts_placed"], 0)
        manifest = json.loads(z.read("manifest.json"))
        self.assertEqual(sorted(manifest["unsourced"]), refs)
        self.assertIn("part number", manifest["sourcing_note"])
        cpl = list(csv.DictReader(io.TextIOWrapper(z.open("cpl.csv"), "utf-8")))
        self.assertEqual(sorted(row["Designator"] for row in cpl), refs)

    def test_writes_a_jlcpcb_zip(self) -> None:
        d = copy()
        manifest = {"commit": "abc1234def", "checks": {"drc": "pass", "erc": "pass"}}
        out = subprocess.run([sys.executable, "-I", str(ROOT / "workers/talos/fab.py"), "--project", str(d), "--json",
                              "--manifest", json.dumps(manifest)], capture_output=True, text=True, timeout=300)
        self.assertEqual(out.returncode, 0, out.stderr)
        r = json.loads(out.stdout)
        z = d / r["zip"]
        self.assertEqual(r["zip"], "copperline/out/TL-SN-002-abc1234.zip")
        names = zipfile.ZipFile(z).namelist()
        for want in ("bom.csv", "cpl.csv", "not-assembled.csv", "manifest.json"):
            self.assertIn(want, names)
        self.assertTrue(any(n.startswith("gerbers/") and n.endswith(".gtl") for n in names), names)
        self.assertTrue(any(n.startswith("gerbers/") and n.endswith(".gbl") for n in names), names)
        self.assertTrue(any(n.startswith("gerbers/") and "Edge_Cuts" in n or n.endswith(".gm1") for n in names), names)
        self.assertTrue(any(n.endswith(".drl") for n in names), names)
        zf = zipfile.ZipFile(z)
        bom = list(csv.reader(io.TextIOWrapper(zf.open("bom.csv"), "utf-8")))
        self.assertEqual(bom[0], ["Comment", "Designator", "Footprint", "LCSC Part #"])
        self.assertTrue(any(row[3] == "C1525" for row in bom[1:]))
        cpl = list(csv.reader(io.TextIOWrapper(zf.open("cpl.csv"), "utf-8")))
        self.assertEqual(cpl[0], ["Designator", "Mid X", "Mid Y", "Layer", "Rotation"])
        placed = {ref for row in bom[1:] for ref in row[1].split(",")}
        self.assertEqual({row[0] for row in cpl[1:]}, placed)
        self.assertTrue(all(row[1].endswith("mm") and row[3] in ("Top", "Bottom") for row in cpl[1:]))
        m = json.loads(zf.read("manifest.json"))
        self.assertEqual(m["commit"], "abc1234def")
        self.assertEqual(m["checks"]["drc"], "pass")
        self.assertIn("placement preview", m["rotation_note"])
        self.assertEqual(r["parts_placed"], len(placed))


class Fake(http.server.BaseHTTPRequestHandler):
    def do_POST(self) -> None:  # noqa: N802
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        code = body["keyword"]
        hit = [] if code == "C999999" else [{"componentCode": code, "componentModelEn": "MPN-" + code, "componentBrandEn": "Acme",
                                               "componentLibraryType": "base", "stockCount": 1234, "componentSpecificationEn": "0402"}]
        data = json.dumps({"data": {"componentPageInfo": {"list": hit}}}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *a) -> None:
        pass


class RefreshTest(unittest.TestCase):
    def test_refreshes_the_snapshot_from_the_api(self) -> None:
        d = copy()
        with open(d / "sourcing/jlc-parts.csv", newline="") as f:
            rows = list(csv.DictReader(f))
        rows = rows[:2] + [dict(rows[0], lcsc="C999999", value="zz")]
        with open(d / "sourcing/jlc-parts.csv", "w", newline="") as f:
            w = csv.DictWriter(f, fieldnames=[k for k in rows[0] if k], extrasaction="ignore")
            w.writeheader()
            w.writerows(rows)
        srv = http.server.HTTPServer(("127.0.0.1", 0), Fake)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        env = {"COPPERLINE_JLC_API": f"http://127.0.0.1:{srv.server_port}/api", "COPPERLINE_JLC_DELAY_S": "0", "PATH": "/usr/bin:/bin"}
        out = subprocess.run([sys.executable, "-I", str(ROOT / "workers/talos/stock_refresh.py"), "--project", str(d), "--json"],
                             capture_output=True, text=True, timeout=60, env=env)
        srv.shutdown()
        self.assertEqual(out.returncode, 0, out.stderr)
        r = json.loads(out.stdout)
        self.assertEqual(r["parts"], 3)
        self.assertEqual(r["missing"], ["C999999"])
        snap = json.loads((d / "sourcing/jlc-stock.json").read_text())
        self.assertEqual(snap["parts"][rows[0]["lcsc"]]["stock"], 1234)
        self.assertTrue(snap["parts"]["C999999"]["missing"])


if __name__ == "__main__":
    unittest.main()
