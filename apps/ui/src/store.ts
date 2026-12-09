import { useCallback, useEffect, useReducer } from 'react';
import { api, connect } from './api';
import type { Board, Change, EvidenceView, Mode, Selection, StreamEvent, StudioSnapshot } from './types';

export interface Focus { note: string; ref?: string; x_mm?: number; y_mm?: number; at_ms: number }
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
}
export type Action =
  | { type: 'loaded'; state: StudioSnapshot }
  | { type: 'event'; event: StreamEvent; now_ms?: number }
  | { type: 'connected'; connected: boolean }
  | { type: 'error'; error: string | null }
  | { type: 'select'; selection: Selection }
  | { type: 'layer'; layer: string };

export const initial: State = {
  loaded: false, connected: false, error: null, project: null, mode: 'watch', board: null, prevBoard: null,
  history: [], outside: null, evidence: [], focus: null, selection: null, layer: 'all',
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
      const { project, mode, board, history, outside, evidence } = a.state;
      return { ...s, loaded: true, project, mode, board, prevBoard: s.board, history, outside, evidence };
    }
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
          return { ...s, focus: { ...f, at_ms: a.now_ms ?? Date.now() } };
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
  };
}
export type Studio = ReturnType<typeof useStudio>;
