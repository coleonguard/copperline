import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { startServer, type Running } from '../src/server.js';
import { tempProject } from './helpers.js';

let s: Running;
let home: string;
beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'cl-home-'));
  s = await startServer({ dir: await tempProject(), home, runOnStart: false });
});
afterEach(() => s.close());

const api = (path: string, body?: unknown, token = s.token) =>
  fetch(s.url + path, { method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

describe('server', () => {
  it('listens on 127.0.0.1 only and writes a private session file', () => {
    expect(new URL(s.url).hostname).toBe('127.0.0.1');
    expect(statSync(join(home, 'session.json')).mode & 0o777).toBe(0o600);
  });

  it('refuses requests without the token', async () => {
    expect((await fetch(s.url + '/api/read/state')).status).toBe(401);
    expect((await api('/api/read/state', undefined, 'wrong')).status).toBe(401);
    expect((await api('/api/read/state')).status).toBe(200);
  });

  it('streams change, board and evidence events after a person moves a part', async () => {
    const ws = new WebSocket(s.url.replace('http', 'ws') + `/api/events?token=${s.token}`);
    await new Promise((r) => ws.on('open', r));
    const types: string[] = [];
    const gotEvidence = new Promise<void>((resolve) => ws.on('message', (m) => {
      const e = JSON.parse(String(m)) as { type: string; evidence?: { check: string; stale: boolean } };
      types.push(e.type);
      if (e.type === 'evidence' && e.evidence!.check === 'drc' && !e.evidence!.stale) resolve();
    }));
    const state = (await (await api('/api/read/state')).json()) as { board: { footprints: { ref: string; x_mm: number; y_mm: number; rot_deg: number }[] } };
    const u6 = state.board.footprints.find((f) => f.ref === 'U6')!;
    const res = await api('/api/do/move_part', { summary: 'Move U6', ref: 'U6', x_mm: u6.x_mm + 1, y_mm: u6.y_mm, rot_deg: u6.rot_deg });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { state: string }).state).toBe('applied');
    await gotEvidence;
    expect(types.slice(0, 2)).toEqual(['change', 'board']);
    const after = (await (await api('/api/read/state')).json()) as { evidence: { check: string; stale: boolean; verdict: string }[] };
    const drc = after.evidence.find((e) => e.check === 'drc')!;
    expect(drc.stale).toBe(false);
    ws.close();
  });

  it('marks evidence stale on the stream before re-running it', async () => {
    const ws = new WebSocket(s.url.replace('http', 'ws') + `/api/events?token=${s.token}`);
    await new Promise((r) => ws.on('open', r));
    const drc: boolean[] = [];
    const fresh = new Promise<void>((resolve) => ws.on('message', (m) => {
      const e = JSON.parse(String(m)) as { type: string; evidence?: { check: string; stale: boolean } };
      if (e.type !== 'evidence' || e.evidence!.check !== 'drc') return;
      drc.push(e.evidence!.stale);
      if (!e.evidence!.stale) resolve();
    }));
    const state = (await (await api('/api/read/state')).json()) as { board: { footprints: { ref: string; x_mm: number; y_mm: number; rot_deg: number }[] } };
    const u6 = state.board.footprints.find((f) => f.ref === 'U6')!;
    await api('/api/do/move_part', { summary: 'Move U6', ref: 'U6', x_mm: u6.x_mm + 1, y_mm: u6.y_mm, rot_deg: u6.rot_deg });
    await fresh;
    expect(drc[0]).toBe(true);
    expect(drc.at(-1)).toBe(false);
    ws.close();
  });

  it('marks evidence stale when a check input changes outside the studio', async () => {
    const ws = new WebSocket(s.url.replace('http', 'ws') + `/api/events?token=${s.token}`);
    await new Promise((r) => ws.on('open', r));
    await api('/api/do/run_checks', { only: ['drc'] });
    const staleDrc = new Promise<void>((resolve) => ws.on('message', (m) => {
      const e = JSON.parse(String(m)) as { type: string; evidence?: { check: string; stale: boolean } };
      if (e.type === 'evidence' && e.evidence!.check === 'drc' && e.evidence!.stale) resolve();
    }));
    const file = join(s.project.dir, 'copperline/waivers.json');
    writeFileSync(file, readFileSync(file, 'utf8').replace('"waivers"', '"waivers" '));
    await staleDrc;
    ws.close();
  }, 20_000);

  it('runs a comment thread: person comments, agent offers actions, person presses one', async () => {
    const agent = (path: string, body: unknown) => fetch(s.url + path, { method: 'POST', headers: { authorization: `Bearer ${s.agentToken}`, 'content-type': 'application/json', 'x-copperline-agent': 'Claude Code' }, body: JSON.stringify(body) });
    const t = (await (await api('/api/do/person_comment', { anchor: 'part:U6', text: 'Room to the edge?' })).json()) as { id: string };
    const first = (await (await agent('/api/read/wait_for_activity', { timeout_s: 0.01 })).json()) as { next_after: number; activity: { kind: string; text: string }[] };
    expect(first.activity).toEqual([expect.objectContaining({ kind: 'message', text: 'Room to the edge?' })]);
    const seq = first.next_after;
    const waiting = agent('/api/read/wait_for_activity', { after: seq, timeout_s: 5 }).then((r) => r.json()) as Promise<{ activity: { kind: string; text?: string }[] }>;
    await new Promise((r) => setTimeout(r, 50));
    const state = (await (await api('/api/read/state')).json()) as { listening: boolean; threads: unknown[]; board: { footprints: { ref: string; x_mm: number; y_mm: number; rot_deg: number }[] } };
    expect(state.threads).toHaveLength(1);
    expect(state.listening).toBe(true);
    const u6 = state.board.footprints.find((f) => f.ref === 'U6')!;
    const r = (await (await agent('/api/do/reply', { thread_id: t.id, text: 'Yes:',
      actions: [{ label: 'Move 2 mm left', action: 'move_part', args: { ref: 'U6', x_mm: u6.x_mm - 2, y_mm: u6.y_mm, rot_deg: u6.rot_deg } }, { label: 'Keep it' }] })).json()) as { messages: { id: string; author: { name?: string }; actions: { change_id?: string }[] }[] };
    const msg = r.messages.at(-1)!;
    expect(msg.author.name).toBe('Claude Code');
    expect(msg.actions[0]!.change_id).toBeTruthy();
    const pressed = await api('/api/do/press', { thread_id: t.id, message_id: msg.id, index: 0 });
    expect(pressed.status).toBe(200);
    expect((await waiting).activity.map((a) => a.kind)).toEqual(['accepted']);
    expect((await api('/api/do/reply', { thread_id: t.id, text: 'x', actions: [{ label: 'y' }] })).status).toBe(409);
  });

  it('exports the JLCPCB zip only when checks pass, unless forced, and serves it', async () => {
    const refused = await api('/api/do/export_fab', {});
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: string }).error).toMatch(/not passing/);
    const ok = await api('/api/do/export_fab', { force: true });
    expect(ok.status).toBe(200);
    const r = (await ok.json()) as { zip: string; parts_placed: number; download: string };
    expect(r.zip).toMatch(/^copperline\/out\/TL-SN-002-[0-9a-f]{7}\.zip$/);
    expect(r.parts_placed).toBeGreaterThan(50);
    const dl = await fetch(s.url + r.download + `?token=${s.token}`);
    expect(dl.status).toBe(200);
    expect(dl.headers.get('content-type')).toBe('application/zip');
    expect((await fetch(s.url + '/api/out/..%2F..%2Fetc%2Fpasswd' + `?token=${s.token}`)).status).toBe(404);
  }, 120_000);

  it('refuses a WebSocket without the token', async () => {
    const ws = new WebSocket(s.url.replace('http', 'ws') + '/api/events?token=nope');
    const code = await new Promise((r) => { ws.on('error', () => r('error')); ws.on('unexpected-response', (_q, res) => r(res.statusCode)); });
    expect(code).toBe(401);
  });

  it('reports engine refusals as 409 with the reason', async () => {
    const res = await api('/api/do/accept', { id: 'nope' });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toMatch(/no change nope/);
  });

  it('serves the board in 3D with the parts that have no model', async () => {
    const res = await api('/api/3d');
    expect(res.status).toBe(200);
    const r = (await res.json()) as { hash: string; url: string; missing: string[]; models: number };
    expect(r.missing).toContain('U1');
    // The board's own path, so it stays right when the studio holds several boards.
    expect(r.url).toMatch(new RegExp(`^/api/p/[a-z0-9-]+/[a-z0-9-]+/3d/${r.hash}\\.glb$`));
    const glb = await fetch(s.url + r.url + `?token=${s.token}`);
    expect(glb.status).toBe(200);
    expect(glb.headers.get('content-type')).toBe('model/gltf-binary');
    expect(Buffer.from(await glb.arrayBuffer()).subarray(0, 4).toString()).toBe('glTF');
    expect((await fetch(s.url + '/api/3d/0000000000000000.glb' + `?token=${s.token}`)).status).toBe(404);
  }, 120_000);

  it('places a fetched EasyEDA model on its part and serves it as OBJ + MTL', async () => {
    // A cached model for U9 (SHT40, C2909890): EasyEDA pads in the board's pattern, a 1 mm box as the model.
    const d = join(home, 'models', 'lcsc', 'C2909890');
    mkdirSync(d, { recursive: true });
    const o = 1000;
    const pad = (n: number, x: number, y: number) => `PAD~RECT~${o + x / 0.254}~${o - y / 0.254}~1~1~1~~${n}~0~~0~p${n}`;
    const svg = JSON.stringify({ attrs: { uuid: 'u1', title: 'SHT40', c_origin: `${o},${o}`, z: '0', c_rotation: '0,0,0' }, childNodes: [] });
    writeFileSync(join(d, 'component.json'), JSON.stringify({ result: { packageDetail: { dataStr: { head: { x: o, y: o },
      shape: [pad(1, -0.4, -0.7), pad(2, 0.4, -0.7), pad(3, 0.4, 0.7), pad(4, -0.4, 0.7), `SVGNODE~${svg}`] } } } }));
    writeFileSync(join(d, 'model.obj'), 'newmtl a\nKd 0.1 0.1 0.1\nendmtl\nv 0 0 0\nv 1 0 0\nv 1 1 1\nusemtl a\nf 1 2 3\n');
    const r = (await (await api('/api/3d')).json()) as { missing: string[]; parts: { ref: string; lcsc: string; url: string; matrix: number[] }[]; unplaced: { ref: string; reason: string }[] };
    expect(r.missing).toContain('U9');
    const u9 = r.parts.find((p) => p.ref === 'U9')!;
    expect(u9.url).toMatch(/^\/api\/p\/[a-z0-9-]+\/[a-z0-9-]+\/3d\/models\/C2909890$/);
    expect((await api(u9.url)).status).toBe(200);
    expect(u9.matrix).toHaveLength(16);
    expect(r.unplaced.find((p) => p.ref === 'U10')!.reason).toMatch(/not fetched/);
    const m = (await (await api(u9.url)).json()) as { obj: string; mtl: string };
    expect(m.mtl).toContain('newmtl a');
    expect(m.obj).toContain('f 1 2 3');
    expect((await api('/api/3d/models/C1')).status).toBe(404);
  }, 120_000);

  it('serves the schematic as SVG', async () => {
    const res = await api('/api/schematic.svg');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/svg/);
    expect(await res.text()).toContain('<svg');
  });
});
