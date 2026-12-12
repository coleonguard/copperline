import { decl, parseAddress } from '@copperline/agent-api';
import { route, type Route } from './route';
import type { Board3dInfo, Workspace, Anchor, Change, EvidenceView, FabExport, LayoutJob, Mode, ScreenContext, StreamEvent, StudioSnapshot, Thread } from './types';

const KEY = 'copperline-token';

/** The API prefix of the board on screen; /api on the dashboard (calls there name their board or none). */
export function apiBase(r: Route = route()): string {
  return r.page === 'board' ? `/api/p/${r.key}` : '/api';
}

/** The per-launch token: taken from ?token= on first load, then kept for this tab only and removed from the URL. */
export function token(): string {
  const url = new URL(window.location.href);
  const t = url.searchParams.get('token');
  if (t) {
    sessionStorage.setItem(KEY, t);
    url.searchParams.delete('token');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }
  return t ?? sessionStorage.getItem(KEY) ?? '';
}

/** The place a link from outside asked for (?at=part:U6), once: it leaves the address bar with the token. */
export function takeAt(): string | null {
  const url = new URL(window.location.href);
  const at = url.searchParams.get('at');
  if (at === null) return null;
  url.searchParams.delete('at');
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  return parseAddress(at) ? at : null;
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${token()}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? `HTTP ${res.status}`);
  }
  return (res.headers.get('content-type') ?? '').includes('json') ? ((await res.json()) as T) : ((await res.text()) as T);
}

/**
 * Everything the UI does goes through the same declared capabilities an agent uses, so a new capability is one
 * declaration and one handler, and the UI never has a private way in.
 */
export function act<T = unknown>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const d = decl(name);
  if (!d) throw new Error(`no capability ${name}`);
  // Workspace calls are the studio's own; board calls go to the board on screen.
  return call<T>(`${d.scope === 'workspace' ? '/api' : apiBase()}/${d.kind === 'read' ? 'read' : 'do'}/${name}`, args);
}

export const api = {
  state: () => act<StudioSnapshot>('state'),
  accept: (id: string) => act<Change>('accept', { id }),
  reject: (id: string, reason?: string) => act<Change>('reject', { id, ...(reason ? { reason } : {}) }),
  adopt: () => act<Change>('adopt_outside'),
  mode: (mode: Mode) => act<{ mode: Mode }>('set_mode', { mode }),
  setLock: (ref: string, locked: boolean) => act<Change>('set_lock', { ref, locked, summary: `${locked ? 'Lock' : 'Unlock'} ${ref}` }),
  runChecks: (only?: string[]) => act<EvidenceView[]>('run_checks', only ? { only } : {}),
  comment: (anchor: Anchor, text: string, context?: ScreenContext, at?: { x_mm: number; y_mm: number }) =>
    act<Thread>('person_comment', { anchor, text, ...(context ? { context } : {}), ...(at ? { at } : {}) }),
  say: (thread: string, text: string, context?: ScreenContext) => act<Thread>('person_say', { thread_id: thread, text, ...(context ? { context } : {}) }),
  act: (thread: string, message: string, index: number) => act<Thread>('press', { thread_id: thread, message_id: message, index }),
  resolve: (thread: string, resolved: boolean) => act<Thread>('person_resolve', { thread_id: thread, resolved }),
  exportFab: (force: boolean) => act<FabExport>('export_fab', { force }),
  /** Start a layout job; the studio streams it as `layout` events and it ends as a proposal. */
  runLayout: (kind: LayoutJob['kind'], args: Record<string, unknown>) =>
    act<LayoutJob>({ place: 'place', route: 'route', repair: 'repair_routes', silk: 'clean_silk', marks: 'draw_marks' }[kind], args),
  stopLayout: (id: string) => act<LayoutJob>('stop_layout_job', { job: id }),
  /** Build the board itself: put parts on it from a netlist, or size its outline. */
  build: (action: 'add_parts' | 'set_outline', args: Record<string, unknown>) => act<Change>(action, args),
  undo: (id: string) => act<Change>('undo', { id }),
  refreshStock: () => act<{ parts: number; missing: string[]; checked: string }>('refresh_stock'),
  reportView: (context: ScreenContext) => act('report_view', { context }),
  // Files, not capabilities: pictures and models the views draw.
  schematic: () => call<string>(`${apiBase()}/schematic.svg`),
  board3d: () => call<Board3dInfo>(`${apiBase()}/3d`),
  partModel: (url: string) => call<{ obj: string; mtl: string }>(url),
  /** A download URL carries the token, since a plain link cannot send headers. */
  download: (path: string) => `${path}?token=${encodeURIComponent(token())}`,
  // Projects and boards (the dashboard).
  workspace: () => act<Workspace>('list_projects'),
  createProject: (a: { name: string; description?: string; board?: string }) => act<{ board: string }>('create_project', a),
  createBoard: (project: string, name: string) => act<{ board: string }>('create_board', { project, name }),
  addProject: (dir: string, name?: string) => act<{ project: { id: string } }>('add_project', { dir, ...(name ? { name } : {}) }),
  updateProject: (project: string, patch: { name?: string; description?: string; pinned?: boolean }) => act('update_project', { project, ...patch }),
  removeProject: (project: string) => act('remove_project', { project }),
  thumb: (key: string) => `/api/p/${key}/thumb.svg?token=${encodeURIComponent(token())}`,
};

/** The dashboard's stream: a nudge whenever projects or board summaries change. Returns a stop function. */
export function connectWorkspace(onChange: () => void): () => void {
  let ws: WebSocket | undefined;
  let stopped = false;
  const open = (): void => {
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${window.location.host}/api/events?workspace=1&token=${encodeURIComponent(token())}`);
    ws.onmessage = () => onChange();
    ws.onclose = () => { if (!stopped) setTimeout(open, 4000); };
  };
  open();
  return () => { stopped = true; ws?.close(); };
}

/** Event stream with reconnects. Returns a stop function. */
export function connect(onEvent: (e: StreamEvent) => void, onStatus: (connected: boolean) => void): () => void {
  let ws: WebSocket | undefined;
  let stopped = false;
  let delay = 500;
  const open = (): void => {
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const r = route();
    ws = new WebSocket(`${proto}://${window.location.host}/api/events?token=${encodeURIComponent(token())}${r.page === 'board' ? `&board=${encodeURIComponent(r.key)}` : ''}`);
    ws.onopen = () => { delay = 500; onStatus(true); };
    ws.onmessage = (m) => onEvent(JSON.parse(String(m.data)) as StreamEvent);
    ws.onclose = () => {
      onStatus(false);
      if (!stopped) setTimeout(open, (delay = Math.min(delay * 2, 8000)));
    };
  };
  open();
  return () => { stopped = true; ws?.close(); };
}
