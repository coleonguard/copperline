import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Drawer } from '../src/panels/Drawer';
import { ResultsStrip } from '../src/panels/ResultsStrip';
import type { Chart } from '../src/types';
import { ev } from './fixtures';

afterEach(cleanup);
const noop = () => {};
const chart: Chart = { row: 1, x_unit: 's', panels: [
  { unit: 'V', series: [{ name: 'V(pv)', points: [[0, 0], [0.002, 2.7], [0.005, 3]] }], marks: [{ x: 0.002, y: 2.7, label: '2.7 V at 2 ms' }] },
  { unit: 'A', series: [{ name: 'I(Vpin)', points: [[0, 0], [0.001, -0.0085], [0.005, 0]] }], marks: [] }] };
const spice = ev({ check: 'spice', title: 'SPICE', items: [{ severity: 'info', message: 'B11 a: pass (dip (V) 0.123). Does VSYS stay up?' }, { severity: 'info', message: 'B12 b: pass. Does the pin cope?' }],
  table: { columns: ['Bench', 'Case', 'Result', 'Values'], rows: [['B11', 'a', 'pass', 'dip (V) 0.123, VSYS min (V) 2.200'], ['B12', 'b', 'pass', 'x 1']] }, charts: [chart] });
const power = ev({ check: 'power', title: 'Power', metrics: { sleep_ua: { value: 31.9, unit: 'uA', better: 'lower', limit: 40 }, life_years: { value: 6.6, unit: 'years', better: 'higher' } },
  table: { columns: ['Load', 'Rail', 'Sleep µA', 'Source'], rows: [['Small', '3v3', 0.5, 'SRC x'], ['Big', '3v3', 10, 'EST y'], ['Off', 'bat', 0, 'design']] } });

describe('SPICE drawer', () => {
  it('opens on the first case with a waveform, and shows numbers for an arithmetic case', () => {
    const onDrawer = vi.fn();
    const { rerender } = render(<Drawer evidence={[spice]} drawer={{ check: 'spice' }} onDrawer={onDrawer} onGo={noop} onAsk={noop} onExport={noop} onRefreshStock={noop} />);
    expect(screen.getByRole('img', { name: /Waveform: V\(pv\), I\(Vpin\)/ })).toBeTruthy();
    expect(screen.getByText('2.7 V at 2 ms')).toBeTruthy();
    expect(screen.getByText('−10.0 mA')).toBeTruthy(); // the amps panel has its own axis
    fireEvent.click(screen.getByText('B11'));
    expect(onDrawer).toHaveBeenCalledWith({ check: 'spice', item: 0 });
    rerender(<Drawer evidence={[spice]} drawer={{ check: 'spice', item: 0 }} onDrawer={onDrawer} onGo={noop} onAsk={noop} onExport={noop} onRefreshStock={noop} />);
    expect(screen.queryByRole('img', { name: /Waveform/ })).toBeNull();
    expect(screen.getByRole('button', { name: /no waveform\.$/ })).toBeTruthy();
    expect(screen.getByText('2.200')).toBeTruthy();
  });
});

describe('Power drawer', () => {
  it('lists loads largest first, says which are estimates, and selects one', () => {
    const onDrawer = vi.fn();
    render(<Drawer evidence={[power]} drawer={{ check: 'power' }} onDrawer={onDrawer} onGo={noop} onAsk={noop} onExport={noop} onRefreshStock={noop} />);
    const bars = within(screen.getByRole('list', { name: 'Sleep current by load' })).getAllByRole('button');
    expect(bars.map((b) => b.querySelector('.bar-name')!.textContent)).toEqual(['Big', 'Small', 'Off']);
    expect(bars[0]!.textContent).toContain('estimate');
    expect(screen.getByRole('meter', { name: /Sleep current/ }).getAttribute('aria-valuenow')).toBe('31.9');
    fireEvent.click(bars[0]!);
    expect(onDrawer).toHaveBeenCalledWith({ check: 'power', item: 1 });
  });
});

describe('Results strip pictures', () => {
  it('draws one tick per case, and greys everything while results are stale', () => {
    const { container, rerender } = render(<ResultsStrip evidence={[spice]} />);
    expect(container.querySelectorAll('.tick.ok')).toHaveLength(2);
    expect(container.querySelector('.mini.dim-all')).toBeNull();
    rerender(<ResultsStrip evidence={[{ ...spice, stale: true }]} />);
    expect(container.querySelector('.mini.dim-all')).toBeTruthy();
  });
});

describe('Thermal and magnet drawers', () => {
  const plane = { kind: 'magnetic' as const, unit: 'mT' as const, x0_mm: 0, y0_mm: 0, cell_mm: 1, rows: 1, cols: 2,
    layers: [{ name: 'plane' as const, values: [1, 90] }], min: 1, max: 90,
    levels: [{ value: 10, label: '10 mT opens' }, { value: 20, label: '20 mT closes' }, { value: 133, label: '133 mT clips' }], shapes: [], note: 'Magnet at a 3 mm door gap' };
  const magnet = ev({ check: 'magnet', title: 'Magnet', field: plane,
    table: { columns: ['Magnet', 'Grade', 'Closes ≤ mm'], rows: [['▸ block', 'N35', 6.4]], refs: [['U6']] },
    charts: [{ row: 0, x_unit: 'mm', panels: [{ unit: 'mT', series: [{ name: 'field at sensor', points: [[0, 90], [6.4, 20], [10.4, 10], [25, 1]] }],
      marks: [{ x: 6.4, y: 20, label: 'closes ≤ 6.4 mm' }] }] }] });

  it('shows the magnet’s field against door gap in millimetres, and the map’s scale', () => {
    render(<Drawer evidence={[magnet]} drawer={{ check: 'magnet' }} onDrawer={noop} onGo={noop} onAsk={noop} onExport={noop} onRefreshStock={noop} />);
    expect(screen.getByRole('img', { name: /Against distance: field at sensor/ })).toBeTruthy();
    expect(screen.getByText('closes ≤ 6.4 mm')).toBeTruthy();
    expect(screen.getByText('20 mm')).toBeTruthy(); // the x axis is distance, not time
    expect(screen.getByText('Magnet at a 3 mm door gap')).toBeTruthy();
    expect(screen.getByText('133 mT and above')).toBeTruthy();
    expect(screen.getByText('0.50 mT')).toBeTruthy();
  });
});
