/** Read-only board model from a .kicad_pcb file. Coordinates are absolute board millimetres (y down). */
import { arg, atomValue, child, children, head, parse, type SList } from './sexpr.js';

export type Pt = [number, number];
export interface Segment { a: Pt; b: Pt }
export interface Layer { id: number; name: string; kind: 'signal' | 'power' | 'mixed' | 'jumper' | 'user' }
export interface Pad {
  number: string; net: string; x_mm: number; y_mm: number; w_mm: number; h_mm: number;
  rot_deg: number; shape: string; layers: string[]; drill_mm?: number;
  /** A rounded rectangle's corner radius as a fraction of its shorter side. */
  rr_ratio?: number;
}
export interface Footprint {
  uuid: string; ref: string; value: string; layer: 'F.Cu' | 'B.Cu';
  x_mm: number; y_mm: number; rot_deg: number; locked: boolean; courtyard: Pt[]; pads: Pad[];
  /** The library footprint it came from, "Library:Name". */
  lib?: string;
  /** Where the reference is printed, in board coordinates. */
  ref_text?: RefText;
  /** The footprint's printed strokes (outline, polarity marks), in board coordinates. Text is not included. */
  silk?: SilkStroke[];
  /** KiCad's footprint attributes (smd, through_hole, exclude_from_bom, dnp, ...), when any are set. */
  attrs?: string[];
}
export interface SilkStroke { a: Pt; b: Pt; width_mm: number; layer: string }
export interface RefText { x_mm: number; y_mm: number; rot_deg: number; layer: string; size_mm: number; hidden: boolean }
/** A rectangle drawn by a layout job, in a KiCad group named by its tag. */
export interface Mark { tag: string; layer: string; x0_mm: number; y0_mm: number; x1_mm: number; y1_mm: number; label?: string }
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
  vias: Via[]; zones: Zone[]; nets: string[]; marks: Mark[];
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

/** The box around a custom pad's primitives, in the pad's own frame, grown from the anchor's box. */
function primitiveBox(prims: SList, box: [number, number, number, number]): [number, number, number, number] {
  let [x0, y0, x1, y1] = box;
  const add = (x: number, y: number, r = 0) => { x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r); x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r); };
  for (const g of prims.items) {
    if (g.kind !== 'list') continue;
    const half = Number(arg(g, 'width') ?? 0) / 2;
    const pt = (name: string): Pt => at(g, name) as Pt;
    switch (head(g)) {
      case 'gr_circle': {
        const [cx = 0, cy = 0] = pt('center');
        const [ex = 0, ey = 0] = pt('end');
        add(cx, cy, Math.hypot(ex - cx, ey - cy) + half);
        break;
      }
      case 'gr_poly':
        for (const q of children(child(g, 'pts') ?? g, 'xy')) add(Number(atomValue(q.items[1]!)), Number(atomValue(q.items[2]!)), half);
        break;
      case 'gr_rect': case 'gr_line': case 'gr_arc':
        for (const n of ['start', 'mid', 'end']) if (child(g, n)) add(...pt(n), half);
        break;
    }
  }
  return [x0, y0, x1, y1];
}

function readFootprint(fp: SList): Footprint {
  const [fx = 0, fy = 0, frot = 0] = at(fp, 'at');
  const props = Object.fromEntries(children(fp, 'property').map((p) => [atomValue(p.items[1]!), atomValue(p.items[2]!)]));
  const place = (local: Pt): Pt => {
    const [rx, ry] = rotate(local, frot);
    return [fx + rx, fy + ry];
  };
  const pads: Pad[] = children(fp, 'pad').map((p) => {
    const [px = 0, py = 0, prot = 0] = at(p, 'at');
    let [w = 0, h = 0] = at(p, 'size');
    let [x_mm, y_mm] = place([px, py]);
    const prims = child(p, 'primitives');
    if (prims) {
      // A custom pad's copper is its anchor plus its primitives: size and centre come from all of them.
      const [x0, y0, x1, y1] = primitiveBox(prims, [-w / 2, -h / 2, w / 2, h / 2]);
      const [ox, oy] = rotate([(x0 + x1) / 2, (y0 + y1) / 2], prot);
      [w, h, x_mm, y_mm] = [x1 - x0, y1 - y0, x_mm + ox, y_mm + oy];
    }
    const drill = child(p, 'drill');
    const drillNums = drill ? drill.items.slice(1).filter((x) => x.kind === 'atom' && !Number.isNaN(Number(atomValue(x)))) : [];
    return {
      number: atomValue(p.items[1]!), net: arg(p, 'net') ?? '', x_mm, y_mm, w_mm: w, h_mm: h, rot_deg: prot,
      shape: atomValue(p.items[3]!), layers: strings(child(p, 'layers')),
      ...(drillNums[0] ? { drill_mm: Number(atomValue(drillNums[0])) } : {}),
      ...(arg(p, 'roundrect_rratio') ? { rr_ratio: Number(arg(p, 'roundrect_rratio')) } : {}),
    };
  });
  const refNode = children(fp, 'property').find((p) => atomValue(p.items[1]!) === 'Reference');
  let ref_text: RefText | undefined;
  if (refNode) {
    const [lx = 0, ly = 0, lrot = 0] = at(refNode, 'at');
    const [x_mm, y_mm] = place([lx, ly]);
    const size = child(child(child(refNode, 'effects') ?? refNode, 'font') ?? refNode, 'size');
    const hidden = arg(refNode, 'hide') === 'yes' || arg(child(refNode, 'effects') ?? refNode, 'hide') === 'yes';
    ref_text = { x_mm, y_mm, rot_deg: lrot, layer: arg(refNode, 'layer') ?? '', size_mm: size ? Number(atomValue(size.items[1]!)) : 1, hidden };
  }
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
  const silk: SilkStroke[] = fp.items.filter((x): x is SList => x.kind === 'list' && /^fp_(line|rect|arc|circle|poly)$/.test(head(x) ?? '') && /SilkS$/.test(arg(x, 'layer') ?? ''))
    .flatMap((g) => {
      const width_mm = num(arg(child(g, 'stroke') ?? g, 'width') ?? arg(g, 'width')) || 0.12;
      const layer = arg(g, 'layer')!;
      return toSegments(shapePoints(g).map(place)).map((sg) => ({ ...sg, width_mm, layer }));
    });
  const lockedAttr = child(fp, 'locked');
  const locked = fp.items.some((x) => x.kind === 'atom' && x.text === 'locked') || (lockedAttr ? arg(fp, 'locked') !== 'no' : false);
  return {
    uuid: arg(fp, 'uuid') ?? '', ref: props['Reference'] ?? '', value: props['Value'] ?? '',
    ...(fp.items[1]?.kind === 'atom' && atomValue(fp.items[1]) ? { lib: atomValue(fp.items[1]) } : {}),
    ...(child(fp, 'attr') ? { attrs: child(fp, 'attr')!.items.slice(1).map((i) => atomValue(i)) } : {}),
    layer: (arg(fp, 'layer') as 'F.Cu' | 'B.Cu') ?? 'F.Cu', x_mm: fx, y_mm: fy, rot_deg: frot, locked, courtyard, pads, ...(ref_text ? { ref_text } : {}),
    ...(silk.length ? { silk } : {}),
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
  return { layers, outline, footprints, tracks, vias, zones, nets: [...nets].sort(), marks: readMarks(root) };
}

/** Rectangles in named groups, each labelled by a text drawn inside it. */
function readMarks(root: SList): Mark[] {
  const byUuid = new Map(root.items.filter((x): x is SList => x.kind === 'list' && /^gr_/.test(head(x) ?? '')).map((g) => [arg(g, 'uuid') ?? '', g]));
  return children(root, 'group').flatMap((grp) => {
    const tag = atomValue(grp.items[1]!);
    const members = strings(child(grp, 'members')).map((u) => byUuid.get(u)).filter((g): g is SList => !!g);
    const texts = members.filter((g) => head(g) === 'gr_text').map((g) => ({ text: atomValue(g.items[1]!), at: at(g, 'at') }));
    return members.filter((g) => head(g) === 'gr_rect').map((g) => {
      const [ax = 0, ay = 0] = at(g, 'start');
      const [bx = 0, by = 0] = at(g, 'end');
      const [x0_mm, x1_mm, y0_mm, y1_mm] = [Math.min(ax, bx), Math.max(ax, bx), Math.min(ay, by), Math.max(ay, by)];
      const label = texts.find((t) => t.at[0]! >= x0_mm && t.at[0]! <= x1_mm && t.at[1]! >= y0_mm && t.at[1]! <= y1_mm)?.text;
      return { tag, layer: arg(g, 'layer') ?? '', x0_mm, y0_mm, x1_mm, y1_mm, ...(label !== undefined ? { label } : {}) };
    });
  });
}
