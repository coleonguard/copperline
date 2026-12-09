import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { activity } from '../src/describe';
import { History } from '../src/panels/History';
import { initial, reduce } from '../src/store';
import type { Thread, ToolCall } from '../src/types';

afterEach(cleanup);
const noop = () => undefined;
const call = (id: string, at: number, o: Partial<ToolCall> = {}): ToolCall => ({ id, agent: 'Claude', name: 'get_part', kind: 'read', target: 'U6', state: 'done', started_ms: at, ms: 120, ...o });
const general = (msgs: [string, 'person' | 'agent', number][]): Thread => ({ id: 'g', anchor: null, resolved: false,
  messages: msgs.map(([text, who, at], i) => ({ id: `m${i}`, author: who === 'person' ? { kind: 'person' } : { kind: 'agent', name: 'Claude' }, text, at_ms: at, actions: [] })), created_ms: 0 } as unknown as Thread);

describe('activity', () => {
  it('reads oldest first and gathers an agent\'s calls between messages into one piece of work', () => {
    const t = general([['Is U6 too close?', 'person', 1000], ['Yes, 0.6 mm', 'agent', 5000], ['Move it', 'person', 6000]]);
    const items = activity([], [t], [call('a', 2000), call('b', 2500, { name: 'preview' }), call('c', 7000), call('d', 7100, { state: 'running', ms: undefined })]);
    expect(items.map((i) => (i.kind === 'work' ? `work:${i.calls.map((c) => c.id).join('')}` : i.kind === 'message' ? i.message.text : i.kind))).toEqual(
      ['Is U6 too close?', 'work:ab', 'Yes, 0.6 mm', 'Move it', 'work:cd']);
    const last = items.at(-1)!;
    expect(last.kind === 'work' && last.running).toBe(true);
  });
});

describe('edits made while working', () => {
  it('stay inside the piece of work instead of splitting it', () => {
    const t = general([['Route it', 'person', 1000], ['Done', 'agent', 9000]]);
    const edit = (id: string, at: number) => ({ id, author: { kind: 'agent', name: 'Claude' }, ops: [], summary: 'Route stub', state: 'applied', created_ms: at, base_commit: 'x', commit: 'abc1234' }) as never;
    const items = activity([edit('e1', 2600), edit('e2', 3600)], [t], [call('a', 2000), call('b', 2500, { name: 'add_track' }), call('c', 3500, { name: 'add_track' })]);
    expect(items.map((i) => i.kind)).toEqual(['message', 'work', 'message']);
    const w = items[1]!;
    expect(w.kind === 'work' && w.changes.map((c) => c.id)).toEqual(['e1', 'e2']);
    render(<History history={[edit('e1', 2600), edit('e2', 3600)]} outside={null} now_ms={60_000} onAccept={noop} onReject={noop} onDiff={noop} onAdopt={noop} threads={[t]} listening
      tools={[call('a', 2000), call('b', 2500, { name: 'add_track' }), call('c', 3500, { name: 'add_track' })]} onMessage={noop} />);
    expect(screen.getByRole('button', { name: /3 steps · 2 edits/ })).toBeTruthy();
  });
});

describe('agent work in the Activity column', () => {
  const t = general([['Is U6 too close?', 'person', 1000], ['Yes, 0.6 mm', 'agent', 5000]]);
  it('collapses finished work into one line that opens to the calls', () => {
    render(<History history={[]} outside={null} now_ms={60_000} onAccept={noop} onReject={noop} onDiff={noop} onAdopt={noop} threads={[t]} listening
      tools={[call('a', 2000), call('b', 2500, { name: 'run_checks', target: 'drc', ms: 2100 }), call('c', 3000, { state: 'error', error: 'no part X' })]} onMessage={noop} />);
    const line = screen.getByRole('button', { name: /3 steps/ });
    expect(line.textContent).toMatch(/1 failed/);
    expect(screen.queryByText('run_checks')).toBeNull();
    fireEvent.click(line);
    expect(screen.getByText('run_checks')).toBeTruthy();
    expect(screen.getByText('drc')).toBeTruthy();
  });

  it('shows work in progress live, with the running call', () => {
    render(<History history={[]} outside={null} now_ms={3100} onAccept={noop} onReject={noop} onDiff={noop} onAdopt={noop} threads={[general([['Hi', 'person', 1000]])]}
      listening={false} agentName="Claude" tools={[call('a', 2000), call('b', 3000, { name: 'preview', target: '1 edit', state: 'running', ms: undefined })]} onMessage={noop} />);
    expect(screen.getByRole('status', { name: /Claude is working/ })).toBeTruthy();
    expect(screen.getByText('preview')).toBeTruthy();
    expect(screen.getByText('get_part')).toBeTruthy();
  });

  it('shows the agent picked up a message before its first call', () => {
    render(<History history={[]} outside={null} now_ms={2000} onAccept={noop} onReject={noop} onDiff={noop} onAdopt={noop} threads={[general([['Hi', 'person', 1000]])]}
      listening={false} agentName="Claude" agents={[{ name: 'Claude', last_seen_ms: 1500 }]} tools={[]} onMessage={noop} />);
    expect(screen.getByRole('status', { name: /Claude is thinking/ })).toBeTruthy();
  });
});

describe('store', () => {
  it('keeps tool calls by id and what an agent is trying', () => {
    let s = reduce(initial, { type: 'event', event: { type: 'tool', call: call('a', 1, { state: 'running', ms: undefined }) } });
    s = reduce(s, { type: 'event', event: { type: 'tool', call: call('a', 1) } });
    expect(s.tools).toEqual([call('a', 1)]);
    s = reduce(s, { type: 'event', event: { type: 'trying', agent: 'Claude', ops: [{ kind: 'move_part', ref: 'U6', x_mm: 1, y_mm: 2, rot_deg: 0 }], at_ms: 5 } });
    expect(s.trying?.ops).toHaveLength(1);
  });
});

describe('chat grouping', () => {
  it('names the sender once for back-to-back messages', () => {
    const t = general([['Routed it.', 'agent', 5000], ['', 'agent', 5100], ['Thanks', 'person', 9000]]);
    t.messages[1]!.actions = [{ label: 'Move it' }] as never;
    render(<History history={[]} outside={null} now_ms={10_000} onAccept={noop} onReject={noop} onDiff={noop} onAdopt={noop} threads={[t]} listening onMessage={noop} />);
    expect(screen.getAllByText('Claude')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Move it' })).toBeTruthy();
  });
});
