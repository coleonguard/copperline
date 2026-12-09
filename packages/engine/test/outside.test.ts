import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { Project } from '../src/project.js';
import type { EngineEvent } from '../src/types.js';
import { git, PCB, tempProject } from './helpers.js';

let dir: string;
let project: Project;
let events: EngineEvent[];
beforeEach(async () => {
  dir = await tempProject();
  project = await Project.open(dir, () => 1_000);
  events = [];
  project.events.on((e) => events.push(e));
});
const agent = { kind: 'agent', name: 'Claude Code' } as const;
const u6 = () => project.board().footprints.find((f) => f.ref === 'U6')!;
const moveU6 = (dx: number) => ({ kind: 'move_part', ref: 'U6', x_mm: u6().x_mm + dx, y_mm: u6().y_mm, rot_deg: u6().rot_deg }) as const;

describe('changes made outside the studio (review fixes)', () => {
  it('notices HEAD moving: re-reads the board and outdates proposals', async () => {
    const p = await project.submit(agent, [moveU6(1)], 'U6 right');
    const pcb = readFileSync(join(dir, PCB), 'utf8');
    writeFileSync(join(dir, PCB), pcb.replace(/\(locked yes\)/, ''));      // any real edit
    writeFileSync(join(dir, PCB), pcb.replace('(property "Reference" "U6"', '(property "Reference" "U6"') + '\n');
    git(dir, 'commit', '-qam', 'edited in a terminal');
    await project.checkOutside();
    expect(project.history().find((c) => c.id === p.id)!.state).toBe('out_of_date');
    expect(events.some((e) => e.type === 'board')).toBe(true);
    await expect(project.accept(p.id)).rejects.toThrow(/out of date/);
  });

  it('adopts an outside edit to a file with a non-ASCII name', async () => {
    writeFileSync(join(dir, 'café.kicad_sch'), '(kicad_sch)\n');
    expect(await project.checkOutside()).toBeDefined();
    const c = await project.adoptOutside();
    expect(c.state).toBe('applied');
    expect(git(dir, 'status', '--porcelain')).toBe('');
  });

  it('clears the outside banner when the edit is reverted', async () => {
    const pcb = readFileSync(join(dir, PCB), 'utf8');
    writeFileSync(join(dir, PCB), pcb + '\n');
    await project.checkOutside();
    writeFileSync(join(dir, PCB), pcb);
    await project.checkOutside();
    expect(project.pendingOutside()).toBeUndefined();
    const last = events.filter((e) => e.type === 'change').at(-1);
    expect(last).toMatchObject({ change: { author: { kind: 'outside' }, state: 'rejected' } });
  });

  it('leaves files and history untouched when the commit fails', async () => {
    const hook = join(dir, '.git/hooks/pre-commit');
    writeFileSync(hook, '#!/bin/sh\nexit 1\n');
    chmodSync(hook, 0o755);
    const pcb = readFileSync(join(dir, PCB), 'utf8');
    await expect(project.submit({ kind: 'person' }, [moveU6(1)], 'U6 right')).rejects.toThrow();
    expect(readFileSync(join(dir, PCB), 'utf8')).toBe(pcb);
    expect(git(dir, 'status', '--porcelain')).toBe('');
    expect(project.history()).toHaveLength(0);
  });

  it('refuses an agent name that could forge a commit trailer', async () => {
    await expect(project.submit({ kind: 'agent', name: 'x\nCopperline-Change: y' }, [moveU6(1)], 'U6')).rejects.toThrow(/agent name/);
  });
});
