export type Verdict = 'pass' | 'fail' | 'needs_bench' | 'unknown';
export interface Metric { value: number; unit: string; limit?: number; better: 'higher' | 'lower' }
export interface EvidenceItem { severity: 'error' | 'warning' | 'info'; message: string; ref?: string; x_mm?: number; y_mm?: number }
/** Detail rows for the results drawer (SPICE cases, power loads, the BOM). */
export interface Table { columns: string[]; rows: (string | number)[][] }
export interface Evidence {
  check: string;
  inputs_hash: string;
  verdict: Verdict;
  metrics: Record<string, Metric>;
  items: EvidenceItem[];
  assumptions: string[];
  table?: Table;
  /** The date of the outside data the check used, e.g. the JLCPCB stock snapshot. */
  as_of?: string;
  ran_ms: number;
  duration_ms: number;
}
export interface EvidenceView extends Evidence {
  title: string;
  stale: boolean;
  /** Metric keys that got worse since the previous passing run while still within their limit. */
  regressions: string[];
}
/** What a check reports; the runner adds the bookkeeping fields. */
export type CheckResult = Pick<Evidence, 'verdict' | 'metrics' | 'items' | 'assumptions' | 'table' | 'as_of'>;
export interface CheckAdapter {
  id: string;
  title: string;
  /** Project-relative paths of every file the check reads. */
  inputs(dir: string): Promise<string[]>;
  run(dir: string): Promise<CheckResult>;
}
