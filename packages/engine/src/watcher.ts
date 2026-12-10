import { execFileSync } from 'node:child_process';
import { watch, type FSWatcher } from 'node:fs';
import { relative } from 'node:path';

const DESIGN = /\.(kicad_pcb|kicad_sch|kicad_pro)$/;
const GIT_REF = (n: string) => n === 'HEAD' || n.startsWith('refs/heads') || n === 'packed-refs';

/**
 * Calls onChange (debounced) when a KiCad design file in dir changes, or when the repository's HEAD or a branch
 * moves (a commit, pull or checkout made outside). The repository may be above dir: a board in a subfolder of a
 * repository holding several boards. Files in the folders left out (other boards) are ignored. Returns a stop function.
 */
export function watchDesignFiles(dir: string, onChange: () => void, debounce_ms = 300, exclude: readonly string[] = []): () => void {
  let timer: NodeJS.Timeout | undefined;
  const fire = () => { clearTimeout(timer); timer = setTimeout(onChange, debounce_ms); };
  const skip = (n: string) => exclude.some((e) => n === e || n.startsWith(`${e}/`));
  const watchers: FSWatcher[] = [watch(dir, { recursive: true }, (_event, name) => {
    const n = String(name ?? '');
    if (n.startsWith('.git/')) { if (GIT_REF(n.slice(5))) fire(); return; }
    if (!n || !DESIGN.test(n) || skip(n)) return;
    fire();
  })];
  let gitDir: string | undefined;
  try { gitDir = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: dir, encoding: 'utf8' }).trim(); } catch { gitDir = undefined; }
  if (gitDir && relative(dir, gitDir).startsWith('..')) {
    watchers.push(watch(gitDir, { recursive: true }, (_event, name) => { if (GIT_REF(String(name ?? ''))) fire(); }));
  }
  return () => {
    clearTimeout(timer);
    for (const w of watchers) w.close();
  };
}
