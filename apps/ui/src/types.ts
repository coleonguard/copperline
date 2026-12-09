export type { Board, Footprint, Layer, Pad, Pt, Track, Via, Zone } from '@copperline/kicad-format';
export type { Author, Change, EngineEvent, Mode, Op } from '@copperline/engine';
export type { EvidenceItem, EvidenceView, Metric, Verdict } from '@copperline/checks';
import type { Board } from '@copperline/kicad-format';
import type { Change, EngineEvent, Mode } from '@copperline/engine';
import type { EvidenceView } from '@copperline/checks';

export type StreamEvent = EngineEvent | { type: 'evidence'; evidence: EvidenceView };
export type Selection = { kind: 'part'; ref: string } | { kind: 'net'; name: string } | { kind: 'track'; uuid: string } | null;
export interface StudioSnapshot {
  project: { name: string; dir: string };
  mode: Mode;
  board: Board;
  history: Change[];
  outside: Change | null;
  evidence: EvidenceView[];
}
