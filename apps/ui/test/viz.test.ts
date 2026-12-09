import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readBoard } from '@copperline/kicad-format';
import { describe, expect, it } from 'vitest';
import { fmtSi, fmtTime, niceTicks } from '../src/viz/format';
import { marksFor } from '../src/viz/marks';
import { ev } from './fixtures';

const board = readBoard(readFileSync(resolve(process.cwd(), '../../fixtures/TL-SN-002/TL-SN-002.kicad_pcb'), 'utf8'));

describe('format', () => {
  it('picks SI prefixes', () => {
    expect(fmtSi(0.008569, 'A')).toBe('8.57 mA');
    expect(fmtSi(-0.0000123, 'A')).toBe('−12.3 µA');
    expect(fmtSi(2.7, 'V')).toBe('2.70 V');
    expect(fmtSi(0, 'V')).toBe('0 V');
  });
  it('formats time on one scale for an axis', () => {
    expect(fmtTime(0.0038, 0.005)).toBe('3.8 ms');
    expect(fmtTime(0.000004, 0.00001)).toBe('4 µs');
  });
  it('gives round ticks covering the range', () => {
    expect(niceTicks(0, 5, 5)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(niceTicks(-0.0103, 0, 4)).toEqual([-0.015, -0.01, -0.005, 0]); // brackets the data, so the lowest point has a gridline under it
  });
});

describe('marksFor', () => {
  it('rings every DRC finding with a place, the selected one strong', () => {
    const v = ev({ check: 'drc', items: [
      { severity: 'error', message: 'a', x_mm: 1, y_mm: 2 }, { severity: 'warning', message: 'b', x_mm: 3, y_mm: 4 },
      { severity: 'info', message: 'c', x_mm: 5, y_mm: 6 }, { severity: 'error', message: 'no place' }] });
    const m = marksFor([v], { check: 'drc', item: 1 }, board);
    expect(m.rings).toEqual([{ x_mm: 1, y_mm: 2, tone: 'bad', on: false }, { x_mm: 3, y_mm: 4, tone: 'warn', on: true }]);
  });

  it('shades power loads by current, adding a part’s loads together, and drops refs not on the board', () => {
    const v = ev({ check: 'power', table: { columns: ['Load', 'Rail', 'Sleep µA', 'Source'],
      rows: [['PIR', '3v3', 10, ''], ['loop', '3v3', 3.3, ''], ['door', '3v3', 0.7, ''], ['gone', '3v3', 5, '']],
      refs: [['U10'], ['R30', 'SW5'], ['SW5'], ['U999']] } });
    const m = marksFor([v], { check: 'power', item: 1 }, board);
    const by = Object.fromEntries(m.parts.map((p) => [p.ref, p]));
    expect(by.U10).toMatchObject({ tone: 'heat', weight: 1, on: false, label: '10.0 µA' });
    expect(by.SW5!.weight).toBeCloseTo(0.4);
    expect(by.R30).toMatchObject({ on: true });
    expect(by.U999).toBeUndefined();
  });

  it('shows only the selected SPICE case’s nets and parts', () => {
    const v = ev({ check: 'spice', table: { columns: ['Bench', 'Case', 'Result', 'Values'], rows: [['B11', 'x', 'pass', ''], ['B12', 'y', 'pass', '']],
      refs: [['U5'], ['U14']], nets: [['/VSYS'], ['/PIR_VDD', '/NOPE']] }, charts: [{ row: 1, x_unit: 's', panels: [] }] });
    expect(marksFor([v], { check: 'spice', item: 0 }, board)).toMatchObject({ nets: [{ name: '/VSYS', on: true }], parts: [{ ref: 'U5', tone: 'plain', on: true }] });
    // Nothing chosen yet: the first case with a waveform.
    expect(marksFor([v], { check: 'spice' }, board).nets).toEqual([{ name: '/PIR_VDD', on: true }]);
  });

  it('outlines short parts in red and the selected stock line', () => {
    const v = ev({ check: 'stock', table: { columns: ['LCSC', 'Parts', 'Value', 'Footprint', 'Library', 'Stock', 'Need', 'Status'],
      rows: [['C1', 'R1,R2', '', '', '', 0, 10, 'short'], ['C2', 'C1', '', '', '', 100, 5, 'ok'], ['C3', 'C2', '', '', '', 100, 5, 'ok']],
      refs: [['R1', 'R2'], ['C1'], ['C2']] } });
    const m = marksFor([v], { check: 'stock', item: 1 }, board);
    expect(m.parts.map((p) => [p.ref, p.tone, p.on])).toEqual([['R1', 'bad', false], ['R2', 'bad', false], ['C1', 'plain', true]]);
  });

  it('draws nothing with the drawer closed or the evidence stale', () => {
    const v = ev({ check: 'drc', items: [{ severity: 'error', message: 'a', x_mm: 1, y_mm: 2 }] });
    expect(marksFor([v], null, board)).toEqual({ rings: [], parts: [], nets: [] });
    expect(marksFor([{ ...v, stale: true }], { check: 'drc' }, board)).toEqual({ rings: [], parts: [], nets: [] });
  });
});

describe('clipToRect', () => {
  it('keeps a courtyard that runs off the board inside it', async () => {
    const { clipToRect } = await import('../src/board/scene');
    expect(clipToRect([[-1, 1], [5, 1], [5, 3], [-1, 3]], [0, 0, 4, 4])).toEqual([[0, 1], [4, 1], [4, 3], [0, 3]]);
  });
});
