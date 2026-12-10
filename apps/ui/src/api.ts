import { decl } from '@copperline/agent-api';
import type { Board3dInfo, Anchor, Change, EvidenceView, FabExport, LayoutJob, Mode, ScreenContext, StreamEvent, StudioSnapshot, Thread } from './types';

const KEY = 'copperline-token';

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
  return call<T>(`/api/${d.kind === 'read' ? 'read' : 'do'}/${name}`, args);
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
  schematic: () => call<string>('/api/schematic.svg'),
  board3d: () => call<Board3dInfo>('/api/3d'),
  partModel: (url: string) => call<{ obj: string; mtl: string }>(url),
  /** A download URL carries the token, since a plain link cannot send headers. */
  download: (path: string) => `${path}?token=${encodeURIComponent(token())}`,
};

/** Event stream with reconnects. Returns a stop function. */
export function connect(onEvent: (e: StreamEvent) => void, onStatus: (connected: boolean) => void): () => void {
  let ws: WebSocket | undefined;
  let stopped = false;
  let delay = 500;
  const open = (): void => {
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${window.location.host}/api/events?token=${encodeURIComponent(token())}`);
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
