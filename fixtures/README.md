# Fixtures

`TL-SN-002/` is a copy of the Talos sensor board project (Apache-2.0), taken from Talos commit
`8f85e7511b8dde91767e72495fec4598a051ba86`:

- `hardware/kicad/TL-SN-002/*` (KiCad project, generated netlist, kisi config)
- `hardware/kicad/libraries/*` → `libraries/` (lib tables point at `${KIPRJMOD}/libraries/`)
- `hardware/sourcing/{jlc-parts.csv,jlc-stock.json}` → `sourcing/` (offline JLCPCB stock snapshot)

Tests copy this folder into a temporary git repository; never edit it in place except on purpose.
At copy time `kicad-cli pcb drc --schematic-parity` reports 4 violations, 0 unconnected, 0 parity
issues, the same as in Talos.
