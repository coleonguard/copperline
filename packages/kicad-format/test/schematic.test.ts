import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readBoard } from '../src/board.js';
import { generateBoard, type GenPart } from '../src/generate.js';
import { generateSchematic, isGeneratedSchematic } from '../src/schematic.js';

const mod = (n: string) => readFileSync(new URL(`./fixtures/mods/${n}.kicad_mod`, import.meta.url), 'utf8');
const parts: GenPart[] = [
  { ref: 'U1', value: 'LDO', footprint: 'Package_TO_SOT_SMD:SOT-23-5', mod: mod('SOT-23-5'), pins: { '1': 'VIN', '2': 'GND', '3': 'VIN', '5': 'VOUT' } },
  { ref: 'C1', value: '1u', footprint: 'Capacitor_SMD:C_0402_1005Metric', mod: mod('C_0402_1005Metric'), pins: { '1': 'VIN', '2': 'GND' } },
  { ref: 'C2', value: '1u', footprint: 'Capacitor_SMD:C_0402_1005Metric', mod: mod('C_0402_1005Metric'), pins: { '1': 'VOUT', '2': 'GND' } },
  // A part kept off the bill of materials: its symbol must say so too, or KiCad finds board and schematic differ.
  { ref: 'TP1', value: 'TP', footprint: 'Capacitor_SMD:C_0402_1005Metric', mod: mod('C_0402_1005Metric').replace('(attr smd)', '(attr smd exclude_from_bom)'), pins: { '1': 'VOUT' } },
];
const board = readBoard(generateBoard({ name: 'ldo', parts }).text);

describe('a schematic drawn from the board', () => {
  it('has a symbol per part with a pin per pad, a label per connected pin and a no-connect flag on the open one', () => {
    const { sch, sym } = generateSchematic(board, 'ldo');
    expect(isGeneratedSchematic(sch)).toBe(true);
    expect(sch.match(/\(lib_id "copperline:/g)).toHaveLength(4);
    expect(sch.match(/\(global_label "GND"/g)).toHaveLength(3);
    expect(sch.match(/\(no_connect/g)).toHaveLength(2); // U1 pin 4, TP1 pin 2
    expect(sch.match(/\(in_bom no\)/g)).toHaveLength(2); // TP1's library symbol and its instance
    expect(sch).toMatch(/\(property "Footprint" "Package_TO_SOT_SMD:SOT-23-5"/);
    expect(sym.match(/^\t\(symbol "/gm)).toHaveLength(4);
  });

  it('is the same file for the same board', () => {
    expect(generateSchematic(board, 'ldo')).toEqual(generateSchematic(board, 'ldo'));
  });

  it('passes KiCad ERC, and KiCad DRC finds board and schematic the same', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cl-sch-'));
    const g = generateSchematic(board, 'ldo');
    writeFileSync(join(dir, 'ldo.kicad_pcb'), generateBoard({ name: 'ldo', parts }).text);
    writeFileSync(join(dir, 'ldo.kicad_sch'), g.sch);
    writeFileSync(join(dir, 'copperline.kicad_sym'), g.sym);
    writeFileSync(join(dir, 'sym-lib-table'), g.symTable);
    // A project as Copperline makes one: its file, and a table naming the footprint libraries it uses.
    writeFileSync(join(dir, 'ldo.kicad_pro'), JSON.stringify({ meta: { filename: 'ldo.kicad_pro', version: 3 } }));
    writeFileSync(join(dir, 'fp-lib-table'), `(fp_lib_table\n\t(version 7)\n${['Capacitor_SMD', 'Package_TO_SOT_SMD'].map((l) =>
      `\t(lib (name "${l}") (type "KiCad") (uri "\${KICAD10_FOOTPRINT_DIR}/${l}.pretty") (options "") (descr ""))\n`).join('')})\n`);
    const cli = process.env.KICAD_CLI ?? join(process.env.HOME!, 'Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli');
    execFileSync(cli, ['sch', 'erc', '--format', 'json', '--severity-all', '-o', join(dir, 'erc.json'), join(dir, 'ldo.kicad_sch')], { stdio: 'pipe' });
    const erc = JSON.parse(readFileSync(join(dir, 'erc.json'), 'utf8')) as { sheets: { violations: { description: string }[] }[] };
    expect(erc.sheets.flatMap((s) => s.violations).map((v) => v.description)).toEqual([]);
    execFileSync(cli, ['pcb', 'drc', '--schematic-parity', '--format', 'json', '--severity-all', '-o', join(dir, 'drc.json'), join(dir, 'ldo.kicad_pcb')], { stdio: 'pipe' });
    const drc = JSON.parse(readFileSync(join(dir, 'drc.json'), 'utf8')) as { schematic_parity: { description: string }[] };
    expect(drc.schematic_parity.map((v) => v.description)).toEqual([]);
  }, 60_000);
});
