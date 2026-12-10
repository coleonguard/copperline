import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readBoard } from '@copperline/kicad-format';
import { describe, expect, it } from 'vitest';
import { main } from '../src/cli.js';

const capture = () => { let out = ''; return { write: (s: string) => { out += s; }, text: () => out }; };
const mods = new URL('../../kicad-format/test/fixtures/mods/', import.meta.url).pathname;

function netlist(): string {
  const d = mkdtempSync(join(tmpdir(), 'cl-new-'));
  mkdirSync(join(d, 'parts.pretty'));
  cpSync(join(mods, 'SOT-23-5.kicad_mod'), join(d, 'parts.pretty', 'SOT-23-5.kicad_mod'));
  cpSync(join(mods, 'C_0402_1005Metric.kicad_mod'), join(d, 'parts.pretty', 'C_0402_1005Metric.kicad_mod'));
  writeFileSync(join(d, 'n.json'), JSON.stringify({ board: 'LDO-1', parts: {
    U1: { footprint: 'Package_TO_SOT_SMD:SOT-23-5', value: 'LDO', pins: { 1: 'VIN', 2: 'GND', 5: 'VOUT' } },
    C1: { footprint: 'Capacitor_SMD:C_0402_1005Metric', value: '1u', pins: { 1: 'VIN', 2: 'GND' } },
  } }));
  return d;
}

describe('copperline new', () => {
  it('makes a KiCad project from a netlist, with footprints from the libraries beside it', async () => {
    const src = netlist();
    const out = join(src, 'board');
    const o = capture();
    expect(await main(['new', out, '--netlist', join(src, 'n.json')], o.write)).toBe(0);
    const b = readBoard(readFileSync(join(out, 'LDO-1.kicad_pcb'), 'utf8'));
    expect(b.footprints.map((f) => f.ref).sort()).toEqual(['C1', 'U1']);
    expect(existsSync(join(out, 'LDO-1.kicad_pro'))).toBe(true);
    expect(o.text()).toMatch(/2 parts/);
    // Its schematic is drawn from the board, and committed with it.
    expect(readFileSync(join(out, 'LDO-1.kicad_sch'), 'utf8')).toMatch(/\(lib_id "copperline:U1"\)/);
    expect(execFileSync('git', ['show', '--name-only', '--format=', 'HEAD'], { cwd: out, encoding: 'utf8' })).toMatch(/LDO-1\.kicad_sch/);
  });

  it('copies footprints from a library outside the project into it, and names it in fp-lib-table', async () => {
    const src = netlist();
    const lib = mkdtempSync(join(tmpdir(), 'cl-lib-'));
    mkdirSync(join(lib, 'mine.pretty'));
    cpSync(join(mods, 'SOT-23-5.kicad_mod'), join(lib, 'mine.pretty', 'LDO-5.kicad_mod'));
    const n = JSON.parse(readFileSync(join(src, 'n.json'), 'utf8'));
    n.parts.U1.footprint = 'mine:LDO-5';
    writeFileSync(join(src, 'n.json'), JSON.stringify(n));
    const out = join(src, 'board');
    const o = capture();
    expect(await main(['new', out, '--netlist', join(src, 'n.json'), '--lib', lib], o.write)).toBe(0);
    expect(existsSync(join(out, 'libs', 'mine.pretty', 'LDO-5.kicad_mod'))).toBe(true);
    expect(readFileSync(join(out, 'fp-lib-table'), 'utf8')).toMatch(/\(name "mine"\)[\s\S]*\$\{KIPRJMOD\}\/libs\/mine\.pretty/);
  });

  it('names a footprint it cannot find, and writes nothing', async () => {
    const src = netlist();
    const n = JSON.parse(readFileSync(join(src, 'n.json'), 'utf8'));
    n.parts.R1 = { footprint: 'Resistor_SMD:R_9999', pins: {} };
    writeFileSync(join(src, 'n.json'), JSON.stringify(n));
    const o = capture();
    process.env.KICAD_FOOTPRINT_DIR = '/nonexistent';
    try {
      expect(await main(['new', join(src, 'board'), '--netlist', join(src, 'n.json')], o.write)).toBe(1);
    } finally { delete process.env.KICAD_FOOTPRINT_DIR; }
    expect(o.text()).toMatch(/R1: Resistor_SMD:R_9999 not found/);
    expect(existsSync(join(src, 'board'))).toBe(false);
  });

  it('names a library file that does not parse, and writes nothing', async () => {
    const src = netlist();
    writeFileSync(join(src, 'parts.pretty', 'SOT-23-5.kicad_mod'), readFileSync(join(mods, 'SOT-23-5.kicad_mod'), 'utf8').replace(/\)\s*$/, '))\n'));
    const o = capture();
    expect(await main(['new', join(src, 'board'), '--netlist', join(src, 'n.json')], o.write)).toBe(1);
    expect(o.text()).toMatch(/U1: .*SOT-23-5\.kicad_mod does not parse/);
    expect(existsSync(join(src, 'board'))).toBe(false);
  });

  it('takes design rules from another project when asked', async () => {
    const src = netlist();
    writeFileSync(join(src, 'old.kicad_pro'), JSON.stringify({ meta: { filename: 'old.kicad_pro' }, net_settings: { classes: [{ name: 'Default', clearance: 0.15 }] } }));
    const out = join(src, 'board');
    expect(await main(['new', out, '--netlist', join(src, 'n.json'), '--rules', join(src, 'old.kicad_pro')], () => undefined)).toBe(0);
    const pro = JSON.parse(readFileSync(join(out, 'LDO-1.kicad_pro'), 'utf8'));
    expect(pro.net_settings.classes[0].clearance).toBe(0.15);
    expect(pro.meta.filename).toBe('LDO-1.kicad_pro');
  });

  it('never writes over a board that is there', async () => {
    const src = netlist();
    const out = join(src, 'board');
    await main(['new', out, '--netlist', join(src, 'n.json')], () => undefined);
    const o = capture();
    expect(await main(['new', out, '--netlist', join(src, 'n.json')], o.write)).toBe(1);
    expect(o.text()).toMatch(/already/);
  });
});

describe('copperline new without a netlist', () => {
  it('makes an empty board in a git repository, ready for an agent to add parts', async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'cl-new-')), 'blinky');
    const o = capture();
    expect(await main(['new', out, '--size', '40x30'], o.write)).toBe(0);
    const b = readBoard(readFileSync(join(out, 'blinky.kicad_pcb'), 'utf8'));
    expect(b.footprints).toEqual([]);
    expect(Math.max(...b.outline.flatMap((s) => [s.a[0], s.b[0]])) - Math.min(...b.outline.flatMap((s) => [s.a[0], s.b[0]]))).toBeCloseTo(40, 6);
    expect(existsSync(join(out, '.git'))).toBe(true);
    expect(o.text()).toMatch(/empty 40 × 30 mm board/);
  });
});
