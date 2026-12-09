import { describe, expect, it } from 'vitest';
import { timeline } from '../src/describe';
import { initial, reduce } from '../src/store';
import { change, ev, thread } from './fixtures';

const board = { layers: [], outline: [], footprints: [], tracks: [], vias: [], zones: [], nets: [], marks: [] };
const loaded = reduce(initial, { type: 'loaded', state: { project: { name: 'TL-SN-002', dir: '/x' }, mode: 'watch', board, history: [], outside: null,
  evidence: [ev({})], threads: [thread({})], listening: true } });

describe('threads in the store', () => {
  it('loads threads and whether an agent is listening', () => {
    expect(loaded.threads).toHaveLength(1);
    expect(loaded.listening).toBe(true);
    expect(reduce(loaded, { type: 'event', event: { type: 'listening', listening: false } }).listening).toBe(false);
  });

  it('updates a thread in place and adds new ones', () => {
    let s = reduce(loaded, { type: 'event', event: { type: 'thread', thread: thread({ resolved: true }) } });
    expect(s.threads).toEqual([expect.objectContaining({ id: 't1', resolved: true })]);
    s = reduce(s, { type: 'event', event: { type: 'thread', thread: thread({ id: 't2' }) } });
    expect(s.threads.map((t) => t.id)).toEqual(['t1', 't2']);
  });

  it('ignores a late, older copy of a thread', () => {
    const newer = thread({ messages: [...thread({}).messages, { id: 'm2', author: { kind: 'agent', name: 'C' }, text: 'Reply', at_ms: 3, actions: [] }] });
    let s = reduce(loaded, { type: 'event', event: { type: 'thread', thread: newer } });
    s = reduce(s, { type: 'event', event: { type: 'thread', thread: thread({}) } });
    expect(s.threads[0]!.messages).toHaveLength(2);
  });

  it('opens a check drawer when the agent focuses on a finding', () => {
    const s = reduce(loaded, { type: 'event', event: { type: 'focus', note: 'Look at this', check: 'drc', item: 2 }, now_ms: 5 });
    expect(s.drawer).toEqual({ check: 'drc', item: 2 });
    expect(reduce(s, { type: 'drawer', drawer: null }).drawer).toBeNull();
  });

  it('opens a thread and enters comment mode', () => {
    let s = reduce(loaded, { type: 'openThread', id: 't1' });
    expect(s.openThread).toBe('t1');
    s = reduce(s, { type: 'commentMode', on: true });
    expect(s.commentMode).toBe(true);
    expect(s.openThread).toBeNull();
  });
});

describe('timeline', () => {
  it('merges changes and thread messages, newest first, with proposals separate', () => {
    const items = timeline(
      [change({ id: 'p', state: 'proposed', created_ms: 5000 }), change({ id: 'a', state: 'applied', created_ms: 1000, commit: 'abc' })],
      [thread({})],
    );
    expect(items.map((i) => i.kind === 'change' ? `c:${i.change.id}` : `t:${i.thread.id}`)).toEqual(['t:t1', 'c:a']);
  });

  it('leaves out the choices not taken in a thread', () => {
    const items = timeline([change({ id: 'r', state: 'rejected', thread: 't1', reason: 'chose "Left"' }), change({ id: 'x', state: 'rejected', reason: 'no' })], []);
    expect(items.map((i) => i.kind === 'change' && i.change.id)).toEqual(['x']);
  });

  it('places a thread by its latest message and keeps resolved threads', () => {
    const t = thread({ resolved: true, messages: [...thread({}).messages, { id: 'm2', author: { kind: 'agent', name: 'C' }, text: 'Fixed', at_ms: 9000, actions: [] }] });
    const items = timeline([change({ id: 'a', state: 'applied', created_ms: 5000 })], [t]);
    expect(items[0]).toMatchObject({ kind: 'thread', at_ms: 9000 });
  });
});
