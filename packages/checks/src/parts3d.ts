/**
 * 3D models for parts KiCad's library doesn't have, from EasyEDA (LCSC's part library) by LCSC number.
 *
 * Every part JLCPCB assembles has an LCSC number, and EasyEDA publishes a 3D model for most of them next to its own
 * footprint. The model sits in EasyEDA's footprint frame, which need not match the board's footprint (different
 * origin, different rotation). So the model is placed by matching EasyEDA's pads to the board's pads by pad number
 * (a least-squares rotation and offset), and the fit error is kept: a bad fit means a different footprint, and the
 * part stays a grey box with the reason shown.
 *
 * Fetching is explicit (`copperline models fetch`): nothing here goes online on its own. Models are cached per LCSC
 * number, shared by every project.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readBoard, type Footprint } from '@copperline/kicad-format';
import { homedir } from 'node:os';
import { filesMatching } from './files.js';
import { board3d } from './model3d.js';

/** One EasyEDA canvas unit is 10 mil. */
const CANVAS_MM = 0.254;
/** Board thickness the 3D view uses (kicad-cli's default stackup). */
const THICK_MM = 1.6;
/** A fit worse than this means EasyEDA's footprint isn't the board's. */
export const MAX_FIT_MM = 0.25;
const LCSC = /^C\d{1,10}$/;

const COMPONENT_URL = (lcsc: string) => `https://easyeda.com/api/products/${lcsc}/components`;
const OBJ_URL = (uuid: string) => `https://modules.easyeda.com/3dmodel/${uuid}`;

export interface ModelPad { number: string; x: number; y: number }

export interface EasyEdaPart {
  uuid: string;
  title: string;
  /** Pads in millimetres from the canvas origin, y up (the model's frame). */
  pads: ModelPad[];
  /** Where the model's XY centre sits in that frame, and its base height (mm). */
  centre: { x: number; y: number; z: number };
  /** EasyEDA's c_rotation (degrees about x, y, z), applied to the OBJ before it is centred. */
  rotation_deg: [number, number, number];
}

type Json = Record<string, unknown>;
const num = (v: unknown, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

/** Read the 3D model reference and pads from EasyEDA's component JSON. */
export function parseEasyEda(json: unknown): EasyEdaPart {
  const data = (((json as Json)?.result as Json)?.packageDetail as Json)?.dataStr as Json | undefined;
  const shapes = (data?.shape as string[] | undefined) ?? [];
  const head = (data?.head as Json | undefined) ?? {};
  const ox = num(head.x);
  const oy = num(head.y);
  const at = (x: number, y: number) => ({ x: (x - ox) * CANVAS_MM, y: -(y - oy) * CANVAS_MM });
  const pads: ModelPad[] = [];
  let node: Json | undefined;
  for (const s of shapes) {
    const f = s.split('~');
    if (f[0] === 'PAD') pads.push({ number: f[8] ?? '', ...at(num(f[2]), num(f[3])) });
    else if (f[0] === 'SVGNODE') {
      try { node = JSON.parse(s.slice('SVGNODE~'.length)) as Json; } catch { /* not a model node */ }
    }
  }
  const attrs = node?.attrs as Json | undefined;
  if (!attrs?.uuid) throw new Error('EasyEDA has no 3D model for this part');
  const [cx = 0, cy = 0] = String(attrs.c_origin ?? '0,0').split(',').map((v) => num(v));
  let centre = at(cx, cy);
  // The model's 2D outline is more trustworthy than c_origin when they disagree.
  const pts = ((node!.childNodes as Json[] | undefined) ?? []).flatMap((c) => String((c.attrs as Json | undefined)?.points ?? '').trim().split(/[\s,]+/).filter(Boolean).map(Number));
  if (pts.length >= 4) {
    const xs = pts.filter((_, i) => i % 2 === 0);
    const ys = pts.filter((_, i) => i % 2 === 1);
    const o = at((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2);
    if (Math.abs(o.x - centre.x) > 0.1 || Math.abs(o.y - centre.y) > 0.1) centre = o;
  }
  const rot = String(attrs.c_rotation ?? '0,0,0').split(',').map((v) => num(v));
  return {
    uuid: String(attrs.uuid),
    title: String(attrs.title ?? ''),
    pads,
    centre: { ...centre, z: num(attrs.z) * CANVAS_MM },
    rotation_deg: [rot[0] ?? 0, rot[1] ?? 0, rot[2] ?? 0],
  };
}

export interface SplitObj { obj: string; mtl: string; min: [number, number, number]; max: [number, number, number] }

/** EasyEDA's OBJ (millimetres, z up) with its inline materials pulled out into MTL text, and its bounding box. */
export function splitObj(text: string): SplitObj {
  const obj: string[] = [];
  const mtl: string[] = [];
  let inMtl = false;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('newmtl')) inMtl = true;
    if (inMtl) {
      if (line === 'endmtl') inMtl = false;
      else mtl.push(line);
      continue;
    }
    obj.push(line);
    if (line.startsWith('v ')) {
      const v = line.split(/\s+/).slice(1, 4).map(Number);
      for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i]!, v[i]!); max[i] = Math.max(max[i]!, v[i]!); }
    }
  }
  return { obj: obj.join('\n'), mtl: mtl.join('\n'), min, max };
}

export interface Registration {
  rot_deg: number;
  mirror: boolean;
  /** Root-mean-square distance between matched pad centres after the fit (mm). */
  rms_mm: number;
  matched: number;
  /** Model frame (mm, y up) -> board (mm, y down). */
  apply: (x: number, y: number) => [number, number];
}

/** Rotation + offset (and a mirror for the bottom side) that best put the model's pads on the board's, by pad number. */
export function registerPads(model: ModelPad[], board: ModelPad[], bottom: boolean): Registration | null {
  const centres = (ps: ModelPad[]) => {
    const m = new Map<string, [number, number, number]>();
    for (const p of ps) {
      if (!p.number) continue;
      const c = m.get(p.number) ?? [0, 0, 0];
      m.set(p.number, [c[0] + p.x, c[1] + p.y, c[2] + 1]);
    }
    return new Map([...m].map(([k, [x, y, n]]) => [k, [x / n, y / n] as [number, number]]));
  };
  const s = bottom ? -1 : 1;
  // Model y up -> footprint y down, then mirrored in x on the bottom.
  const local = (x: number, y: number): [number, number] => [s * x, -y];
  const mc = centres(model);
  const bc = centres(board);
  const pairs = [...mc].filter(([k]) => bc.has(k)).map(([k, p]) => [local(...p), bc.get(k)!] as const);
  if (pairs.length < 2) return null;
  const n = pairs.length;
  const pm = [pairs.reduce((a, [p]) => a + p[0], 0) / n, pairs.reduce((a, [p]) => a + p[1], 0) / n];
  const qm = [pairs.reduce((a, [, q]) => a + q[0], 0) / n, pairs.reduce((a, [, q]) => a + q[1], 0) / n];
  let sxx = 0, sxy = 0, syx = 0, syy = 0;
  for (const [p, q] of pairs) {
    const [px, py, qx, qy] = [p[0] - pm[0]!, p[1] - pm[1]!, q[0] - qm[0]!, q[1] - qm[1]!];
    sxx += px * qx; sxy += px * qy; syx += py * qx; syy += py * qy;
  }
  const th = Math.atan2(sxy - syx, sxx + syy);
  const [c, sn] = [Math.cos(th), Math.sin(th)];
  const tx = qm[0]! - (c * pm[0]! - sn * pm[1]!);
  const ty = qm[1]! - (sn * pm[0]! + c * pm[1]!);
  const apply = (x: number, y: number): [number, number] => {
    const [lx, ly] = local(x, y);
    return [c * lx - sn * ly + tx, sn * lx + c * ly + ty];
  };
  let e = 0;
  for (const [k, p] of mc) {
    const q = bc.get(k);
    if (!q) continue;
    const [x, y] = apply(...p);
    e += (x - q[0]) ** 2 + (y - q[1]) ** 2;
  }
  return { rot_deg: (th * 180) / Math.PI, mirror: bottom, rms_mm: Math.sqrt(e / n), matched: n, apply };
}

/**
 * For footprints that number their pads differently (a switch with pins 1-4 against pairs 1,1,2,2): match pad
 * positions alone, trying the four right-angle turns, centres aligned. Pin 1 is not known this way, so a part
 * placed like this can be half a turn out when its pads are symmetric.
 */
export function registerByShape(model: ModelPad[], board: ModelPad[], bottom: boolean): Registration | null {
  if (model.length < 2 || model.length !== board.length) return null;
  const s = bottom ? -1 : 1;
  const mean = (ps: [number, number][]) => [ps.reduce((a, p) => a + p[0], 0) / ps.length, ps.reduce((a, p) => a + p[1], 0) / ps.length] as const;
  const local = model.map((p) => [s * p.x, -p.y] as [number, number]);
  const lm = mean(local);
  const bm = mean(board.map((p) => [p.x, p.y]));
  let best: Registration | null = null;
  for (const deg of [0, 90, 180, 270]) {
    const [c, sn] = [Math.round(Math.cos((deg * Math.PI) / 180)), Math.round(Math.sin((deg * Math.PI) / 180))];
    const turn = ([x, y]: [number, number]): [number, number] => [c * (x - lm[0]) - sn * (y - lm[1]) + bm[0], sn * (x - lm[0]) + c * (y - lm[1]) + bm[1]];
    let e = 0;
    for (const p of local) {
      const [x, y] = turn(p);
      e += Math.min(...board.map((q) => (q.x - x) ** 2 + (q.y - y) ** 2));
    }
    const rms = Math.sqrt(e / local.length);
    if (!best || rms < best.rms_mm - 1e-9) best = { rot_deg: deg, mirror: bottom, rms_mm: rms, matched: local.length, apply: (x, y) => turn([s * x, -y]) };
  }
  return best;
}

/** Shell-style match (`*`, `?`, `[..]`), as the sourcing list uses. */
function glob(pattern: string): RegExp {
  let re = '';
  for (const ch of pattern) re += ch === '*' ? '.*' : ch === '?' ? '.' : /[[\]]/.test(ch) ? ch : ch.replace(/[.+^${}()|\\/]/g, '\\$&');
  return new RegExp(`^${re}$`);
}

function csvRows(text: string): Record<string, string>[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const split = (l: string) => {
    const out: string[] = [];
    let cur = '', q = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i]!;
      if (q) { if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',') { out.push(cur); cur = ''; }
      else cur += ch;
    }
    out.push(cur);
    return out;
  };
  const head = split(lines[0] ?? '');
  return lines.slice(1).map((l) => Object.fromEntries(split(l).map((v, i) => [head[i] ?? `${i}`, v])));
}

/**
 * LCSC number per reference: an `LCSC` (or `LCSC Part`, `JLCPCB Part #`) property on the footprint wins; otherwise the
 * project's sourcing list (sourcing/jlc-parts.csv) matched on value and footprint from intended-netlist.json.
 */
export function lcscByRef(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const csv = join(dir, 'sourcing', 'jlc-parts.csv');
  const net = join(dir, 'intended-netlist.json');
  if (existsSync(csv) && existsSync(net)) {
    const rows = csvRows(readFileSync(csv, 'utf8')).filter((r) => LCSC.test(r.lcsc ?? ''));
    const parts = (JSON.parse(readFileSync(net, 'utf8')) as { parts: Record<string, { value: string; footprint?: string; dnp?: boolean }> }).parts;
    for (const [ref, p] of Object.entries(parts)) {
      if (p.dnp) continue;
      const fp = (p.footprint ?? '').split(':').pop() ?? '';
      const m = rows.filter((r) => glob(r.value ?? '').test(p.value) && glob(r.footprint ?? '').test(fp));
      if (m.length === 1) out.set(ref, m[0]!.lcsc!);
    }
  }
  const pcb = filesMatching(dir, (f) => f.endsWith('.kicad_pcb') && !f.includes('/'))[0];
  if (pcb) {
    for (const block of readFileSync(join(dir, pcb), 'utf8').split('(footprint ').slice(1)) {
      const ref = /\(property "Reference" "([^"]+)"/.exec(block)?.[1];
      const code = /\(property "(?:LCSC|LCSC Part|LCSC Part #|JLCPCB Part #)" "(C\d+)"/.exec(block)?.[1];
      if (ref && code) out.set(ref, code);
    }
  }
  return out;
}

export interface FetchResult { lcsc: string; status: 'fetched' | 'cached' | 'failed'; reason?: string; title?: string }
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const HEADERS = { Accept: 'application/json, text/javascript, */*; q=0.01', 'User-Agent': 'copperline' };

/** Download one part's EasyEDA component and OBJ model into `<cache>/<lcsc>/`, once. */
export async function fetchLcscModel(lcsc: string, opts: { cache: string; fetch?: Fetch }): Promise<FetchResult> {
  if (!LCSC.test(lcsc)) return { lcsc, status: 'failed', reason: `not an LCSC number: ${lcsc}` };
  const dir = join(opts.cache, lcsc);
  if (existsSync(join(dir, 'model.obj')) && existsSync(join(dir, 'component.json'))) return { lcsc, status: 'cached' };
  const get = opts.fetch ?? fetch;
  try {
    const r = await get(COMPONENT_URL(lcsc), { headers: HEADERS });
    if (!r.ok) throw new Error(`EasyEDA component: HTTP ${r.status}`);
    const json = (await r.json()) as unknown;
    const part = parseEasyEda(json);
    const m = await get(OBJ_URL(part.uuid), { headers: { 'User-Agent': HEADERS['User-Agent'] } });
    if (!m.ok) throw new Error(`EasyEDA model ${part.uuid}: HTTP ${m.status}`);
    const obj = await m.text();
    if (!/^v\s/m.test(obj)) throw new Error('EasyEDA model is not an OBJ');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'component.json'), JSON.stringify(json));
    writeFileSync(join(dir, 'model.obj.tmp'), obj);
    renameSync(join(dir, 'model.obj.tmp'), join(dir, 'model.obj'));
    return { lcsc, status: 'fetched', title: part.title };
  } catch (e) {
    return { lcsc, status: 'failed', reason: (e as Error).message };
  }
}

export interface PlacedModel {
  ref: string;
  lcsc: string;
  source: string;
  /** How the model was lined up: by pad numbers, or by pad positions when the numbering differs. */
  placed_by: string;
  /** Row-major 4x4: the OBJ's raw vertices (mm) -> the 3D view's scene (x = board x, y = height, z = board y, mm). */
  matrix: number[];
  rms_mm: number;
}
export interface PartModels { placed: PlacedModel[]; unplaced: { ref: string; reason: string }[] }

type M4 = number[];
const mul = (a: M4, b: M4): M4 => {
  const o = new Array<number>(16).fill(0);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) o[r * 4 + c]! += a[r * 4 + k]! * b[k * 4 + c]!;
  return o;
};
const rotX = (d: number): M4 => { const [c, s] = [Math.cos((d * Math.PI) / 180), Math.sin((d * Math.PI) / 180)]; return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, 0, 1]; };
const rotY = (d: number): M4 => { const [c, s] = [Math.cos((d * Math.PI) / 180), Math.sin((d * Math.PI) / 180)]; return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1]; };
const rotZ = (d: number): M4 => { const [c, s] = [Math.cos((d * Math.PI) / 180), Math.sin((d * Math.PI) / 180)]; return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; };
const move = (x: number, y: number, z: number): M4 => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z, 0, 0, 0, 1];
const at = (m: M4, p: [number, number, number]) => [0, 1, 2].map((r) => m[r * 4]! * p[0] + m[r * 4 + 1]! * p[1] + m[r * 4 + 2]! * p[2] + m[r * 4 + 3]!) as [number, number, number];

/** Where each cached model goes on the board, for the given references (the parts KiCad had no model for). */
export function partModels(dir: string, cache: string, refs: string[]): PartModels {
  const pcb = filesMatching(dir, (f) => f.endsWith('.kicad_pcb') && !f.includes('/'))[0];
  const board = pcb ? readBoard(readFileSync(join(dir, pcb), 'utf8')) : null;
  const codes = lcscByRef(dir);
  const placed: PlacedModel[] = [];
  const unplaced: PartModels['unplaced'] = [];
  for (const ref of refs) {
    const code = codes.get(ref);
    const fp: Footprint | undefined = board?.footprints.find((f) => f.ref === ref);
    if (!code) { unplaced.push({ ref, reason: 'no LCSC number for this part' }); continue; }
    if (!fp) { unplaced.push({ ref, reason: `${code}: part not on the board` }); continue; }
    const d = join(cache, code);
    if (!existsSync(join(d, 'model.obj'))) { unplaced.push({ ref, reason: `${code}: not fetched yet (run copperline models fetch)` }); continue; }
    let part: EasyEdaPart;
    try { part = parseEasyEda(JSON.parse(readFileSync(join(d, 'component.json'), 'utf8'))); } catch (e) { unplaced.push({ ref, reason: `${code}: ${(e as Error).message}` }); continue; }
    const bottom = fp.layer === 'B.Cu';
    const boardPads = fp.pads.map((p) => ({ number: p.number, x: p.x_mm, y: p.y_mm }));
    let reg = registerPads(part.pads, boardPads, bottom);
    let how = 'pad numbers';
    if (!reg || reg.rms_mm > MAX_FIT_MM) {
      const shape = registerByShape(part.pads, boardPads, bottom);
      if (shape && shape.rms_mm <= MAX_FIT_MM) { reg = shape; how = 'pad positions (the pad numbers differ)'; }
    }
    if (!reg) { unplaced.push({ ref, reason: `${code}: EasyEDA's pads don't share numbers with the board's` }); continue; }
    if (reg.rms_mm > MAX_FIT_MM) { unplaced.push({ ref, reason: `${code}: EasyEDA's footprint doesn't match the board's (pads off by ${reg.rms_mm.toFixed(2)} mm)` }); continue; }
    const { min, max } = splitObj(readFileSync(join(d, 'model.obj'), 'utf8'));
    // Rotate the raw model as EasyEDA says, then centre it in XY on its outline centre, base at its z.
    const rot = mul(rotZ(part.rotation_deg[2]), mul(rotY(part.rotation_deg[1]), rotX(part.rotation_deg[0])));
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => at(rot, [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]]));
    const lo = [0, 1, 2].map((k) => Math.min(...corners.map((c) => c[k]!)));
    const hi = [0, 1, 2].map((k) => Math.max(...corners.map((c) => c[k]!)));
    const toModel = mul(move(part.centre.x - (lo[0]! + hi[0]!) / 2, part.centre.y - (lo[1]! + hi[1]!) / 2, part.centre.z - lo[2]!), rot);
    // Model frame (mm, y up, z up from the board) -> scene: x = board x, y = height, z = board y.
    const [ox, oy] = reg.apply(0, 0);
    const [ax, ay] = reg.apply(1, 0);
    const [bx, by] = reg.apply(0, 1);
    const sz = bottom ? -1 : 1;
    const toScene: M4 = [ax - ox, bx - ox, 0, ox, 0, 0, sz, bottom ? 0 : THICK_MM, ay - oy, by - oy, 0, oy, 0, 0, 0, 1];
    placed.push({ ref, lcsc: code, source: `EasyEDA ${code}`, placed_by: how, matrix: mul(toScene, toModel), rms_mm: reg.rms_mm });
  }
  return { placed, unplaced };
}

/** Where fetched models live: shared by every project, under ~/.copperline (or $COPPERLINE_HOME). */
export function modelCache(home?: string): string {
  return join(home ?? process.env.COPPERLINE_HOME ?? join(homedir(), '.copperline'), 'models', 'lcsc');
}

export interface FetchPlan { lcsc: string; refs: string[] }

/** Which LCSC numbers the parts without a KiCad model need, and the parts that have none. */
export async function modelFetchPlan(dir: string, cache: string): Promise<{ fetch: FetchPlan[]; cached: FetchPlan[]; noLcsc: string[] }> {
  const { missing } = await board3d(dir);
  const codes = lcscByRef(dir);
  const by = new Map<string, string[]>();
  const noLcsc: string[] = [];
  for (const ref of missing) {
    const c = codes.get(ref);
    if (c) by.set(c, [...(by.get(c) ?? []), ref]);
    else noLcsc.push(ref);
  }
  const all = [...by].map(([lcsc, refs]) => ({ lcsc, refs })).sort((a, b) => a.lcsc.localeCompare(b.lcsc));
  const have = (p: FetchPlan) => existsSync(join(cache, p.lcsc, 'model.obj'));
  return { fetch: all.filter((p) => !have(p)), cached: all.filter(have), noLcsc };
}
