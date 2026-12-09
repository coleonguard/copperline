import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const SKIP = new Set(['.git', '.copperline-cache', 'node_modules']);

/** Project-relative paths of files under dir that pass the test, sorted. */
export function filesMatching(dir: string, test: (rel: string) => boolean): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else {
        const rel = relative(dir, p);
        if (test(rel)) out.push(rel);
      }
    }
  };
  walk(dir);
  return out.sort();
}
