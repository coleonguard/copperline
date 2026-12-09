import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Drawer } from '../src/panels/Drawer';
import { History } from '../src/panels/History';
import { anchorPoint, anchorLabel } from '../src/threads/anchor';
import { ThreadCard } from '../src/threads/ThreadCard';
import { change, ev, thread } from './fixtures';

afterEach(cleanup);
const noop = () => undefined;
const fp = { uuid: 'u', ref: 'U6', value: 'LIS2DW12', layer: 'F.Cu', x_mm: 190, y_mm: 120, rot_deg: 0, locked: false, courtyard: [], pads: [] };
const board = { layers: [], outline: [], footprints: [fp], tracks: [], vias: [], zones: [], nets: [], marks: [] } as never;

const asked = thread({ messages: [
  { id: 'm1', author: { kind: 'person' }, text: 'Too close to J9?', at_ms: 1, actions: [] },
  { id: 'm2', author: { kind: 'agent', name: 'Claude Code' }, text: 'A little. Pick one:', at_ms: 2,
    actions: [{ label: 'Move 2 mm left', change_id: 'c9' }, { label: 'Keep as is' }] },
] });

describe('anchors', () => {
  it('places a thread on its part, point or finding', () => {
    expect(anchorPoint('part:U6', board)).toEqual([190, 120]);
    expect(anchorPoint('point:1,2', board)).toEqual([1, 2]);
    expect(anchorPoint('finding:drc/clearance-u6', board, { x_mm: 5, y_mm: 6 })).toEqual([5, 6]);
    expect(anchorPoint(null, board)).toBeNull();
    expect(anchorPoint('part:GONE', board)).toBeNull();
    // A pin whose part is gone stays where it was pinned.
    expect(anchorPoint('part:GONE', board, { x_mm: 3, y_mm: 4 })).toEqual([3, 4]);
    expect(anchorLabel('part:U6', board)).toBe('U6 · LIS2DW12');
    expect(anchorLabel('finding:drc/clearance-u6-j9', board)).toBe('DRC: clearance u6 j9');
    expect(anchorLabel('point:1.25,2', board)).toBe('1.3, 2.0 mm');
    expect(anchorLabel(null, board)).toBe('Conversation');
  });
});

describe('ThreadCard', () => {
  it('shows the conversation and presses an action by index', () => {
    const onAct = vi.fn();
    render(<ThreadCard thread={asked} board={board} onAct={onAct} onSay={noop} onResolve={noop} onClose={noop} />);
    expect(screen.getByText('Too close to J9?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep as is' }));
    expect(onAct).toHaveBeenCalledWith('t1', 'm2', 1);
  });

  it('disables the other choices once one is chosen', () => {
    const done = thread({ messages: [asked.messages[0]!, { ...asked.messages[1]!, actions: [{ label: 'Move 2 mm left', change_id: 'c9', chosen: true }, { label: 'Keep as is' }] }] });
    render(<ThreadCard thread={done} board={board} onAct={noop} onSay={noop} onResolve={noop} onClose={noop} />);
    expect((screen.getByRole('button', { name: /Keep as is/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('button', { name: /Move 2 mm left/ }).getAttribute('aria-pressed')).toBe('true');
  });

  it('sends a reply on Enter and keeps Shift+Enter as a newline', () => {
    const onSay = vi.fn();
    render(<ThreadCard thread={asked} board={board} onAct={noop} onSay={onSay} onResolve={noop} onClose={noop} />);
    const box = screen.getByPlaceholderText('Reply');
    fireEvent.change(box, { target: { value: 'Go left' } });
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
    expect(onSay).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onSay).toHaveBeenCalledWith('t1', 'Go left');
  });
});

describe('Activity column', () => {
  it('sends a message to the agent from the composer', () => {
    const onMessage = vi.fn();
    render(<History history={[]} outside={null} now_ms={0} onAccept={noop} onReject={noop} onDiff={noop} onAdopt={noop}
      threads={[]} listening={false} onMessage={onMessage} onOpenThread={noop} onAct={noop} />);
    expect(screen.getByText('No agent listening')).toBeTruthy();
    const box = screen.getByPlaceholderText('Message the agent');
    fireEvent.change(box, { target: { value: 'Route the USB pair' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onMessage).toHaveBeenCalledWith('Route the USB pair');
  });

  it('shows general messages inline and part threads as one row that opens the pin', () => {
    const onOpen = vi.fn();
    const general = thread({ id: 'g', anchor: null, messages: [{ id: 'x', author: { kind: 'agent', name: 'Claude Code' }, text: 'Routing done.', at_ms: 3, actions: [] }] });
    render(<History history={[change({ id: 'a', state: 'applied', commit: 'abcdef1' })]} outside={null} now_ms={10} onAccept={noop} onReject={noop} onDiff={noop} onAdopt={noop}
      threads={[general, asked]} listening onMessage={noop} onOpenThread={onOpen} onAct={noop} board={board} />);
    expect(screen.getByText('Routing done.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /U6 · LIS2DW12/ }));
    expect(onOpen).toHaveBeenCalledWith('t1');
  });
});

describe('Activity column, proposals', () => {
  it('keeps choices offered in a thread out of the proposal cards', () => {
    render(<History history={[change({ id: 'p1', thread: 't1', summary: 'From a thread' }), change({ id: 'p2', summary: 'Plain proposal' })]} outside={null} now_ms={0}
      onAccept={noop} onReject={noop} onDiff={noop} onAdopt={noop} />);
    expect(screen.queryByText('From a thread')).toBeNull();
    expect(screen.getByText('Plain proposal')).toBeTruthy();
  });
});

describe('Drawer', () => {
  const stock = ev({ check: 'stock', title: 'Stock', as_of: '2026-11-30', table: { columns: ['LCSC', 'Parts', 'Value', 'Footprint', 'Library', 'Stock', 'Need', 'Status'],
    rows: [['C1525', 'C1,C2', '100n', 'C_0402', 'basic', 900000, 10, 'ok'], ['C9', 'U3', 'X', 'QFN', 'extended', 3, 5, 'short']] } });
  const drc = ev({ check: 'drc', title: 'DRC', verdict: 'fail', items: [{ severity: 'error', message: 'Clearance violation', ref: 'U6', x_mm: 1, y_mm: 2 }] });

  it('lists findings; a click goes to the spot and Ask agent starts a thread', () => {
    const onGo = vi.fn();
    const onAsk = vi.fn();
    render(<Drawer evidence={[drc, stock]} drawer={{ check: 'drc' }} onDrawer={noop} onGo={onGo} onAsk={onAsk} onExport={noop} onRefreshStock={noop} />);
    fireEvent.click(screen.getByText('Clearance violation'));
    expect(onGo).toHaveBeenCalledWith(expect.objectContaining({ ref: 'U6', x_mm: 1 }));
    fireEvent.click(screen.getByRole('button', { name: 'Ask agent' }));
    expect(onAsk).toHaveBeenCalledWith('drc', 0);
  });

  it('shows the BOM with stock and an honest export button', () => {
    const onExport = vi.fn();
    render(<Drawer evidence={[drc, stock]} drawer={{ check: 'stock' }} onDrawer={noop} onGo={noop} onAsk={noop} onExport={onExport} onRefreshStock={noop} />);
    expect(screen.getByText('C1525')).toBeTruthy();
    expect(screen.getByText(/as of 2026-11-30/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Export with 1 failing' }));
    expect(onExport).toHaveBeenCalledWith(true);
  });
});
