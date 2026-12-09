/**
 * A new board from a netlist: each part's library footprint (.kicad_mod text) embedded with its reference,
 * value and pad nets, packed in rows inside a rectangular outline. Placement here is only a legal start;
 * the place job does the real work. Ported in spirit from Talos `gen_pcbs.py`, without pcbnew.
 */
import { createHash } from 'node:crypto';
import { readBoard } from './board.js';
import { fmt } from './edit.js';
import { atomValue, child, children, head, parse, quote, type SList } from './sexpr.js';

export interface GenPart {
  ref: string;
  value: string;
  /** "Library:Name", as the board records it. */
  footprint: string;
  /** The library footprint, as read from its .kicad_mod file. */
  mod: string;
  /** Pad number to net name; pads not listed are left unconnected. */
  pins: Record<string, string>;
}
export interface GenInput { name: string; parts: GenPart[]; w_mm?: number; h_mm?: number }
export interface GenResult { text: string; w_mm: number; h_mm: number }

export const ORIGIN: [number, number] = [100, 100];
const GAP_MM = 1.0;
const MARGIN_MM = 2.5;

/** Stable ids: the same netlist gives the same file. */
const uid = (...parts: string[]): string => {
  const h = createHash('sha1').update(parts.join('/')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

interface Splice { start: number; end: number; text: string }
const apply = (text: string, splices: Splice[]): string =>
  [...splices].sort((a, b) => b.start - a.start).reduce((t, s) => t.slice(0, s.start) + s.text + t.slice(s.end), text);

/** One library footprint as a board footprint at (x, y). */
export function embedFootprint(p: GenPart, x_mm: number, y_mm: number): string {
  const text = p.mod.trim();
  const root = parse(text);
  if (head(root) !== 'footprint' && head(root) !== 'module') throw new Error(`${p.ref}: ${p.footprint} is not a footprint`);
  const splices: Splice[] = [];
  const name = root.items[1]!;
  splices.push({ start: name.start, end: name.end, text: quote(p.footprint) });
  for (const k of ['version', 'generator', 'generator_version']) {
    const n = child(root, k);
    if (n) splices.push(drop(text, n));
  }
  const layer = child(root, 'layer');
  const at = layer ? layer.end : name.end;
  splices.push({ start: at, end: at, text: `\n\t(uuid ${quote(uid(p.ref, 'fp'))})\n\t(at ${fmt(x_mm)} ${fmt(y_mm)})` });
  for (const prop of children(root, 'property')) {
    const key = atomValue(prop.items[1]!);
    const v = prop.items[2];
    if (!v) continue;
    if (key === 'Reference') splices.push({ start: v.start, end: v.end, text: quote(p.ref) });
    if (key === 'Value') splices.push({ start: v.start, end: v.end, text: quote(p.value) });
  }
  for (const [i, pad] of children(root, 'pad').entries()) {
    const num = atomValue(pad.items[1]!);
    const net = p.pins[num];
    const extra = `${net ? ` (net ${quote(net)})` : ''} (uuid ${quote(uid(p.ref, 'pad', num, String(i)))})`;
    splices.push({ start: pad.end - 1, end: pad.end - 1, text: extra });
  }
  return apply(text, splices).split('\n').map((l) => '\t' + l).join('\n');
}

function drop(text: string, n: SList): Splice {
  let start = n.start;
  while (start > 0 && /[ \t]/.test(text[start - 1]!)) start--;
  if (text[start - 1] === '\n') start--;
  return { start, end: n.end, text: '' };
}

const HEADER = (name: string) => `(kicad_pcb
\t(version 20260206)
\t(generator "copperline")
\t(generator_version "10.0")
\t(general
\t\t(thickness 1.6)
\t\t(legacy_teardrops no)
\t)
\t(paper "A4")
\t(title_block
\t\t(title ${quote(name)})
\t)
\t(layers
\t\t(0 "F.Cu" signal)
\t\t(2 "B.Cu" signal)
\t\t(9 "F.Adhes" user "F.Adhesive")
\t\t(11 "B.Adhes" user "B.Adhesive")
\t\t(13 "F.Paste" user)
\t\t(15 "B.Paste" user)
\t\t(5 "F.SilkS" user "F.Silkscreen")
\t\t(7 "B.SilkS" user "B.Silkscreen")
\t\t(1 "F.Mask" user)
\t\t(3 "B.Mask" user)
\t\t(17 "Dwgs.User" user "User.Drawings")
\t\t(19 "Cmts.User" user "User.Comments")
\t\t(21 "Eco1.User" user "User.Eco1")
\t\t(23 "Eco2.User" user "User.Eco2")
\t\t(25 "Edge.Cuts" user)
\t\t(27 "Margin" user)
\t\t(31 "F.CrtYd" user "F.Courtyard")
\t\t(29 "B.CrtYd" user "B.Courtyard")
\t\t(35 "F.Fab" user)
\t\t(33 "B.Fab" user)
\t)
\t(setup
\t\t(pad_to_mask_clearance 0)
\t\t(allow_soldermask_bridges_in_footprints no)
\t)`;

/** Courtyard boxes of each part's footprint, relative to its origin. */
function localBoxes(parts: GenPart[]): Map<string, [number, number, number, number]> {
  const probe = [HEADER('probe'), ...parts.map((p) => embedFootprint(p, 0, 0)), ')'].join('\n');
  const b = readBoard(probe);
  return new Map(b.footprints.map((f) => {
    const xs = f.courtyard.map((q) => q[0]);
    const ys = f.courtyard.map((q) => q[1]);
    return [f.ref, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]] as const;
  }));
}

/** Rows of parts, largest first, in a board sized to hold them (or the size given). */
export function generateBoard(input: GenInput): GenResult {
  const boxes = localBoxes(input.parts);
  const size = (r: string) => { const b = boxes.get(r)!; return [b[2] - b[0], b[3] - b[1]] as const; };
  const order = [...input.parts].sort((a, b) => size(b.ref)[0] * size(b.ref)[1] - size(a.ref)[0] * size(a.ref)[1] || a.ref.localeCompare(b.ref, 'en', { numeric: true }));
  const area = input.parts.reduce((s, p) => s + (size(p.ref)[0] + GAP_MM) * (size(p.ref)[1] + GAP_MM), 0);
  const widest = Math.max(...input.parts.map((p) => size(p.ref)[0]));
  let w = input.w_mm ?? Math.max(widest + 2 * MARGIN_MM, Math.ceil(Math.sqrt(area * 1.6 * 4 / 3) + 2 * MARGIN_MM));
  const place = (width: number) => {
    const pos = new Map<string, [number, number]>();
    let x = MARGIN_MM, y = MARGIN_MM, row = 0;
    for (const p of order) {
      const [pw, ph] = size(p.ref);
      if (x + pw > width - MARGIN_MM && x > MARGIN_MM) { x = MARGIN_MM; y += row + GAP_MM; row = 0; }
      const b = boxes.get(p.ref)!;
      pos.set(p.ref, [ORIGIN[0] + x - b[0], ORIGIN[1] + y - b[1]]);
      x += pw + GAP_MM;
      row = Math.max(row, ph);
    }
    return { pos, used: y + row + MARGIN_MM };
  };
  let { pos, used } = place(w);
  // Room to spread out: the placer needs space to move parts into.
  let h = input.h_mm ?? Math.ceil(Math.max(used * 1.25, w * 0.6));
  if (input.h_mm && used > input.h_mm) ({ pos, used } = place((w = Math.ceil(w * used / input.h_mm))));
  h = Math.max(h, Math.ceil(used));
  const [ox, oy] = ORIGIN;
  const outline = `\t(gr_rect\n\t\t(start ${fmt(ox)} ${fmt(oy)})\n\t\t(end ${fmt(ox + w)} ${fmt(oy + h)})\n\t\t(stroke\n\t\t\t(width 0.05)\n\t\t\t(type default)\n\t\t)\n\t\t(fill no)\n\t\t(layer "Edge.Cuts")\n\t\t(uuid ${quote(uid(input.name, 'outline'))})\n\t)`;
  // In reference order, so the same netlist gives the same file whatever order it lists its parts in.
  const fps = [...input.parts].sort((a, b) => a.ref.localeCompare(b.ref, 'en', { numeric: true })).map((p) => embedFootprint(p, ...pos.get(p.ref)!));
  return { text: [HEADER(input.name), ...fps, outline, ')', ''].join('\n'), w_mm: w, h_mm: h };
}
