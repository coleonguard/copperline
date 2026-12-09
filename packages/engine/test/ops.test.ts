import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readBoard } from '@copperline/kicad-format';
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
