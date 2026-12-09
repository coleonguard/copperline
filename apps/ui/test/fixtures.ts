import type { Change, EvidenceView } from '../src/types';

export const ev = (over: Partial<EvidenceView>): EvidenceView => ({
  check: 'drc', title: 'DRC', inputs_hash: 'h', verdict: 'pass', stale: false, regressions: [], ran_ms: 1, duration_ms: 1, assumptions: [], items: [], headline: { value: '0', unit: 'issues' },
  metrics: { errors: { value: 0, unit: '', limit: 0, better: 'lower' }, unwaived_warnings: { value: 0, unit: '', limit: 0, better: 'lower' } },
  ...over,
});

export const change = (over: Partial<Change>): Change => ({
  id: 'c1', author: { kind: 'agent', name: 'Claude Code' }, ops: [{ kind: 'move_part', ref: 'U6', x_mm: 150, y_mm: 120, rot_deg: 0 }],
  summary: 'Give U6 more room', state: 'proposed', base_commit: 'abc', created_ms: 1000, ...over,
});

import type { Thread } from '../src/types';
export const thread = (over: Partial<Thread>): Thread => ({
  id: 't1', anchor: { ref: 'U6' }, resolved: false, created_ms: 2000,
  messages: [{ id: 'm1', author: { kind: 'person' }, text: 'Too close to J9?', at_ms: 2000, actions: [] }], ...over,
});
