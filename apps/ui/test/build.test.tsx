import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { netlistParts } from '../src/panels/RunMenu';
import { RunMenu } from '../src/panels/RunMenu';
import { History } from '../src/panels/History';
import type { Change } from '../src/types';

afterEach(cleanup);
const noop = () => undefined;

describe('building a board by hand', () => {
  it('reads a netlist in either form: parts by reference, or a list', () => {
    expect(netlistParts({ parts: { C1: { footprint: 'Capacitor_SMD:C_0402_1005Metric', value: '1u', pins: { 1: 'A', 2: 'GND' } } } }))
      .toEqual([{ ref: 'C1', footprint: 'Capacitor_SMD:C_0402_1005Metric', value: '1u', pins: { '1': 'A', '2': 'GND' } }]);
    expect(netlistParts({ parts: [{ ref: 'R1', footprint: 'R:R_0402', pins: { '1': 'A' } }] })).toEqual([{ ref: 'R1', footprint: 'R:R_0402', pins: { '1': 'A' } }]);
    expect(() => netlistParts({ nope: 1 })).toThrow(/parts/);
  });

  it('adds parts from a netlist file and sets the outline from the Run menu', async () => {
    const build = vi.fn();
    render(<RunMenu selection={null} running={null} onRun={noop} onStop={noop} onBuild={build} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Outline/ }));
    fireEvent.change(screen.getByLabelText('Width mm'), { target: { value: '60' } });
    fireEvent.change(screen.getByLabelText('Height mm'), { target: { value: '40' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set outline' }));
    expect(build).toHaveBeenCalledWith('set_outline', { w_mm: 60, h_mm: 40 });
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    const file = new File([JSON.stringify({ parts: { C1: { footprint: 'Capacitor_SMD:C_0402_1005Metric', pins: { 1: 'A' } } } })], 'n.json', { type: 'application/json' });
    fireEvent.change(screen.getByLabelText('Add parts from a netlist'), { target: { files: [file] } });
    await waitFor(() => expect(build).toHaveBeenCalledWith('add_parts', { parts: [{ ref: 'C1', footprint: 'Capacitor_SMD:C_0402_1005Metric', pins: { '1': 'A' } }] }));
  });

  it('offers Undo on an applied change, and says when one was undone', () => {
    const undo = vi.fn();
    const c = (o: Partial<Change>): Change => ({ id: 'c1', author: { kind: 'agent', name: 'Claude' }, ops: [], summary: 'Place', state: 'applied', base_commit: 'a', commit: 'b1234567', created_ms: 0, ...o });
    const { rerender } = render(<History history={[c({})]} outside={null} now_ms={1000} onAccept={noop} onReject={noop} onDiff={noop} onAdopt={noop} onUndo={undo} />);
    fireEvent.click(screen.getByRole('button', { name: 'Undo Place' }));
    expect(undo).toHaveBeenCalledWith('c1');
    rerender(<History history={[c({ undone_by: 'c2' }), c({ id: 'c2', summary: 'Undo: Place', undoes: 'c1', created_ms: 10 })]} outside={null} now_ms={1000} onAccept={noop} onReject={noop} onDiff={noop} onAdopt={noop} onUndo={undo} />);
    expect(screen.queryByRole('button', { name: 'Undo Place' })).toBeNull();
    expect(screen.getByText(/undone/)).toBeTruthy();
  });
});
