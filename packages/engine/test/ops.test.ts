import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blankBoard, readBoard } from '@copperline/kicad-format';
import { applyOps, describeOp } from '../src/ops.js';

const pcb = readFileSync(new URL('../../../fixtures/TL-SN-002/TL-SN-002.kicad_pcb', import.meta.url), 'utf8');

describe('layout ops', () => {
  it('applies a whole layout result in one go: vias, a deleted via, references and marks', () => {
    const via = readBoard(pcb).vias[0]!;
    const u6 = readBoard(pcb).footprints.find((f) => f.ref === 'U6')!;
    const text = applyOps(pcb, [
      { kind: 'add_via', x_mm: 120, y_mm: 121, size_mm: 0.6, drill_mm: 0.3, net: '/VSYS' },
      { kind: 'delete_via', uuid: via.uuid },
      { kind: 'move_ref_text', ref: 'U6', x_mm: u6.x_mm, y_mm: u6.y_mm - 2 },
      { kind: 'set_marks', tag: 'job_marks', layer: 'Eco1.User', rects: [{ x0_mm: 1, y0_mm: 1, x1_mm: 2, y1_mm: 2 }] },
    ]);
    const b = readBoard(text);
    expect(b.vias.some((v) => v.x_mm === 120 && v.y_mm === 121)).toBe(true);
    expect(b.vias.some((v) => v.uuid === via.uuid)).toBe(false);
    expect(b.footprints.find((f) => f.ref === 'U6')!.ref_text!.y_mm).toBeCloseTo(u6.y_mm - 2, 4);
    expect(b.marks.filter((m) => m.tag === 'job_marks')).toHaveLength(1);
    expect(describeOp({ kind: 'add_via', x_mm: 120, y_mm: 121, size_mm: 0.6, drill_mm: 0.3, net: '/VSYS' })).toMatch(/via/i);
  });
});

describe('building up a board', () => {
  it('adds parts and sets the outline as edits', () => {
    const mod = readFileSync(new URL('../../kicad-format/test/fixtures/mods/C_0402_1005Metric.kicad_mod', import.meta.url), 'utf8');
    const t = applyOps(blankBoard('x', 40, 30), [
      { kind: 'set_outline', x0_mm: 100, y0_mm: 100, x1_mm: 160, y1_mm: 140 },
      { kind: 'add_part', ref: 'C1', footprint: 'Capacitor_SMD:C_0402_1005Metric', value: '1u', mod, pins: { '1': 'A', '2': 'GND' }, x_mm: 110, y_mm: 110, rot_deg: 0 },
    ]);
    const b = readBoard(t);
    expect(b.footprints.map((f) => f.ref)).toEqual(['C1']);
    expect(Math.max(...b.outline.flatMap((s) => [s.a[0], s.b[0]]))).toBe(160);
  });
  it('moves a part to the bottom and back, flipping it only when its side changes', () => {
    const u6 = readBoard(pcb).footprints.find((f) => f.ref === 'U6')!;
    const down = applyOps(pcb, [{ kind: 'move_part', ref: 'U6', x_mm: u6.x_mm + 1, y_mm: u6.y_mm, rot_deg: 90, side: 'bottom' }]);
    const b = readBoard(down).footprints.find((f) => f.ref === 'U6')!;
    expect([b.layer, b.x_mm, b.rot_deg]).toEqual(['B.Cu', u6.x_mm + 1, 90]);
    expect(b.pads.every((p) => p.layers.every((l) => !l.startsWith('F.')))).toBe(true);
    // Already on the bottom: only moved.
    const again = applyOps(down, [{ kind: 'move_part', ref: 'U6', x_mm: u6.x_mm + 1, y_mm: u6.y_mm, rot_deg: 90, side: 'bottom' }]);
    expect(again).toBe(down);
    const up = readBoard(applyOps(down, [{ kind: 'move_part', ref: 'U6', x_mm: u6.x_mm, y_mm: u6.y_mm, rot_deg: u6.rot_deg, side: 'top' }])).footprints.find((f) => f.ref === 'U6')!;
    expect(up.layer).toBe('F.Cu');
    const r3 = (v: number) => Math.round(v * 1000) / 1000;
    expect(up.pads.map((p) => [r3(p.x_mm), r3(p.y_mm)])).toEqual(u6.pads.map((p) => [r3(p.x_mm), r3(p.y_mm)]));
  });
});
