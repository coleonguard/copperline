import { useCallback, useEffect, useReducer } from 'react';
import { api, connect } from './api';
import type { Anchor, Board, Change, EvidenceView, Mode, Selection, StreamEvent, StudioSnapshot, Thread } from './types';

export interface Focus { note: string; ref?: string; x_mm?: number; y_mm?: number; check?: string; item?: number; at_ms: number }
/** The open results drawer: a check, and optionally one finding in it. */
export type Drawer = { check: string; item?: number } | null;
export interface State {
  loaded: boolean;
  connected: boolean;
  error: string | null;
  project: { name: string; dir: string } | null;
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
  draft: { anchor: Anchor } | null;
}
export type Action =
  | { type: 'loaded'; state: StudioSnapshot }
  | { type: 'event'; event: StreamEvent; now_ms?: number }
  | { type: 'connected'; connected: boolean }
  | { type: 'error'; error: string | null }
  | { type: 'select'; selection: Selection }
  | { type: 'layer'; layer: string }
  | { type: 'drawer'; drawer: Drawer }
  | { type: 'openThread'; id: string | null }
  | { type: 'commentMode'; on: boolean }
  | { type: 'draft'; draft: { anchor: Anchor } | null };

export const initial: State = {
  loaded: false, connected: false, error: null, project: null, mode: 'watch', board: null, prevBoard: null,
  history: [], outside: null, evidence: [], focus: null, selection: null, layer: 'all',
  threads: [], listening: false, drawer: null, openThread: null, commentMode: false, draft: null,
};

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
      const { project, mode, board, history, outside, evidence: snap, threads, listening } = a.state;
      // Snapshots can arrive after live events that are newer (two loads in flight, or an event between the
      // snapshot being built and delivered). Per check, keep the later run; on a tie keep the stale view, so an
      // old verdict is never shown as current again.
      const evidence = snap.map((v) => {
        const cur = s.evidence.find((x) => x.check === v.check);
        if (!cur) return v;
        if (cur.ran_ms !== v.ran_ms) return cur.ran_ms > v.ran_ms ? cur : v;
        return cur.stale ? cur : v;
      });
      return { ...s, loaded: true, project, mode, board, prevBoard: s.board, history, outside, evidence, threads: threads ?? [], listening: !!listening };
    }
    case 'drawer': return { ...s, drawer: a.drawer };
    case 'openThread': return { ...s, openThread: a.id, draft: null, commentMode: false };
    case 'commentMode': return { ...s, commentMode: a.on, openThread: null, draft: a.on ? s.draft : null };
    case 'draft': return { ...s, draft: a.draft, commentMode: false, openThread: null };
    case 'connected': return { ...s, connected: a.connected };
    case 'error': return { ...s, error: a.error };
    case 'select': return { ...s, selection: a.selection };
    case 'layer': return { ...s, layer: a.layer };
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
          const drawer = f.check ? { check: f.check, ...(f.item !== undefined ? { item: f.item } : {}) } : s.drawer;
          return { ...s, focus: { ...f, at_ms: a.now_ms ?? Date.now() }, drawer };
        }
        case 'listening': return { ...s, listening: e.listening };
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

export function useStudio() {
  const [state, dispatch] = useReducer(reduce, initial);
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
  const guard = (p: Promise<unknown>): void => { p.then(() => dispatch({ type: 'error', error: null }), (e: Error) => dispatch({ type: 'error', error: e.message })); };
  return {
    state,
    select: (selection: Selection) => dispatch({ type: 'select', selection }),
    setLayer: (layer: string) => dispatch({ type: 'layer', layer }),
    accept: (id: string) => guard(api.accept(id)),
    reject: (id: string, reason?: string) => guard(api.reject(id, reason)),
    adopt: () => guard(api.adopt()),
    takeOver: () => guard(api.mode('takeover')),
    handBack: () => guard(api.mode('watch')),
    setLock: (ref: string, locked: boolean) => guard(api.ops({ kind: 'person' }, [{ kind: 'set_lock', ref, locked }], `${locked ? 'Lock' : 'Unlock'} ${ref}`)),
    runChecks: () => guard(api.runChecks()),
    dismissError: () => dispatch({ type: 'error', error: null }),
    setDrawer: (drawer: Drawer) => dispatch({ type: 'drawer', drawer }),
    openThread: (id: string | null) => dispatch({ type: 'openThread', id }),
    setCommentMode: (on: boolean) => dispatch({ type: 'commentMode', on }),
    startDraft: (anchor: Anchor) => dispatch({ type: 'draft', draft: { anchor } }),
    cancelDraft: () => dispatch({ type: 'draft', draft: null }),
    /** Starts a thread (or continues the general one when anchor is null and one is open). */
    comment: async (anchor: Anchor, text: string): Promise<void> => {
      try {
        const general = anchor === null ? state.threads.find((t) => t.anchor === null && !t.resolved) : undefined;
        const t = general ? await api.say(general.id, text) : await api.comment(anchor, text);
        dispatch({ type: 'event', event: { type: 'thread', thread: t } });
        if (anchor !== null) dispatch({ type: 'openThread', id: t.id });
        dispatch({ type: 'error', error: null });
      } catch (e) { dispatch({ type: 'error', error: (e as Error).message }); }
    },
    say: (thread: string, text: string) => guard(api.say(thread, text)),
    act: (thread: string, message: string, index: number) => guard(api.act(thread, message, index)),
    resolve: (thread: string, resolved: boolean) => guard(api.resolve(thread, resolved)),
  };
}
export type Studio = ReturnType<typeof useStudio>;
