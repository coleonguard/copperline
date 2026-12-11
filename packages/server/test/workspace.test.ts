import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PERMISSIONS } from '@copperline/agent-api';
import { afterEach, describe, expect, it } from 'vitest';
import { startServer, type Running } from '../src/server.js';
import { tempProject } from './helpers.js';

let s: Running | undefined;
afterEach(async () => { await s?.close(); s = undefined; });
const home = () => mkdtempSync(join(tmpdir(), 'cl-home-'));
const post = async (path: string, body: unknown, token: string, headers: Record<string, string> = {}) => {
  const r = await fetch(s!.url + path, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as Record<string, any> };
};
const get = async (path: string, token: string) => fetch(s!.url + path, { headers: { authorization: `Bearer ${token}` } });
const agent = async (name: string, grants: readonly string[] = PERMISSIONS) => (await post('/api/do/create_session', { name, grants }, s!.token)).body.token as string;

describe('a studio with projects', () => {
  it('opens on its dashboard without a folder, and makes a project with a committed first board', async () => {
    s = await startServer({ home: home(), runOnStart: false, checks: [] });
    expect((await (await get('/api/workspace', s.token)).json())).toMatchObject({ projects: [], store: 'file' });
    // Board calls have nowhere to go yet, and say what to do.
    const none = await post('/api/read/board_summary', {}, s.token);
    expect(none.status).toBe(409);
    expect(none.body.error).toMatch(/create_project/);

    const made = await post('/api/do/create_project', { name: 'Power Meter', description: 'USB power meter', board: 'main' }, s.token);
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({ board: 'power-meter/main', project: { id: 'power-meter', name: 'Power Meter' }, path: 'boards/main' });
    const dir = made.body.project.dir as string;
    expect(existsSync(join(dir, 'boards/main/main.kicad_pcb'))).toBe(true);
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' })).toBe('');
    expect(execFileSync('git', ['ls-files'], { cwd: dir, encoding: 'utf8' })).toMatch(/^\.gitignore$/m);
    expect(execFileSync('git', ['log', '--format=%s'], { cwd: dir, encoding: 'utf8' }).trim().split('\n')).toEqual(['New board main', 'New project Power Meter']);

    // It is now the person's board: calls without a board go to it.
    expect((await post('/api/read/board_summary', {}, s.token)).status).toBe(200);
    const ws = (await (await get('/api/workspace', s.token)).json()) as any;
    expect(ws.projects[0]).toMatchObject({ id: 'power-meter', description: 'USB power meter', boards: [{ id: 'main', key: 'power-meter/main', open: true, summary: { parts: 0, w_mm: 50, h_mm: 40 } }] });
    expect(ws.person).toBe('power-meter/main');
  }, 60_000);

  it('keeps the letters of a board name the person typed (accents included) and drops only what a file name cannot hold', async () => {
    s = await startServer({ home: home(), runOnStart: false, checks: [] });
    await post('/api/do/create_project', { name: 'Zürich Café', board: 'Zürich' }, s.token);
    await post('/api/do/create_board', { project: 'zurich-cafe', name: '<b>x</b>' }, s.token);
    const ws = (await (await get('/api/workspace', s.token)).json()) as any;
    expect(ws.projects[0].boards.map((b: { name: string }) => b.name).sort()).toEqual(['Zürich', 'b-x-b']);
  }, 60_000);

  it('says a board has no schematic yet instead of counting files', async () => {
    s = await startServer({ home: home(), runOnStart: false, checks: [] });
    await post('/api/do/create_project', { name: 'Blank', board: 'main' }, s.token);
    const r = await get('/api/p/blank/main/schematic.svg', s.token);
    expect(r.status).toBe(404);
    const body = (await r.json()) as { error: string };
    expect(body.error).toMatch(/no schematic yet/i);
    expect(body.error).not.toMatch(/expected one|found 0/);
  }, 60_000);

  it('serves each board at its own path, and each agent works on the board it chose', async () => {
    s = await startServer({ home: home(), runOnStart: false, checks: [] });
    await post('/api/do/create_project', { name: 'Kit', board: 'sensor' }, s.token);
    const disp = await post('/api/do/create_board', { project: 'kit', name: 'Display', w_mm: 30, h_mm: 20 }, s.token);
    expect(disp.body).toMatchObject({ board: 'kit/display', summary: { w_mm: 30, h_mm: 20 } });

    // A board opened before its sibling was made still lists it (the board switcher), and a rename shows.
    expect((await post('/api/p/kit/sensor/read/whoami', {}, s.token)).body.board.boards.map((b: { id: string }) => b.id).sort()).toEqual(['display', 'sensor']);
    await post('/api/do/update_project', { project: 'kit', name: 'Sensor kit' }, s.token);
    expect((await post('/api/p/kit/sensor/read/whoami', {}, s.token)).body.board.project.name).toBe('Sensor kit');

    // By path.
    // Which board answered: its file's name.
    const which = async (path: string, token = s!.token) => (await post(path, {}, token)).body.project as string;
    expect(await which('/api/p/kit/sensor/read/board_summary')).toBe('sensor');
    expect(await which('/api/p/kit/display/read/board_summary')).toBe('Display');
    expect((await post('/api/p/kit/nope/read/board_summary', {}, s.token)).body.error).toMatch(/sensor, display|display, sensor/);

    // An edit to one board commits only that board.
    const moved = await post('/api/p/kit/display/do/set_outline', { w_mm: 35, h_mm: 20 }, s.token);
    expect(moved.status).toBe(200);
    const dir = disp.body.dir as string;
    expect(execFileSync('git', ['log', '-1', '--name-only', '--format='], { cwd: dir, encoding: 'utf8' }).trim().split('\n').every((f) => f.startsWith('boards/display/'))).toBe(true);

    // Agents: a session follows the person until it chooses a board; then it keeps to that one.
    const a = await agent('a');
    const b = await agent('b');
    await post('/api/read/use_board', { project: 'kit', board: 'sensor' }, s.token);
    expect(await which('/api/read/board_summary', a)).toBe('sensor');
    const used = await post('/api/read/use_board', { project: 'kit', board: 'display' }, a);
    expect(used.body).toMatchObject({ board: 'kit/display', name: 'Display' });
    expect(await which('/api/read/board_summary', a)).toBe('Display');
    expect(await which('/api/read/board_summary', b)).toBe('sensor');
    // whoami says where.
    expect((await post('/api/read/whoami', {}, a)).body.board).toMatchObject({ project: { id: 'kit' }, board: { id: 'display' } });
    // Two apps on the shared default session (copperline mcp without a token of its own) choose separately.
    const shared = s.agentToken;
    const as = (name: string) => ({ 'x-copperline-agent': name });
    await post('/api/read/use_board', { project: 'kit', board: 'display' }, shared, as('cursor'));
    expect((await post('/api/read/board_summary', {}, shared, as('cursor'))).body.project).toBe('Display');
    expect((await post('/api/read/board_summary', {}, shared, as('codex'))).body.project).toBe('sensor');
    // list_projects says which board the caller is on.
    expect((await post('/api/read/list_projects', {}, a)).body.you).toBe('kit/display');
  }, 60_000);

  it('keeps a folder given on the command line, and forgets projects without touching their files', async () => {
    const dir = await tempProject();
    s = await startServer({ dir, home: home(), runOnStart: false, checks: [] });
    const ws = (await (await get('/api/workspace', s.token)).json()) as any;
    expect(ws.projects).toHaveLength(1);
    expect(ws.projects[0].dir).toBe(dir);
    const id = ws.projects[0].id as string;
    const thumb = await get(`/api/p/${id}/${ws.projects[0].boards[0].id}/thumb.svg`, s.token);
    expect(thumb.headers.get('content-type')).toBe('image/svg+xml');
    expect(await thumb.text()).toMatch(/^<svg /);

    // Agents may not add or forget projects.
    const a = await agent('a');
    expect((await post('/api/do/remove_project', { project: id }, a)).status).toBe(403);
    expect((await post('/api/do/add_project', { dir: '/' }, a)).status).toBe(403);
    // Adding a folder twice, or a relative one, is refused.
    expect((await post('/api/do/add_project', { dir }, s.token)).status).toBe(409);
    expect((await post('/api/do/add_project', { dir: 'relative/path' }, s.token)).status).toBe(400);

    const other = await post('/api/do/create_project', { name: 'Other' }, s.token);
    expect((await post('/api/do/update_project', { project: 'other', pinned: true, name: 'Other one' }, s.token)).body.project).toMatchObject({ pinned: true, name: 'Other one' });
    expect((await post('/api/do/remove_project', { project: 'other' }, s.token)).body.ok).toBe(true);
    expect(existsSync(join(other.body.project.dir, 'README.md'))).toBe(true);
    expect(((await (await get('/api/workspace', s.token)).json()) as any).projects.map((p: any) => p.id)).toEqual([id]);
  }, 60_000);

  it('shows an agent as connected on its board from its first call, even a whoami', async () => {
    s = await startServer({ dir: await tempProject(), home: home(), runOnStart: false, checks: [] });
    await post('/api/read/whoami', {}, s.agentToken, { 'x-copperline-agent': 'Claude Code' });
    expect((await post('/api/read/state', {}, s.token)).body.agents.map((a: { name: string }) => a.name)).toEqual(['Claude Code']);
  });

  it('needs the token for every workspace route', async () => {
    s = await startServer({ home: home(), runOnStart: false, checks: [] });
    expect((await fetch(`${s.url}/api/workspace`)).status).toBe(401);
    expect((await post('/api/do/create_project', { name: 'x' }, 'wrong')).status).toBe(401);
  });
});
