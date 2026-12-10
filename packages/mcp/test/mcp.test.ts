import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { startServer, type Running } from '@copperline/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { agentDecls } from '@copperline/agent-api';
import { createMcpServer } from '../src/mcp.js';
import { tempProject } from './helpers.js';

let studio: Running;
let client: Client;
let home: string;
beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'cl-home-'));
  studio = await startServer({ dir: await tempProject(), home, runOnStart: false });
  const server = createMcpServer({ home });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: 'Claude Code', version: '1.0.0' });
  await client.connect(b);
});
afterEach(async () => { await client.close(); await studio.close(); });

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = (await client.callTool({ name, arguments: args })) as { content: { type: string; text: string }[]; isError?: boolean };
  return { error: r.isError ?? false, data: JSON.parse(r.content[0]!.text) as Record<string, unknown> };
};

describe('MCP connector', () => {
  it('lists every agent declaration as a tool, keeping the original 16', async () => {
    const tools = (await client.listTools()).tools;
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual(agentDecls().map((d) => d.name).sort());
    for (const n of ['add_track', 'board_summary', 'comment', 'delete_track', 'export_fab', 'get_evidence', 'get_history', 'get_part', 'get_threads',
      'move_part', 'refresh_stock', 'reply', 'resolve_thread', 'run_checks', 'set_focus', 'wait_for_activity']) expect(names).toContain(n);
    for (const n of ['accept', 'reject', 'set_mode', 'press', 'create_session', 'set_grants']) expect(names).not.toContain(n);
    expect(tools.find((t) => t.name === 'export_fab')!.description).toMatch(/export permission/);
  });

  it('tells the agent how to work in the studio when it connects', () => {
    expect(client.getInstructions()).toMatch(/from_design/);
  });

  it('refuses to export without the export permission and says how to get it', async () => {
    const r = await call('export_fab');
    expect(r.error).toBe(true);
    expect(JSON.stringify(r.data)).toMatch(/needs the export permission; ask the person/);
  });

  it('summarises the board', async () => {
    const { data } = await call('board_summary');
    expect((data.parts as { ref: string }[]).some((p) => p.ref === 'U6')).toBe(true);
    expect(data.layers).toEqual(['F.Cu', 'B.Cu']);
  });

  it('turns an agent move into a proposal credited to the client', async () => {
    const { data: part } = await call('get_part', { ref: 'U6' });
    const { data } = await call('move_part', { ref: 'U6', x_mm: (part.x_mm as number) + 1, y_mm: part.y_mm, rot_deg: part.rot_deg, summary: 'Give U6 room' });
    expect(data.state).toBe('proposed');
    expect(data.author).toEqual({ kind: 'agent', name: 'Claude Code' });
    expect(String(data.note)).toMatch(/waiting for the person/);
  });

  it('sends focus notes to the studio', async () => {
    const ws = new WebSocket(studio.url.replace('http', 'ws') + `/api/events?token=${studio.token}`);
    await new Promise((r) => ws.on('open', r));
    const focus = new Promise<{ note: string; ref: string }>((r) => ws.on('message', (m) => { const e = JSON.parse(String(m)); if (e.type === 'focus') r(e); }));
    await call('set_focus', { note: 'Checking the I2C pull-ups', ref: 'R5' });
    expect(await focus).toMatchObject({ note: 'Checking the I2C pull-ups', ref: 'R5' });
    ws.close();
  });

  it('reports a clear error when an op does not fit', async () => {
    const { error, data } = await call('get_part', { ref: 'U999' });
    expect(error).toBe(true);
    expect(String(data.error)).toMatch(/U999/);
  });

  it('hears a person comment, answers with buttons, and learns which was pressed', async () => {
    const api = (path: string, body: unknown) => fetch(studio.url + path, { method: 'POST', headers: { authorization: `Bearer ${studio.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
    const waiting = call('wait_for_activity', { timeout_s: 10 });
    await new Promise((r) => setTimeout(r, 100));
    const t = (await api('/api/do/person_comment', { anchor: 'part:U6', text: 'Is U6 too close to J9?' })) as { id: string };
    const w = await waiting;
    expect(w.error).toBe(false);
    const heard = w.data as { activity: { kind: string; thread: string; text: string }[]; threads: { id: string; anchor: unknown }[]; next_after: number };
    expect(heard.activity[0]).toMatchObject({ kind: 'message', thread: t.id, text: 'Is U6 too close to J9?' });
    expect(heard.threads[0]).toMatchObject({ id: t.id, anchor: 'part:U6' });
    const { data: board } = await call('get_part', { ref: 'U6' });
    const u6 = board as { x_mm: number; y_mm: number; rot_deg: number };
    const r = await call('reply', { thread_id: t.id, text: 'A little. Options:', actions: [
      { label: 'Move 1 mm left', move_part: { ref: 'U6', x_mm: u6.x_mm - 1, y_mm: u6.y_mm, rot_deg: u6.rot_deg } },
      { label: 'Leave it' },
    ] });
    expect(r.error).toBe(false);
    const msg = (r.data as { messages: { id: string; author: unknown; actions: { label: string; change_id?: string }[] }[] }).messages.at(-1)!;
    expect(msg.author).toEqual({ kind: 'agent', name: 'Claude Code' });
    expect(msg.actions[0]!.change_id).toBeTruthy();
    await api('/api/do/press', { thread_id: t.id, message_id: msg.id, index: 1 });
    const next = (await call('wait_for_activity', { after: heard.next_after, timeout_s: 1 })).data as { activity: { kind: string; text: string }[] };
    expect(next.activity).toEqual([expect.objectContaining({ kind: 'message', text: 'Leave it' })]);
    const { data: open } = await call('get_threads');
    expect(open as unknown as unknown[]).toHaveLength(1);
    expect((await call('resolve_thread', { thread_id: t.id })).error).toBe(false);
    expect((await call('get_threads')).data as unknown as unknown[]).toHaveLength(0);
  });

  it('works by address: get, search, and a comment pinned to a part', async () => {
    const { data: part } = await call('get', { address: 'part:U6' });
    expect(String(part.text)).toMatch(/^U6 at \(/);
    const { data: found } = await call('search', { text: 'U6' });
    expect((found.items as { address: string }[]).map((x) => x.address)).toContain('part:U6');
    const { data: t } = await call('comment', { anchor: 'part:U6', text: 'Looking at this one.' });
    expect(t.anchor).toBe('part:U6');
    expect((await call('comment', { anchor: 'partU6', text: 'x' })).error).toBe(true);
  });

  it('says who the agent is and what it may do', async () => {
    const { data } = await call('whoami');
    expect(data).toMatchObject({ name: 'Claude Code', kind: 'agent' });
    expect(data.missing).toEqual(['network', 'export', 'autopilot']);
  });

  it('works with a session token of its own', async () => {
    const r = (await (await fetch(studio.url + '/api/do/create_session', { method: 'POST', headers: { authorization: `Bearer ${studio.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'reviewer', grants: ['read', 'talk'] }) })).json()) as { token: string; setup: Record<string, string> };
    expect(r.setup.claude_code).toContain(r.token);
    const server = createMcpServer({ home, token: r.token });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const c = new Client({ name: 'Cursor', version: '1' });
    await c.connect(b);
    const who = (await c.callTool({ name: 'whoami', arguments: {} })) as { content: { text: string }[] };
    expect(JSON.parse(who.content[0]!.text)).toMatchObject({ name: 'reviewer', grants: ['read', 'talk'] });
    const move = (await c.callTool({ name: 'move_part', arguments: { ref: 'U6', x_mm: 1, y_mm: 1, rot_deg: 0, summary: 'x' } })) as { content: { text: string }[]; isError?: boolean };
    expect(move.isError).toBe(true);
    expect(move.content[0]!.text).toMatch(/needs the propose permission/);
    await c.close();
  });
});
