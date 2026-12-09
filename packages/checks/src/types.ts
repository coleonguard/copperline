export type Verdict = 'pass' | 'fail' | 'needs_bench' | 'unknown';
export interface Metric { value: number; unit: string; limit?: number; better: 'higher' | 'lower' }
export interface EvidenceItem { severity: 'error' | 'warning' | 'info'; message: string; ref?: string; x_mm?: number; y_mm?: number }
/**
 * Detail rows for the results drawer (SPICE cases, power loads, the BOM). `refs` and `nets`, when present, have
 * one entry per row: the parts and nets that row is about, matched by name from the board (never by position).
 */
export interface Table { columns: string[]; rows: (string | number)[][]; refs?: string[][]; nets?: string[][] }
export interface ChartPoint { x: number; y: number; label: string }
/** One unit's traces over time (seconds) for one table row; marks are where a measurement landed. */
export interface ChartPanel { unit: 'V' | 'A'; series: { name: string; points: [number, number][] }[]; marks: ChartPoint[] }
export interface Chart { row: number; x_unit: 's'; panels: ChartPanel[] }
export interface Evidence {
  check: string;
  inputs_hash: string;
  verdict: Verdict;
  metrics: Record<string, Metric>;
  items: EvidenceItem[];
  assumptions: string[];
  table?: Table;
  /** Waveforms for table rows that were simulated (SPICE). */
  charts?: Chart[];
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
export type CheckResult = Pick<Evidence, 'verdict' | 'metrics' | 'items' | 'assumptions' | 'table' | 'charts' | 'as_of'>;
export interface CheckAdapter {
  id: string;
  title: string;
  /** Project-relative paths of every file the check reads. */
  inputs(dir: string): Promise<string[]>;
  run(dir: string): Promise<CheckResult>;
}
