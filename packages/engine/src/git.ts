import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export async function git(dir: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', args, { cwd: dir, maxBuffer: 64 * 1024 * 1024 });
  return stdout.trimEnd();
}

export const headCommit = (dir: string): Promise<string> => git(dir, 'rev-parse', 'HEAD');

/** Design files with uncommitted edits (tracked or untracked). */
export async function dirtyDesignFiles(dir: string): Promise<string[]> {
  // -z: paths unquoted and NUL-separated (non-ASCII names, renames).
  const { stdout } = await run('git', ['status', '--porcelain', '-z', '--', '*.kicad_pcb', '*.kicad_sch', '*.kicad_pro'], { cwd: dir, maxBuffer: 64 * 1024 * 1024 });
  const recs = stdout.split('\0').filter(Boolean);
  const files: string[] = [];
  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i]!;
    files.push(rec.slice(3));
    if (rec[0] === 'R' || rec[0] === 'C') files.push(recs[++i]!); // rename: the old path follows
  }
  return files;
}

/** Map of Copperline change id -> commit, from the Copperline-Change trailers in the log. */
export async function changeCommits(dir: string): Promise<Map<string, string>> {
  const out = await git(dir, 'log', '--format=%H %(trailers:key=Copperline-Change,valueonly,separator=%x2C)');
  const map = new Map<string, string>();
  for (const line of out.split('\n')) {
    const [hash, ids] = line.split(' ');
    for (const id of (ids ?? '').split(',')) if (hash && id.trim()) map.set(id.trim(), hash);
  }
  return map;
}

export async function commit(dir: string, files: string[], message: string): Promise<string> {
  await git(dir, 'add', '--', ...files);
  await git(dir, 'commit', '-q', '-m', message, '--', ...files);
  return headCommit(dir);
}
