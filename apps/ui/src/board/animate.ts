import type { Board, Track } from '../types';

export type Pose = [number, number, number]; // x_mm, y_mm, rot_deg
export interface BoardDiff { moved: { ref: string; from: Pose; to: Pose }[]; added: Track[]; removed: Track[] }

export function diffBoards(prev: Board, next: Board): BoardDiff {
  const before = new Map(prev.footprints.map((f) => [f.ref, f]));
  const moved = next.footprints.flatMap((f) => {
    const p = before.get(f.ref);
    return p && (p.x_mm !== f.x_mm || p.y_mm !== f.y_mm || p.rot_deg !== f.rot_deg)
      ? [{ ref: f.ref, from: [p.x_mm, p.y_mm, p.rot_deg] as Pose, to: [f.x_mm, f.y_mm, f.rot_deg] as Pose }] : [];
  });
  const prevIds = new Set(prev.tracks.map((t) => t.uuid));
  const nextIds = new Set(next.tracks.map((t) => t.uuid));
  return { moved, added: next.tracks.filter((t) => !prevIds.has(t.uuid)), removed: prev.tracks.filter((t) => !nextIds.has(t.uuid)) };
}

/** CSS-style cubic-bezier easing. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const a = (p1: number, p2: number) => 1 - 3 * p2 + 3 * p1;
  const b = (p1: number, p2: number) => 3 * p2 - 6 * p1;
  const c = (p1: number) => 3 * p1;
  const at = (t: number, p1: number, p2: number) => ((a(p1, p2) * t + b(p1, p2)) * t + c(p1)) * t;
  const slope = (t: number, p1: number, p2: number) => 3 * a(p1, p2) * t * t + 2 * b(p1, p2) * t + c(p1);
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const s = slope(t, x1, x2);
      if (Math.abs(s) < 1e-6) break;
      t -= (at(t, x1, x2) - x) / s;
    }
    return at(Math.max(0, Math.min(1, t)), y1, y2);
  };
}

export const GLIDE = cubicBezier(0.6, 0, 0.2, 1);
export const SETTLE = cubicBezier(0.2, 0.8, 0.2, 1);

/**
 * When each new track starts drawing (ms), so a route traces out end to end instead of appearing at once.
 * Segments are chained by shared endpoints, starting from a loose end; the whole drawing fits in about two seconds.
 */
export function routeDelays(tracks: Track[]): Map<string, number> {
  const key = (x: number, y: number) => `${Math.round(x * 100)},${Math.round(y * 100)}`;
  const at = new Map<string, Track[]>();
  for (const t of tracks) for (const k of [key(t.x1_mm, t.y1_mm), key(t.x2_mm, t.y2_mm)]) at.set(k, [...(at.get(k) ?? []), t]);
  const loose = (t: Track) => (at.get(key(t.x1_mm, t.y1_mm))!.length === 1 ? key(t.x1_mm, t.y1_mm) : at.get(key(t.x2_mm, t.y2_mm))!.length === 1 ? key(t.x2_mm, t.y2_mm) : null);
  const used = new Set<string>();
  const order: Track[] = [];
  const starts = [...tracks.filter((t) => loose(t) !== null), ...tracks];
  for (const first of starts) {
    if (used.has(first.uuid)) continue;
    let end = loose(first) ?? key(first.x1_mm, first.y1_mm);
    let cur: Track | undefined = first;
    while (cur) {
      used.add(cur.uuid);
      order.push(cur);
      end = key(cur.x1_mm, cur.y1_mm) === end ? key(cur.x2_mm, cur.y2_mm) : key(cur.x1_mm, cur.y1_mm);
      cur = at.get(end)?.find((t) => !used.has(t.uuid));
    }
  }
  const step = Math.min(110, 1900 / Math.max(1, order.length));
  return new Map(order.map((t, i) => [t.uuid, Math.round(i * step)]));
}
