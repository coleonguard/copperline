import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Waiver { check: string; type: string; max: number; match?: string[]; why: string }
export interface Violation { type: string; severity: string; description: string; details: string[] }

export const WAIVERS_FILE = 'copperline/waivers.json';

export function loadWaivers(dir: string, check: string): Waiver[] {
  const p = join(dir, WAIVERS_FILE);
  if (!existsSync(p)) return [];
  return ((JSON.parse(readFileSync(p, 'utf8')) as { waivers?: Waiver[] }).waivers ?? []).filter((w) => w.check === check);
}

/** Split warnings into waived (each waiver covers at most max of its type) and unwaived. Errors are never waived. */
export function applyWaivers(violations: Violation[], waivers: Waiver[]): { waived: [Violation, Waiver][]; unwaived: Violation[] } {
  const used = new Map<Waiver, number>();
  const waived: [Violation, Waiver][] = [];
  const unwaived: Violation[] = [];
  for (const v of violations) {
    const text = [v.description, ...v.details].join('\n');
    const w = v.severity === 'warning' ? waivers.find((x) => x.type === v.type && (used.get(x) ?? 0) < x.max && (x.match ?? []).every((m) => text.includes(m))) : undefined;
    if (w) { used.set(w, (used.get(w) ?? 0) + 1); waived.push([v, w]); } else unwaived.push(v);
  }
  return { waived, unwaived };
}
