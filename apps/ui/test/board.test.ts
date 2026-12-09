import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { moveFootprint, readBoard, addTrack, deleteTrack } from '@copperline/kicad-format';
import { describe, expect, it } from 'vitest';
import { diffBoards } from '../src/board/animate';
import { hitTest } from '../src/board/hit';
import { layerOrder, layerStyle, nextLayer } from '../src/board/layers';

const text = readFileSync(resolve(process.cwd(), '../../fixtures/TL-SN-002/TL-SN-002.kicad_pcb'), 'utf8');
const board = readBoard(text);
const u6 = board.footprints.find((f) => f.ref === 'U6')!;

describe('layers', () => {
  it('orders copper top to bottom', () => {
    expect(layerOrder(board).slice(0, 2)).toEqual(['F.Cu', 'B.Cu']);
  });
  it('dims every layer but the current one', () => {
    expect(layerStyle('B.Cu', 'F.Cu').alpha).toBe(0.15);
    expect(layerStyle('F.Cu', 'F.Cu').alpha).toBe(1);
    expect(layerStyle('B.Cu', 'all')).toEqual({ alpha: 1, tint: 0x56606c });
    expect(layerStyle('F.Cu', 'all').tint).toBe(0xc8b49c);
  });
  it('steps through all, then each layer, and wraps', () => {
    const order = layerOrder(board);
    expect(nextLayer(order, 'all', 1)).toBe('F.Cu');
    expect(nextLayer(order, 'F.Cu', 1)).toBe('B.Cu');
    expect(nextLayer(order, order[order.length - 1]!, 1)).toBe('all');
    expect(nextLayer(order, 'all', -1)).toBe(order[order.length - 1]);
  });
});

describe('hitTest', () => {
  // A lone 2 × 0.5 mm pad, so nothing else on the board answers the click.
  const padBoard = (rot_deg: number) => ({ ...board, tracks: [], footprints: [{ ...u6, ref: 'P1', courtyard: [], x_mm: 10, y_mm: 10, rot_deg,
    pads: [{ ...u6.pads[0]!, layers: ['F.Cu'], x_mm: 10, y_mm: 10, w_mm: 2, h_mm: 0.5, rot_deg }] }] });
  it('hits a pad only inside its own rectangle', () => {
    expect(hitTest(padBoard(0), 10.9, 10, 'all')).toEqual({ kind: 'part', ref: 'P1' });
    expect(hitTest(padBoard(0), 10, 10.8, 'all')).toBeNull();
  });
  it('turns the pad rectangle with the pad', () => {
    expect(hitTest(padBoard(90), 10, 10.9, 'all')).toEqual({ kind: 'part', ref: 'P1' });
    expect(hitTest(padBoard(90), 10.8, 10, 'all')).toBeNull();
    expect(hitTest(padBoard(45), 10.6, 9.4, 'all')).toEqual({ kind: 'part', ref: 'P1' });
    expect(hitTest(padBoard(45), 10.6, 10.6, 'all')).toBeNull();
  });

  it('finds U6 at its centre', () => {
    expect(hitTest(board, u6.x_mm, u6.y_mm, 'all')).toEqual({ kind: 'part', ref: 'U6' });
  });
  it('finds a track at its midpoint on its layer, and nothing far off the board', () => {
    const t = board.tracks.find((x) => Math.hypot(x.x2_mm - x.x1_mm, x.y2_mm - x.y1_mm) > 3 && !board.footprints.some((f) => {
      const xs = f.courtyard.map((p) => p[0]); const ys = f.courtyard.map((p) => p[1]);
      const mx = (x.x1_mm + x.x2_mm) / 2; const my = (x.y1_mm + x.y2_mm) / 2;
      return mx >= Math.min(...xs) && mx <= Math.max(...xs) && my >= Math.min(...ys) && my <= Math.max(...ys);
    }))!;
    expect(hitTest(board, (t.x1_mm + t.x2_mm) / 2, (t.y1_mm + t.y2_mm) / 2, t.layer)).toEqual({ kind: 'track', uuid: t.uuid });
    expect(hitTest(board, -50, -50, 'all')).toBeNull();
  });
});

describe('diffBoards', () => {
  it('reports a moved part with where it came from and went to', () => {
    const next = readBoard(moveFootprint(text, 'U6', u6.x_mm + 2, u6.y_mm - 1, u6.rot_deg));
    const d = diffBoards(board, next);
    expect(d.moved).toEqual([{ ref: 'U6', from: [u6.x_mm, u6.y_mm, u6.rot_deg], to: [u6.x_mm + 2, u6.y_mm - 1, u6.rot_deg] }]);
    expect(d.added).toEqual([]);
    expect(d.removed).toEqual([]);
  });
  it('reports added and removed tracks', () => {
    let t = deleteTrack(text, board.tracks[0]!.uuid);
    const added = addTrack(t, { x1_mm: 120, y1_mm: 120, x2_mm: 125, y2_mm: 120, width_mm: 0.2, layer: 'F.Cu', net: '/GND' });
    t = added.text;
    const d = diffBoards(board, readBoard(t));
    expect(d.removed.map((x) => x.uuid)).toEqual([board.tracks[0]!.uuid]);
    expect(d.added.map((x) => x.uuid)).toEqual([added.uuid]);
  });
});

describe('drawing a new route in', () => {
  it('follows the route end to end, whatever order the segments came in, and fits in two seconds', async () => {
    const { routeDelays } = await import('../src/board/animate');
    const seg = (uuid: string, x1: number, y1: number, x2: number, y2: number) => ({ uuid, x1_mm: x1, y1_mm: y1, x2_mm: x2, y2_mm: y2, width_mm: 0.2, layer: 'F.Cu', net: '/A' });
    const tracks = [seg('c', 2, 0, 3, 0), seg('a', 0, 0, 1, 0), seg('b', 2, 0, 1, 0), seg('z', 50, 50, 51, 50)];
    const d = routeDelays(tracks);
    const along = [d.get('a')!, d.get('b')!, d.get('c')!];
    const up = along.every((x, i) => i === 0 || x > along[i - 1]!);
    const down = along.every((x, i) => i === 0 || x < along[i - 1]!);
    expect(up || down).toBe(true);
    expect(Math.min(...along)).toBe(0);
    const many = routeDelays(Array.from({ length: 200 }, (_, i) => seg(`s${i}`, i, 0, i + 1, 0)));
    expect(Math.max(...many.values())).toBeLessThanOrEqual(2000);
  });
});
