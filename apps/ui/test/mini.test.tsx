import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Mini } from '../src/viz/Bars';
import type { EvidenceView } from '../src/types';

afterEach(cleanup);

const view = (n: number, o: object = {}) => ({
  kind: 'drc', verdict: 'fail', stale: false, metrics: {}, table: undefined,
  ...o, items: Array.from({ length: n }, (_, i) => ({ severity: i % 3 ? 'warning' : 'error', message: `m${i}` })),
}) as unknown as EvidenceView;

describe('the small picture under a result', () => {
  it('keeps many issues to one short row of dots plus a count, so it never wraps onto the text above', () => {
    const { container } = render(<Mini v={view(137)} />);
    const dots = container.querySelectorAll('.dot');
    expect(dots.length).toBeLessThanOrEqual(6);
    expect(container.textContent).toContain('+131');
  });
  it('draws many pass/fail results as one split bar instead of a tick each', () => {
    const rows = Array.from({ length: 47 }, (_, i) => [`t${i}`, i < 39 ? 'pass' : 'fail']);
    const { container } = render(<Mini v={view(0, { table: { columns: ['Test', 'Result'], rows } })} />);
    expect(container.querySelectorAll('.tick').length).toBe(0);
    const ok = container.querySelector('.passfail .ok') as HTMLElement;
    expect(ok.style.width).toBe(`${(39 / 47) * 100}%`);
  });
  it('keeps a tick per result when there are few', () => {
    const rows = [['a', 'pass'], ['b', 'fail']];
    const { container } = render(<Mini v={view(0, { table: { columns: ['Test', 'Result'], rows } })} />);
    expect(container.querySelectorAll('.tick').length).toBe(2);
  });
  it('shows every dot when there are few', () => {
    const { container } = render(<Mini v={view(5)} />);
    expect(container.querySelectorAll('.dot').length).toBe(5);
    expect(container.textContent).toBe('');
  });
});
