import type { Board, Pt, Selection } from '../types';

function inPoly([x, y]: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function segDist(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2)) : 0;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

const DEG = Math.PI / 180;
const area = (poly: Pt[]): number => Math.abs(poly.reduce((s, [x, y], i) => { const [x2, y2] = poly[(i + 1) % poly.length]!; return s + x * y2 - x2 * y; }, 0)) / 2;
const onLayer = (layers: string[], layer: string): boolean => layer === 'all' || layers.includes(layer) || layers.includes('*.Cu');

/** What is under a board point: a pad (as its part), then a track on the layer, then a part body. */
export function hitTest(board: Board, x: number, y: number, layer: string): Selection {
  for (const f of board.footprints) {
    for (const p of f.pads) {
      if (!onLayer(p.layers, layer)) continue;
      // Into the pad's own frame: undo KiCad's rotation (counter-clockwise on screen, y down).
      const c = Math.cos(p.rot_deg * DEG);
      const sn = Math.sin(p.rot_deg * DEG);
      const dx = x - p.x_mm;
      const dy = y - p.y_mm;
      if (Math.abs(dx * c - dy * sn) <= p.w_mm / 2 && Math.abs(dx * sn + dy * c) <= p.h_mm / 2) return { kind: 'part', ref: f.ref };
    }
  }
  let best: { uuid: string; d: number } | undefined;
  for (const t of board.tracks) {
    if (layer !== 'all' && t.layer !== layer) continue;
    const d = segDist(x, y, t.x1_mm, t.y1_mm, t.x2_mm, t.y2_mm);
    if (d <= t.width_mm / 2 + 0.1 && (!best || d < best.d)) best = { uuid: t.uuid, d };
  }
  if (best) return { kind: 'track', uuid: best.uuid };
  const parts = board.footprints.filter((f) => f.courtyard.length > 2 && inPoly([x, y], f.courtyard)).sort((a, b) => area(a.courtyard) - area(b.courtyard));
  return parts[0] ? { kind: 'part', ref: parts[0].ref } : null;
}
