import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { activity, opsSummary } from '../src/describe';
import { jobChange } from '../src/live';
import { History } from '../src/panels/History';
import { RunMenu } from '../src/panels/RunMenu';
import { initial, reduce } from '../src/store';
import type { Change, LayoutJob } from '../src/types';

afterEach(cleanup);
const noop = () => undefined;
const job = (o: Partial<LayoutJob> = {}): LayoutJob => ({ id: 'L1', kind: 'route', title: 'Route', by: { kind: 'agent', name: 'Claude' }, scope: {}, state: 'running', started_ms: 1000,
  progress: 0.4, note: '/I2C_SDA: U1.5 to U9.1', score: { routed: 20, open: 30, failed: 0, vias: 4 }, preview: [{ kind: 'add_track', x1_mm: 1, y1_mm: 1, x2_mm: 2, y2_mm: 1, width_mm: 0.15, layer: 'F.Cu', net: '/A' }], ...o });

describe('layout jobs in the store and on the board', () => {
  it('keep each job by id, newest state wins, and a running one draws what it has done so far as a ghost', () => {
    let s = reduce(initial, { type: 'event', event: { type: 'layout', job: job() } });
    s = reduce(s, { type: 'event', event: { type: 'layout', job: job({ progress: 0.8 }) } });
    expect(s.layout).toHaveLength(1);
    expect(s.layout[0]!.progress).toBe(0.8);
    const g = jobChange(s.layout)!;
    expect(g.id).toBe('job');
    expect(g.ops).toHaveLength(1);
    expect(jobChange([job({ state: 'done', preview: [] })])).toBeNull();
  });
});

describe('the Run menu', () => {
  it('runs a job on the selection, or the whole board, and says which', () => {
    const run = vi.fn();
    const { rerender } = render(<RunMenu selection={{ kind: 'part', ref: 'U6' }} running={null} onRun={run} onStop={noop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    expect(screen.getByText('U6')).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: /Re-route/ }));
    expect(run).toHaveBeenCalledWith('route', { refs: ['U6'], rip_up: true });
    rerender(<RunMenu selection={null} running={null} onRun={run} onStop={noop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    expect(screen.getByText('Whole board')).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Place' }));
    expect(run).toHaveBeenLastCalledWith('place', {});
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Place on both sides' }));
    expect(run).toHaveBeenLastCalledWith('place', { sides: 'both' });
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Place, growing the board' }));
    expect(run).toHaveBeenLastCalledWith('place', { grow: true });
  });

  it('turns into Stop while a job runs', () => {
    const stop = vi.fn();
    render(<RunMenu selection={null} running={job()} onRun={noop} onStop={stop} />);
    fireEvent.click(screen.getByRole('button', { name: /Stop/ }));
    expect(stop).toHaveBeenCalledWith('L1');
  });
});

describe('layout jobs in Activity', () => {
  it('show live while running: what, how far, and the numbers that matter', () => {
    render(<History history={[]} outside={null} now_ms={5000} onAccept={noop} onReject={noop} onDiff={noop} onAdopt={noop} layout={[job()]} />);
    const live = screen.getByRole('status', { name: /Route/ });
    expect(live.textContent).toMatch(/20 routed/);
    expect(live.textContent).toMatch(/30 open/);
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('40');
  });

  it('fold into one line when done, in time order, and open to the details', () => {
    const done = job({ state: 'done', ended_ms: 29_000, summary: 'Route: 54 of 54 connection(s) · DRC 0 → 0', change: 'c9', preview: [], progress: 1, score: { routed: 54, open: 0, failed: 0, vias: 41 } });
    const items = activity([], [], [], [done]);
    expect(items.map((i) => i.kind)).toEqual(['job']);
    render(<History history={[]} outside={null} now_ms={60_000} onAccept={noop} onReject={noop} onDiff={noop} onAdopt={noop} layout={[done]} />);
    const line = screen.getByRole('button', { name: /Route · 54 routed · 28 s/ });
    fireEvent.click(line);
    expect(screen.getByText(/DRC 0 → 0/)).toBeTruthy();
  });

  it('a placement that left parts says they did not fit (not that they were not routed)', () => {
    const done = job({ kind: 'place', title: 'Place', state: 'done', ended_ms: 9_000, summary: 'Place 3 parts', failed: ['U1', 'U2'], preview: [], progress: 1, score: {} });
    render(<History history={[]} outside={null} now_ms={60_000} onAccept={noop} onReject={noop} onDiff={noop} onAdopt={noop} layout={[done]} />);
    fireEvent.click(screen.getByRole('button', { name: /^Place/ }));
    expect(screen.getByText('Did not fit: U1, U2')).toBeTruthy();
  });

  it('a job proposal reads as counts, not hundreds of edits', () => {
    const ops = [...Array.from({ length: 200 }, () => ({ kind: 'add_track', x1_mm: 0, y1_mm: 0, x2_mm: 1, y2_mm: 0, width_mm: 0.15, layer: 'F.Cu', net: '/A' })),
      { kind: 'add_via', x_mm: 0, y_mm: 0, size_mm: 0.6, drill_mm: 0.3, net: '/A' }, { kind: 'delete_track', uuid: 'x' }] as Change['ops'];
    expect(opsSummary(ops)).toBe('200 new tracks · 1 via · 1 removed');
    const c = { id: 'c9', author: { kind: 'agent', name: 'Claude' }, ops, summary: 'Route', state: 'proposed', base_commit: 'abc', created_ms: 1 } as Change;
    render(<History history={[c]} outside={null} now_ms={60_000} onAccept={noop} onReject={noop} onDiff={noop} onAdopt={noop} />);
    expect(screen.getByText('200 new tracks · 1 via · 1 removed')).toBeTruthy();
  });
});
