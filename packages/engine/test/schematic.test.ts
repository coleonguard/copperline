import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blankBoard } from '@copperline/kicad-format';
import { describe, expect, it } from 'vitest';
import { Project } from '../src/project.js';
import type { Op } from '../src/types.js';
import { git, PCB, tempProject } from './helpers.js';

const mod = readFileSync(new URL('../../kicad-format/test/fixtures/mods/C_0402_1005Metric.kicad_mod', import.meta.url), 'utf8');
const cap = (ref: string, a: string, x: number): Op => ({ kind: 'add_part', ref, footprint: 'Capacitor_SMD:C_0402_1005Metric', value: '1u', mod, pins: { '1': a, '2': 'GND' }, x_mm: x, y_mm: 110, rot_deg: 0 });
const person = { kind: 'person' } as const;

async function emptyProject(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'cl-sch-'));
  writeFileSync(join(dir, 'b.kicad_pcb'), blankBoard('b', 40, 30));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Test Person');
  git(dir, 'config', 'user.email', 'person@example.invalid');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'Initial');
  return dir;
}
const files = (dir: string) => git(dir, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort();

describe('the schematic drawn from a board built in the studio', () => {
  it('is drawn when parts arrive, in the same commit, and redrawn only when parts or nets change', async () => {
    const dir = await emptyProject();
    const p = await Project.open(dir, () => 1_000);
    await p.submit(person, [cap('C1', 'VIN', 110), cap('C2', 'VOUT', 115)], 'Add C1, C2');
    expect(files(dir)).toEqual(['copperline/history.jsonl', 'b.kicad_pcb', 'b.kicad_sch', 'copperline.kicad_sym', 'sym-lib-table'].sort());
    expect(readFileSync(join(dir, 'b.kicad_sch'), 'utf8')).toMatch(/\(global_label "VOUT"/);
    // A move changes nothing in the schematic: only the board is committed.
    await p.submit(person, [{ kind: 'move_part', ref: 'C1', x_mm: 112, y_mm: 112, rot_deg: 90 }], 'Move C1');
    expect(files(dir)).toEqual(['copperline/history.jsonl', 'b.kicad_pcb'].sort());
    const added = await p.submit(person, [cap('C3', 'VBUS', 120)], 'Add C3');
    expect(readFileSync(join(dir, 'b.kicad_sch'), 'utf8')).toMatch(/\(global_label "VBUS"/);
    // Undoing the part takes it out of the schematic too.
    await p.undo(person, added.id);
    expect(readFileSync(join(dir, 'b.kicad_sch'), 'utf8')).not.toMatch(/VBUS/);
    expect(git(dir, 'status', '--porcelain')).toBe('');
  });

  it('never touches a schematic someone wrote', async () => {
    const dir = await tempProject();
    const sch = readFileSync(join(dir, PCB.replace('.kicad_pcb', '.kicad_sch')), 'utf8');
    const p = await Project.open(dir, () => 1_000);
    await p.submit(person, [cap('C99', 'X', 120)], 'Add C99');
    expect(readFileSync(join(dir, PCB.replace('.kicad_pcb', '.kicad_sch')), 'utf8')).toBe(sch);
    expect(existsSync(join(dir, 'copperline.kicad_sym'))).toBe(false);
  });
});
