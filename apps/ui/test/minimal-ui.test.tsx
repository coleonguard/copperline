import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Info, Tips } from '../src/ui/Info';
import { Toggle } from '../src/ui/Toggle';
import { History } from '../src/panels/History';
import { Inspector } from '../src/panels/Inspector';
import { ResultsStrip } from '../src/panels/ResultsStrip';
import { Drawer } from '../src/panels/Drawer';
import { change, ev } from './fixtures';

afterEach(cleanup);
const noop = () => undefined;
const board = { layers: [], outline: [], footprints: [], tracks: [], vias: [], zones: [], nets: [], marks: [] };

describe('hover info', () => {
  it('keeps the explanation out of the page until hovered or focused, then shows it themed', () => {
    render(<Tips><Info text="What this means, at length." /></Tips>);
    const i = screen.getByRole('button', { name: 'What this means, at length.' });
    expect(screen.queryByRole('tooltip')).toBeNull();
        act(() => { fireEvent.focus(i); });
    expect(screen.getByRole('tooltip').textContent).toBe('What this means, at length.');
    act(() => { fireEvent.blur(i); fireEvent.pointerOut(i); });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});

describe('hover info after a click', () => {
  it('does not come back when a press focuses the button (it would cover what the press opened)', async () => {
    render(<Tips><button data-tip="Other boards">main</button></Tips>);
    const b = screen.getByRole('button', { name: 'main' });
    act(() => { fireEvent.pointerDown(b); fireEvent.focus(b); });
    expect(screen.queryByRole('tooltip')).toBeNull();
    // Keyboard focus later still shows it.
    await act(async () => { fireEvent.blur(b); await new Promise((r) => setTimeout(r, 0)); });
    act(() => { fireEvent.focus(b); });
    expect(screen.getByRole('tooltip').textContent).toBe('Other boards');
  });
});

describe('toggles replace native checkboxes', () => {
  it('is a themed switch with its state and help', () => {
    const onChange = vi.fn();
    render(<Toggle label="apply" on={false} help="Apply changes" onChange={onChange} />);
    const t = screen.getByRole('switch', { name: 'apply' });
    expect(t.getAttribute('aria-checked')).toBe('false');
    expect(t.getAttribute('data-tip')).toBe('Apply changes');
    fireEvent.click(t);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe('no long helper text on screen', () => {
  it('Activity says only "Nothing yet", with the rest on hover', () => {
    render(<History history={[]} outside={null} now_ms={0} onAccept={noop} onReject={noop} onDiff={noop} onAdopt={noop} threads={[]} listening={false} onMessage={noop} />);
    expect(screen.getByText('Nothing yet')).toBeTruthy();
    expect(screen.queryByText(/Changes and conversations/)).toBeNull();
    expect(screen.getByText('No agent listening')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Ask yours to work with you/ })).toBeTruthy();
  });

  it('an outside edit is one line and a button, with the why on hover', () => {
    render(<History history={[]} outside={change({ id: 'o', author: { kind: 'outside' }, summary: 'Edited outside the studio' })} now_ms={0} onAccept={noop} onReject={noop} onDiff={noop} onAdopt={noop} />);
    expect(screen.queryByText(/proposals made before it go out of date/)).toBeNull();
    expect(screen.getByRole('button', { name: /proposals made before it go out of date/ })).toBeTruthy();
  });

  it('the inspector explains locking on hover, not in a paragraph', () => {
    render(<Inspector board={board} selection={null} evidence={[]} onLock={noop} onSelect={noop} />);
    expect(screen.queryByText(/Lock a part to make the agent/)).toBeNull();
    expect(screen.getAllByText('Board')).toHaveLength(1);
  });

  it('the results strip shows short units and keeps the description for hover', () => {
    const v = ev({ check: 'power', title: 'Power', headline: { value: '31.9', unit: 'µA asleep' } });
    render(<ResultsStrip evidence={[v]} />);
    const cell = screen.getByRole('button', { name: /Power/ });
    expect(cell.textContent).not.toMatch(/asleep/);
    expect(cell.getAttribute('data-tip')).toMatch(/asleep/);
  });

  // Found by the UI sweep (axe, WCAG 2.5.3): the name a voice-control user speaks is what the cell shows, so the
  // name comes from the visible words (spaced), not from a separate label that drifts from them.
  it('a result cell is named by its visible words', () => {
    const v = ev({ check: 'erc', title: 'ERC', headline: { value: '0', unit: 'issues' } });
    render(<ResultsStrip evidence={[v]} />);
    const cell = screen.getByRole('button', { name: /^ERC 0 issues pass/ });
    expect(cell.hasAttribute('aria-label')).toBe(false);
  });

  it('the drawer keeps assumptions and the export caveat behind info buttons, and its close button is always there', () => {
    const stock = ev({ check: 'stock', title: 'Stock', assumptions: ['Prices from JLCPCB'], table: { columns: ['LCSC', 'Status'], rows: [['C1', 'ok']] } });
    render(<Drawer evidence={[stock]} drawer={{ check: 'stock' }} onDrawer={noop} onGo={noop} onAsk={noop} onExport={noop} onRefreshStock={noop} />);
    expect(screen.queryByText('Prices from JLCPCB')).toBeNull();
    expect(screen.queryByText(/Rotations are KiCad/)).toBeNull();
    expect(screen.getByRole('button', { name: /Rotations are KiCad/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Prices from JLCPCB/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close details' }).closest('[role=tablist]')).toBeNull();
  });
});

describe('short units', () => {
  it('keeps a symbol, a fraction, or the last word', async () => {
    const { shortUnit } = await import('../src/ui/units');
    expect(['µA asleep', 'mV worst rail drop', '°C hottest part', 'mm door gap closes', '/ 8 cases pass', 'issues', 'parts short'].map(shortUnit))
      .toEqual(['µA', 'mV', '°C', 'mm', '/ 8', 'issues', 'short']);
  });
});

describe('a part with many open pads', () => {
  it('lists named nets and counts the unconnected ones', () => {
    const pads = ['GND', 'V3V3', ...Array.from({ length: 9 }, (_, i) => `unconnected-(U1-NC-Pad${i})`)].map((net, i) => ({ number: String(i), net, x_mm: 0, y_mm: 0, w_mm: 1, h_mm: 1, rot_deg: 0, layers: ['F.Cu'] }));
    const b = { ...board, footprints: [{ ref: 'U1', value: 'X', x_mm: 0, y_mm: 0, rot_deg: 0, layer: 'F.Cu', locked: false, pads }] } as never;
    render(<Inspector board={b} selection={{ kind: 'part', ref: 'U1' }} evidence={[]} onLock={noop} onSelect={noop} />);
    expect(screen.queryByText(/unconnected-\(U1/)).toBeNull();
    expect(screen.getByText('9 unconnected')).toBeTruthy();
    expect(screen.getByText('GND')).toBeTruthy();
  });
});

describe('permission presets in Connect', () => {
  it('offers Look, Suggest, Edit, Full as bubbles, with single permissions only under Custom', async () => {
    vi.doMock('../src/api', () => ({ act: vi.fn(async (name: string, args: unknown) => (name === 'list_sessions' ? { sessions: [] } : { args })) }));
    const { Connect } = await import('../src/panels/Connect');
    const api = await import('../src/api');
    render(<Connect agents={[]} onClose={noop} />);
    const edit = screen.getByRole('radio', { name: 'Edit' });
    expect(edit.getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByRole('switch', { name: 'network' })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Look' }));
    fireEvent.change(screen.getByLabelText('Agent name'), { target: { value: 'cursor' } });
    fireEvent.click(screen.getByRole('button', { name: 'Make a token' }));
    expect(api.act).toHaveBeenCalledWith('create_session', { name: 'cursor', grants: ['read', 'talk', 'view', 'see_my_view'] });
    fireEvent.click(screen.getByRole('radio', { name: 'Custom' }));
    expect(screen.getByRole('switch', { name: 'network' })).toBeTruthy();
    vi.doUnmock('../src/api');
  });
});

describe('what the agent is doing, said once', () => {
  it('says the agent is working in the composer too, not "No agent listening" under a header that says working', () => {
    render(<History history={[]} outside={null} now_ms={0} onAccept={noop} onReject={noop} onDiff={noop} onAdopt={noop} threads={[]} listening={false} working="working" agentName="sweep-agent" onMessage={noop} />);
    expect(screen.queryByText('No agent listening')).toBeNull();
    expect(screen.getByText(/sweep-agent working/)).toBeTruthy();
  });
});

describe('one popover at a time', () => {
  it('closes Connect on a press outside it (the board switcher opening would sit under it), but not on its own toggle', async () => {
    vi.doMock('../src/api', () => ({ act: vi.fn(async () => ({ sessions: [] })) }));
    const { Connect } = await import('../src/panels/Connect');
    const onClose = vi.fn();
    render(<div><button data-toggles="connect-panel">Connect agent</button><button>main ▾</button><Connect agents={[]} onClose={onClose} /></div>);
    fireEvent.mouseDown(screen.getByLabelText('Agent name'));
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Connect agent' }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(screen.getByRole('button', { name: 'main ▾' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    vi.doUnmock('../src/api');
  });

  it("marks the top bar's Connect button as its toggle without pointing ARIA at a panel that is not there", async () => {
    const { TopBar } = await import('../src/panels/TopBar');
    render(<TopBar project={{ name: 'P' }} mode="watch" focus={null} history={[]} connected now_ms={0} onTakeOver={noop} onHandBack={noop} onConnect={noop} />);
    const b = screen.getByRole('button', { name: 'Connect agent' });
    expect(b.getAttribute('aria-controls')).toBeNull();
    expect(b.getAttribute('data-toggles')).toBe('connect-panel');
  });
});

describe('the activity column', () => {
  it('scrolls the activity in its own area, so nothing slides under the composer', () => {
    const { container } = render(<History history={[change({ id: 'p', state: 'proposed' })]} outside={null} now_ms={0} onAccept={noop} onReject={noop} onDiff={noop} onAdopt={noop} threads={[]} listening={false} onMessage={noop} />);
    const scroll = container.querySelector('.history-scroll')!;
    expect(scroll).toBeTruthy();
    expect(scroll.querySelector('.timeline')).toBeTruthy();
    expect(scroll.querySelector('.card')).toBeTruthy();
    expect(scroll.querySelector('.compose')).toBeNull();
    expect(container.querySelector('.history > .compose')).toBeTruthy();
  });
});
