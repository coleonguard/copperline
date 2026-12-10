import { useCallback, useEffect, useReducer, useRef } from 'react';
import { api, connect } from './api';
import type { Anchor, Board, BoardPlace, Change, EvidenceView, LayoutJob, Mode, Presence, ScreenContext, Selection, StreamEvent, StudioSnapshot, Thread, ToolCall, Trying } from './types';

export type View = 'layout' | 'schematic' | 'split' | '3d';

export interface Focus { note: string; by?: string; address?: string; ref?: string; x_mm?: number; y_mm?: number; check?: string; item?: number; finding?: string; layer?: string; select?: string[]; at_ms: number }
/** The open results drawer: a check, and optionally one finding in it. */
export type Drawer = { check: string; item?: number } | null;
export interface State {
  loaded: boolean;
  connected: boolean;
  error: string | null;
  project: { name: string; dir: string } | null;
  /** The board's project and its other boards; null until loaded (or from an older studio). */
  place: BoardPlace | null;
  mode: Mode;
  board: Board | null;
  prevBoard: Board | null;
  history: Change[];
  outside: Change | null;
  evidence: EvidenceView[];
  focus: Focus | null;
  selection: Selection;
  layer: string; // a layer name, or 'all'
  threads: Thread[];
  listening: boolean;
  drawer: Drawer;
  openThread: string | null;
  commentMode: boolean;
  /** A new comment being written, before it is sent. */
  draft: { anchor: Anchor; at?: { x_mm: number; y_mm: number } } | null;
  view: View;
  /** Agents seen in the last few minutes. */
  agents: Presence[];
  /** Agents' recent tool calls, oldest first. */
  tools: ToolCall[];
  /** Edits an agent is trying on a scratch copy, drawn as a ghost. */
  trying: Trying | null;
  /** Layout jobs, running and recent. */
  layout: LayoutJob[];
  /** Whether an agent's view actions move the person's view, or only show as its focus. */
  follow: boolean;
}
export type Action =
  | { type: 'loaded'; state: StudioSnapshot }
  | { type: 'event'; event: StreamEvent; now_ms?: number; /** The person's own press, applied even when not following. */ own?: boolean }
  | { type: 'follow'; on: boolean }
  | { type: 'connected'; connected: boolean }
  | { type: 'error'; error: string | null }
  | { type: 'select'; selection: Selection }
  | { type: 'layer'; layer: string }
  | { type: 'drawer'; drawer: Drawer }
  | { type: 'openThread'; id: string | null }
  | { type: 'commentMode'; on: boolean }
  | { type: 'draft'; draft: { anchor: Anchor } | null }
  | { type: 'view'; view: View };

export const initial: State = {
  loaded: false, connected: false, error: null, project: null, place: null, mode: 'watch', board: null, prevBoard: null,
  history: [], outside: null, evidence: [], focus: null, selection: null, layer: 'all',
  threads: [], listening: false, drawer: null, openThread: null, commentMode: false, draft: null, view: 'layout', agents: [], follow: true, tools: [], trying: null, layout: [],
};

/** What a selection is called in the agent API. */
export function selectionAddress(sel: Selection): string[] {
  if (!sel) return [];
  return [sel.kind === 'part' ? `part:${sel.ref}` : sel.kind === 'net' ? `net:${sel.name}` : `track:${sel.uuid}`];
}

/** A selection from an address, where the UI can select that kind of thing. */
export function addressSelection(address: string | undefined): Selection | undefined {
  const m = address ? /^(part|net|track):(.+?)(@.*)?$/.exec(address) : null;
  if (!m) return undefined;
  return m[1] === 'part' ? { kind: 'part', ref: m[2]! } : m[1] === 'net' ? { kind: 'net', name: m[2]! } : { kind: 'track', uuid: m[2]! };
}

/** What the person has on screen, sent with their messages so the agent knows what "this" is. */
export const screenContext = (s: State): ScreenContext => ({
  view: s.view, layer: s.layer, selection: selectionAddress(s.selection), ...(s.drawer ? { drawer: s.drawer.check } : {}),
});

const LAYERS: Record<string, string> = { all: 'all', top: 'F.Cu', bottom: 'B.Cu' };

function upsert(history: Change[], c: Change): Change[] {
  const i = history.findIndex((x) => x.id === c.id);
  if (i < 0) return [c, ...history];
  const next = [...history];
  next[i] = c;
  return next;
}

export function reduce(s: State, a: Action): State {
  switch (a.type) {
    case 'loaded': {
      const { project, workspace, mode, board, history, outside, evidence: snap, threads, listening, agents, tools, layout } = a.state;
      // Snapshots can arrive after live events that are newer (two loads in flight, or an event between the
      // snapshot being built and delivered). Per check, keep the later run; on a tie keep the stale view, so an
      // old verdict is never shown as current again.
      const evidence = snap.map((v) => {
        const cur = s.evidence.find((x) => x.check === v.check);
        if (!cur) return v;
        if (cur.ran_ms !== v.ran_ms) return cur.ran_ms > v.ran_ms ? cur : v;
        return cur.stale ? cur : v;
      });
      return { ...s, loaded: true, project, place: workspace ?? s.place, mode, board, prevBoard: s.board, history, outside, evidence, threads: threads ?? [], listening: !!listening, agents: agents ?? s.agents, tools: tools ?? s.tools, layout: layout ?? s.layout };
    }
    case 'drawer': return { ...s, drawer: a.drawer };
    case 'openThread': return { ...s, openThread: a.id, draft: null, commentMode: false };
    case 'commentMode': return { ...s, commentMode: a.on, openThread: null, draft: a.on ? s.draft : null };
    case 'draft': return { ...s, draft: a.draft, commentMode: false, openThread: null };
    case 'connected': return { ...s, connected: a.connected };
    case 'error': return { ...s, error: a.error };
    case 'select': return { ...s, selection: a.selection };
    case 'layer': return { ...s, layer: a.layer };
    case 'view': return { ...s, view: a.view };
    case 'follow': return { ...s, follow: a.on };
    case 'event': {
      const e = a.event;
      switch (e.type) {
        case 'change':
          if (e.change.author.kind === 'outside' && e.change.state === 'proposed') return { ...s, outside: e.change };
          if (e.change.author.kind === 'outside' && e.change.state === 'rejected') return { ...s, outside: null }; // undone
          return { ...s, history: upsert(s.history, e.change), outside: e.change.author.kind === 'outside' ? null : s.outside };
        case 'board': return { ...s, prevBoard: s.board, board: e.board };
        case 'mode': return { ...s, mode: e.mode };
        case 'focus': {
          const { type: _t, ...f } = e;
          if (!s.follow && !a.own) return { ...s, focus: { ...f, at_ms: a.now_ms ?? Date.now() } };
          // An agent's view action: open a check (at a finding, by its key), show a layer, select something.
          const byKey = f.check && f.finding ? s.evidence.find((v) => v.check === f.check)?.items.findIndex((i) => i.key === f.finding) : undefined;
          const item = f.item ?? (byKey !== undefined && byKey >= 0 ? byKey : undefined);
          const drawer = f.check ? { check: f.check, ...(item !== undefined ? { item } : {}) } : s.drawer;
          const layer = f.layer ? LAYERS[f.layer] ?? s.layer : s.layer;
          const selection = addressSelection(f.select?.[0] ?? f.address) ?? s.selection;
          return { ...s, focus: { ...f, at_ms: a.now_ms ?? Date.now() }, drawer, layer, selection };
        }
        case 'listening': return { ...s, listening: e.listening };
        case 'presence': return { ...s, agents: e.agents };
        case 'tool': {
          const i = s.tools.findIndex((t) => t.id === e.call.id);
          const tools = i < 0 ? [...s.tools, e.call].slice(-200) : s.tools.map((t, k) => (k === i ? e.call : t));
          return { ...s, tools };
        }
        case 'trying': return { ...s, trying: { agent: e.agent, ops: e.ops, at_ms: e.at_ms } };
        case 'layout': {
          const i = s.layout.findIndex((j) => j.id === e.job.id);
          return { ...s, layout: i < 0 ? [...s.layout, e.job].slice(-20) : s.layout.map((j, k) => (k === i ? e.job : j)) };
        }
        case 'thread': {
          const i = s.threads.findIndex((t) => t.id === e.thread.id);
          const threads = [...s.threads];
          if (i < 0) threads.push(e.thread);
          // An HTTP reply can arrive after a newer stream event; never go back in time.
          else if (e.thread.messages.length >= threads[i]!.messages.length) threads[i] = e.thread;
          return { ...s, threads };
        }
        case 'evidence': {
          const i = s.evidence.findIndex((x) => x.check === e.evidence.check);
          const evidence = [...s.evidence];
          if (i < 0) evidence.push(e.evidence); else evidence[i] = e.evidence;
          return { ...s, evidence };
        }
      }
    }
  }
  return s;
}

const FOLLOW_KEY = 'copperline-follow';
const savedFollow = (): boolean => { try { return localStorage.getItem(FOLLOW_KEY) !== 'off'; } catch { return true; } };

export function useStudio(opts: { passive?: boolean } = {}) {
  const [state, dispatch] = useReducer(reduce, initial, (s) => ({ ...s, follow: savedFollow() }));
  const load = useCallback(() => {
    api.state().then((st) => dispatch({ type: 'loaded', state: st }), (e: Error) => dispatch({ type: 'error', error: e.message }));
  }, []);
  useEffect(() => {
    load();
    return connect((event) => dispatch({ type: 'event', event }), (connected) => {
      dispatch({ type: 'connected', connected });
      if (connected) load(); // catch up on anything missed while disconnected
    });
  }, [load]);
  // Tell agents with see_my_view what the person is looking at, at most every 1.5 s and only once it settles.
  const lastView = useRef('');
  useEffect(() => {
    if (opts.passive || !state.loaded || !state.connected) return;
    const ctx = screenContext(state);
    const key = JSON.stringify(ctx);
    if (key === lastView.current) return;
    const t = setTimeout(() => { lastView.current = key; api.reportView(ctx).catch(() => undefined); }, 1500);
    return () => clearTimeout(t);
  }, [state.loaded, state.connected, state.view, state.layer, state.selection, state.drawer]); // eslint-disable-line react-hooks/exhaustive-deps
  const guard = (p: Promise<unknown>): void => { p.then(() => dispatch({ type: 'error', error: null }), (e: Error) => dispatch({ type: 'error', error: e.message })); };
  return {
    runLayout: (kind: LayoutJob['kind'], args: Record<string, unknown>) => guard(api.runLayout(kind, args)),
    stopLayout: (id: string) => guard(api.stopLayout(id)),
    build: (action: 'add_parts' | 'set_outline', args: Record<string, unknown>) => guard(api.build(action, args)),
    undo: (id: string) => guard(api.undo(id)),
    fail: (message: string) => dispatch({ type: 'error', error: message }),
    state,
    select: (selection: Selection) => dispatch({ type: 'select', selection }),
    setLayer: (layer: string) => dispatch({ type: 'layer', layer }),
    accept: (id: string) => guard(api.accept(id)),
    reject: (id: string, reason?: string) => guard(api.reject(id, reason)),
    adopt: () => guard(api.adopt()),
    takeOver: () => guard(api.mode('takeover')),
    handBack: () => guard(api.mode('watch')),
    setLock: (ref: string, locked: boolean) => guard(api.setLock(ref, locked)),
    setView: (view: View) => dispatch({ type: 'view', view }),
    setFollow: (on: boolean) => { try { localStorage.setItem(FOLLOW_KEY, on ? 'on' : 'off'); } catch { /* private mode */ } dispatch({ type: 'follow', on }); },
    runChecks: () => guard(api.runChecks()),
    dismissError: () => dispatch({ type: 'error', error: null }),
    setDrawer: (drawer: Drawer) => dispatch({ type: 'drawer', drawer }),
    openThread: (id: string | null) => dispatch({ type: 'openThread', id }),
    setCommentMode: (on: boolean) => dispatch({ type: 'commentMode', on }),
    startDraft: (anchor: Anchor) => dispatch({ type: 'draft', draft: { anchor } }),
    cancelDraft: () => dispatch({ type: 'draft', draft: null }),
    /** Starts a thread (or continues the general one when anchor is null and one is open). */
    comment: async (anchor: Anchor, text: string, at?: { x_mm: number; y_mm: number }): Promise<void> => {
      try {
        const general = anchor === null ? state.threads.find((t) => t.anchor === null && !t.resolved) : undefined;
        const context = screenContext(state);
        const t = general ? await api.say(general.id, text, context) : await api.comment(anchor, text, context, at);
        dispatch({ type: 'event', event: { type: 'thread', thread: t } });
        if (anchor !== null) dispatch({ type: 'openThread', id: t.id });
        dispatch({ type: 'error', error: null });
      } catch (e) { dispatch({ type: 'error', error: (e as Error).message }); }
    },
    say: (thread: string, text: string) => guard(api.say(thread, text, screenContext(state))),
    act: (thread: string, message: string, index: number) => {
      // A view button (open a check, show a layer…) also does its thing here, on the person's screen.
      const b = state.threads.find((t) => t.id === thread)?.messages.find((m) => m.id === message)?.actions[index];
      if (b?.action) applyView(b.action, b.args ?? {}, (event) => dispatch({ type: 'event', event, own: true }));
      guard(api.act(thread, message, index));
    },
    resolve: (thread: string, resolved: boolean) => guard(api.resolve(thread, resolved)),
  };
}
export type Studio = ReturnType<typeof useStudio>;

/** A view action from an agent's button, applied as the focus event an agent's own call would send. */
export function applyView(action: string, args: Record<string, unknown>, emit: (e: StreamEvent) => void): void {
  const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
  switch (action) {
    case 'open_check': emit({ type: 'focus', note: `Opened ${String(args.check)}`, check: String(args.check), ...(str(args.finding) ? { finding: str(args.finding)! } : {}) }); break;
    case 'set_layer': emit({ type: 'focus', note: `Showing ${String(args.layer)} copper`, layer: args.layer as 'all' }); break;
    case 'select': emit({ type: 'focus', note: 'Selected', select: (args.addresses as string[]) ?? [] }); break;
    case 'set_focus': emit({ type: 'focus', note: str(args.note) ?? '', ...(str(args.address) ? { address: str(args.address)! } : {}), ...(str(args.ref) ? { ref: str(args.ref)! } : {}) }); break;
  }
}
