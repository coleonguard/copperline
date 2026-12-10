import { execFileSync } from 'node:child_process';
import { createReadStream, watch } from 'node:fs';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { basename, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decl, type Permission } from '@copperline/agent-api';
import { ALL_CHECKS, board3d, CACHE_DIR, modelCache, partModels, splitObj, currentEvidence, EvidenceStore, OUT_DIR, runChecks, type CheckAdapter, type EvidenceView } from '@copperline/checks';
import { Project, type Author, type EngineEvent } from '@copperline/engine';
import { WebSocketServer, type WebSocket } from 'ws';
import { z } from 'zod';
import { bearer, localHost, newToken, same } from './auth.js';
import { HttpError, makeHandlers, type Ctx, type Principal } from './handlers.js';
import { Jobs } from './jobs.js';
import { LayoutJobs, type LayoutJob } from './layout.js';
import { preview } from './preview.js';
import { Sessions } from './sessions.js';
import { Snapshots } from './snapshot.js';
import { schematicSvg } from './schematic.js';

export interface ServerOptions {
  dir: string;
  port?: number;
  /** Where session.json goes (default ~/.copperline, or $COPPERLINE_HOME). */
  home?: string;
  /** Built UI to serve at / (default apps/ui/dist). */
  uiDir?: string;
  /** Run stale checks when the server starts (default true). Checks always re-run after an applied change. */
  runOnStart?: boolean;
  checks?: CheckAdapter[];
}
export interface Running { url: string; token: string; agentToken: string; sessions: Sessions; project: Project; close(): Promise<void> }
export interface Presence { name: string; session?: string; last_seen_ms: number; focus?: string }
/** One agent tool call, as the person sees it: running, then done or error. */
export interface ToolCall { id: string; agent: string; name: string; kind: string; target?: string; addresses?: string[]; state: 'running' | 'done' | 'error'; started_ms: number; ms?: number; error?: string }
export type StreamEvent = EngineEvent | { type: 'evidence'; evidence: EvidenceView } | { type: 'listening'; listening: boolean } | { type: 'presence'; agents: Presence[] }
  | { type: 'tool'; call: ToolCall } | { type: 'trying'; agent: string; ops: unknown[]; at_ms: number } | { type: 'layout'; job: LayoutJob };
/** Calls that only wait for news: shown as "listening", not as tool calls. */
const LISTEN_CALLS = new Set(['next_events', 'wait_for_activity', 'whoami']);
/** What a call is about, in a few words, from its arguments. */
function callTarget(args: Record<string, unknown>): { target?: string; addresses?: string[] } {
  const addresses = [...(typeof args.address === 'string' ? [args.address] : []), ...(typeof args.ref === 'string' ? [`part:${args.ref}`] : []),
    ...(typeof args.anchor === 'string' ? [args.anchor] : []), ...(Array.isArray(args.select) ? args.select.filter((x): x is string => typeof x === 'string') : []),
    // The parts a batch of edits (preview) touches.
    ...(Array.isArray(args.actions) ? args.actions.flatMap((x) => { const r = (x as { args?: { ref?: unknown } })?.args?.ref; return typeof r === 'string' ? [`part:${r}`] : []; }) : [])];
  const first = ['ref', 'address', 'anchor', 'check', 'thread_id', 'text', 'summary', 'layer', 'name', 'uuid'].map((k) => args[k]).find((v) => typeof v === 'string' && v) as string | undefined;
  const target = first ?? (Array.isArray(args.actions) ? `${args.actions.length} edit${args.actions.length === 1 ? '' : 's'}` : undefined);
  return { ...(target ? { target: target.length > 60 ? `${target.slice(0, 57)}…` : target } : {}), ...(addresses.length ? { addresses } : {}) };
}
export const STUDIO_VERSION = '0.2.0';

const DEFAULT_UI = fileURLToPath(new URL('../../../apps/ui/dist/', import.meta.url));
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.glb': 'model/gltf-binary' };

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  try { return JSON.parse(text) as Record<string, unknown>; } catch { throw new HttpError(400, 'body is not JSON'); }
}

const send = (res: ServerResponse, status: number, data: unknown, type = 'application/json'): void => {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(data) : (data as string | Buffer));
};

/** A name a client gives itself (MCP clientInfo), cleaned for history and git trailers. */
const clientName = (h: string | string[] | undefined): string | undefined => {
  const v = (Array.isArray(h) ? h[0] : h)?.replace(/[\r\n<>@]/g, '').trim().slice(0, 40);
  return v || undefined;
};

/** Setup lines for a session token, one per agent app. */
function setupLines(url: string, token: string, name: string): Record<string, string> {
  const cli = fileURLToPath(new URL('../../cli/dist/cli.js', import.meta.url));
  return {
    claude_code: `claude mcp add copperline-${name} -e COPPERLINE_TOKEN=${token} -- node ${cli} mcp`,
    cursor: JSON.stringify({ mcpServers: { [`copperline-${name}`]: { command: 'node', args: [cli, 'mcp'], env: { COPPERLINE_TOKEN: token } } } }, null, 2),
    codex: `[mcp_servers.copperline-${name}]\ncommand = "node"\nargs = ["${cli}", "mcp"]\nenv = { COPPERLINE_TOKEN = "${token}" }`,
    env: `COPPERLINE_TOKEN=${token}`,
    studio: url,
  };
}

export async function startServer(opts: ServerOptions): Promise<Running> {
  const project = await Project.open(opts.dir);
  const checks = opts.checks ?? ALL_CHECKS;
  const store = new EvidenceStore(opts.dir);
  const token = newToken();
  const home = opts.home ?? process.env.COPPERLINE_HOME ?? join(homedir(), '.copperline');
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const sessions = new Sessions(home);
  // The default agent session: kept across launches so `copperline mcp` without a token of its own keeps working.
  const sessionFile = join(home, 'session.json');
  const previous = existsSync(sessionFile) ? (JSON.parse(readFileSync(sessionFile, 'utf8')) as { agent_token?: string }).agent_token : undefined;
  const agentToken = previous && sessions.byToken(previous) ? previous : sessions.create('agent').token;
  const uiDir = opts.uiDir ?? DEFAULT_UI;
  const clients = new Set<WebSocket>();
  const broadcast = (e: StreamEvent): void => { const m = JSON.stringify(e); for (const c of clients) c.send(m); };
  project.events.on(broadcast);

  // Set once the handlers exist (they keep the last result of each check to say what moved).
  let noteDeltasLater: (views: EvidenceView[]) => void = () => {};
  // Re-run checks whose inputs changed, one pass at a time; a pass requested while one runs is queued once.
  let running: Promise<void> | undefined;
  let again = false;
  const refresh = (): void => {
    if (running) { again = true; return; }
    running = (async () => {
      do {
        again = false;
        const staleViews = (await currentEvidence(opts.dir, checks, store)).filter((v) => v.stale);
        // Tell clients first, so nobody reads the old verdict as current while the check runs.
        for (const v of staleViews) broadcast({ type: 'evidence', evidence: v });
        await Promise.all(staleViews.map(async ({ check: id }) => {
          const [view] = await runChecks(opts.dir, checks, store, [id]);
          if (view) { broadcast({ type: 'evidence', evidence: view }); noteDeltasLater([view]); }
        }));
      } while (again);
    })().finally(() => { running = undefined; });
  };
  project.events.on((e) => { if (e.type === 'board') refresh(); });
  if (opts.runOnStart !== false) refresh();
  const stopWatching = project.watch();
  // Any check input can change outside the studio (a KiCad save, waivers, sourcing files): re-hash
  // and re-run on every such change, so an old verdict never stands for a new input.
  let inputsTimer: NodeJS.Timeout | undefined;
  const IGNORE = /^(\.git|\.copperline-cache|node_modules)(\/|$)|^copperline\/(threads\.json|history\.json|out\/)|\.tmp$/;
  const inputsWatcher = watch(opts.dir, { recursive: true }, (_e, name) => {
    if (!name || IGNORE.test(String(name))) return;
    clearTimeout(inputsTimer);
    inputsTimer = setTimeout(refresh, 400);
  });
  await project.checkOutside();

  // How many agents are waiting on /api/activity right now; the UI shows "listening".
  let waits = 0;
  const setWaits = (d: number): void => {
    const before = waits > 0;
    waits += d;
    if (before !== waits > 0) broadcast({ type: 'listening', listening: waits > 0 });
  };

  // Which agents are around: by the name they work under, with what they last pointed at.
  const present = new Map<string, Presence>();
  const presence = {
    seen: (name: string, focus?: string, session?: string): void => {
      const was = present.get(name);
      present.set(name, { name, last_seen_ms: Date.now(), ...(session ?? was?.session ? { session: session ?? was?.session } : {}), ...(focus ?? was?.focus ? { focus: focus ?? was?.focus } : {}) });
      if (!was || focus) broadcast({ type: 'presence', agents: presence.list() });
    },
    list: (): Presence[] => [...present.values()].filter((p) => Date.now() - p.last_seen_ms < 10 * 60_000).sort((a, b) => b.last_seen_ms - a.last_seen_ms),
  };

  const state = async () => ({
    project: { name: basename(project.pcbFile, '.kicad_pcb'), dir: opts.dir },
    mode: project.mode(), board: project.board(), history: project.history(), outside: project.pendingOutside() ?? null,
    threads: project.threads(), listening: waits > 0, agents: presence.list(), tools: tools.slice(-60), layout: layout.list(),
    evidence: await currentEvidence(opts.dir, checks, store),
  });

  // The agents' recent tool calls, so a reload shows what they were doing.
  const tools: ToolCall[] = [];
  let callSeq = 0;
  const noteTool = (c: ToolCall): void => {
    const i = tools.findIndex((t) => t.id === c.id);
    if (i >= 0) tools[i] = c; else { tools.push(c); if (tools.length > 200) tools.shift(); }
    broadcast({ type: 'tool', call: c });
  };

  let url = '';
  const jobs = new Jobs((job) => project.note({ kind: 'job', text: `${job.what}: ${job.state}${job.error ? ` (${job.error})` : ''}`, addresses: [`job:${job.id}`], data: { job: job.id, state: job.state } }));
  const snapshots = new Snapshots(opts.dir, () => url, token);
  const layout = new LayoutJobs({
    dir: opts.dir, pcbFile: () => project.pcbFile,
    // A job ends as a proposal, unless the agent that started it has autopilot (then it applies, like its other edits).
    submit: (author, ops, summary, o) => project.submit(author, ops, summary, o?.autopilot ? { autopilot: true } : { propose: true }),
    judge: async (ops) => {
      if (!checks.some((c) => c.id === 'drc')) return undefined;
      const r = await preview(opts.dir, project.pcbFile, ops, checks, await currentEvidence(opts.dir, checks, store), ['drc']);
      const d = r.deltas.find((x) => x.check === 'drc');
      const count = (v: [number | null, number | null] | undefined) => v ? `${v[0] ?? '–'} → ${v[1] ?? '–'}` : undefined;
      return d ? `DRC ${count(Object.values(d.metrics)[0]) ?? `${d.before} → ${d.after}`}` : 'DRC unchanged';
    },
    onUpdate: (job) => broadcast({ type: 'layout', job }),
    onEnd: (job) => project.note({ kind: 'job', text: `${job.title}: ${job.state}${job.summary ? ` (${job.summary})` : ''}${job.error ? ` (${job.error})` : ''}`,
      addresses: [`job:${job.id}`, ...(job.change ? [`change:${job.change}`] : [])], data: { job: job.id, state: job.state, ...(job.change ? { change: job.change } : {}) } }),
  });
  const { handlers, noteDeltas } = makeHandlers({
    project, dir: opts.dir, checks, store, sessions, jobs, snapshots, state,
    broadcastEvidence: (views) => { for (const v of views) broadcast({ type: 'evidence', evidence: v }); },
    setup: (t, name) => setupLines(url, t, name), presence, onListen: setWaits, version: STUDIO_VERSION,
    onTrying: (agent, ops) => broadcast({ type: 'trying', agent, ops, at_ms: Date.now() }),
    layout,
  });

  noteDeltasLater = (views) => { noteDeltas(views); };

  /** Who sent a request: the person (launch token), an agent session, or nobody. */
  const principal = (req: IncomingMessage): Principal | null => {
    const t = bearer(req);
    if (!t) return null;
    if (same(t, token)) return { kind: 'person' };
    const s = sessions.byToken(t);
    if (!s) return null;
    sessions.seen(s.id);
    // The shared default session takes each client's own name; named sessions keep theirs.
    const name = s.name === 'agent' ? clientName(req.headers['x-copperline-agent']) ?? 'agent' : s.name;
    return { kind: 'agent', session: s, name };
  };
  const ctxOf = (p: Principal): Ctx => {
    const author: Author = p.kind === 'person' ? { kind: 'person' } : { kind: 'agent', name: p.name };
    const grants: Permission[] = p.kind === 'person' ? ['read', 'talk', 'view', 'see_my_view', 'propose', 'apply', 'run', 'network', 'export'] : p.session.grants;
    return { principal: p, author, grants };
  };

  /** /api/read/<name> and /api/do/<name>: every declared capability, checked against who is asking. */
  const call = async (req: IncomingMessage, who: Principal, name: string, how: 'read' | 'do', query: URLSearchParams): Promise<unknown> => {
    const d = decl(name);
    if (!d) throw new HttpError(404, `no ${how === 'read' ? 'read' : 'action'} named ${name}`);
    if ((how === 'read') !== (d.kind === 'read')) throw new HttpError(404, `${name} is ${d.kind === 'read' ? 'a read: GET or POST /api/read/' : 'an action: POST /api/do/'}${name}`);
    if (how === 'do' && req.method !== 'POST') throw new HttpError(405, 'actions are POST');
    const ctx = ctxOf(who);
    if (who.kind === 'agent') {
      if (d.who === 'person') throw new HttpError(403, `${name} is for the person only`);
      if (!ctx.grants.includes(d.permission)) throw new HttpError(403, `${name} needs the ${d.permission} permission; ask the person to grant it in Connect agent`);
      presence.seen(who.name, undefined, who.session.id);
    }
    let raw: unknown = {};
    if (req.method === 'POST') raw = await body(req);
    else if (query.get('args')) { try { raw = JSON.parse(query.get('args')!); } catch { throw new HttpError(400, 'args is not JSON'); } }
    const parsed = z.object(d.input).safeParse(raw ?? {});
    if (!parsed.success) throw new HttpError(400, `${name}: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; ')}`);
    if (who.kind !== 'agent' || LISTEN_CALLS.has(name)) return handlers[name]!(parsed.data as Record<string, unknown>, ctx);
    const started_ms = Date.now();
    const base: ToolCall = { id: `t${++callSeq}`, agent: who.name, name, kind: d.kind, state: 'running', started_ms, ...callTarget(parsed.data as Record<string, unknown>) };
    noteTool(base);
    try {
      const out = await handlers[name]!(parsed.data as Record<string, unknown>, ctx);
      noteTool({ ...base, state: 'done', ms: Date.now() - started_ms });
      return out;
    } catch (e) {
      noteTool({ ...base, state: 'error', ms: Date.now() - started_ms, error: (e as Error).message.slice(0, 200) });
      throw e;
    }
  };

  const routes = async (req: IncomingMessage, res: ServerResponse, who: Principal, path: string, query: URLSearchParams): Promise<void> => {
    let m: RegExpExecArray | null;
    if ((m = /^\/api\/(read|do)\/([a-z_]+)$/.exec(path))) return send(res, 200, await call(req, who, m[2]!, m[1] as 'read' | 'do', query));
    if (req.method !== 'GET') throw new HttpError(404, `no route ${req.method} ${path}`);
    if (path === '/api/schematic.svg') return send(res, 200, await schematicSvg(opts.dir), 'image/svg+xml');
    if ((m = /^\/api\/out\/([\w.-]+\.zip)$/.exec(path))) {
      if (who.kind !== 'person') throw new HttpError(403, 'downloads are for the person');
      const file = join(opts.dir, OUT_DIR, m[1]!);
      if (!existsSync(file)) throw new HttpError(404, 'no such export');
      res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${m[1]}"` });
      return void res.end(readFileSync(file));
    }
    if (path === '/api/3d') {
      const r = await board3d(opts.dir);
      // Parts KiCad has no model for, filled from fetched EasyEDA models where the footprints match.
      const extra = partModels(opts.dir, modelCache(opts.home), r.missing);
      return send(res, 200, { hash: r.hash, models: r.models, missing: r.missing, url: `/api/3d/${r.hash}.glb`,
        parts: extra.placed.map((p) => ({ ...p, url: `/api/3d/models/${p.lcsc}` })), unplaced: extra.unplaced });
    }
    if ((m = /^\/api\/3d\/models\/(C\d{1,10})$/.exec(path))) {
      const file = join(modelCache(opts.home), m[1]!, 'model.obj');
      if (!existsSync(file)) throw new HttpError(404, 'no such model');
      const { obj, mtl } = splitObj(readFileSync(file, 'utf8'));
      return send(res, 200, { obj, mtl });
    }
    if ((m = /^\/api\/3d\/([0-9a-f]{16})\.glb$/.exec(path))) {
      const file = join(opts.dir, CACHE_DIR, '3d', `${m[1]}.glb`);
      if (!existsSync(file)) throw new HttpError(404, 'no such 3D board');
      res.writeHead(200, { 'content-type': 'model/gltf-binary', 'cache-control': 'private, max-age=31536000, immutable', 'content-length': statSync(file).size });
      return void createReadStream(file).pipe(res);
    }
    throw new HttpError(404, `no route ${req.method} ${path}`);
  };

  const server = createServer((req, res) => {
    void (async () => {
      const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      try {
        if (!localHost(req)) throw new HttpError(403, 'studio answers on 127.0.0.1 only');
        if (reqUrl.pathname.startsWith('/api/')) {
          const who = principal(req);
          if (!who) throw new HttpError(401, 'missing, wrong or revoked token');
          return await routes(req, res, who, reqUrl.pathname, reqUrl.searchParams);
        }
        // Static UI. The page itself carries no data; the API behind it needs the token.
        const rel = normalize(reqUrl.pathname).replace(/^(\.\.[/\\])+/, '');
        let file = join(uiDir, rel);
        if (!file.startsWith(uiDir) || !existsSync(file) || statSync(file).isDirectory()) file = join(uiDir, 'index.html');
        if (!existsSync(file)) return send(res, 404, 'UI not built: run pnpm build', 'text/plain');
        return send(res, 200, readFileSync(file), TYPES[extname(file)] ?? 'application/octet-stream');
      } catch (e) {
        const status = e instanceof HttpError ? e.status : 409;
        send(res, status, { error: e instanceof Error ? e.message : String(e) });
      }
    })();
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    // The live stream drives the person's screen: their token only.
    if (reqUrl.pathname !== '/api/events' || !localHost(req) || principal(req)?.kind !== 'person') {
      socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      clients.add(ws);
      ws.on('close', () => clients.delete(ws));
    });
  });

  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  writeFileSync(sessionFile, JSON.stringify({ url, token, agent_token: agentToken, dir: opts.dir, pid: process.pid }, null, 1), { mode: 0o600 });
  chmodSync(sessionFile, 0o600);

  return {
    url, token, agentToken, sessions, project,
    close: async () => {
      await snapshots.close();
      clearTimeout(inputsTimer);
      inputsWatcher.close();
      stopWatching();
      for (const c of clients) c.terminate();
      wss.close();
      await new Promise<void>((r) => server.close(() => r()));
      await running;
    },
  };
}
