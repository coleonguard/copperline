import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_CHECKS, EvidenceStore, findingKey, headlineFor, runChecks, withKeys, type CheckAdapter, type Evidence } from '../src/index.js';

const ev = (check: string, metrics: Evidence['metrics']): Evidence =>
  ({ check, metrics, inputs_hash: 'h', verdict: 'pass', items: [], assumptions: [], ran_ms: 0, duration_ms: 0 });
const m = (value: number, unit: string, better: 'lower' | 'higher' = 'lower', limit?: number) => ({ value, unit, better, ...(limit === undefined ? {} : { limit }) });

describe('finding keys', () => {
  it('ignore the numbers, so a re-run with new values keeps the key', () => {
    const a = findingKey({ severity: 'error', ref: 'R70', message: '/VSYS sags 60.5 mV (2.8 % of 2.2 V), over 3 %' });
    const b = findingKey({ severity: 'error', ref: 'R70', message: '/VSYS sags 91.2 mV (4.1 % of 2.2 V), over 3 %' });
    expect(a).toBe(b);
    expect(a).toMatch(/^r70-vsys-sags/);
    expect(a).not.toMatch(/60|91/);
  });
  it('keep part names that contain digits', () => {
    expect(findingKey({ severity: 'warning', message: 'U6 is 3.4 mm from H2' })).toBe('u6-is-from-h2');
  });
  it('are unique within a result and kept when the check set one', () => {
    const items = withKeys([
      { severity: 'error', message: 'Clearance 0.1 mm', ref: 'U6' },
      { severity: 'error', message: 'Clearance 0.12 mm', ref: 'U6' },
      { severity: 'info', message: 'mine', key: 'custom' } as never,
    ]);
    expect(items.map((i) => i.key)).toEqual(['u6-clearance', 'u6-clearance-2', 'custom']);
  });
  it('are on every item the runner stores', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cl-keys-'));
    const fake: CheckAdapter = { id: 'fake', title: 'Fake', inputs: async () => [], run: async () => ({ verdict: 'fail', metrics: {}, assumptions: [],
      items: [{ severity: 'error', message: 'Bad thing at 3 mm', ref: 'U1' }] }) };
    const [v] = await runChecks(dir, [fake], new EvidenceStore(dir));
    expect(v!.items[0]!.key).toBe('u1-bad-thing-at');
    expect(v!.headline).toEqual({ value: '—', unit: '' });
  });
});

describe('headlines live with the checks', () => {
  it('every registered check has one', () => {
    for (const c of ALL_CHECKS) expect(typeof headlineFor(c.id)).toBe('function');
  });
  it.each([
    ['rails', { worst_drop_pct: m(2.75, '%'), worst_drop_mv: m(60.5, 'mV') }, { value: '60.5', unit: 'mV worst rail drop' }],
    ['antenna', { nearest_large_mm: m(0.8, 'mm', 'higher'), copper_in_keepout: m(0, '') }, { value: '0.8', unit: 'mm to nearest large part' }],
    ['thermal', { board_max_c: m(43.1, '°C'), hottest_tj_c: m(46.9, '°C', 'lower', 115) }, { value: '46.9', unit: '°C hottest part' }],
    ['magnet', { touching_mt: m(90.4, 'mT'), close_gap_mm: m(6.4, 'mm', 'higher', 5) }, { value: '6.4', unit: 'mm door gap closes' }],
    ['drc', { errors: m(1, ''), unwaived_warnings: m(2, '') }, { value: '3', unit: 'issues' }],
    ['spice', { cases: m(8, ''), failing_cases: m(0, '') }, { value: '8', unit: '/ 8 cases pass' }],
    ['power', { sleep_ua: m(31.94, 'µA') }, { value: '31.9', unit: 'µA asleep' }],
    ['stock', { parts_short: m(0, '') }, { value: '0', unit: 'parts short' }],
  ])('%s', (id, metrics, want) => {
    expect(headlineFor(id)(ev(id, metrics))).toEqual(want);
  });
});

describe('keys of findings that differ only by pad', () => {
  const drc = (pad: number, actual: number) => ({ severity: 'error' as const, ref: 'U6',
    message: `Clearance violation (netclass 'Default' clearance 0.2000 mm; actual ${actual} mm) Rectangle on F.Cu, Pad ${pad} [I2C_SDA] of U6 on F.Cu and track [GND] on F.Cu` });
  it('tell the pads apart, so fixing one never hands its key to the other', () => {
    const both = withKeys([drc(3, 0.15), drc(7, 0.12)]).map((i) => i.key);
    expect(both[0]).not.toBe(both[1]);
    expect(both.every((k) => !/-\d+$/.test(k!))).toBe(true);
    const onlySeven = withKeys([drc(7, 0.18)]).map((i) => i.key);
    expect(onlySeven).toEqual([both[1]]);
    expect(both[0]).toMatch(/^u6-pad3-/);
  });
});
