import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readBoard } from '../src/board.js';
import { flipFootprint } from '../src/edit.js';

// The same board before and after KiCad 10's own Flip (pcbnew, left/right) of U1 (SMD, turned 30°) and J2 (through-hole, 180°).
const data = (f: string) => readFileSync(new URL(`./data/${f}`, import.meta.url), 'utf8');
const before = data('flip-before.kicad_pcb');
const kicad = readBoard(data('flip-kicad.kicad_pcb'));
const r3 = (v: number) => Math.round(v * 1000) / 1000;

describe('flipping a part to the other side', () => {
  for (const ref of ['U1', 'J2']) {
    it(`puts ${ref} where KiCad's own flip puts it`, () => {
      const mine = readBoard(flipFootprint(flipFootprint(before, 'U1'), 'J2')).footprints.find((f) => f.ref === ref)!;
      const theirs = kicad.footprints.find((f) => f.ref === ref)!;
      expect(mine.layer).toBe('B.Cu');
      expect(r3(((mine.rot_deg % 360) + 360) % 360)).toBe(r3(((theirs.rot_deg % 360) + 360) % 360));
      const pads = (f: typeof mine) => f.pads.map((p) => [p.number, r3(p.x_mm), r3(p.y_mm), p.layers.join(' ')]).sort();
      expect(pads(mine)).toEqual(pads(theirs));
      const box = (f: typeof mine) => [Math.min(...f.courtyard.map((q) => q[0])), Math.min(...f.courtyard.map((q) => q[1])),
        Math.max(...f.courtyard.map((q) => q[0])), Math.max(...f.courtyard.map((q) => q[1]))].map(r3);
      expect(box(mine)).toEqual(box(theirs));
      expect(mine.ref_text?.layer).toBe(theirs.ref_text?.layer);
      expect([r3(mine.ref_text!.x_mm), r3(mine.ref_text!.y_mm)]).toEqual([r3(theirs.ref_text!.x_mm), r3(theirs.ref_text!.y_mm)]);
    });
  }

  it('mirrors its text so it reads from the back, and flipping twice gives the part back as it was', () => {
    const once = flipFootprint(before, 'U1');
    expect(once).toMatch(/\(justify mirror\)/);
    expect(flipFootprint(once, 'U1')).toBe(before);
  });
});
