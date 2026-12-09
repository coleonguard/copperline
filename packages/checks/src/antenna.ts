/**
 * Antenna clearance: how far the board keeps things from the radio's antenna.
 *
 * The clear area is every keep-out rule area named "antenna" (the module's own and any the designer drew), cut to
 * the board. KiCad's DRC already refuses copper inside a keep-out; this check names it again, and adds what DRC
 * can't see: large parts close to the antenna (a battery holder, a sensor can), which detune it and cost range.
 * Whether a part is metal is not in the board file, so those are warnings for the bench, never a pass.
 * The overlay is the distance from the clear area, drawn out to the last ring.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readBoard, type Pt, type Zone } from '@copperline/kicad-format';
import { filesMatching } from './files.js';
import { CHECKS_CONFIG } from './python.js';
import type { CheckAdapter, CheckResult, EvidenceItem, Field } from './types.js';

interface Config { rings_mm?: number[]; near_mm?: number; large_mm2?: number; cell_mm?: number }

const pcbOf = (dir: string) => filesMatching(dir, (f) => f.endsWith('.kicad_pcb') && !f.includes('/'))[0];

function config(dir: string): Config {
  try { return ((JSON.parse(readFileSync(join(dir, CHECKS_CONFIG), 'utf8')) as Record<string, Config>).antenna) ?? {}; } catch { return {}; }
}

export function inside([x, y]: Pt, poly: Pt[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

function segDist([px, py]: Pt, [ax, ay]: Pt, [bx, by]: Pt): number {
  const [dx, dy] = [bx - ax, by - ay];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Distance from a point to a polygon: 0 inside. */
export function distToPoly(p: Pt, poly: Pt[]): number {
  if (inside(p, poly)) return 0;
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) d = Math.min(d, segDist(p, poly[i]!, poly[(i + 1) % poly.length]!));
  return d;
}

function segsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o = (p: Pt, q: Pt, r: Pt) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
}

/** Distance between two polygons: 0 when they overlap. */
function polyDist(a: Pt[], b: Pt[]): number {
  if (a.some((p) => inside(p, b)) || b.some((p) => inside(p, a))) return 0;
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) if (segsCross(a[i]!, a[(i + 1) % a.length]!, b[j]!, b[(j + 1) % b.length]!)) return 0;
  return Math.min(...a.map((p) => distToPoly(p, b)), ...b.map((p) => distToPoly(p, a)));
}

/** Sutherland–Hodgman: a polygon cut to an axis-aligned box. */
function clip(poly: Pt[], [x0, y0, x1, y1]: [number, number, number, number]): Pt[] {
  const edges: [(p: Pt) => boolean, (a: Pt, b: Pt) => Pt][] = [
    [(p) => p[0] >= x0, (a, b) => [x0, a[1] + ((b[1] - a[1]) * (x0 - a[0])) / (b[0] - a[0])]],
    [(p) => p[0] <= x1, (a, b) => [x1, a[1] + ((b[1] - a[1]) * (x1 - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= y0, (a, b) => [a[0] + ((b[0] - a[0]) * (y0 - a[1])) / (b[1] - a[1]), y0]],
    [(p) => p[1] <= y1, (a, b) => [a[0] + ((b[0] - a[0]) * (y1 - a[1])) / (b[1] - a[1]), y1]],
  ];
  let out = poly;
  for (const [keep, cut] of edges) {
    const src = out;
    out = [];
    for (let i = 0; i < src.length; i++) {
      const [a, b] = [src[(i + src.length - 1) % src.length]!, src[i]!];
      if (keep(b)) { if (!keep(a)) out.push(cut(a, b)); out.push(b); } else if (keep(a)) out.push(cut(a, b));
    }
  }
  return out;
}

const area = (poly: Pt[]) => Math.abs(poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
const onLayers = (zone: Zone, layers: string[]) => layers.some((l) => l === '*.Cu' || zone.layers.includes(l));
const r1 = (v: number) => Math.round(v * 10) / 10;

export const antenna: CheckAdapter = {
  id: 'antenna',
  title: 'Antenna',
  inputs: async (dir) => [CHECKS_CONFIG, pcbOf(dir)].filter((f): f is string => !!f),
  async run(dir): Promise<CheckResult> {
    const pcb = pcbOf(dir);
    if (!pcb) return { verdict: 'unknown', metrics: {}, items: [{ severity: 'warning', message: 'no .kicad_pcb in the project' }], assumptions: [] };
    const cfg = config(dir);
    const rings = cfg.rings_mm ?? [5, 10, 15];
    const near = cfg.near_mm ?? 10;
    const large = cfg.large_mm2 ?? 20;
    const cell = cfg.cell_mm ?? 0.5;
    const b = readBoard(readFileSync(join(dir, pcb), 'utf8'));
    const zones = b.zones.filter((z) => z.keepout && /antenna/i.test(z.name ?? '') && z.outline.length > 2);
    if (!zones.length) {
      return { verdict: 'unknown', metrics: {}, items: [{ severity: 'warning', message: 'No keep-out area named "antenna" on the board' }],
        assumptions: ['The clear area comes from keep-out rule areas whose name contains "antenna" (the module footprint\'s, or one drawn on the board)'] };
    }
    const xs = b.outline.flatMap((s) => [s.a[0], s.b[0]]);
    const ys = b.outline.flatMap((s) => [s.a[1], s.b[1]]);
    const box: [number, number, number, number] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    // Distances are from the antenna itself: the module's own keep-out when it has one, else every antenna area.
    const own = zones.filter((z) => z.ref);
    const areas = (own.length ? own : zones).map((z) => clip(z.outline, box)).filter((p) => p.length > 2 && area(p) > 0);
    const module = own[0]?.ref;
    const items: EvidenceItem[] = [];

    // Copper the keep-outs forbid (KiCad's DRC refuses these too).
    let copper = 0;
    const seen = new Set<string>();
    const once = (key: string) => (seen.has(key) ? false : (seen.add(key), true));
    for (const z of zones) {
      const k = z.keepout!;
      const what = `the antenna keep-out "${z.name}"`;
      if (!k.vias) for (const v of b.vias) {
        if (onLayers(z, v.layers) && distToPoly([v.x_mm, v.y_mm], z.outline) <= v.size_mm / 2 && once(`v${v.uuid}${v.x_mm},${v.y_mm}`)) {
          copper++; items.push({ severity: 'error', message: `Via on ${v.net || 'no net'} inside ${what}`, x_mm: v.x_mm, y_mm: v.y_mm });
        }
      }
      if (!k.tracks) for (const t of b.tracks) {
        const [a, c]: [Pt, Pt] = [[t.x1_mm, t.y1_mm], [t.x2_mm, t.y2_mm]];
        const hit = z.layers.includes(t.layer) && !seen.has(`t${t.uuid}`) && (inside(a, z.outline) || inside(c, z.outline)
          || z.outline.some((p, i) => segsCross(a, c, p, z.outline[(i + 1) % z.outline.length]!)));
        if (hit && once(`t${t.uuid}`)) { copper++; items.push({ severity: 'error', message: `Track on ${t.net || 'no net'} (${t.layer}) crosses ${what}`, x_mm: (a[0] + c[0]) / 2, y_mm: (a[1] + c[1]) / 2 }); }
      }
      for (const f of b.footprints) {
        if (f.ref === z.ref) continue;
        const pads = k.pads ? [] : f.pads.filter((p) => onLayers(z, p.layers) && inside([p.x_mm, p.y_mm], z.outline));
        if (pads.length && once(`p${f.ref}`)) { copper++; items.push({ severity: 'error', message: `${f.ref} has pads inside ${what}`, ref: f.ref, x_mm: f.x_mm, y_mm: f.y_mm }); }
        else if (!k.footprints && f.courtyard.length > 2 && z.layers.includes(f.layer) && polyDist(f.courtyard, z.outline) === 0 && once(`f${f.ref}`)) {
          items.push({ severity: 'error', message: `${f.ref} sits inside ${what}`, ref: f.ref, x_mm: f.x_mm, y_mm: f.y_mm });
        }
      }
    }

    // Large parts near the clear area: worth a look on the bench, whatever they are made of.
    const close = b.footprints
      .filter((f) => f.ref !== module && f.courtyard.length > 2 && area(f.courtyard) >= large)
      .map((f) => ({ f, d: Math.min(...areas.map((a) => polyDist(f.courtyard, a))) }))
      .filter((x) => x.d <= near)
      .sort((p, q) => p.d - q.d);
    for (const { f, d } of close) {
      items.push({ severity: 'warning', ref: f.ref, x_mm: f.x_mm, y_mm: f.y_mm,
        from_design: { value: f.value }, message: `${f.ref} is ${r1(d)} mm from the antenna's clear area (${r1(area(f.courtyard))} mm²): anything metal there (a screw, a can, a holder) detunes it` });
    }

    // The distance map, out to the last ring.
    const top = Math.max(...rings);
    const cols = Math.ceil((box[2] - box[0]) / cell);
    const rows = Math.ceil((box[3] - box[1]) / cell);
    const values: (number | null)[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const p: Pt = [box[0] + (c + 0.5) * cell, box[1] + (r + 0.5) * cell];
        const d = Math.min(...areas.map((a) => distToPoly(p, a)));
        values.push(d <= top ? r1(d) : null);
      }
    }
    const shapes = areas.map((a) => {
      const [ax, ay] = [a.map((p) => p[0]), a.map((p) => p[1])];
      return { kind: 'rect' as const, x_mm: Math.min(...ax), y_mm: Math.min(...ay), w_mm: Math.max(...ax) - Math.min(...ax), h_mm: Math.max(...ay) - Math.min(...ay), label: 'antenna keep-out' };
    });
    const field: Field = {
      kind: 'distance', unit: 'mm', x0_mm: box[0], y0_mm: box[1], cell_mm: cell, rows, cols,
      layers: [{ name: 'plane', values }], min: 0, max: top,
      levels: rings.map((v) => ({ value: v, label: `${v} mm` })), shapes: shapes.slice(0, 1),
      note: `Distance from the antenna's clear area${module ? ` (${module})` : ''}, cut to the board`,
    };
    const errors = items.filter((i) => i.severity === 'error').length;
    const nearest = close[0]?.d;
    return {
      verdict: errors ? 'fail' : close.length ? 'needs_bench' : 'pass',
      metrics: {
        nearest_large_mm: { value: nearest !== undefined ? r1(nearest) : near, unit: 'mm', better: 'higher' },
        copper_in_keepout: { value: copper, unit: '', better: 'lower', limit: 0 },
      },
      items,
      assumptions: [
        `Keep-outs checked for copper: ${zones.map((z) => `"${z.name}"${z.ref ? ` (in ${z.ref})` : ''}`).join(', ')}`,
        `Distances are from ${module ? `${module}'s own antenna keep-out` : 'those keep-outs'}, cut to the board outline's box`,
        `Large parts are courtyards of ${large} mm² or more within ${near} mm. Whether they are metal is not in the board file`,
        'Copper pours are not checked here: KiCad leaves keep-outs out of the fill, and DRC reports any that are not',
        'Range and detuning are measured on the bench; this only says what is close',
      ],
      table: {
        columns: ['Part', 'Value', 'Distance mm', 'Size mm²'],
        rows: close.map(({ f, d }) => [f.ref, f.value, r1(d), r1(area(f.courtyard))]),
        refs: close.map(({ f }) => [f.ref]),
      },
      field,
    };
  },
};
