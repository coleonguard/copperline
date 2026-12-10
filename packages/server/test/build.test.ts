import { cpSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { initProject } from '../src/library.js';
import { startServer, type Running } from '../src/server.js';

let s: Running | undefined;
afterEach(async () => { await s?.close(); s = undefined; });

const MODS = new URL('../../kicad-format/test/fixtures/mods/', import.meta.url).pathname;
beforeAll(() => {
  const lib = mkdtempSync(join(tmpdir(), 'cl-lib-'));
  for (const [l, n] of [['Capacitor_SMD', 'C_0402_1005Metric'], ['Package_TO_SOT_SMD', 'SOT-23-5']] as const) {
    mkdirSync(join(lib, `${l}.pretty`));
    cpSync(join(MODS, `${n}.kicad_mod`), join(lib, `${l}.pretty`, `${n}.kicad_mod`));
  }
  process.env.KICAD_FOOTPRINT_DIR = lib;
});

const call = async (st: Running, token: string, path: string, body: unknown = {}) => {
  const r = await fetch(st.url + path, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-copperline-agent': 'Claude Code' }, body: JSON.stringify(body) });
  return { status: r.status, data: (await r.json()) as Record<string, any> };
};
const until = async <T>(f: () => Promise<T | undefined>, ms = 120_000): Promise<T> => {
  const t0 = Date.now();
  for (;;) { const v = await f(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 200)); }
};
const LDO = [
  { ref: 'U1', footprint: 'Package_TO_SOT_SMD:SOT-23-5', value: 'LDO', pins: { '1': 'VIN', '2': 'GND', '3': 'VIN', '5': 'VOUT' } },
  { ref: 'C1', footprint: 'Capacitor_SMD:C_0402_1005Metric', value: '1u', pins: { '1': 'VIN', '2': 'GND' } },
  { ref: 'C2', footprint: 'Capacitor_SMD:C_0402_1005Metric', value: '1u', pins: { '1': 'VOUT', '2': 'GND' } },
];
const blank = async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'cl-new-')), 'ldo');
  await initProject(dir, { name: 'ldo', w_mm: 30, h_mm: 20 });
  return dir;
};
const autopilotToken = async (st: Running) => (await call(st, st.token, '/api/do/create_session', { name: 'builder', grants: ['read', 'talk', 'view', 'propose', 'apply', 'run', 'autopilot'] })).data.token as string;

describe('building a board from nothing', () => {
  it('starts a studio on an empty project and finds footprints and their pads', async () => {
    s = await startServer({ dir: await blank(), home: mkdtempSync(join(tmpdir(), 'cl-home-')), runOnStart: false, checks: [] });
    expect(s.project.board().footprints).toEqual([]);
    const found = await call(s, s.agentToken, '/api/read/find_footprint', { text: '0402 c_' });
    expect(found.data.footprints.map((f: any) => f.id)).toContain('Capacitor_SMD:C_0402_1005Metric');
    const fp = await call(s, s.agentToken, '/api/read/get_footprint', { id: 'Package_TO_SOT_SMD:SOT-23-5' });
    expect(fp.data.pads.map((p: any) => p.number)).toEqual(['1', '2', '3', '4', '5']);
    expect(fp.data.size_mm[0]).toBeGreaterThan(2);
  });

  it('adds parts as a proposal for an agent without autopilot; accepting puts them inside the outline', async () => {
    s = await startServer({ dir: await blank(), home: mkdtempSync(join(tmpdir(), 'cl-home-')), runOnStart: false, checks: [] });
    const r = await call(s, s.agentToken, '/api/do/add_parts', { parts: LDO });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data.state).toBe('proposed');
    expect((await call(s, s.token, '/api/do/accept', { id: r.data.id })).status).toBe(200);
    const b = s.project.board();
    expect(b.footprints.map((f) => f.ref).sort()).toEqual(['C1', 'C2', 'U1']);
    expect(b.footprints.find((f) => f.ref === 'U1')!.pads.find((p) => p.number === '5')!.net).toBe('VOUT');
    const xs = b.outline.flatMap((q) => [q.a[0], q.b[0]]);
    for (const f of b.footprints) expect(f.x_mm).toBeLessThan(Math.max(...xs));
  });

  it('names every footprint it cannot find and changes nothing', async () => {
    s = await startServer({ dir: await blank(), home: mkdtempSync(join(tmpdir(), 'cl-home-')), runOnStart: false, checks: [] });
    const r = await call(s, s.agentToken, '/api/do/add_parts', { parts: [...LDO, { ref: 'R1', footprint: 'Resistor_SMD:R_9999', pins: {} }] });
    expect(r.status).toBe(400);
    expect(r.data.error).toMatch(/R1: Resistor_SMD:R_9999 not found/);
    expect(s.project.board().footprints).toEqual([]);
  });

  it('with autopilot, an agent adds parts, places them and undoes without waiting for the person', async () => {
    s = await startServer({ dir: await blank(), home: mkdtempSync(join(tmpdir(), 'cl-home-')), runOnStart: false, checks: [] });
    const st = s;
    const tok = await autopilotToken(st);
    const added = await call(st, tok, '/api/do/add_parts', { parts: LDO });
    expect(added.data.state).toBe('applied');
    const started = await call(st, tok, '/api/do/place', { iterations: 300 });
    expect(started.status, JSON.stringify(started.data)).toBe(200);
    const done = await until(async () => { const j = (await call(st, tok, '/api/read/get_layout_job', { job: started.data.id })).data; return j.state !== 'running' ? j : undefined; });
    expect(done.state, done.error).toBe('done');
    if (done.change) expect(st.project.history().find((c) => c.id === done.change)!.state).toBe('applied');
    const undone = await call(st, tok, '/api/do/undo', { id: added.data.id });
    expect(undone.status, JSON.stringify(undone.data)).toBe(400); // place came after and moved the same parts
    const lastId = st.project.history().find((c) => c.state === 'applied' && !c.undoes)!.id;
    expect((await call(st, tok, '/api/do/undo', { id: lastId })).data.state).toBe('applied');
  });

  it('refuses undo to an agent without autopilot', async () => {
    s = await startServer({ dir: await blank(), home: mkdtempSync(join(tmpdir(), 'cl-home-')), runOnStart: false, checks: [] });
    const r = await call(s, s.agentToken, '/api/do/undo', { id: 'x' });
    expect(r.status).toBe(403);
  });

  it('sets the outline', async () => {
    s = await startServer({ dir: await blank(), home: mkdtempSync(join(tmpdir(), 'cl-home-')), runOnStart: false, checks: [] });
    const r = await call(s, await autopilotToken(s), '/api/do/set_outline', { w_mm: 45, h_mm: 25 });
    expect(r.data.state).toBe('applied');
    const xs = s.project.board().outline.flatMap((q) => [q.a[0], q.b[0]]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(45, 6);
  });
});
