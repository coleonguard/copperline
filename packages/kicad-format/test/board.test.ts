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
