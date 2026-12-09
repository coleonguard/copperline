/** Minimal-diff edits to .kicad_pcb text: splice changed s-expressions in place, never reformat the file. */
import { randomUUID } from 'node:crypto';
import { readBoard, type Track } from './board.js';
import { arg, atomValue, child, children, head, parse, quote, type SList } from './sexpr.js';

export class EditError extends Error {
  constructor(public readonly code: 'not_found' | 'bad_layer' | 'bad_net', message: string) {
    super(message);
    this.name = 'EditError';
  }
}

interface Splice { start: number; end: number; text: string }
const apply = (text: string, splices: Splice[]): string =>
  [...splices].sort((a, b) => b.start - a.start).reduce((t, s) => t.slice(0, s.start) + s.text + t.slice(s.end), text);

/** KiCad-style number: plain decimal, at most 6 places, no trailing zeros. */
export const fmt = (v: number): string => {
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? '0' : String(r);
};
const normFp = (a: number): number => { let x = ((a % 360) + 360) % 360; if (x > 180) x -= 360; return x; };
const norm360 = (a: number): number => ((a % 360) + 360) % 360;

function findFootprint(root: SList, ref: string): SList {
  const fp = children(root, 'footprint').find((f) => children(f, 'property').some((p) => atomValue(p.items[1]!) === 'Reference' && atomValue(p.items[2]!) === ref));
  if (!fp) throw new EditError('not_found', `no footprint ${ref}`);
  return fp;
}
const nums = (l: SList): number[] => l.items.slice(1).map((x) => Number(atomValue(x)));

export function moveFootprint(text: string, ref: string, x_mm: number, y_mm: number, rot_deg: number): string {
  const fp = findFootprint(parse(text), ref);
  const atNode = child(fp, 'at');
  if (!atNode) throw new EditError('not_found', `${ref} has no position`);
  const [, , oldRot = 0] = nums(atNode);
  const rot = normFp(rot_deg);
  const splices: Splice[] = [{ start: atNode.start, end: atNode.end, text: `(at ${fmt(x_mm)} ${fmt(y_mm)}${rot ? ' ' + fmt(rot) : ''})` }];
  const delta = rot - oldRot;
  if (Math.abs(norm360(delta)) > 1e-9) {
    for (const item of fp.items) {
      if (item.kind !== 'list') continue;
      const h = head(item);
      if (h !== 'pad' && h !== 'property' && h !== 'fp_text') continue;
      const a = child(item, 'at');
      if (!a) continue;
      const [ax = 0, ay = 0, aRot = 0] = nums(a);
      const newRot = norm360(aRot + delta);
      const keepZero = h !== 'pad'; // KiCad omits a zero pad angle but writes it for text
      splices.push({ start: a.start, end: a.end, text: `(at ${fmt(ax)} ${fmt(ay)}${newRot || keepZero ? ' ' + fmt(newRot) : ''})` });
    }
  }
  return apply(text, splices);
}

export function setFootprintLocked(text: string, ref: string, locked: boolean): string {
  const fp = findFootprint(parse(text), ref);
  const node = child(fp, 'locked');
  const bare = fp.items.find((x) => x.kind === 'atom' && x.text === 'locked');
  const isLocked = (node && arg(fp, 'locked') !== 'no') || !!bare;
  if (isLocked === locked) return text;
  if (locked) {
    const lineEnd = text.indexOf('\n', fp.start);
    const indent = /\n(\s*)\(/.exec(text.slice(lineEnd, fp.end))?.[1] ?? '\t\t';
    return apply(text, [{ start: lineEnd, end: lineEnd, text: `\n${indent}(locked yes)` }]);
  }
  const target = node ?? bare!;
  let start = target.start;
  while (start > 0 && /[ \t]/.test(text[start - 1]!)) start--;
  if (text[start - 1] === '\n') start--;
  else if (text[start - 1] === ' ') start--;
  return apply(text, [{ start, end: target.end, text: '' }]);
}

export function deleteTrack(text: string, uuid: string): string {
  const seg = children(parse(text), 'segment').find((s) => arg(s, 'uuid') === uuid);
  if (!seg) throw new EditError('not_found', `track not found: ${uuid}`);
  let start = seg.start;
  while (start > 0 && /[ \t]/.test(text[start - 1]!)) start--;
  if (text[start - 1] === '\n') start--;
  return apply(text, [{ start, end: seg.end, text: '' }]);
}

export function addTrack(text: string, t: Omit<Track, 'uuid'> & { uuid?: string }): { text: string; uuid: string } {
  const board = readBoard(text);
  if (!board.layers.some((l) => l.name === t.layer && l.name.endsWith('.Cu'))) throw new EditError('bad_layer', `not a copper layer: ${t.layer}`);
  if (!board.nets.includes(t.net)) throw new EditError('bad_net', `unknown net: ${t.net}`);
  const uuid = t.uuid ?? randomUUID();
  const root = parse(text);
  const segs = children(root, 'segment');
  const block = [
    '\t(segment', `\t\t(start ${fmt(t.x1_mm)} ${fmt(t.y1_mm)})`, `\t\t(end ${fmt(t.x2_mm)} ${fmt(t.y2_mm)})`,
    `\t\t(width ${fmt(t.width_mm)})`, `\t\t(layer ${quote(t.layer)})`, `\t\t(net ${quote(t.net)})`, `\t\t(uuid ${quote(uuid)})`, '\t)',
  ].join('\n');
  const at = segs.length ? segs[segs.length - 1]!.end : root.end - 1;
  return { text: apply(text, [{ start: at, end: at, text: (segs.length ? '\n' : '') + block + (segs.length ? '' : '\n') }]), uuid };
}
