import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '../../..');
/** Everything the sweep writes: git-ignored, a local loop. */
export const OUT = process.env.UI_SWEEP_OUT ?? join(ROOT, '.ui-sweep');
export const RUN = join(OUT, 'run');
export const BASELINES = join(OUT, 'baselines');

export type Severity = 'high' | 'medium' | 'low' | 'info';

export type Finding = {
  /** Which tool found it: invariants, axe, console, monkey, qa-agent, explorbot, visual, review. */
  source: string;
  kind: string;
  severity: Severity;
  /** Scenario and test that reached the state. */
  scenario: string;
  test?: string;
  /** The state's id: its screenshot lives at run/shots/<state>.png. */
  state?: string;
  url?: string;
  selector?: string;
  message: string;
  /** Box in CSS pixels on the screenshot, to draw on the contact sheet. */
  box?: { x: number; y: number; w: number; h: number };
  extra?: Record<string, unknown>;
};

export type StateRecord = {
  state: string;
  scenario: string;
  test: string;
  url: string;
  viewport: { width: number; height: number };
  shot: string;
  title: string;
  at: number;
};

function append(file: string, row: unknown) {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, JSON.stringify(row) + '\n');
}

export const record = {
  finding: (f: Finding) => append(join(RUN, 'findings.jsonl'), f),
  state: (s: StateRecord) => append(join(RUN, 'states.jsonl'), s),
};

export function readJsonl<T>(file: string): T[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as T);
}

const RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2, info: 3 };

/**
 * One finding per problem: the same kind on the same element in the same scenario is one problem, however
 * many states or tools saw it. Keeps the worst severity, the first screenshot, and counts the sightings.
 */
export function merge(all: Finding[]): (Finding & { seen: number; sources: string[] })[] {
  const by = new Map<string, Finding & { seen: number; sources: string[] }>();
  for (const f of all) {
    const key = [f.kind, f.scenario, f.selector ?? f.message].join('|');
    const had = by.get(key);
    if (!had) { by.set(key, { ...f, seen: 1, sources: [f.source] }); continue; }
    had.seen++;
    if (!had.sources.includes(f.source)) had.sources.push(f.source);
    if (RANK[f.severity] < RANK[had.severity]) had.severity = f.severity;
  }
  return [...by.values()].sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.kind.localeCompare(b.kind));
}
