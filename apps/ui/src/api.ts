import type { Board3dInfo, Anchor, Author, Change, EvidenceView, FabExport, Mode, Op, StreamEvent, StudioSnapshot, Thread } from './types';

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

export const api = {
  state: () => call<StudioSnapshot>('/api/state'),
  ops: (author: Author, ops: Op[], summary: string) => call<Change>('/api/ops', { author, ops, summary }),
  accept: (id: string) => call<Change>(`/api/changes/${id}/accept`, {}),
  reject: (id: string, reason?: string) => call<Change>(`/api/changes/${id}/reject`, reason ? { reason } : {}),
  adopt: () => call<Change>('/api/outside/adopt', {}),
  mode: (mode: Mode) => call<{ mode: Mode }>('/api/mode', { mode }),
  runChecks: (only?: string[]) => call<EvidenceView[]>('/api/checks/run', only ? { only } : {}),
  schematic: () => call<string>('/api/schematic.svg'),
  board3d: () => call<Board3dInfo>('/api/3d'),
  partModel: (url: string) => call<{ obj: string; mtl: string }>(url),
  comment: (anchor: Anchor, text: string) => call<Thread>('/api/threads', { author: { kind: 'person' }, anchor, text }),
  say: (thread: string, text: string) => call<Thread>(`/api/threads/${thread}/messages`, { author: { kind: 'person' }, text }),
  act: (thread: string, message: string, index: number) => call<Thread>(`/api/threads/${thread}/act`, { message, index }),
  resolve: (thread: string, resolved: boolean) => call<Thread>(`/api/threads/${thread}/resolve`, { resolved }),
  exportFab: (force: boolean) => call<FabExport>('/api/export', { force }),
  refreshStock: () => call<{ parts: number; missing: string[]; checked: string }>('/api/stock/refresh', {}),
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
