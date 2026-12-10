import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readBoard } from '../src/board.js';
import { fixturePcb } from './fixture.js';

interface Truth {
  footprints: Record<string, { x_mm: number; y_mm: number; rot_deg: number; layer: string; pads: Record<string, [number, number, string]> }>;
  track_count: number;
  via_count: number;
  edges_bbox_mm: [number, number, number, number];
}
const truth: Truth = JSON.parse(readFileSync(new URL('./data/truth.json', import.meta.url), 'utf8'));
const board = readBoard(fixturePcb());

describe('readBoard', () => {
  it('lists the copper layers as signal layers', () => {
    const copper = board.layers.filter((l) => l.name.endsWith('.Cu'));
    expect(copper.map((l) => [l.name, l.kind])).toEqual([['F.Cu', 'signal'], ['B.Cu', 'signal']]);
  });

  it('reads every footprint, track and via KiCad sees', () => {
    expect(board.footprints).toHaveLength(Object.keys(truth.footprints).length);
    expect(board.tracks).toHaveLength(truth.track_count);
    expect(board.vias).toHaveLength(truth.via_count);
  });

  it('places every pad where KiCad does, for every rotation', () => {
    let checked = 0;
    for (const fp of board.footprints) {
      const t = truth.footprints[fp.ref]!;
      expect(fp.x_mm).toBeCloseTo(t.x_mm, 4);
      expect(fp.y_mm).toBeCloseTo(t.y_mm, 4);
      expect(((fp.rot_deg - t.rot_deg) % 360 + 360) % 360).toBeCloseTo(0, 4);
      expect(fp.layer).toBe(t.layer);
      const want = Object.entries(t.pads).sort((a, b) => Number(a[0].split('#')[1]) - Number(b[0].split('#')[1])).map((e) => e[1]);
      expect(fp.pads).toHaveLength(want.length);
      fp.pads.forEach((p, i) => {
        const [x, y, net] = want[i]!;
        expect(p.x_mm, `${fp.ref} pad ${p.number}`).toBeCloseTo(x, 3);
        expect(p.y_mm, `${fp.ref} pad ${p.number}`).toBeCloseTo(y, 3);
        expect(p.net).toBe(net);
        checked++;
      });
    }
    expect(checked).toBeGreaterThan(300);
  });

  it('puts U6 pads inside its courtyard', () => {
    const u6 = board.footprints.find((f) => f.ref === 'U6')!;
    const xs = u6.courtyard.map((p) => p[0]);
    const ys = u6.courtyard.map((p) => p[1]);
    expect(u6.pads.length).toBeGreaterThanOrEqual(2);
    for (const p of u6.pads) {
      expect(p.x_mm).toBeGreaterThan(Math.min(...xs));
      expect(p.x_mm).toBeLessThan(Math.max(...xs));
      expect(p.y_mm).toBeGreaterThan(Math.min(...ys));
      expect(p.y_mm).toBeLessThan(Math.max(...ys));
    }
  });

  it('names every track net among the board nets', () => {
    const nets = new Set(board.nets);
    expect(board.tracks.every((t) => nets.has(t.net))).toBe(true);
    expect(nets.has('/GND')).toBe(true);
  });

  it('reads the board outline', () => {
    const pts = board.outline.flatMap((s) => [s.a, s.b]);
    const [x0, y0, x1, y1] = truth.edges_bbox_mm;
    expect(Math.min(...pts.map((p) => p[0]))).toBeCloseTo(x0 + 0.05, 2);
    expect(Math.max(...pts.map((p) => p[1]))).toBeCloseTo(y1 - 0.05, 2);
    expect(Math.max(...pts.map((p) => p[0]))).toBeCloseTo(x1 - 0.05, 2);
    expect(Math.min(...pts.map((p) => p[1]))).toBeCloseTo(y0 + 0.05, 2);
  });

  it('reads zones with their net and outline', () => {
    expect(board.zones.length).toBeGreaterThan(0);
    expect(board.zones[0]!.net).toBe('/GND');
    expect(board.zones[0]!.outline).toHaveLength(4);
  });

  it('reads keep-out rule areas, named, on every layer they cover, including those inside footprints', () => {
    const board_ = board.zones.find((z) => z.name === 'antenna keepout (ESP32-H2-MINI-1)')!;
    expect(board_.layers).toEqual(['F.Cu', 'B.Cu']);
    expect(board_.keepout).toEqual({ tracks: false, vias: false, pads: true, copperpour: false, footprints: true });
    const module = board.zones.find((z) => z.name === 'Antenna')!;
    expect(module.ref).toBe('U1');
    expect(module.keepout!.pads).toBe(false);
    expect(Math.min(...module.outline.map((p) => p[0]))).toBeCloseTo(106.9, 3);
    expect(board.zones.find((z) => z.net === '/GND')!.keepout).toBeUndefined();
  });
});

describe('custom pads', () => {
  it('are as big as their primitives, not only their anchor (JP3, a rounded solder jumper)', () => {
    const b = readBoard(fixturePcb());
    const jp3 = b.footprints.find((f) => f.ref === 'JP3')!;
    const p1 = jp3.pads.find((p) => p.number === '1')!;
    expect(p1.shape).toBe('custom');
    expect(p1.w_mm).toBeCloseTo(1.0, 6);
    expect(p1.h_mm).toBeCloseTo(1.5, 6);
    expect(p1.x_mm).toBeCloseTo(191.75, 6);
    expect(p1.y_mm).toBeCloseTo(138.55, 6);
  });

  it('centre on their copper when the primitives sit to one side of the anchor', () => {
    const pcb = `(kicad_pcb (footprint "x" (layer "F.Cu") (at 10 10 90) (property "Reference" "X1" (at 0 0 0) (layer "F.SilkS"))
      (pad "1" smd custom (at 0 0 90) (size 0.4 0.4) (layers "F.Cu") (primitives (gr_rect (start 0 -0.2) (end 2 0.2) (width 0) (fill yes))))))`;
    const p = readBoard(pcb).footprints[0]!.pads[0]!;
    expect([p.w_mm, p.h_mm]).toEqual([2.2, 0.4].map((v) => expect.closeTo(v, 6)) as never);
    // 1 mm along the pad's own x, which the 90° pad turns to point up the board (-y).
    expect(p.x_mm).toBeCloseTo(9.9 + 0.1, 6);
    expect(p.y_mm).toBeCloseTo(10 - 0.9, 6);
  });
});

describe('rounded pads', () => {
  it('carry their corner ratio, so clearances are measured to the real corner', () => {
    const b = readBoard(fixturePcb());
    const p = b.footprints.find((f) => f.ref === 'C17')!.pads[0]!;
    expect(p.shape).toBe('roundrect');
    expect(p.rr_ratio).toBeGreaterThan(0);
  });
});

describe('footprint library ids', () => {
  it('are read, so jobs can tell a connector from a capacitor', () => {
    const b = readBoard(fixturePcb());
    expect(b.footprints.find((f) => f.ref === 'J1')!.lib).toMatch(/USB/);
  });
});

describe('footprint silkscreen', () => {
  // clean_silk keeps references off the parts' own printed outlines and marks, which KiCad's DRC checks too.
  it("gives each footprint's silkscreen strokes in board coordinates, on its side, with their width", () => {
    const b = readBoard(fixturePcb());
    const withSilk = b.footprints.filter((f) => f.silk?.length);
    expect(withSilk.length).toBeGreaterThan(b.footprints.length / 2);
    for (const f of withSilk) {
      const xs = f.courtyard.map((q) => q[0]);
      const ys = f.courtyard.map((q) => q[1]);
      for (const s of f.silk!) {
        expect(s.layer).toBe(f.layer === 'B.Cu' ? 'B.SilkS' : 'F.SilkS');
        expect(s.width_mm).toBeGreaterThan(0);
        for (const [x, y] of [s.a, s.b]) { // silk sits around the part, not at the board origin
          expect(x).toBeGreaterThan(Math.min(...xs) - 3); expect(x).toBeLessThan(Math.max(...xs) + 3);
          expect(y).toBeGreaterThan(Math.min(...ys) - 3); expect(y).toBeLessThan(Math.max(...ys) + 3);
        }
      }
    }
  });
});
