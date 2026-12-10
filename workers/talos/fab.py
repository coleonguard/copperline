"""JLCPCB fab package for one project: gerbers, drill, BOM, CPL, manifest, in one zip.

    python3 workers/talos/fab.py --project DIR --json [--manifest JSON]

Writes copperline/out/<board>-<commit7>.zip in the project and prints one JSON line. Uses the Talos sourcing
conventions (intended-netlist.json + sourcing/jlc-parts.csv), as stock.py does. Never uploads anything.
"""
from __future__ import annotations

import argparse
import csv
import datetime
import fnmatch
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import zipfile

KICAD_CLI = os.environ.get("KICAD_CLI") or str(pathlib.Path.home() / "Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli")
# KiCad and JLCPCB disagree on the zero orientation of some packages; JLCPCB's placement preview decides.
# Corrections by footprint pattern -> degrees added. None verified yet (same as Talos).
ROTATION_FIX: dict[str, float] = {}


def natural(ref: str) -> tuple:
    return re.sub(r"\d", "", ref), int(re.sub(r"\D", "", ref) or 0)


def cli(*args: str) -> None:
    r = subprocess.run([KICAD_CLI, *args], capture_output=True, text=True, timeout=240)
    if r.returncode != 0:
        raise SystemExit(f"kicad-cli {' '.join(args[:3])} failed: {(r.stderr or r.stdout).strip()[:400]}")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", required=True, type=pathlib.Path)
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--manifest", default="{}", help="JSON merged into manifest.json (commit, check verdicts)")
    a = ap.parse_args()
    proj = a.project.resolve()
    extra = json.loads(a.manifest)
    pcbs = sorted(proj.glob("*.kicad_pcb"))
    if len(pcbs) != 1:
        raise SystemExit(f"expected one .kicad_pcb in {proj}")
    pcb = pcbs[0]
    board = pcb.stem
    commit = str(extra.get("commit") or "uncommitted")

    table, netlist = proj / "sourcing" / "jlc-parts.csv", proj / "intended-netlist.json"
    if not table.exists() or not netlist.exists():
        return unsourced(proj, pcb, board, commit, extra)
    with open(table, newline="") as f:
        rows = list(csv.DictReader(f))
    intended = json.load(open(netlist))
    parts = {ref: (p["value"], (p["footprint"] or "TBD").split(":")[-1]) for ref, p in intended["parts"].items() if not p.get("dnp")}
    dnp = sorted((ref for ref, p in intended["parts"].items() if p.get("dnp")), key=natural)

    groups: dict[tuple, list[str]] = {}
    skipped: list[list[str]] = []
    problems: list[str] = []
    for ref, (value, fp) in sorted(parts.items(), key=lambda kv: natural(kv[0])):
        m = [r for r in rows if fnmatch.fnmatchcase(value, r["value"]) and fnmatch.fnmatchcase(fp, r["footprint"])]
        if len(m) != 1:
            problems.append(f"{ref} ({value}, {fp}): {'no' if not m else len(m)} sourcing rows match")
            continue
        r = m[0]
        if r["assembly"] in ("jlc", "jlc_global"):
            groups.setdefault((value, fp, r["lcsc"]), []).append(ref)
        elif r["assembly"] == "not_placed":
            skipped.append([ref, value, r["mpn"], r["risk"], r["note"]])
    if problems:
        raise SystemExit("cannot build a BOM:\n" + "\n".join(problems))
    for ref in dnp:
        skipped.append([ref, intended["parts"][ref]["value"], "", "", "DNP: footprint only"])
    placed = {ref for refs in groups.values() for ref in refs}

    with tempfile.TemporaryDirectory(prefix="cl-fab-") as tmp:
        t = pathlib.Path(tmp)
        layers = board_files(t, pcb)

        with open(t / "bom.csv", "w", newline="") as f:
            w = csv.writer(f)
            w.writerow(["Comment", "Designator", "Footprint", "LCSC Part #"])
            for (value, fp, code), refs in sorted(groups.items(), key=lambda g: natural(g[1][0])):
                w.writerow([value, ",".join(refs), fp, code])
        seen = set()
        with open(t / "pos.csv", newline="") as f, open(t / "cpl.csv", "w", newline="") as g:
            w = csv.writer(g)
            w.writerow(["Designator", "Mid X", "Mid Y", "Layer", "Rotation"])
            for p in csv.DictReader(f):
                if p["Ref"] not in placed:
                    continue
                seen.add(p["Ref"])
                fix = next((d for pat, d in ROTATION_FIX.items() if fnmatch.fnmatchcase(p["Package"], pat)), 0.0)
                w.writerow([p["Ref"], f"{float(p['PosX']):.4f}mm", f"{float(p['PosY']):.4f}mm",
                            "Top" if p["Side"] == "top" else "Bottom", f"{(float(p['Rot']) + fix) % 360:g}"])
        missing = sorted(placed - seen, key=natural)
        if missing:
            raise SystemExit(f"parts in the BOM but not on the board: {', '.join(missing)}")
        with open(t / "not-assembled.csv", "w", newline="") as f:
            w = csv.writer(f)
            w.writerow(["ref", "value", "mpn", "risk", "why"])
            w.writerows(skipped)
        manifest = {
            "board": board, "made": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
            "parts_placed": len(placed), "not_assembled": len(skipped), "layers": layers,
            "rotation_note": "Rotations are KiCad's. Check every part in JLCPCB's placement preview before you confirm the order.",
            **extra,
        }
        (t / "manifest.json").write_text(json.dumps(manifest, indent=1) + "\n")

        zpath, files = pack(proj, t, board, commit)
    json.dump({"zip": str(zpath.relative_to(proj)), "files": files, "parts_placed": len(placed), "not_assembled": len(skipped)}, sys.stdout)
    sys.stdout.write("\n")
    return 0


def board_files(t: pathlib.Path, pcb: pathlib.Path) -> list[str]:
    """Gerbers and drill into t/gerbers, placements into t/pos.csv. Returns the layers plotted."""
    (t / "gerbers").mkdir()
    inner = re.findall(r'\(\d+ "(In\d+\.Cu)"', pcb.read_text())
    layers = ["F.Cu", *inner, "B.Cu", "F.Paste", "B.Paste", "F.SilkS", "B.SilkS", "F.Mask", "B.Mask", "Edge.Cuts"]
    cli("pcb", "export", "gerbers", "--layers", ",".join(layers), "--subtract-soldermask", "--output", str(t / "gerbers"), str(pcb))
    cli("pcb", "export", "drill", "--format", "excellon", "--excellon-separate-th", "--output", str(t / "gerbers") + "/", str(pcb))
    cli("pcb", "export", "pos", "--format", "csv", "--units", "mm", "--side", "both", "--output", str(t / "pos.csv"), str(pcb))
    return layers


def pack(proj: pathlib.Path, t: pathlib.Path, board: str, commit: str) -> tuple[pathlib.Path, list[str]]:
    out = proj / "copperline" / "out"
    out.mkdir(parents=True, exist_ok=True)
    zpath = out / f"{board}-{commit[:7]}.zip"
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
        for p in sorted((t / "gerbers").iterdir()):
            z.write(p, f"gerbers/{p.name}")
        for name in ("bom.csv", "cpl.csv", "not-assembled.csv", "manifest.json"):
            z.write(t / name, name)
        return zpath, z.namelist()


def unsourced(proj: pathlib.Path, pcb: pathlib.Path, board: str, commit: str, extra: dict) -> int:
    """No sourcing table yet (a board built in the studio): the package comes from the board alone. The BOM lists
    every part with the LCSC column blank and the result names them: JLCPCB places nothing without a part number."""
    with tempfile.TemporaryDirectory(prefix="cl-fab-") as tmp:
        t = pathlib.Path(tmp)
        layers = board_files(t, pcb)
        pos = list(csv.DictReader(open(t / "pos.csv", newline="")))
        groups: dict[tuple, list[str]] = {}
        for p in pos:
            groups.setdefault((p["Val"], p["Package"]), []).append(p["Ref"])
        with open(t / "bom.csv", "w", newline="") as f:
            w = csv.writer(f)
            w.writerow(["Comment", "Designator", "Footprint", "LCSC Part #"])
            for (value, fp), refs in sorted(groups.items(), key=lambda g: natural(sorted(g[1], key=natural)[0])):
                w.writerow([value, ",".join(sorted(refs, key=natural)), fp, ""])
        with open(t / "cpl.csv", "w", newline="") as g:
            w = csv.writer(g)
            w.writerow(["Designator", "Mid X", "Mid Y", "Layer", "Rotation"])
            for p in sorted(pos, key=lambda p: natural(p["Ref"])):
                w.writerow([p["Ref"], f"{float(p['PosX']):.4f}mm", f"{float(p['PosY']):.4f}mm", "Top" if p["Side"] == "top" else "Bottom", f"{float(p['Rot']) % 360:g}"])
        refs = sorted((p["Ref"] for p in pos), key=natural)
        with open(t / "not-assembled.csv", "w", newline="") as f:
            w = csv.writer(f)
            w.writerow(["ref", "value", "mpn", "risk", "why"])
            w.writerows([[p["Ref"], p["Val"], "", "", "no JLCPCB part number yet"] for p in sorted(pos, key=lambda p: natural(p["Ref"]))])
        note = ("No JLCPCB part numbers yet: fill the LCSC column (or add sourcing/jlc-parts.csv and intended-netlist.json) "
                "before ordering assembly. Gerbers and drill files are complete.")
        manifest = {"board": board, "made": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
                    "parts_placed": 0, "not_assembled": len(refs), "unsourced": refs, "sourcing_note": note, "layers": layers,
                    "rotation_note": "Rotations are KiCad's. Check every part in JLCPCB's placement preview before you confirm the order.", **extra}
        (t / "manifest.json").write_text(json.dumps(manifest, indent=1) + "\n")
        zpath, files = pack(proj, t, board, commit)
    json.dump({"zip": str(zpath.relative_to(proj)), "files": files, "parts_placed": 0, "not_assembled": len(refs), "unsourced": refs, "note": note}, sys.stdout)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
