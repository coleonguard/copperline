import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { startServer, type Running } from '@copperline/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createMcpServer } from '../src/mcp.js';
import { tempProject } from './helpers.js';

let studio: Running;
let client: Client;
beforeEach(async () => {
  const home = mkdtempSync(join(tmpdir(), 'cl-home-'));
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
  it('lists the studio tools', async () => {
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(['add_track', 'board_summary', 'delete_track', 'get_evidence', 'get_history', 'get_part', 'move_part', 'run_checks', 'set_focus']);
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
});
