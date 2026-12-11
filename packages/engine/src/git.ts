import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export async function git(dir: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', args, { cwd: dir, maxBuffer: 64 * 1024 * 1024 });
  return stdout.trimEnd();
}

export const headCommit = (dir: string): Promise<string> => git(dir, 'rev-parse', 'HEAD');

/** Pathspecs leaving out folders nested in this one (other boards), relative to it. */
export const excluding = (exclude: readonly string[]): string[] => exclude.map((e) => `:(exclude)${e}`);

/** The folder's path inside its repository ("" at the root, else ending in "/"). */
export const repoPrefix = (dir: string): Promise<string> => git(dir, 'rev-parse', '--show-prefix');

/**
 * Design files with uncommitted edits (tracked or untracked), in this folder and below (less the folders left out),
 * relative to the folder. A board may sit in a subfolder of a repository that holds several boards.
 */
export async function dirtyDesignFiles(dir: string, exclude: readonly string[] = []): Promise<string[]> {
  // -z: paths unquoted and NUL-separated (non-ASCII names, renames). Git reports them from the repository's root.
  // --no-optional-locks: status would otherwise refresh the index under index.lock, and a commit the studio
  // makes in the same repository at that moment fails ("index.lock: File exists").
  const { stdout } = await run('git', ['--no-optional-locks', 'status', '--porcelain', '-z', '--', '*.kicad_pcb', '*.kicad_sch', '*.kicad_pro', ...excluding(exclude)], { cwd: dir, maxBuffer: 64 * 1024 * 1024 });
  const prefix = await repoPrefix(dir);
  const recs = stdout.split('\0').filter(Boolean);
  const files: string[] = [];
  const own = (p: string) => { if (p.startsWith(prefix)) files.push(p.slice(prefix.length)); };
  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i]!;
    own(rec.slice(3));
    if (rec[0] === 'R' || rec[0] === 'C') own(recs[++i]!); // rename: the old path follows
  }
  return files;
}

/** Whether commits between two revisions changed anything in this folder (less the folders left out). */
export async function changedBetween(dir: string, from: string, to: string, exclude: readonly string[] = []): Promise<boolean> {
  const out = await git(dir, 'diff', '--name-only', from, to, '--', '.', ...excluding(exclude)).catch(() => 'unknown');
  return out.trim() !== '';
}

/** Map of Copperline change id -> commit, from the Copperline-Change trailers in the log. */
export async function changeCommits(dir: string): Promise<Map<string, string>> {
  const out = await git(dir, 'log', '--format=%H %(trailers:key=Copperline-Change,valueonly,separator=%x2C)', '--', '.');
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
