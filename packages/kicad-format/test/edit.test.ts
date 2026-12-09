import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readBoard } from '../src/board.js';
import { addTrack, deleteTrack, EditError, moveFootprint, setFootprintLocked } from '../src/edit.js';
import { fixturePcb } from './fixture.js';

const original = fixturePcb();
const board = readBoard(original);
const lineDiff = (a: string, b: string): { removed: string[]; added: string[] } => {
  const al = a.split('\n');
  const bl = b.split('\n');
  let s = 0;
  while (s < al.length && al[s] === bl[s]) s++;
  let e = 0;
  while (e < al.length - s && e < bl.length - s && al[al.length - 1 - e] === bl[bl.length - 1 - e]) e++;
  return { removed: al.slice(s, al.length - e), added: bl.slice(s, bl.length - e) };
};
const fp = (b: ReturnType<typeof readBoard>, ref: string) => b.footprints.find((f) => f.ref === ref)!;

describe('moveFootprint', () => {
  it('moves U6 by 1 mm, changing one line, and its pads follow', () => {
    const u6 = fp(board, 'U6');
    const text = moveFootprint(original, 'U6', u6.x_mm + 1, u6.y_mm, u6.rot_deg);
    const d = lineDiff(original, text);
    expect(d.removed).toHaveLength(1);
    expect(d.added).toHaveLength(1);
    const moved = fp(readBoard(text), 'U6');
    expect(moved.x_mm).toBeCloseTo(u6.x_mm + 1, 6);
    moved.pads.forEach((p, i) => expect(p.x_mm).toBeCloseTo(u6.pads[i]!.x_mm + 1, 6));
  });

  it('rotates C7 exactly as KiCad saves it', () => {
    // Expected lines from pcbnew: C7 at 180 set to 90 and saved by KiCad 10.
    const text = moveFootprint(original, 'C7', 141, 127.5, 90);
    const block = text.slice(text.indexOf('(footprint "Capacitor_SMD:C_0805_2012Metric"'));
    const c7 = block.slice(0, block.indexOf('\n\t(footprint'));
    expect(c7).toContain('(at 141 127.5 90)');
    expect(c7).toContain('(at 0 1.675 270)');
    expect(c7).toContain('(at -0.95 0 90)');
    expect(c7).toContain('(at 0.95 0 90)');
  });

  it('rejects an unknown reference', () => {
    expect(() => moveFootprint(original, 'U999', 0, 0, 0)).toThrow(EditError);
    try { moveFootprint(original, 'U999', 0, 0, 0); } catch (e) { expect((e as EditError).code).toBe('not_found'); }
  });
});

describe('setFootprintLocked', () => {
  it('writes (locked yes) the way KiCad does and removes it again', () => {
    const locked = setFootprintLocked(original, 'C7', true);
    expect(fp(readBoard(locked), 'C7').locked).toBe(true);
    expect(locked).toContain('(footprint "Capacitor_SMD:C_0805_2012Metric"\n\t\t(locked yes)\n\t\t(layer "F.Cu")');
    const unlocked = setFootprintLocked(locked, 'C7', false);
    expect(unlocked).toBe(original);
  });
});

describe('tracks', () => {
  it('deletes exactly one segment block', () => {
    const t = board.tracks[0]!;
    const text = deleteTrack(original, t.uuid);
    const after = readBoard(text);
    expect(after.tracks).toHaveLength(board.tracks.length - 1);
    expect(after.tracks.some((x) => x.uuid === t.uuid)).toBe(false);
    const d = lineDiff(original, text);
    expect(d.added).toHaveLength(0);
    expect(d.removed).toHaveLength(8);
  });

  it('adds a segment that reads back as given', () => {
    const want = { x1_mm: 120, y1_mm: 120, x2_mm: 125.5, y2_mm: 120, width_mm: 0.2, layer: 'F.Cu', net: '/GND' };
    const { text, uuid } = addTrack(original, want);
    const got = readBoard(text).tracks.find((t) => t.uuid === uuid);
    expect(got).toEqual({ ...want, uuid });
    expect(lineDiff(original, text).removed).toHaveLength(0);
  });

  it('rejects an unknown net, a non-copper layer and an unknown track', () => {
    const t = { x1_mm: 0, y1_mm: 0, x2_mm: 1, y2_mm: 0, width_mm: 0.2, layer: 'F.Cu', net: '/NOPE' };
    expect(() => addTrack(original, t)).toThrow(expect.objectContaining({ code: 'bad_net' }));
    expect(() => addTrack(original, { ...t, net: '/GND', layer: 'F.SilkS' })).toThrow(expect.objectContaining({ code: 'bad_layer' }));
    expect(() => deleteTrack(original, 'no-such-uuid')).toThrow(expect.objectContaining({ code: 'not_found' }));
  });
});

describe('KiCad accepts edited files', () => {
  it('runs DRC on a board after a move, a lock, a delete and an add', () => {
    let text = moveFootprint(original, 'C7', 141, 127.5, 90);
    text = setFootprintLocked(text, 'U6', true);
    text = deleteTrack(text, board.tracks[5]!.uuid);
    text = addTrack(text, { x1_mm: 120, y1_mm: 120, x2_mm: 121, y2_mm: 120, width_mm: 0.2, layer: 'B.Cu', net: '/GND' }).text;
    const dir = mkdtempSync(join(tmpdir(), 'cl-edit-'));
    writeFileSync(join(dir, 'b.kicad_pcb'), text);
    const cli = process.env.KICAD_CLI ?? join(process.env.HOME!, 'Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli');
    execFileSync(cli, ['pcb', 'drc', '--format', 'json', '-o', join(dir, 'drc.json'), join(dir, 'b.kicad_pcb')], { stdio: 'pipe' });
    expect(readBoard(text).footprints).toHaveLength(board.footprints.length);
  });
});
