import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CACHE_DIR, EvidenceStore, runChecks, type CheckAdapter, type EvidenceView } from '@copperline/checks';
import { applyOps, type Op } from '@copperline/engine';

export interface Delta {
  check: string;
  before: string;
  after: string;
  /** metric: [before, after], only those that moved. */
  metrics: Record<string, [number | null, number | null]>;
  /** Findings that would appear or go away, by key. */
  new_findings: { key: string; message: string }[];
  gone_findings: string[];
}

const shown = (v: EvidenceView | undefined): string => (!v ? 'unknown' : v.stale ? 'unknown' : v.verdict);

/** How a check's result moved between two views. Undefined when nothing did. */
export function delta(before: EvidenceView | undefined, after: EvidenceView): Delta | undefined {
  const metrics: Delta['metrics'] = {};
  for (const k of new Set([...Object.keys(before?.metrics ?? {}), ...Object.keys(after.metrics)])) {
    const a = before?.metrics[k]?.value ?? null;
    const b = after.metrics[k]?.value ?? null;
    if (a !== b) metrics[k] = [a, b];
  }
  const was = new Set((before?.items ?? []).filter((i) => i.severity !== 'info').map((i) => i.key));
  const now = after.items.filter((i) => i.severity !== 'info');
  const new_findings = now.filter((i) => !was.has(i.key)).map((i) => ({ key: i.key!, message: i.message }));
  const gone_findings = [...was].filter((k): k is string => !!k && !now.some((i) => i.key === k));
  const d = { check: after.check, before: shown(before), after: shown(after), metrics, new_findings, gone_findings };
  return d.before === d.after && !Object.keys(metrics).length && !new_findings.length && !gone_findings.length ? undefined : d;
}

export const deltaText = (d: Delta): string => {
  const moved = Object.entries(d.metrics).slice(0, 3).map(([k, [a, b]]) => `${k} ${a ?? '–'}→${b ?? '–'}`);
  return `${d.check}${d.before !== d.after ? ` ${d.before}→${d.after}` : ''}${moved.length ? `, ${moved.join(', ')}` : ''}`
    + `${d.new_findings.length ? `, ${d.new_findings.length} new finding(s)` : ''}${d.gone_findings.length ? `, ${d.gone_findings.length} gone` : ''}`;
};

/**
 * Run ops on a scratch copy of the project and say how the chosen checks would change. The project itself, its
 * history and its git state are never touched.
 */
export async function preview(dir: string, pcbFile: string, ops: Op[], checks: CheckAdapter[], current: EvidenceView[], only: string[]): Promise<{ ran: string[]; deltas: Delta[] }> {
  const scratch = mkdtempSync(join(tmpdir(), 'cl-preview-'));
  try {
    cpSync(dir, scratch, { recursive: true, filter: (src) => !/[/\\](\.git|node_modules|\.copperline-cache)([/\\]|$)/.test(src.slice(dir.length)) });
    void CACHE_DIR;
    const pcb = join(scratch, pcbFile);
    writeFileSync(pcb, applyOps(readFileSync(pcb, 'utf8'), ops));
    const views = await runChecks(scratch, checks, new EvidenceStore(scratch), only);
    const deltas = views.map((v) => delta(current.find((c) => c.check === v.check), v)).filter((d): d is Delta => !!d);
    return { ran: views.map((v) => v.check), deltas };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
