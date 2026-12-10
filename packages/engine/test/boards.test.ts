import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blankBoard } from '@copperline/kicad-format';
import { describe, expect, it } from 'vitest';
import { Project } from '../src/project.js';
import type { Op } from '../src/types.js';
import { git } from './helpers.js';

const mod = readFileSync(new URL('../../kicad-format/test/fixtures/mods/C_0402_1005Metric.kicad_mod', import.meta.url), 'utf8');
const cap = (ref: string, x: number): Op => ({ kind: 'add_part', ref, footprint: 'Capacitor_SMD:C_0402_1005Metric', value: '1u', mod, pins: { '1': 'A', '2': 'GND' }, x_mm: x, y_mm: 110, rot_deg: 0 });
const person = { kind: 'person' } as const;
const agent = { kind: 'agent', name: 'Claude' } as const;

/** One repository, two boards under boards/, and a third nested inside the first (left out of it). */
function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cl-boards-'));
  for (const [sub, name] of [['boards/a', 'a'], ['boards/b', 'b'], ['boards/a/inner', 'inner']] as const) {
    mkdirSync(join(dir, sub), { recursive: true });
    writeFileSync(join(dir, sub, `${name}.kicad_pcb`), blankBoard(name, 40, 30));
  }
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Test Person');
  git(dir, 'config', 'user.email', 'person@example.invalid');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'Initial');
  return dir;
}

describe('several boards in one repository', () => {
  it('commit only their own files, and a commit to one board is not an outside edit for another', async () => {
    const dir = repo();
    const a = await Project.open(join(dir, 'boards/a'), () => 1_000, { exclude: ['inner'] });
    const b = await Project.open(join(dir, 'boards/b'), () => 1_000);
    const proposal = await b.submit(agent, [cap('C9', 120)], 'Add C9', { propose: true });
    await a.submit(person, [cap('C1', 110)], 'Add C1');
    expect(git(dir, 'show', '--name-only', '--format=', 'HEAD').split('\n').every((f) => f.startsWith('boards/a/') && !f.startsWith('boards/a/inner/'))).toBe(true);
    // b's proposal survives a's commit, and still applies.
    expect((await b.accept(proposal.id)).state).toBe('applied');
    expect(b.board().footprints.map((f) => f.ref)).toEqual(['C9']);
    expect(git(dir, 'status', '--porcelain')).toBe('');
  });

  it('see outside edits in their own folder only, by their own paths, and adopt them', async () => {
    const dir = repo();
    const a = await Project.open(join(dir, 'boards/a'), () => 1_000, { exclude: ['inner'] });
    const b = await Project.open(join(dir, 'boards/b'), () => 1_000);
    // An edit to the nested board and to b: neither is a's.
    writeFileSync(join(dir, 'boards/a/inner/inner.kicad_pcb'), blankBoard('inner', 41, 30));
    writeFileSync(join(dir, 'boards/b/b.kicad_pcb'), blankBoard('b', 45, 30));
    expect(await a.checkOutside()).toBeUndefined();
    expect(await b.checkOutside()).toBeDefined();
    // a can still apply; b refuses until the outside edit is adopted.
    await a.submit(person, [cap('C1', 110)], 'Add C1');
    await expect(b.submit(person, [cap('C2', 110)], 'Add C2')).rejects.toThrow(/outside edits/);
    await b.adoptOutside();
    expect(git(dir, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort()).toEqual(['boards/b/b.kicad_pcb', 'boards/b/copperline/history.jsonl']);
  });

  it('a commit made outside to the board itself still outdates its proposals', async () => {
    const dir = repo();
    const b = await Project.open(join(dir, 'boards/b'), () => 1_000);
    const proposal = await b.submit(agent, [cap('C9', 120)], 'Add C9', { propose: true });
    writeFileSync(join(dir, 'boards/b/b.kicad_pcb'), blankBoard('b', 45, 30));
    git(dir, 'commit', '-q', '-am', 'Resized in KiCad');
    await expect(b.accept(proposal.id)).rejects.toThrow();
    expect(b.history().find((c) => c.id === proposal.id)!.state).toBe('out_of_date');
  });

  it('undo works for a board in a subfolder', async () => {
    const dir = repo();
    const a = await Project.open(join(dir, 'boards/a'), () => 1_000, { exclude: ['inner'] });
    await a.submit(person, [cap('C1', 110)], 'Add C1');
    const moved = await a.submit(person, [{ kind: 'move_part', ref: 'C1', x_mm: 120, y_mm: 112, rot_deg: 90 }], 'Move C1');
    await a.undo(person, moved.id);
    expect(a.board().footprints.map((f) => [f.ref, f.x_mm])).toEqual([['C1', 110]]);
  });

  it("commit the board's footprint library table with the change that needed it", async () => {
    const dir = repo();
    const a = await Project.open(join(dir, 'boards/a'), () => 1_000, { exclude: ['inner'] });
    // add_parts writes the table before the edit; a clone without it would lose the parts' libraries.
    writeFileSync(join(dir, 'boards/a/fp-lib-table'), '(fp_lib_table\n\t(version 7)\n)\n');
    await a.submit(person, [cap('C1', 110)], 'Add C1');
    expect(git(dir, 'show', '--name-only', '--format=', 'HEAD').split('\n')).toContain('boards/a/fp-lib-table');
    expect(git(dir, 'status', '--porcelain', '--', 'boards/a')).toBe('');
  });
});
