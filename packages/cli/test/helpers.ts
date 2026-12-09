import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FIXTURE = fileURLToPath(new URL('../../../fixtures/TL-SN-002/', import.meta.url));

export const git = (dir: string, ...args: string[]): string => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();

/** A temporary git repository holding a copy of the fixture, committed by a fixed test identity. */
export async function tempProject(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'cl-proj-'));
  cpSync(FIXTURE, dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Test Person');
  git(dir, 'config', 'user.email', 'person@example.invalid');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'Initial');
  return dir;
}

export const PCB = 'TL-SN-002.kicad_pcb';
