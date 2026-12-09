import type { Change, EvidenceView } from '../src/types';

export const ev = (over: Partial<EvidenceView>): EvidenceView => ({
  check: 'drc', title: 'DRC', inputs_hash: 'h', verdict: 'pass', stale: false, regressions: [], ran_ms: 1, duration_ms: 1, assumptions: [], items: [],
  metrics: { errors: { value: 0, unit: '', limit: 0, better: 'lower' }, unwaived_warnings: { value: 0, unit: '', limit: 0, better: 'lower' } },
  ...over,
});

export const change = (over: Partial<Change>): Change => ({
  id: 'c1', author: { kind: 'agent', name: 'Claude Code' }, ops: [{ kind: 'move_part', ref: 'U6', x_mm: 150, y_mm: 120, rot_deg: 0 }],
  summary: 'Give U6 more room', state: 'proposed', base_commit: 'abc', created_ms: 1000, ...over,
});
