import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { History } from '../src/panels/History';
import { ResultsStrip } from '../src/panels/ResultsStrip';
import { change, ev } from './fixtures';

afterEach(cleanup);
const noop = () => undefined;

describe('ResultsStrip', () => {
  it('shows stale evidence as unknown, never pass', () => {
    render(<ResultsStrip evidence={[ev({ stale: true, verdict: 'pass' })]} />);
    expect(screen.getByText('unknown')).toBeTruthy();
    expect(screen.queryByText('pass')).toBeNull();
  });

  it('shows every verdict as unknown while the studio is unreachable', () => {
    render(<ResultsStrip evidence={[ev({ verdict: 'pass' })]} connected={false} />);
    expect(screen.getByText('unknown')).toBeTruthy();
    expect(screen.queryByText('pass')).toBeNull();
  });

  it('marks a metric that got worse', () => {
    render(<ResultsStrip evidence={[ev({ regressions: ['errors'] })]} />);
    expect(screen.getByText('worse')).toBeTruthy();
  });
});

describe('History', () => {
  it('offers Accept on an agent proposal', () => {
    const onAccept = vi.fn();
    render(<History history={[change({ id: 'p1' })]} outside={null} onAccept={onAccept} onReject={noop} onDiff={noop} onAdopt={noop} now_ms={2000} />);
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    expect(onAccept).toHaveBeenCalledWith('p1');
  });

  it('offers no Accept on an out-of-date proposal', () => {
    render(<History history={[change({ state: 'out_of_date', reason: 'the board changed outside the studio' })]} outside={null} onAccept={noop} onReject={noop} onDiff={noop} onAdopt={noop} now_ms={2000} />);
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(screen.getByText(/out of date/i)).toBeTruthy();
  });

  it('shows the outside-edit banner with Adopt', () => {
    const onAdopt = vi.fn();
    render(<History history={[]} outside={change({ id: 'outside-1', author: { kind: 'outside' }, ops: [] })} onAccept={noop} onReject={noop} onDiff={noop} onAdopt={onAdopt} now_ms={2000} />);
    fireEvent.click(screen.getByRole('button', { name: 'Adopt' }));
    expect(onAdopt).toHaveBeenCalled();
  });
});
