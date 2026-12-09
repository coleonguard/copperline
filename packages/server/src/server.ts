import { execFileSync } from 'node:child_process';
import { createReadStream, watch } from 'node:fs';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { basename, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_CHECKS, board3d, CACHE_DIR, modelCache, partModels, splitObj, currentEvidence, EvidenceStore, exportFab, OUT_DIR, refreshStock, runChecks, type CheckAdapter, type EvidenceView } from '@copperline/checks';
import { Project, type ActionInput, type Anchor, type Author, type EngineEvent, type Mode, type Op } from '@copperline/engine';
import { WebSocketServer, type WebSocket } from 'ws';
import { authorised, localHost, newToken } from './auth.js';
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
export interface Running { url: string; token: string; project: Project; close(): Promise<void> }
export type StreamEvent = EngineEvent | { type: 'evidence'; evidence: EvidenceView } | { type: 'listening'; listening: boolean };

const DEFAULT_UI = fileURLToPath(new URL('../../../apps/ui/dist/', import.meta.url));
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.glb': 'model/gltf-binary' };

class HttpError extends Error { constructor(readonly status: number, message: string) { super(message); } }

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

function parseAuthor(a: unknown): Author {
  const x = a as { kind?: string; name?: unknown } | undefined;
  if (x?.kind === 'person') return { kind: 'person' };
  if (x?.kind === 'agent' && typeof x.name === 'string' && x.name.trim()) return { kind: 'agent', name: x.name.trim().slice(0, 80) };
  throw new HttpError(400, 'author must be {kind:"person"} or {kind:"agent", name}');
}

function parseAnchor(a: unknown): Anchor {
  if (a === null || a === undefined) return null;
  const x = a as Record<string, unknown>;
  const num = (k: string) => (typeof x[k] === 'number' && Number.isFinite(x[k]) ? { [k]: x[k] as number } : {});
  if (typeof x.check === 'string' && typeof x.item === 'number') {
    return { check: x.check, item: x.item, ...(typeof x.ref === 'string' ? { ref: x.ref } : {}), ...num('x_mm'), ...num('y_mm') };
  }
  if (typeof x.ref === 'string') return { ref: x.ref };
  if (typeof x.x_mm === 'number' && typeof x.y_mm === 'number') return { x_mm: x.x_mm, y_mm: x.y_mm };
  throw new HttpError(400, 'anchor must be null, {ref}, {x_mm, y_mm} or {check, item}');
}

function parseActions(a: unknown): ActionInput[] {
  if (a === undefined || a === null) return [];
  if (!Array.isArray(a)) throw new HttpError(400, 'actions must be a list');
  return a.map((x: { label?: unknown; ops?: unknown; summary?: unknown }) => ({
    label: String(x.label ?? ''),
    ...(Array.isArray(x.ops) ? { ops: x.ops as Op[] } : {}),
    ...(typeof x.summary === 'string' ? { summary: x.summary } : {}),
  }));
}

export async function startServer(opts: ServerOptions): Promise<Running> {
  const project = await Project.open(opts.dir);
  const checks = opts.checks ?? ALL_CHECKS;
  const store = new EvidenceStore(opts.dir);
  const token = newToken();
  const uiDir = opts.uiDir ?? DEFAULT_UI;
  const clients = new Set<WebSocket>();
  const broadcast = (e: StreamEvent): void => { const m = JSON.stringify(e); for (const c of clients) c.send(m); };
  project.events.on(broadcast);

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
          if (view) broadcast({ type: 'evidence', evidence: view });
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
  const IGNORE = /^(\.git|\.copperline-cache|node_modules)(\/|$)|^copperline\/(threads\.json|out\/)|\.tmp$/;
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

  const state = async () => ({
    project: { name: basename(project.pcbFile, '.kicad_pcb'), dir: opts.dir },
    mode: project.mode(), board: project.board(), history: project.history(), outside: project.pendingOutside() ?? null,
    threads: project.threads(), listening: waits > 0,
    evidence: await currentEvidence(opts.dir, checks, store),
  });

  const routes = async (req: IncomingMessage, res: ServerResponse, path: string, query: URLSearchParams): Promise<void> => {
    const post = req.method === 'POST';
    let m: RegExpExecArray | null;
    if (!post && path === '/api/state') return send(res, 200, await state());
    if (!post && path === '/api/schematic.svg') return send(res, 200, await schematicSvg(opts.dir), 'image/svg+xml');
    if (post && path === '/api/ops') {
      const b = await body(req);
      if (!Array.isArray(b.ops) || !b.ops.length) throw new HttpError(400, 'ops must be a non-empty list');
      return send(res, 200, await project.submit(parseAuthor(b.author), b.ops as Op[], String(b.summary ?? 'Edit')));
    }
    if (post && (m = /^\/api\/changes\/([\w-]+)\/(accept|reject)$/.exec(path))) {
      const b = await body(req);
      return send(res, 200, m[2] === 'accept' ? await project.accept(m[1]!) : await project.reject(m[1]!, typeof b.reason === 'string' ? b.reason : undefined));
    }
    if (post && path === '/api/outside/adopt') return send(res, 200, await project.adoptOutside());
    if (post && path === '/api/mode') {
      const mode = (await body(req)).mode as Mode;
      if (mode !== 'watch' && mode !== 'takeover') throw new HttpError(400, 'mode must be watch or takeover');
      project.setMode(mode);
      return send(res, 200, { mode });
    }
    if (post && path === '/api/checks/run') {
      const only = (await body(req)).only as string[] | undefined;
      const views = await runChecks(opts.dir, checks, store, only);
      for (const v of views) broadcast({ type: 'evidence', evidence: v });
      return send(res, 200, views);
    }
    if (post && path === '/api/threads') {
      const b = await body(req);
      return send(res, 200, await project.comment(parseAuthor(b.author), parseAnchor(b.anchor), String(b.text ?? '')));
    }
    if (post && (m = /^\/api\/threads\/([\w-]+)\/(messages|act|resolve)$/.exec(path))) {
      const b = await body(req);
      if (m[2] === 'messages') return send(res, 200, await project.say(m[1]!, parseAuthor(b.author), String(b.text ?? ''), parseActions(b.actions)));
      if (m[2] === 'act') return send(res, 200, await project.act(m[1]!, String(b.message), Number(b.index)));
      return send(res, 200, await project.resolve(m[1]!, b.resolved !== false));
    }
    if (!post && path === '/api/activity') {
      const after = Number(query.get('after') ?? 0);
      const wait_ms = Math.min(Math.max(Number(query.get('wait_ms') ?? 0), 0), 55_000);
      setWaits(1);
      try {
        const activity = await project.waitForActivity(after, wait_ms);
        return send(res, 200, { seq: project.activitySeq(), activity });
      } finally { setWaits(-1); }
    }
    if (post && path === '/api/export') {
      const b = await body(req);
      if (project.pendingOutside()) throw new HttpError(409, 'outside edits pending: adopt them before exporting');
      const views = await currentEvidence(opts.dir, checks, store);
      const shown = (v: EvidenceView): string => (v.stale ? 'unknown' : v.verdict);
      const failing = views.filter((v) => !['pass', 'needs_bench'].includes(shown(v))).map((v) => `${v.title}: ${shown(v)}`);
      if (failing.length && b.force !== true) return send(res, 409, { error: `${failing.length} check(s) not passing`, failing });
      const commitId = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: opts.dir, encoding: 'utf8' }).trim();
      const r = await exportFab(opts.dir, { commit: commitId, checks: Object.fromEntries(views.map((v) => [v.check, shown(v)])),
        ...(failing.length ? { exported_with_failing: failing } : {}) });
      return send(res, 200, { ...r, download: `/api/out/${basename(r.zip)}` });
    }
    if (!post && (m = /^\/api\/out\/([\w.-]+\.zip)$/.exec(path))) {
      const file = join(opts.dir, OUT_DIR, m[1]!);
      if (!existsSync(file)) throw new HttpError(404, 'no such export');
      res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${m[1]}"` });
      return void res.end(readFileSync(file));
    }
    if (!post && path === '/api/3d') {
      const r = await board3d(opts.dir);
      // Parts KiCad has no model for, filled from fetched EasyEDA models where the footprints match.
      const extra = partModels(opts.dir, modelCache(opts.home), r.missing);
      return send(res, 200, { hash: r.hash, models: r.models, missing: r.missing, url: `/api/3d/${r.hash}.glb`,
        parts: extra.placed.map((p) => ({ ...p, url: `/api/3d/models/${p.lcsc}` })), unplaced: extra.unplaced });
    }
    if (!post && (m = /^\/api\/3d\/models\/(C\d{1,10})$/.exec(path))) {
      const file = join(modelCache(opts.home), m[1]!, 'model.obj');
      if (!existsSync(file)) throw new HttpError(404, 'no such model');
      const { obj, mtl } = splitObj(readFileSync(file, 'utf8'));
      return send(res, 200, { obj, mtl });
    }
    if (!post && (m = /^\/api\/3d\/([0-9a-f]{16})\.glb$/.exec(path))) {
      const file = join(opts.dir, CACHE_DIR, '3d', `${m[1]}.glb`);
      if (!existsSync(file)) throw new HttpError(404, 'no such 3D board');
      res.writeHead(200, { 'content-type': 'model/gltf-binary', 'cache-control': 'private, max-age=31536000, immutable', 'content-length': statSync(file).size });
      return void createReadStream(file).pipe(res);
    }
    if (post && path === '/api/stock/refresh') return send(res, 200, await refreshStock(opts.dir));
    if (post && path === '/api/focus') {
      const b = await body(req);
      project.focus(String(b.note ?? '').slice(0, 200), {
        ...(typeof b.check === 'string' ? { check: b.check } : {}), ...(typeof b.item === 'number' ? { item: b.item } : {}),
        ...(typeof b.ref === 'string' ? { ref: b.ref } : {}),
        ...(typeof b.x_mm === 'number' ? { x_mm: b.x_mm } : {}), ...(typeof b.y_mm === 'number' ? { y_mm: b.y_mm } : {}),
      });
      return send(res, 200, { ok: true });
    }
    throw new HttpError(404, `no route ${req.method} ${path}`);
  };

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      try {
        if (!localHost(req)) throw new HttpError(403, 'studio answers on 127.0.0.1 only');
        if (url.pathname.startsWith('/api/')) {
          if (!authorised(req, token)) throw new HttpError(401, 'missing or wrong token');
          return await routes(req, res, url.pathname, url.searchParams);
        }
        // Static UI. The page itself carries no data; the API behind it needs the token.
        const rel = normalize(url.pathname).replace(/^(\.\.[/\\])+/, '');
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
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/api/events' || !localHost(req) || !authorised(req, token)) {
      socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      clients.add(ws);
      ws.on('close', () => clients.delete(ws));
    });
  });

  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const home = opts.home ?? process.env.COPPERLINE_HOME ?? join(homedir(), '.copperline');
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const sessionFile = join(home, 'session.json');
  writeFileSync(sessionFile, JSON.stringify({ url, token, dir: opts.dir, pid: process.pid }, null, 1), { mode: 0o600 });
  chmodSync(sessionFile, 0o600);

  return {
    url, token, project,
    close: async () => {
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
