import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Home, matches, orderProjects, recentBoards } from '../src/Home';
import { Crumbs } from '../src/panels/TopBar';
import { apiBase } from '../src/api';
import { parseRoute } from '../src/route';
import type { Workspace, WorkspaceBoard, WorkspaceProject } from '../src/types';

const nav = vi.hoisted(() => ({ go: vi.fn() }));
vi.mock('../src/route', async (orig) => ({ ...(await orig<typeof import('../src/route')>()), go: nav.go }));

const summary = { parts: 12, nets: 8, tracks: 30, vias: 4, copper_layers: 2, w_mm: 50, h_mm: 40, last_change: { summary: 'Move U6', author: 'Pat', at_ms: 1_000_000 } };
const board = (project: string, id: string, extra: Partial<WorkspaceBoard> = {}): WorkspaceBoard =>
  ({ id, name: id, path: `boards/${id}`, key: `${project}/${id}`, open: false, summary, ...extra });
const project = (id: string, extra: Partial<WorkspaceProject> = {}): WorkspaceProject =>
  ({ id, name: id, dir: `/p/${id}`, created_ms: 1, updated_ms: 1, boards: [board(id, 'main')], ...extra });

let calls: { path: string; body?: unknown }[] = [];
let ws: Workspace;
beforeEach(() => {
  calls = [];
  sessionStorage.setItem('copperline-token', 't');
  vi.stubGlobal('WebSocket', class { close() {} });
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    const data = path === '/api/read/list_projects' ? ws : path.endsWith('/create_project') ? { board: 'new-one/main' } : path.endsWith('/create_board') ? { board: 'kit/display' } : { ok: true };
    return new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('where the person is', () => {
  it('reads the dashboard and board paths, and calls a board by its own prefix', () => {
    expect(parseRoute('/')).toEqual({ page: 'home' });
    expect(parseRoute('/p/kit/display')).toEqual({ page: 'board', project: 'kit', board: 'display', key: 'kit/display' });
    expect(parseRoute('/p/Kit/../x')).toEqual({ page: 'home' });
    expect(apiBase(parseRoute('/p/kit/display'))).toBe('/api/p/kit/display');
    expect(apiBase({ page: 'home' })).toBe('/api');
  });
});

describe('the dashboard', () => {
  it('orders pinned then recent; recent boards across projects; search covers boards', () => {
    const ps = [project('a', { opened_ms: 5 }), project('b', { opened_ms: 9 }), project('c', { pinned: true, opened_ms: 1 })];
    expect(orderProjects(ps).map((p) => p.id)).toEqual(['c', 'b', 'a']);
    const withOpened = [project('a', { boards: [board('a', 'x', { opened_ms: 3 }), board('a', 'y')] }), project('b', { boards: [board('b', 'z', { opened_ms: 7 })] })];
    expect(recentBoards(withOpened).map((b) => b.key)).toEqual(['b/z', 'a/x']);
    expect(matches(project('a', { boards: [board('a', 'display')] }), 'DISP')).toBe(true);
    expect(matches(project('a'), 'nothing')).toBe(false);
  });

  it('shows projects with their boards; checks are unknown unless the studio knows them, never pass', async () => {
    ws = { projects: [project('kit', { name: 'Kit', description: 'Sensor kit', boards: [
      board('kit', 'sensor', { open: true, checks: { erc: 'pass', drc: 'fail', stock: 'unknown' } }),
      board('kit', 'display'),
    ] })], you: null, person: null, projects_root: '/home/Copperline', store: 'file' };
    render(<Home now={() => 2_000_000} />);
    await screen.findByText('Sensor kit');
    const sensor = document.querySelector('[data-board="kit/sensor"]')!;
    expect(sensor.textContent).toContain('12 parts · 2 layers · 50 × 40 mm');
    expect(sensor.textContent).toContain('Move U6 · Pat');
    expect(sensor.querySelector('.chk.ok')!.textContent).toBe('ERC');
    expect(sensor.querySelector('.chk.bad')!.textContent).toBe('DRC');
    expect(sensor.querySelector('.chk.unknown')!.textContent).toBe('Stock');
    // A board the studio has not opened shows no verdicts at all.
    const display = document.querySelector('[data-board="kit/display"]')!;
    expect(display.querySelectorAll('.chk.unknown')).toHaveLength(3);
    expect(display.querySelector('.chk.ok')).toBeNull();
    expect(display.getAttribute('href')).toBe('/p/kit/display');
    expect(display.querySelector('img')!.getAttribute('src')).toBe('/api/p/kit/display/thumb.svg?token=t');
  });

  it('starts empty with a way in, and makes a project from the form', async () => {
    ws = { projects: [], you: null, person: null, projects_root: '/home/Copperline', store: 'file' };
    render(<Home />);
    await screen.findByText('No projects yet');
    fireEvent.click(screen.getAllByRole('button', { name: 'New project' })[0]!);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'New one' } });
    fireEvent.change(screen.getByLabelText('What it is (optional)'), { target: { value: 'A thing' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Make project' })); });
    await waitFor(() => expect(nav.go).toHaveBeenCalledWith('/p/new-one/main'));
    expect(calls.find((c) => c.path === '/api/do/create_project')!.body).toEqual({ name: 'New one', description: 'A thing' });
  });

  it('asks before taking a project off the list, and says its files stay', async () => {
    ws = { projects: [project('kit', { name: 'Kit' })], you: null, person: null, projects_root: '/r', store: 'file' };
    render(<Home />);
    await screen.findByText('Kit');
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.getByText('Take Kit off the list? Its files stay.')).toBeTruthy();
    expect(calls.some((c) => c.path.endsWith('/remove_project'))).toBe(false);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove' })); });
    expect(calls.find((c) => c.path === '/api/do/remove_project')!.body).toEqual({ project: 'kit' });
  });

  it('adds a board to a project', async () => {
    ws = { projects: [project('kit')], you: null, person: null, projects_root: '/r', store: 'file' };
    render(<Home />);
    fireEvent.click(await screen.findByRole('button', { name: '+ New board' }));
    fireEvent.change(screen.getByLabelText('Board name'), { target: { value: 'display' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Make board' })); });
    expect(calls.find((c) => c.path === '/api/do/create_board')!.body).toEqual({ project: 'kit', name: 'display' });
    await waitFor(() => expect(nav.go).toHaveBeenLastCalledWith('/p/kit/display'));
  });
});

describe('the board top bar', () => {
  it('leads back to the dashboard and to the other boards of the project', () => {
    render(<Crumbs place={{ project: { id: 'kit', name: 'Kit' }, board: { id: 'sensor', name: 'Sensor', path: 'boards/sensor' }, boards: [{ id: 'sensor', name: 'Sensor' }, { id: 'display', name: 'Display' }] }} />);
    expect(screen.getByRole('link', { name: 'Kit' }).getAttribute('href')).toBe('/');
    fireEvent.click(screen.getByRole('button', { name: /Sensor/ }));
    expect(screen.getByRole('menuitem', { name: 'Display' }).getAttribute('href')).toBe('/p/kit/display');
    expect(screen.getByRole('menuitem', { name: 'All projects' }).getAttribute('href')).toBe('/');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('long project names', () => {
  it('keep to one line on the dashboard, with the whole name on hover', async () => {
    const long = 'Environmental sensor node with a very long descriptive name for testing layouts';
    ws = { projects: [project('env', { name: long })], store: 'file' } as unknown as Workspace;
    render(<Home />);
    const name = await screen.findByText(long, { selector: '.pname' });
    expect(name.getAttribute('data-tip')).toBe(long);
  });
});

describe('a project that is already gone', () => {
  it('pinning it just reloads the list, with no unhandled error', async () => {
    ws = { projects: [project('kit', { name: 'Kit' })], you: null, person: null, projects_root: '/r', store: 'file' };
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on('unhandledRejection', onUnhandled);
    vi.stubGlobal('fetch', vi.fn(async (path: string) => {
      calls.push({ path });
      if (path.endsWith('/update_project')) return new Response(JSON.stringify({ error: 'no project kit' }), { status: 404, headers: { 'content-type': 'application/json' } });
      return new Response(JSON.stringify(path === '/api/read/list_projects' ? ws : { ok: true }), { headers: { 'content-type': 'application/json' } });
    }));
    try {
      render(<Home />);
      await screen.findByText('Kit');
      const before = calls.filter((c) => c.path === '/api/read/list_projects').length;
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Pin' })); });
      await new Promise((r) => setTimeout(r, 20));
      expect(unhandled).toEqual([]);
      expect(calls.filter((c) => c.path === '/api/read/list_projects').length).toBeGreaterThan(before);
    } finally { process.off('unhandledRejection', onUnhandled); }
  });
});
