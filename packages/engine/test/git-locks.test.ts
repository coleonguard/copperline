import { execFileSync } from 'node:child_process';
import { mkdtempSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dirtyDesignFiles } from '../src/git.js';

describe('reading the working tree', () => {
  it('never rewrites the index, so it cannot hold index.lock while the studio commits in the same repository', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cl-locks-'));
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@x.invalid', ...a], { cwd: dir });
    git('init', '-q', '-b', 'main');
    writeFileSync(join(dir, 'b.kicad_pcb'), '(kicad_pcb)\n');
    git('add', '-A'); git('commit', '-qm', 'one');
    // Same content, new mtime: a status that refreshes the index would write it.
    const later = new Date(Date.now() + 5_000);
    utimesSync(join(dir, 'b.kicad_pcb'), later, later);
    const index = join(dir, '.git/index');
    // A whole second: a time with milliseconds does not round-trip exactly through the file system (ext4 on CI).
    const old = new Date(Math.floor((Date.now() - 60_000) / 1000) * 1000);
    utimesSync(index, old, old);
    expect(await dirtyDesignFiles(dir)).toEqual([]);
    expect(statSync(index).mtimeMs).toBe(old.getTime());
  });
});
