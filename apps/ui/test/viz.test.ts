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

describe('fields', () => {
  const field = (values: (number | null)[], rows: number, cols: number) => ({
    kind: 'temperature' as const, unit: '°C' as const, x0_mm: 10, y0_mm: 20, cell_mm: 1, rows, cols,
    layers: [{ name: 'top' as const, values }, { name: 'bottom' as const, values: values.map((v) => (v === null ? null : v - 1)) }],
    min: 25, max: 40, levels: [{ value: 30, label: '30 °C' }], shapes: [], note: 'n',
  });

  it('formats units that already carry a prefix without another one', () => {
    expect(fmtSi(0.5, 'mT')).toBe('0.50 mT');
    expect(fmtSi(46.9, '°C')).toBe('46.9 °C');
  });

  it('traces a contour between cell centres where the level is crossed', async () => {
    const { contour } = await import('../src/viz/contour');
    // A 2 x 2 block: the left column at 25, the right at 35; 30 is crossed halfway between the centres.
    const segs = contour(field([25, 35, 25, 35], 2, 2), 'top', 30);
    expect(segs).toHaveLength(1);
    const [x1, y1, x2, y2] = segs[0]!;
    expect(x1).toBeCloseTo(11); // x0 10 + half a cell to the first centre + half the gap
    expect(x2).toBeCloseTo(11);
    expect([y1, y2].sort()).toEqual([20.5, 21.5]);
  });

  it('draws no contour through cells with no reading', async () => {
    const { contour } = await import('../src/viz/contour');
    expect(contour(field([25, null, 25, 35], 2, 2), 'top', 30)).toEqual([]);
  });

  it('shows the open check’s map with its selected part, on the side being viewed, and nothing when stale', async () => {
    const f = field([25, 35, 25, 35], 2, 2);
    const v = ev({ check: 'thermal', field: f, table: { columns: ['Part'], rows: [['U1'], ['U5']], refs: [['U1'], ['U5']] } });
    const m = marksFor([v], { check: 'thermal' }, board);
    expect(m.field?.f).toBe(f);
    expect(m.parts.map((p) => p.ref)).toEqual(['U1']);
    expect(marksFor([v], { check: 'thermal', item: 1 }, board).parts.map((p) => p.ref)).toEqual(['U5']);
    expect(marksFor([{ ...v, stale: true }], { check: 'thermal' }, board).field).toBeUndefined();
    const { fieldLayer } = await import('../src/viz/marks');
    expect(fieldLayer(f, 'B.Cu')).toBe('bottom');
    expect(fieldLayer(f, 'all')).toBe('top');
    expect(fieldLayer({ ...f, layers: [{ name: 'plane', values: [] }] }, 'B.Cu')).toBe('plane');
  });
});

describe('strip headlines for the physics checks', () => {
  it('leads with the hottest part and the door gap that still closes', async () => {
    const { headline } = await import('../src/describe');
    const m = (value: number, unit: string, better: 'higher' | 'lower', limit?: number) => ({ value, unit, better, limit });
    expect(headline(ev({ check: 'thermal', metrics: { board_max_c: m(43.1, '°C', 'lower'), hottest_tj_c: m(46.9, '°C', 'lower', 115) } })))
      .toEqual({ value: '46.9', unit: '°C hottest part' });
    expect(headline(ev({ check: 'magnet', metrics: { touching_mt: m(90.4, 'mT', 'lower'), close_gap_mm: m(6.4, 'mm', 'higher', 5) } })))
      .toEqual({ value: '6.4', unit: 'mm door gap closes' });
  });
});

describe('fieldColor', () => {
  const base = { unit: '°C', x0_mm: 0, y0_mm: 0, cell_mm: 1, rows: 1, cols: 1, layers: [], min: 25, max: 45, levels: [], note: '' };
  it('tints heat subtly: cool slate at ambient, a muted warm red at the hottest spot, never purple', async () => {
    const { fieldColor } = await import('../src/viz/contour');
    const f = { ...base, kind: 'temperature' } as never;
    const [r0, , b0, a0] = fieldColor(f, 25);
    const [r1, g1, b1, a1] = fieldColor(f, 45);
    expect(b0).toBeGreaterThan(r0);
    expect(r1).toBeGreaterThan(b1 + 60);
    expect(a0).toBeLessThan(0.1);
    expect(a1).toBeLessThanOrEqual(0.75);
    // No step on the way is purple: red and blue never both stand above green by much.
    for (let v = 25; v <= 45; v += 1) {
      const [r, g, b] = fieldColor(f, v);
      expect(r - g > 25 && b - g > 25).toBe(false);
    }
    expect(g1).toBeLessThan(r1);
  });
  it('keeps the magnetic map white', async () => {
    const { fieldColor } = await import('../src/viz/contour');
    const [r, g, b] = fieldColor({ ...base, kind: 'magnetic', unit: 'mT', levels: [{ value: 20, label: '' }] } as never, 10);
    expect([r, g, b]).toEqual([236, 236, 236]);
  });
});

describe('distance and voltage maps', () => {
  const base = { x0_mm: 0, y0_mm: 0, cell_mm: 1, rows: 1, cols: 1, layers: [], levels: [], note: '', shapes: [] };
  it('brightens toward the antenna, fading out by the last ring', async () => {
    const { fieldShade, fieldColor } = await import('../src/viz/contour');
    const f = { ...base, kind: 'distance', unit: 'mm', min: 0, max: 15 } as never;
    expect(fieldShade(f, 0)).toBe(1);
    expect(fieldShade(f, 15)).toBe(0);
    expect(fieldShade(f, 5)).toBeGreaterThan(fieldShade(f, 10));
    expect(fieldColor(f, 0).slice(0, 3)).toEqual([236, 236, 236]);
  });
  it('shades a rail brighter where it sags more, in white', async () => {
    const { fieldShade, fieldColor } = await import('../src/viz/contour');
    const f = { ...base, kind: 'voltage', unit: 'mV', min: 0, max: 60 } as never;
    expect(fieldShade(f, 60)).toBe(1);
    expect(fieldShade(f, 0)).toBe(0);
    expect(fieldColor(f, 30).slice(0, 3)).toEqual([236, 236, 236]);
  });
  it('writes mV and % without SI prefixes', () => {
    expect(fmtSi(60.5, 'mV')).toBe('60.5 mV');
    expect(fmtSi(2.75, '%')).toBe('2.75 %');
  });
});

describe('headlines for rails and antenna', () => {
  const view = (check: string, metrics: Record<string, { value: number; unit: string; better: 'lower' | 'higher' }>) =>
    ({ check, metrics, title: check, stale: false, regressions: [], verdict: 'pass', items: [], assumptions: [], inputs_hash: '', ran_ms: 0, duration_ms: 0 }) as never;
  it('says the worst rail drop and the nearest large part', async () => {
    const { headline } = await import('../src/describe');
    expect(headline(view('rails', { worst_drop_pct: { value: 2.75, unit: '%', better: 'lower' }, worst_drop_mv: { value: 60.5, unit: 'mV', better: 'lower' } })))
      .toEqual({ value: '60.5', unit: 'mV worst rail drop' });
    expect(headline(view('antenna', { nearest_large_mm: { value: 0.8, unit: 'mm', better: 'higher' }, copper_in_keepout: { value: 0, unit: '', better: 'lower' } })))
      .toEqual({ value: '0.8', unit: 'mm to nearest large part' });
  });
});
