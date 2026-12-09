import type { Field } from '../types';

/**
 * Marching squares over a field's cell centres: the segments, in board millimetres, where one layer crosses
 * `level`. A square with any cell missing a reading draws nothing, so no line is invented across a gap.
 */
export function contour(f: Field, layer: Field['layers'][number]['name'], level: number): [number, number, number, number][] {
  const vals = f.layers.find((l) => l.name === layer)?.values;
  if (!vals) return [];
  const out: [number, number, number, number][] = [];
  const at = (r: number, c: number) => vals[r * f.cols + c];
  const X = (c: number) => f.x0_mm + (c + 0.5) * f.cell_mm;
  const Y = (r: number) => f.y0_mm + (r + 0.5) * f.cell_mm;
  for (let r = 0; r + 1 < f.rows; r++) {
    for (let c = 0; c + 1 < f.cols; c++) {
      const q = [at(r, c), at(r, c + 1), at(r + 1, c + 1), at(r + 1, c)];
      if (q.some((v) => v === null || v === undefined)) continue;
      const [a, b, d, e] = q as number[];
      // Corners clockwise from top-left; edges 0 top, 1 right, 2 bottom, 3 left.
      const corners: [number, number, number][] = [[X(c), Y(r), a!], [X(c + 1), Y(r), b!], [X(c + 1), Y(r + 1), d!], [X(c), Y(r + 1), e!]];
      const hits: [number, number][] = [];
      for (let k = 0; k < 4; k++) {
        const [x1, y1, v1] = corners[k]!;
        const [x2, y2, v2] = corners[(k + 1) % 4]!;
        if ((v1 < level) !== (v2 < level)) {
          const t = (level - v1) / (v2 - v1);
          hits.push([x1 + (x2 - x1) * t, y1 + (y2 - y1) * t]);
        }
      }
      if (hits.length === 2) out.push([hits[0]![0], hits[0]![1], hits[1]![0], hits[1]![1]]);
      else if (hits.length === 4) { // a saddle: pair the crossings by the centre value
        const mid = (a! + b! + d! + e!) / 4;
        const [h0, h1, h2, h3] = hits as [[number, number], [number, number], [number, number], [number, number]];
        if ((mid < level) === (a! < level)) { out.push([...h0, ...h3], [...h1, ...h2]); } else { out.push([...h0, ...h1], [...h2, ...h3]); }
      }
    }
  }
  return out;
}

/**
 * 0..1 shade of a reading on a map. Temperature is linear between the map's extremes; a magnet's field falls
 * off with a high power of distance, so it is shaded on a log scale from 0.5 mT to the top contour level.
 */
export function fieldShade(f: Field, v: number): number {
  if (f.kind === 'magnetic') {
    const top = Math.max(1, ...f.levels.map((l) => l.value));
    return Math.min(1, Math.max(0, Math.log(v / 0.5) / Math.log(top / 0.5)));
  }
  const t = f.max > f.min ? Math.min(1, Math.max(0, (v - f.min) / (f.max - f.min))) : 0;
  // Distance from the antenna: what matters is close, so close is bright.
  return f.kind === 'distance' ? 1 - t : t;
}


const SLATE = [128, 152, 172];
const NEUTRAL = [236, 236, 236];
const WARM = [222, 118, 104];

/**
 * RGBA for one map value, as drawn on the board and in the legend. Strength is the alpha (as before); heat adds a
 * quiet hue on top: slate where it's cool, neutral in the middle, a muted warm red at the hottest spots. Going
 * through neutral keeps the blend from ever passing through purple. Magnetic maps stay white.
 */
export function fieldColor(f: Field, v: number): [number, number, number, number] {
  const t = fieldShade(f, v);
  const a = 0.04 + 0.7 * t ** 1.4;
  if (f.kind !== 'temperature') return [NEUTRAL[0]!, NEUTRAL[1]!, NEUTRAL[2]!, a];
  const [from, to, u] = t < 0.5 ? [SLATE, NEUTRAL, t / 0.5] : [NEUTRAL, WARM, (t - 0.5) / 0.5];
  const mix = (k: number) => Math.round(from[k]! + (to[k]! - from[k]!) * u);
  return [mix(0), mix(1), mix(2), a];
}
