import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readBoard } from '../src/board.js';
import { generateBoard, type GenPart } from '../src/generate.js';

const mod = (n: string) => readFileSync(new URL(`./fixtures/mods/${n}.kicad_mod`, import.meta.url), 'utf8');
const parts: GenPart[] = [
  { ref: 'U1', value: 'LDO', footprint: 'Package_TO_SOT_SMD:SOT-23-5', mod: mod('SOT-23-5'), pins: { '1': 'VIN', '2': 'GND', '3': 'VIN', '5': 'VOUT' } },
  { ref: 'C1', value: '1u', footprint: 'Capacitor_SMD:C_0402_1005Metric', mod: mod('C_0402_1005Metric'), pins: { '1': 'VIN', '2': 'GND' } },
  { ref: 'C2', value: '1u', footprint: 'Capacitor_SMD:C_0402_1005Metric', mod: mod('C_0402_1005Metric'), pins: { '1': 'VOUT', '2': 'GND' } },
];

describe('a new board from a netlist', () => {
  it('embeds each library footprint with its reference, value and pad nets, inside the outline, without overlaps', () => {
    const g = generateBoard({ name: 'ldo', parts });
    const b = readBoard(g.text);
    expect(b.footprints.map((f) => f.ref).sort()).toEqual(['C1', 'C2', 'U1']);
    const u1 = b.footprints.find((f) => f.ref === 'U1')!;
    expect(u1.value).toBe('LDO');
    expect(u1.pads.find((p) => p.number === '5')!.net).toBe('VOUT');
    expect(u1.pads.find((p) => p.number === '4')!.net ?? '').toBe('');
    const xs = b.outline.flatMap((s) => [s.a[0], s.b[0]]);
    const ys = b.outline.flatMap((s) => [s.a[1], s.b[1]]);
    const box = (f: (typeof b.footprints)[number]) => [Math.min(...f.courtyard.map((p) => p[0])), Math.min(...f.courtyard.map((p) => p[1])), Math.max(...f.courtyard.map((p) => p[0])), Math.max(...f.courtyard.map((p) => p[1]))];
    for (const f of b.footprints) {
      const [x0, y0, x1, y1] = box(f);
      expect(x0).toBeGreaterThanOrEqual(Math.min(...xs));
      expect(y0).toBeGreaterThanOrEqual(Math.min(...ys));
      expect(x1).toBeLessThanOrEqual(Math.max(...xs));
      expect(y1).toBeLessThanOrEqual(Math.max(...ys));
    }
    const bs = b.footprints.map(box);
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
      const [a, c] = [bs[i]!, bs[j]!];
      expect(a[2]! <= c[0]! || c[2]! <= a[0]! || a[3]! <= c[1]! || c[3]! <= a[1]!).toBe(true);
    }
  });

  it('gives the same file for the same netlist', () => {
    expect(generateBoard({ name: 'ldo', parts }).text).toBe(generateBoard({ name: 'ldo', parts: [...parts].reverse() }).text);
  });

  it('keeps a size that was asked for', () => {
    const g = generateBoard({ name: 'ldo', parts, w_mm: 20, h_mm: 15 });
    expect([g.w_mm, g.h_mm]).toEqual([20, 15]);
  });
});
