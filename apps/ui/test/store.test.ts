import { describe, expect, it } from 'vitest';
import { initial, reduce } from '../src/store';
import { change, ev } from './fixtures';

const board = { layers: [], outline: [], footprints: [], tracks: [], vias: [], zones: [], nets: [], marks: [] };
const loaded = reduce(initial, { type: 'loaded', state: { project: { name: 'TL-SN-002', dir: '/x' }, mode: 'watch', board, history: [], outside: null, evidence: [ev({})], threads: [], listening: false } });

describe('reduce', () => {
  it('puts new changes first and updates existing ones in place', () => {
    let s = reduce(loaded, { type: 'event', event: { type: 'change', change: change({ id: 'a' }) } });
    s = reduce(s, { type: 'event', event: { type: 'change', change: change({ id: 'b' }) } });
    s = reduce(s, { type: 'event', event: { type: 'change', change: change({ id: 'a', state: 'applied' }) } });
    expect(s.history.map((c) => [c.id, c.state])).toEqual([['b', 'proposed'], ['a', 'applied']]);
  });

  it('keeps an outside edit in the banner until it is adopted', () => {
    const outside = change({ id: 'outside-1', author: { kind: 'outside' }, ops: [], summary: 'Edited outside the studio' });
    let s = reduce(loaded, { type: 'event', event: { type: 'change', change: outside } });
    expect(s.outside?.id).toBe('outside-1');
    expect(s.history).toHaveLength(0);
    s = reduce(s, { type: 'event', event: { type: 'change', change: { ...outside, state: 'applied' } } });
    expect(s.outside).toBeNull();
    expect(s.history[0]!.id).toBe('outside-1');
  });

  it('drops the banner without a history entry when the outside edit is undone', () => {
    const outside = change({ id: 'outside-2', author: { kind: 'outside' }, ops: [], summary: 'Edited outside the studio' });
    let s = reduce(loaded, { type: 'event', event: { type: 'change', change: outside } });
    s = reduce(s, { type: 'event', event: { type: 'change', change: { ...outside, state: 'rejected' } } });
    expect(s.outside).toBeNull();
    expect(s.history).toHaveLength(0);
  });

  it('replaces evidence for one check and remembers the previous board', () => {
    let s = reduce(loaded, { type: 'event', event: { type: 'evidence', evidence: ev({ verdict: 'fail' }) } });
    expect(s.evidence).toHaveLength(1);
    expect(s.evidence[0]!.verdict).toBe('fail');
    const next = { ...board, nets: ['/GND'] };
    s = reduce(s, { type: 'event', event: { type: 'board', board: next } });
    expect(s.board).toBe(next);
    expect(s.prevBoard).toBe(board);
  });

  it('records the focus time so the agent status can fade', () => {
    const s = reduce(loaded, { type: 'event', event: { type: 'focus', note: 'Checking SDA' }, now_ms: 5000 });
    expect(s.focus).toEqual({ note: 'Checking SDA', at_ms: 5000 });
  });

  it('keeps a newer result when an older state snapshot arrives late, and never revives a stale one', () => {
    const snap = (evidence: ReturnType<typeof ev>[]) => ({ type: 'loaded' as const, state: { project: { name: 'TL-SN-002', dir: '/x' }, mode: 'watch' as const, board, history: [], outside: null, evidence, threads: [], listening: false } });
    const old = ev({ check: 'magnet', verdict: 'unknown', stale: true, ran_ms: 0 });
    const fresh = ev({ check: 'magnet', verdict: 'pass', stale: false, ran_ms: 2000 });
    let s = reduce(initial, snap([old]));
    s = reduce(s, { type: 'event', event: { type: 'evidence', evidence: fresh } });
    s = reduce(s, snap([old])); // the first request's answer, overtaken by the event
    expect(s.evidence[0]!.verdict).toBe('pass');
    // Same run, but the board changed: the stale view wins a tie, so the old verdict is not shown as current.
    s = reduce(s, { type: 'event', event: { type: 'evidence', evidence: { ...fresh, stale: true } } });
    s = reduce(s, snap([fresh]));
    expect(s.evidence[0]!.stale).toBe(true);
    // A genuinely newer run replaces it.
    s = reduce(s, snap([{ ...fresh, ran_ms: 3000 }]));
    expect(s.evidence[0]).toMatchObject({ stale: false, ran_ms: 3000 });
  });
});
