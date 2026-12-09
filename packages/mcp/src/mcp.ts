/** MCP connector: lets an agent (Claude Code, Cursor, ...) read and edit the open studio project over its local API. */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

export interface Session { url: string; token: string; dir: string }
export interface McpOptions { home?: string }

const INSTRUCTIONS = `Copperline is a local studio where a person designs a circuit board with you. The person watches your
changes animate in and can take over at any time.
- Read before you edit: board_summary, get_part, get_evidence, get_history.
- Part moves always become proposals the person accepts or rejects. Track edits apply at once in Watch mode, but
  become proposals after the person takes over or when they touch a locked part. Every edit returns its state.
- Say what you are looking at with set_focus so the person can follow along.
- Evidence marked stale or unknown is not a pass. Run run_checks after edits and report failures honestly.
- The person talks to you in threads: comments pinned to a part, a point, a check finding, or the general
  conversation. When they ask you to work with them in Copperline, loop on wait_for_activity, answer each new
  message with reply, and keep going until they say stop. Keep replies short and plain.
- Offer choices as reply actions: at most three, labels of at most 24 characters ("Move 2 mm left", "Keep as is").
  An action with an edit becomes a proposal that the button accepts; one without is a quick answer.
- Start a thread yourself with comment when you find something the person should decide.`;

function readSession(home: string): Session {
  const file = join(home, 'session.json');
  if (!existsSync(file)) throw new Error('Copperline is not running: start it with `copperline serve <project dir>`');
  return JSON.parse(readFileSync(file, 'utf8')) as Session;
}

export function createMcpServer(opts: McpOptions = {}): McpServer {
  const home = opts.home ?? process.env.COPPERLINE_HOME ?? join(homedir(), '.copperline');
  const server = new McpServer({ name: 'copperline', version: '0.1.0' }, { instructions: INSTRUCTIONS });
  const agentName = (): string => server.server.getClientVersion()?.name ?? 'agent';

  const api = async (path: string, body?: unknown): Promise<unknown> => {
    const s = readSession(home);
    let res: Response;
    try {
      res = await fetch(s.url + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { authorization: `Bearer ${s.token}`, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new Error(`Copperline is not answering at ${s.url}: is the studio still running?`);
    }
    const data = (await res.json()) as { error?: string };
    if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
    return data;
  };
  const state = async () => api('/api/state') as Promise<{ project: { name: string }; mode: string; board: Board; history: Change[]; evidence: Evidence[] }>;
  const ok = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data, null, 1) }] });
  const tool = <T,>(fn: (a: T) => Promise<unknown>) => async (a: T) => {
    try { return ok(await fn(a)); } catch (e) { return { ...ok({ error: e instanceof Error ? e.message : String(e) }), isError: true }; }
  };
  const edit = async (ops: unknown[], summary: string) => {
    const change = (await api('/api/ops', { author: { kind: 'agent', name: agentName() }, ops, summary })) as Change;
    const note = change.state === 'proposed' ? 'Proposed: waiting for the person to accept or reject it.'
      : change.state === 'applied' ? 'Applied. Checks re-run on their own; read get_evidence for results.'
        : `Not applied: ${change.reason ?? change.state}`;
    return { ...change, note };
  };
  const mm = z.number().describe('millimetres, KiCad board coordinates (y down)');

  server.registerTool('board_summary', { description: 'Layers, parts (ref, value, position, rotation, locked), nets, and counts of tracks and vias.' },
    tool(async () => {
      const s = await state();
      return {
        project: s.project.name, mode: s.mode,
        layers: s.board.layers.filter((l) => l.name.endsWith('.Cu')).map((l) => l.name),
        parts: s.board.footprints.map((f) => ({ ref: f.ref, value: f.value, x_mm: f.x_mm, y_mm: f.y_mm, rot_deg: f.rot_deg, layer: f.layer, locked: f.locked })),
        nets: s.board.nets, tracks: s.board.tracks.length, vias: s.board.vias.length,
      };
    }));
  server.registerTool('get_part', { description: 'One part with its pads (absolute positions and nets) and the tracks that touch it.', inputSchema: { ref: z.string() } },
    tool(async ({ ref }: { ref: string }) => {
      const s = await state();
      const f = s.board.footprints.find((x) => x.ref === ref);
      if (!f) throw new Error(`no part ${ref}`);
      const near = (x: number, y: number) => f.pads.some((p) => Math.hypot(p.x_mm - x, p.y_mm - y) < Math.max(p.w_mm, p.h_mm) / 2);
      return { ...f, tracks: s.board.tracks.filter((t) => near(t.x1_mm, t.y1_mm) || near(t.x2_mm, t.y2_mm)) };
    }));
  server.registerTool('get_evidence', { description: 'Check results (ERC, DRC, SPICE, power, stock): verdict, stale flag, metrics, items. Stale or unknown is not a pass.', inputSchema: { check: z.string().optional() } },
    tool(async ({ check }: { check?: string }) => {
      const ev = (await state()).evidence;
      return check ? ev.filter((e) => e.check === check) : ev.map(({ items, ...e }) => ({ ...e, items: items.filter((i) => i.severity !== 'info').slice(0, 20) }));
    }));
  server.registerTool('get_history', { description: 'Recent changes, newest first: proposals waiting, applied, rejected, out of date.', inputSchema: { limit: z.number().int().positive().optional() } },
    tool(async ({ limit }: { limit?: number }) => (await state()).history.slice(0, limit ?? 20)));
  server.registerTool('move_part', { description: 'Move and/or rotate a part. Always a proposal for the person to accept.', inputSchema: { ref: z.string(), x_mm: mm, y_mm: mm, rot_deg: z.number(), summary: z.string() } },
    tool(async ({ ref, x_mm, y_mm, rot_deg, summary }: { ref: string; x_mm: number; y_mm: number; rot_deg: number; summary: string }) =>
      edit([{ kind: 'move_part', ref, x_mm, y_mm, rot_deg }], summary)));
  server.registerTool('delete_track', { description: 'Delete one track segment by uuid.', inputSchema: { uuid: z.string(), summary: z.string() } },
    tool(async ({ uuid, summary }: { uuid: string; summary: string }) => edit([{ kind: 'delete_track', uuid }], summary)));
  server.registerTool('add_track', { description: 'Add one straight track segment on a copper layer, on an existing net.',
    inputSchema: { x1_mm: mm, y1_mm: mm, x2_mm: mm, y2_mm: mm, width_mm: z.number().positive(), layer: z.string(), net: z.string(), summary: z.string() } },
  tool(async ({ summary, ...t }: { x1_mm: number; y1_mm: number; x2_mm: number; y2_mm: number; width_mm: number; layer: string; net: string; summary: string }) =>
    edit([{ kind: 'add_track', ...t }], summary)));
  server.registerTool('run_checks', { description: 'Run checks now (all, or the ids given) and return the evidence.', inputSchema: { only: z.array(z.string()).optional() } },
    tool(async ({ only }: { only?: string[] }) => {
      const views = (await api('/api/checks/run', only ? { only } : {})) as Evidence[];
      return views.map(({ items, ...e }) => ({ ...e, items: items.filter((i) => i.severity !== 'info').slice(0, 20) }));
    }));
  const action = z.object({
    label: z.string().max(24).describe('button text, at most 24 characters'),
    summary: z.string().optional().describe('commit summary if pressed; defaults to the label'),
    move_part: z.object({ ref: z.string(), x_mm: mm, y_mm: mm, rot_deg: z.number() }).optional(),
    add_track: z.object({ x1_mm: mm, y1_mm: mm, x2_mm: mm, y2_mm: mm, width_mm: z.number(), layer: z.string(), net: z.string() }).optional(),
    delete_track: z.object({ uuid: z.string() }).optional(),
    set_lock: z.object({ ref: z.string(), locked: z.boolean() }).optional(),
  });
  type ActionArg = z.infer<typeof action>;
  const toAction = (a: ActionArg) => {
    const ops = [
      ...(a.move_part ? [{ kind: 'move_part', ...a.move_part }] : []),
      ...(a.add_track ? [{ kind: 'add_track', ...a.add_track }] : []),
      ...(a.delete_track ? [{ kind: 'delete_track', ...a.delete_track }] : []),
      ...(a.set_lock ? [{ kind: 'set_lock', ...a.set_lock }] : []),
    ];
    return { label: a.label, ...(a.summary ? { summary: a.summary } : {}), ...(ops.length ? { ops } : {}) };
  };
  const anchor = z.object({ ref: z.string().optional(), x_mm: mm.optional(), y_mm: mm.optional(), check: z.string().optional(), item: z.number().int().optional() })
    .optional().describe('what the thread is about: {ref}, {x_mm, y_mm}, {check, item} (index into get_evidence items); omit for the general conversation');
  const me = () => ({ kind: 'agent', name: agentName() });
  type ThreadT = { id: string; resolved: boolean; anchor: unknown; messages: unknown[] };

  server.registerTool('get_threads', { description: 'Comment threads with the person, open ones only unless all is true.', inputSchema: { all: z.boolean().optional() } },
    tool(async ({ all }: { all?: boolean }) => ({ threads: ((await api('/api/state')) as { threads: ThreadT[] }).threads.filter((t) => all || !t.resolved) })));
  server.registerTool('wait_for_activity', {
    description: 'Wait (up to timeout_s, max 50) for the person to message you, press a button, accept, reject or resolve. Returns what happened, the threads involved, and next_after for the next call. Loop on this while working with the person.',
    inputSchema: { after: z.number().int().optional().describe('next_after from the previous call; omit the first time'), timeout_s: z.number().positive().max(50).optional() },
  }, tool(async ({ after, timeout_s }: { after?: number; timeout_s?: number }) => {
    const r = (await api(`/api/activity?after=${after ?? 0}&wait_ms=${Math.round((timeout_s ?? 45) * 1000)}`)) as { seq: number; activity: { thread?: string }[] };
    const ids = new Set(r.activity.map((a) => a.thread).filter(Boolean));
    const threads = ids.size ? ((await api('/api/state')) as { threads: ThreadT[] }).threads.filter((t) => ids.has(t.id)) : [];
    return { activity: r.activity, threads, next_after: r.seq, ...(r.activity.length ? {} : { note: 'Nothing yet. Call again to keep listening.' }) };
  }));
  server.registerTool('reply', { description: 'Answer in a thread, optionally with up to three action buttons. Actions with an edit become proposals the button accepts; pressing one rejects the others.',
    inputSchema: { thread_id: z.string(), text: z.string(), actions: z.array(action).max(3).optional() } },
  tool(async ({ thread_id, text, actions }: { thread_id: string; text: string; actions?: ActionArg[] }) =>
    api(`/api/threads/${thread_id}/messages`, { author: me(), text, actions: (actions ?? []).map(toAction) })));
  server.registerTool('comment', { description: 'Start a thread yourself, pinned to a part, a point or a check finding, optionally with action buttons.',
    inputSchema: { anchor, text: z.string(), actions: z.array(action).max(3).optional() } },
  tool(async ({ anchor: a, text, actions }: { anchor?: Record<string, unknown>; text: string; actions?: ActionArg[] }) => {
    const t = (await api('/api/threads', { author: me(), anchor: a && Object.keys(a).length ? a : null, text })) as ThreadT;
    return actions?.length ? api(`/api/threads/${t.id}/messages`, { author: me(), text: '', actions: actions.map(toAction) }) : t;
  }));
  server.registerTool('resolve_thread', { description: 'Mark a thread resolved once it is settled; its pin leaves the board.', inputSchema: { thread_id: z.string() } },
    tool(async ({ thread_id }: { thread_id: string }) => api(`/api/threads/${thread_id}/resolve`, { resolved: true })));

  server.registerTool('export_fab', {
    description: 'Write the JLCPCB package (gerbers, drill, BOM, CPL, manifest) as a zip in copperline/out. Refused while any check is not passing unless force is true; never force without the person agreeing. Never uploads or orders.',
    inputSchema: { force: z.boolean().optional() },
  }, tool(async ({ force }: { force?: boolean }) => {
    try { return await api('/api/export', { force: force === true }); } catch (e) {
      throw new Error(`${e instanceof Error ? e.message : String(e)}. Fix the failing checks, or ask the person whether to export anyway.`);
    }
  }));
  server.registerTool('refresh_stock', { description: 'Re-read JLCPCB stock for every part (network, about a second per part). The stock check re-runs afterwards.' },
    tool(async () => api('/api/stock/refresh', {})));

  server.registerTool('set_focus', { description: 'Tell the person what you are looking at; the studio shows it on the board, or opens a check result when check (and item) are given.',
    inputSchema: { note: z.string(), ref: z.string().optional(), x_mm: mm.optional(), y_mm: mm.optional(), check: z.string().optional(), item: z.number().int().optional() } },
    tool(async (a: { note: string; ref?: string; x_mm?: number; y_mm?: number }) => api('/api/focus', a)));
  return server;
}

export async function runStdio(opts: McpOptions = {}): Promise<void> {
  await createMcpServer(opts).connect(new StdioServerTransport());
}

// Shapes of the studio API used here (kept local so the connector has no build dependency on the engine).
interface Board {
  layers: { name: string }[]; nets: string[]; tracks: Track[]; vias: unknown[];
  footprints: { ref: string; value: string; x_mm: number; y_mm: number; rot_deg: number; layer: string; locked: boolean; pads: { x_mm: number; y_mm: number; w_mm: number; h_mm: number }[] }[];
}
interface Track { x1_mm: number; y1_mm: number; x2_mm: number; y2_mm: number }
interface Change { state: string; reason?: string }
interface Evidence { check: string; items: { severity: string }[] }
