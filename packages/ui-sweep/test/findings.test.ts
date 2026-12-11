import { describe, expect, it } from 'vitest';
import { type Finding, merge } from '../src/findings';

const f = (o: Partial<Finding>): Finding => ({ source: 'invariants', kind: 'covered', severity: 'low', scenario: 's', message: 'm', ...o });

describe('merging findings', () => {
  it('one problem per kind, scenario and element, worst severity kept, sources listed', () => {
    const out = merge([
      f({ selector: '#a' }),
      f({ selector: '#a', severity: 'high', source: 'monkey' }),
      f({ selector: '#b' }),
      f({ selector: '#a', scenario: 'other' }),
    ]);
    expect(out).toHaveLength(3);
    expect(out[0]).toMatchObject({ selector: '#a', scenario: 's', severity: 'high', seen: 2, sources: ['invariants', 'monkey'] });
  });

  it('sorts by severity', () => {
    expect(merge([f({ severity: 'info', message: '1' }), f({ severity: 'medium', message: '2' })]).map((x) => x.severity)).toEqual(['medium', 'info']);
  });
});
