import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { layoutSettings } from '../src/layout.js';
import { startServer, type Running } from '../src/server.js';
import { FIXTURE, tempProject } from './helpers.js';

let s: Running | undefined;
afterEach(async () => { await s?.close(); s = undefined; });

const call = async (st: Running, token: string, path: string, body: unknown = {}) => {
  const r = await fetch(st.url + path, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-copperline-agent': 'Claude Code' }, body: JSON.stringify(body) });
  return { status: r.status, data: (await r.json()) as Record<string, any> };
};
const until = async <T>(f: () => Promise<T | undefined>, ms = 120_000): Promise<T> => {
  const t0 = Date.now();
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 200));
  }
};

describe('layout jobs', () => {
  it('read the project rules: net classes, minimum width, edge clearance', () => {
    const st = layoutSettings(FIXTURE) as Record<string, any>;
    expect(st).toMatchObject({ clearance_mm: 0.15, track_mm: 0.15, min_track_mm: 0.1, edge_mm: 0.3, hole_to_hole_mm: 0.5 });
    expect(st.netclasses.Power.track_width).toBe(0.3);
    expect(st.patterns).toContainEqual({ netclass: 'Rail', pattern: '/V3V3_*' });
  });

  it('stream a route onto the board and end as one proposal the person accepts', async () => {
    const dir = await tempProject();
    s = await startServer({ dir, home: mkdtempSync(join(tmpdir(), 'cl-home-')), runOnStart: false, checks: [] });
    const st = s;
    const ws = new WebSocket(st.url.replace('http', 'ws') + `/api/events?token=${st.token}`);
    const updates: any[] = [];
    ws.on('message', (m) => { const e = JSON.parse(String(m)); if (e.type === 'layout') updates.push(e.job); });
    await new Promise((r) => ws.on('open', r));
    const before = st.project.board().tracks.filter((t) => t.net === '/MAG_INT_N').length;
    const started = await call(st, st.agentToken, '/api/do/route', { nets: ['/MAG_INT_N'], rip_up: true });
    expect(started.status).toBe(200);
    expect(started.data).toMatchObject({ address: expect.stringMatching(/^job:L/), state: 'running' });
    // One at a time.
    expect((await call(st, st.agentToken, '/api/do/place', { refs: ['C7'] })).status).toBe(409);
    const done = await until(async () => { const j = (await call(st, st.agentToken, '/api/read/get_layout_job', { job: started.data.id })).data; return j.state !== 'running' ? j : undefined; });
    expect(done.state, done.error).toBe('done');
    expect(done.change).toBeTruthy();
    // While it ran the board saw what it was doing.
    expect(updates.some((j) => j.state === 'running' && j.preview.length > 0)).toBe(true);
    const change = st.project.history().find((c) => c.id === done.change)!;
    expect(change.state).toBe('proposed');
    expect(change.author).toEqual({ kind: 'agent', name: 'Claude Code' });
    expect(change.ops.some((o) => o.kind === 'delete_track')).toBe(true);
    expect(change.ops.some((o) => o.kind === 'add_track')).toBe(true);
    // Accepting applies it: the net is routed with the new tracks, the old ones gone.
    await call(st, st.token, '/api/do/accept', { id: done.change });
    const after = st.project.board().tracks.filter((t) => t.net === '/MAG_INT_N');
    expect(after.length).toBeGreaterThan(0);
    expect(after.some((t) => change.ops.some((o) => o.kind === 'delete_track' && o.uuid === t.uuid))).toBe(false);
    expect(before).toBeGreaterThan(0);
    ws.close();
  }, 180_000);

  it('can be stopped, keeping nothing', async () => {
    const dir = await tempProject();
    s = await startServer({ dir, home: mkdtempSync(join(tmpdir(), 'cl-home-')), runOnStart: false, checks: [] });
    const st = s;
    const j = (await call(st, st.token, '/api/do/place', { iterations: 400000 })).data;
    await new Promise((r) => setTimeout(r, 1500));
    const stopped = (await call(st, st.token, '/api/do/stop_layout_job', { job: j.id })).data;
    expect(stopped.state).toBe('stopped');
    await new Promise((r) => setTimeout(r, 500));
    expect(st.project.history().filter((c) => c.state === 'proposed')).toHaveLength(0);
  }, 60_000);

  it('draw marks from the project file', async () => {
    const dir = await tempProject();
    writeFileSync(join(dir, 'copperline', 'marks.json'), JSON.stringify({ sets: [{ tag: 'cl_test', layer: 'Eco1.User', marks: [{ refs: ['U6', 'J9'], label: 'KEEP' }] }] }));
    s = await startServer({ dir, home: mkdtempSync(join(tmpdir(), 'cl-home-')), runOnStart: false, checks: [] });
    const st = s;
    const j = (await call(st, st.token, '/api/do/draw_marks')).data;
    const done = await until(async () => { const x = (await call(st, st.token, '/api/read/get_layout_job', { job: j.id })).data; return x.state !== 'running' ? x : undefined; });
    expect(done.state, done.error).toBe('done');
    await call(st, st.token, '/api/do/accept', { id: done.change });
    expect(st.project.board().marks.filter((m) => m.tag === 'cl_test').map((m) => m.label)).toEqual(['KEEP', 'KEEP']);
  }, 60_000);
});
