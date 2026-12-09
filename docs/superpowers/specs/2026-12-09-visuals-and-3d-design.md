# Visuals for checks, board overlays, 3D view

Owner's request (2026-12-09): "work on the visuals for all the sims and data down below too and how they
overlay onto the board for some of them. Also 3D view with all components. And grabbing from the
libraries for that." Owner was away and said to keep going; the calls below are mine.

## Intent

The results at the bottom are numbers today. Make each one readable at a glance, and let the ones that
are about places on the board show those places on the board, without adding panels or tabs. Add a 3D
view built from real part models.

## Calls

**One overlay mechanism.** Evidence rows and findings can name parts (`refs`), nets (`nets`) or a point
(`x_mm`, `y_mm`). Whatever the open drawer tab shows is drawn on the board: points as rings, parts as
outlines, nets as highlighted copper. The selected row is drawn strong, the rest faint. Closing the
drawer clears the board. No overlay toggles.

| Check | Strip (closed) | Drawer (open) | On the board |
|---|---|---|---|
| ERC/DRC | one dot per finding, red or amber | findings list | a ring at every finding, the selected one strong |
| SPICE | one tick per case, pass or fail | cases with a sparkline; the selected case as a full waveform with its measured point marked | the nets the bench is about |
| Power | sleep current against its limit, as a bar | loads as horizontal bars, largest first, by rail; battery life numbers | parts shaded by how much sleep current they draw |
| Stock | ok / low / short / missing as one segmented bar | parts list | the parts in the selected line; short or missing parts outlined red |

**SPICE waveforms** come from the same ngspice runs. The worker wraps the vendored simulator (the
vendored file stays byte-identical to Talos), and after each run writes out the vectors the measurements
read, thinned to 240 points. A waveform is drawn only when runs and results pair one to one; otherwise
the case shows numbers only. No limit lines unless the check states the limit: the measured point is
marked instead.

**Mapping rows to the board** happens in the workers, from the board file: a load or bench names parts
by reference (R30) or part number (LIS2DW12 matches LIS2DW12TR), and nets by name (V3V3_CORE). A name
that matches nothing maps to nothing; nothing is guessed from position.

**Charts are hand-drawn SVG**, no chart library: white line, grey secondary, red only for failures,
green only for pass; no purple or orange.

**3D** is a fourth option on the existing view switch (Layout / Schematic / Split / 3D), not a new panel.
`kicad-cli pcb export glb` builds the board with every part's model from KiCad's own 3D library (about
5 s for TL-SN-002), cached by the board file's hash. Parts whose model is missing from the library are
listed as **No 3D model** and drawn as a grey box from the courtyard, never hidden. Clicking a part in
3D selects it everywhere. The 3D model is loaded only when the 3D view opens.

**Not now:** fetching models from EasyEDA/LCSC for parts KiCad's library lacks (needs downloads the
owner should approve); thermal or current-density maps (no data for them yet).

## Addendum: thermal and magnet maps (same day)

The owner asked where the thermal and magnetic overlays were; the first round had deferred them. Built:

- **Thermal:** kisi gives heat per part and junction temperatures, but does not export its temperature grid.
  The map comes from KiCad Thermal Sim's solver instead (MIT, already installed), driven with kisi's heat per
  part and kisi's cooling coefficient, solved directly for steady state. Two models of one board: both maxima
  are shown with their disagreement, never averaged or hidden.
- **Magnet:** the Talos magpylib model, with the sensor position and board edge read from the board, so the
  check follows placement. Numbers match Talos `magnet.md` exactly.
- **One `Field` type** (scalar grid in board mm, contour levels, outside shapes) drawn by the existing marks
  layer as a monochrome texture with hairline contours. No new colours: white on the dark board, as before.
- Both checks read the board, so (unlike SPICE and power) they go stale on every move.
- Found while testing: the UI could show a check as unknown after it had passed, when a late state snapshot
  overwrote a newer live result. Snapshots now merge per check (newer run wins; a tie keeps the stale view).
