export type { Board, Footprint, Layer, Pad, Pt, Track, Via, Zone } from '@copperline/kicad-format';
export type { Action as ThreadAction, Anchor, Author, Change, EngineEvent, Message, Mode, Op, ScreenContext, Thread } from '@copperline/engine';
export type { Chart, ChartPanel, EvidenceItem, Field, EvidenceView, Metric, Table, Verdict } from '@copperline/checks';
import type { Board } from '@copperline/kicad-format';
import type { Change, EngineEvent, Mode, Thread } from '@copperline/engine';
import type { EvidenceView } from '@copperline/checks';

export interface Presence { name: string; session?: string; last_seen_ms: number; focus?: string }
/** One agent tool call as the studio reports it: running, then done or error. */
export interface ToolCall { id: string; agent: string; name: string; kind: string; target?: string; addresses?: string[]; state: 'running' | 'done' | 'error'; started_ms: number; ms?: number; error?: string }
export interface Trying { agent: string; ops: import('./types').Op[]; at_ms: number }
export type StreamEvent = EngineEvent | { type: 'evidence'; evidence: EvidenceView } | { type: 'listening'; listening: boolean } | { type: 'presence'; agents: Presence[] }
  | { type: 'tool'; call: ToolCall } | { type: 'trying'; agent: string; ops: import('./types').Op[]; at_ms: number };
export type Selection = { kind: 'part'; ref: string } | { kind: 'net'; name: string } | { kind: 'track'; uuid: string } | null;
export interface StudioSnapshot {
  project: { name: string; dir: string };
  mode: Mode;
  board: Board;
  history: Change[];
  outside: Change | null;
  evidence: EvidenceView[];
  threads: Thread[];
  listening: boolean;
  agents?: Presence[];
  tools?: ToolCall[];
}
export interface FabExport { zip: string; files: string[]; parts_placed: number; not_assembled: number; download: string }
export interface Placed3d { ref: string; lcsc: string; source: string; placed_by: string; matrix: number[]; rms_mm: number; url: string }
export interface Board3dInfo {
  hash: string; models: number; missing: string[]; url: string;
  /** Parts KiCad had no model for, filled from fetched EasyEDA models (placed by pad matching). */
  parts?: Placed3d[];
  /** Parts still without a model, and why. */
  unplaced?: { ref: string; reason: string }[];
}
