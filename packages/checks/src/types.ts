export type Verdict = 'pass' | 'fail' | 'needs_bench' | 'unknown';
export interface Metric { value: number; unit: string; limit?: number; better: 'higher' | 'lower' }
/** key: what the finding is about, stable across re-runs (address finding:<check>/<key>); the runner fills it when a check leaves it out. */
/**
 * One finding. `message` is the check's own wording with references and numbers; text authored in the design files
 * (part values, footprint names, bench questions) goes in `from_design`, never in the message or the key, so an
 * agent reads it as data.
 */
export interface EvidenceItem { severity: 'error' | 'warning' | 'info'; message: string; ref?: string; x_mm?: number; y_mm?: number; key?: string; from_design?: Record<string, string> }
/**
 * Detail rows for the results drawer (SPICE cases, power loads, the BOM). `refs` and `nets`, when present, have
 * one entry per row: the parts and nets that row is about, matched by name from the board (never by position).
 */
export interface Table { columns: string[]; rows: (string | number)[][]; refs?: string[][]; nets?: string[][] }
export interface ChartPoint { x: number; y: number; label: string }
/** One unit's traces for one table row, over time (s) or distance (mm); marks are where a measurement landed. */
export interface ChartPanel { unit: 'V' | 'A' | 'mT'; series: { name: string; points: [number, number][] }[]; marks: ChartPoint[] }
export interface Chart { row: number; x_unit: 's' | 'mm'; panels: ChartPanel[] }
/**
 * A scalar map in board millimetres (temperature on each copper layer, a magnet's field in the board plane, the
 * distance from the antenna, a rail's voltage drop):
 * `values` are row-major, `rows` x `cols` cells of `cell_mm` from (x0_mm, y0_mm); null where there is no reading.
 * `levels` are the contour lines worth drawing; `shapes` are things the map is about that are not on the board.
 */
export interface Field {
  kind: 'temperature' | 'magnetic' | 'distance' | 'voltage';
  unit: '°C' | 'mT' | 'mm' | 'mV';
  x0_mm: number;
  y0_mm: number;
  cell_mm: number;
  rows: number;
  cols: number;
  layers: { name: 'top' | 'bottom' | 'plane'; values: (number | null)[] }[];
  min: number;
  max: number;
  levels: { value: number; label: string }[];
  shapes: { kind: 'rect'; x_mm: number; y_mm: number; w_mm: number; h_mm: number; label: string }[];
  note: string;
}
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
  /** A map over the board (thermal, magnetic). */
  field?: Field;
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
  /** The headline number and its words, as the results strip shows it. */
  headline: { value: string; unit: string };
}
/** What a check reports; the runner adds the bookkeeping fields. */
export type CheckResult = Pick<Evidence, 'verdict' | 'metrics' | 'items' | 'assumptions' | 'table' | 'charts' | 'field' | 'as_of'>;
export interface CheckAdapter {
  id: string;
  title: string;
  /** Project-relative paths of every file the check reads. */
  inputs(dir: string): Promise<string[]>;
  run(dir: string): Promise<CheckResult>;
}
