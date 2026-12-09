/** Read-only board model from a .kicad_pcb file. Coordinates are absolute board millimetres (y down). */
import { arg, atomValue, child, children, head, parse, type SList } from './sexpr.js';

export type Pt = [number, number];
export interface Segment { a: Pt; b: Pt }
export interface Layer { id: number; name: string; kind: 'signal' | 'power' | 'mixed' | 'jumper' | 'user' }
export interface Pad {
  number: string; net: string; x_mm: number; y_mm: number; w_mm: number; h_mm: number;
  rot_deg: number; shape: string; layers: string[]; drill_mm?: number;
}
export interface Footprint {
  uuid: string; ref: string; value: string; layer: 'F.Cu' | 'B.Cu';
  x_mm: number; y_mm: number; rot_deg: number; locked: boolean; courtyard: Pt[]; pads: Pad[];
}
export interface Track { uuid: string; x1_mm: number; y1_mm: number; x2_mm: number; y2_mm: number; width_mm: number; layer: string; net: string }
export interface Via { uuid: string; x_mm: number; y_mm: number; size_mm: number; drill_mm: number; layers: string[]; net: string }
/** What a keep-out rule area allows (true) or forbids (false). */
export interface Keepout { tracks: boolean; vias: boolean; pads: boolean; copperpour: boolean; footprints: boolean }
export interface Zone {
  uuid: string; net: string; layer: string; outline: Pt[];
  /** Every copper layer the zone covers (`layer` is the first). */
  layers: string[];
  name?: string;
  /** Set for rule areas (keep-outs); absent for copper pours. */
  keepout?: Keepout;
  /** The footprint a zone belongs to, for zones defined inside one. Its outline is in board coordinates. */
  ref?: string;
}
export interface Board {
  layers: Layer[]; outline: Segment[]; footprints: Footprint[]; tracks: Track[];
  vias: Via[]; zones: Zone[]; nets: string[];
}

const num = (s: string | undefined, fallback = 0): number => (s === undefined ? fallback : Number(s));
const at = (l: SList, name: string): number[] => {
  const c = child(l, name);
  return c ? c.items.slice(1).map((x) => Number(atomValue(x))) : [];
};
const strings = (l: SList | undefined): string[] => (l ? l.items.slice(1).map(atomValue) : []);
const deg = Math.PI / 180;

/** KiCad rotates counter-clockwise on screen with y pointing down. */
export function rotate([x, y]: Pt, rot_deg: number): Pt {
  const c = Math.cos(rot_deg * deg);
  const s = Math.sin(rot_deg * deg);
  const r = (v: number): number => Math.round(v * 1e9) / 1e9;
  return [r(x * c + y * s), r(-x * s + y * c)];
}

function arcPoints(a: Pt, m: Pt, b: Pt, n = 8): Pt[] {
  // Circle through three points, sampled from a to b through m.
  const d = 2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1]));
  if (Math.abs(d) < 1e-12) return [a, b];
  const sq = (p: Pt): number => p[0] * p[0] + p[1] * p[1];
  const cx = (sq(a) * (m[1] - b[1]) + sq(m) * (b[1] - a[1]) + sq(b) * (a[1] - m[1])) / d;
  const cy = (sq(a) * (b[0] - m[0]) + sq(m) * (a[0] - b[0]) + sq(b) * (m[0] - a[0])) / d;
  const r = Math.hypot(a[0] - cx, a[1] - cy);
  const ang = (p: Pt): number => Math.atan2(p[1] - cy, p[0] - cx);
  const a0 = ang(a);
  let a1 = ang(b);
  const am = ang(m);
  const between = (x: number, lo: number, hi: number): boolean => {
    const norm = (v: number): number => ((v - lo) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
    return norm(x) <= norm(hi);
  };
  if (!between(am, a0, a1)) a1 -= 2 * Math.PI; // go the other way round
  else if (a1 < a0) a1 += 2 * Math.PI;
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = a0 + ((a1 - a0) * i) / n;
    return [cx + r * Math.cos(t), cy + r * Math.sin(t)] as Pt;
  });
}

function shapePoints(g: SList): Pt[] {
  const kind = head(g)!.replace(/^(gr|fp)_/, '');
  const p = (name: string): Pt => at(g, name) as Pt;
  switch (kind) {
    case 'line': return [p('start'), p('end')];
    case 'rect': {
      const [x0, y0] = p('start');
      const [x1, y1] = p('end');
      return [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
    }
    case 'arc': return arcPoints(p('start'), p('mid'), p('end'));
    case 'circle': {
      const [cx, cy] = p('center');
      const [ex, ey] = p('end');
      const r = Math.hypot(ex - cx, ey - cy);
      return Array.from({ length: 17 }, (_, i) => [cx + r * Math.cos((i * Math.PI) / 8), cy + r * Math.sin((i * Math.PI) / 8)] as Pt);
    }
    case 'poly': return (child(g, 'pts')?.items.slice(1) ?? []).map((xy) => (xy as SList).items.slice(1).map((v) => Number(atomValue(v))) as Pt);
    default: return [];
  }
}

const toSegments = (pts: Pt[]): Segment[] => pts.slice(1).map((b, i) => ({ a: pts[i]!, b }));

function readFootprint(fp: SList): Footprint {
  const [fx = 0, fy = 0, frot = 0] = at(fp, 'at');
  const props = Object.fromEntries(children(fp, 'property').map((p) => [atomValue(p.items[1]!), atomValue(p.items[2]!)]));
  const place = (local: Pt): Pt => {
    const [rx, ry] = rotate(local, frot);
    return [fx + rx, fy + ry];
  };
  const pads: Pad[] = children(fp, 'pad').map((p) => {
    const [px = 0, py = 0, prot = 0] = at(p, 'at');
    const [w = 0, h = 0] = at(p, 'size');
    const [x_mm, y_mm] = place([px, py]);
    const drill = child(p, 'drill');
    const drillNums = drill ? drill.items.slice(1).filter((x) => x.kind === 'atom' && !Number.isNaN(Number(atomValue(x)))) : [];
    return {
      number: atomValue(p.items[1]!), net: arg(p, 'net') ?? '', x_mm, y_mm, w_mm: w, h_mm: h, rot_deg: prot,
      shape: atomValue(p.items[3]!), layers: strings(child(p, 'layers')),
      ...(drillNums[0] ? { drill_mm: Number(atomValue(drillNums[0])) } : {}),
    };
  });
  const crt = fp.items.filter((x): x is SList => x.kind === 'list' && /^fp_/.test(head(x) ?? '') && /CrtYd$/.test(arg(x, 'layer') ?? ''));
  const local = crt.flatMap(shapePoints);
  let courtyard: Pt[];
  if (local.length) {
    const xs = local.map((q) => q[0]);
    const ys = local.map((q) => q[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    courtyard = ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as Pt[]).map(place);
  } else {
    const xs = pads.flatMap((p) => [p.x_mm - p.w_mm / 2, p.x_mm + p.w_mm / 2]);
    const ys = pads.flatMap((p) => [p.y_mm - p.h_mm / 2, p.y_mm + p.h_mm / 2]);
    const m = 0.25;
    courtyard = xs.length ? [[Math.min(...xs) - m, Math.min(...ys) - m], [Math.max(...xs) + m, Math.min(...ys) - m], [Math.max(...xs) + m, Math.max(...ys) + m], [Math.min(...xs) - m, Math.max(...ys) + m]] : [[fx, fy]];
  }
  const lockedAttr = child(fp, 'locked');
  const locked = fp.items.some((x) => x.kind === 'atom' && x.text === 'locked') || (lockedAttr ? arg(fp, 'locked') !== 'no' : false);
  return {
    uuid: arg(fp, 'uuid') ?? '', ref: props['Reference'] ?? '', value: props['Value'] ?? '',
    layer: (arg(fp, 'layer') as 'F.Cu' | 'B.Cu') ?? 'F.Cu', x_mm: fx, y_mm: fy, rot_deg: frot, locked, courtyard, pads,
  };
}

export function readBoard(text: string): Board {
  const root = parse(text);
  const layersNode = child(root, 'layers');
  const layers: Layer[] = (layersNode?.items.slice(1) ?? []).filter((x): x is SList => x.kind === 'list').map((l) => ({
    id: Number(atomValue(l.items[0]!)), name: atomValue(l.items[1]!), kind: atomValue(l.items[2]!) as Layer['kind'],
  }));
  const outline = root.items
    .filter((x): x is SList => x.kind === 'list' && /^gr_/.test(head(x) ?? '') && arg(x, 'layer') === 'Edge.Cuts')
    .flatMap((g) => toSegments(shapePoints(g)));
  const footprints = children(root, 'footprint').map(readFootprint);
  const tracks: Track[] = children(root, 'segment').map((s) => {
    const [x1_mm = 0, y1_mm = 0] = at(s, 'start');
    const [x2_mm = 0, y2_mm = 0] = at(s, 'end');
    return { uuid: arg(s, 'uuid') ?? '', x1_mm, y1_mm, x2_mm, y2_mm, width_mm: num(arg(s, 'width')), layer: arg(s, 'layer') ?? '', net: arg(s, 'net') ?? '' };
  });
  const vias: Via[] = children(root, 'via').map((v) => {
    const [x_mm = 0, y_mm = 0] = at(v, 'at');
    return { uuid: arg(v, 'uuid') ?? '', x_mm, y_mm, size_mm: num(arg(v, 'size')), drill_mm: num(arg(v, 'drill')), layers: strings(child(v, 'layers')), net: arg(v, 'net') ?? '' };
  });
  const readZone = (z: SList, ref?: string): Zone => {
    const pts = child(child(z, 'polygon') ?? z, 'pts');
    const outline = (pts?.items.slice(1) ?? []).filter((xy): xy is SList => xy.kind === 'list' && head(xy) === 'xy')
      .map((xy) => xy.items.slice(1).map((v) => Number(atomValue(v))) as Pt);
    const layers = arg(z, 'layer') ? [arg(z, 'layer')!] : strings(child(z, 'layers'));
    const ko = child(z, 'keepout');
    const allowed = (k: string) => arg(ko!, k) !== 'not_allowed';
    const name = arg(z, 'name');
    return {
      uuid: arg(z, 'uuid') ?? '', net: arg(z, 'net') ?? '', layer: layers[0] ?? '', outline, layers,
      ...(name ? { name } : {}), ...(ref ? { ref } : {}),
      ...(ko ? { keepout: { tracks: allowed('tracks'), vias: allowed('vias'), pads: allowed('pads'), copperpour: allowed('copperpour'), footprints: allowed('footprints') } } : {}),
    };
  };
  const zones: Zone[] = [
    ...children(root, 'zone').map((z) => readZone(z)),
    ...children(root, 'footprint').flatMap((fp, i) => children(fp, 'zone').map((z) => readZone(z, footprints[i]!.ref))),
  ];
  const nets = new Set<string>();
  for (const n of [...footprints.flatMap((f) => f.pads.map((p) => p.net)), ...tracks.map((t) => t.net), ...vias.map((v) => v.net), ...zones.map((z) => z.net)]) if (n) nets.add(n);
  return { layers, outline, footprints, tracks, vias, zones, nets: [...nets].sort() };
}
