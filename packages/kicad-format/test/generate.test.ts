import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readBoard } from '../src/board.js';
import { moveFootprint } from '../src/edit.js';
import { addParts, blankBoard, generateBoard, setOutline, type GenPart } from '../src/generate.js';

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
    expect(u1.pads.find((p) => p.number === '4')!.net).toBe('unconnected-(U1-Pad4)'); // as KiCad names an open pin's net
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

describe('building a board up from nothing', () => {
  it('starts as an empty outline of the size asked for', () => {
    const b = readBoard(blankBoard('empty', 50, 30));
    expect(b.footprints).toEqual([]);
    const xs = b.outline.flatMap((s) => [s.a[0], s.b[0]]);
    const ys = b.outline.flatMap((s) => [s.a[1], s.b[1]]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(50, 6);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(30, 6);
  });
  it('adds parts with their nets where asked, and refuses a reference already on the board', () => {
    const t = addParts(blankBoard('x', 50, 30), [{ part: parts[0]!, x_mm: 110, y_mm: 110, rot_deg: 90 }, { part: parts[1]!, x_mm: 120, y_mm: 110, rot_deg: 0 }]);
    const b = readBoard(t);
    const u1 = b.footprints.find((f) => f.ref === 'U1')!;
    expect([u1.x_mm, u1.y_mm, u1.rot_deg]).toEqual([110, 110, 90]);
    expect(u1.pads.find((p) => p.number === '5')!.net).toBe('VOUT');
    expect(() => addParts(t, [{ part: parts[0]!, x_mm: 0, y_mm: 0, rot_deg: 0 }])).toThrow(/U1 is already on the board/);
  });
  it('replaces the outline', () => {
    const t = setOutline(blankBoard('x', 50, 30), 100, 100, 180, 140);
    const b = readBoard(t);
    const xs = b.outline.flatMap((s) => [s.a[0], s.b[0]]);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([100, 180]);
    expect(b.outline.length).toBe(4);
  });
  it('tells where it packed each part, so the same layout can be sent as edits', () => {
    const g = generateBoard({ name: 'ldo', parts });
    const b = readBoard(g.text);
    for (const f of b.footprints) expect(g.positions[f.ref]).toEqual([f.x_mm, f.y_mm]);
  });
});

describe('keep-outs inside a footprint', () => {
  // A footprint's own zones (an antenna keep-out on a radio module) are stored in board coordinates, so they must
  // follow the part wherever it is placed, moved or turned.
  const mod = `(footprint "Ant"
  (layer "F.Cu")
  (property "Reference" "REF**" (at 0 -3 0) (layer "F.SilkS"))
  (property "Value" "Ant" (at 0 3 0) (layer "F.Fab"))
  (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Mask"))
  (zone (net 0) (net_name "") (layers "F.Cu" "B.Cu") (hatch edge 0.5)
    (keepout (tracks not_allowed) (vias not_allowed) (pads not_allowed) (copperpour not_allowed) (footprints not_allowed))
    (polygon (pts (xy 2 -1) (xy 6 -1) (xy 6 1) (xy 2 1))))
)`;
  const part: GenPart = { ref: 'AE1', value: 'Ant', footprint: 'X:Ant', mod, pins: {} };
  const box = (t: string) => {
    const z = readBoard(t).zones.find((x) => x.ref === 'AE1')!;
    const xs = z.outline.map((p) => p[0]);
    const ys = z.outline.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  it('sits at the part when the part is added', () => {
    expect(box(addParts(blankBoard('x', 50, 30), [{ part, x_mm: 110, y_mm: 120, rot_deg: 0 }]))).toEqual([112, 119, 116, 121]);
  });
  it('turns with the part', () => {
    // 90° counter-clockwise on screen (y down): local +x goes to board -y.
    expect(box(addParts(blankBoard('x', 50, 30), [{ part, x_mm: 110, y_mm: 120, rot_deg: 90 }]))).toEqual([109, 114, 111, 118]);
  });
  it('moves with the part', () => {
    const t = addParts(blankBoard('x', 50, 30), [{ part, x_mm: 110, y_mm: 120, rot_deg: 0 }]);
    expect(box(moveFootprint(t, 'AE1', 130, 125, 0))).toEqual([132, 124, 136, 126]);
    expect(box(moveFootprint(t, 'AE1', 130, 125, 180))).toEqual([124, 124, 128, 126]);
  });
});
