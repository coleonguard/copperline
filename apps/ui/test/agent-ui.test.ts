import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { addressSelection, applyView, initial, reduce, screenContext, type State } from '../src/store';
import type { StreamEvent } from '../src/types';
import { ev } from './fixtures';

const HERE = typeof __dirname === 'string' ? __dirname : dirname(fileURLToPath(import.meta.url));
const board = { layers: [], outline: [], footprints: [], tracks: [], vias: [], zones: [], nets: [], marks: [] };
const withFinding = ev({ check: 'drc', items: [{ severity: 'error', message: 'a', key: 'first' }, { severity: 'error', message: 'b', key: 'second' }] });
const loaded: State = reduce(initial, { type: 'loaded', state: { project: { name: 'P', dir: '/x' }, mode: 'watch', board, history: [], outside: null, evidence: [withFinding], threads: [], listening: false,
  agents: [{ name: 'Claude Code', last_seen_ms: 1 }] } });
const focus = (s: State, f: Omit<Extract<StreamEvent, { type: 'focus' }>, 'type'>) => reduce(s, { type: 'event', event: { type: 'focus', ...f }, now_ms: 5 });

describe('agent view actions', () => {
  it('open a check at a finding named by its key', () => {
    expect(focus(loaded, { note: 'x', check: 'drc', finding: 'second' }).drawer).toEqual({ check: 'drc', item: 1 });
    expect(focus(loaded, { note: 'x', check: 'drc', finding: 'gone' }).drawer).toEqual({ check: 'drc' });
  });

  it('show a layer and select by address', () => {
    const s = focus(loaded, { note: 'x', layer: 'bottom', select: ['part:U6'] });
    expect(s.layer).toBe('B.Cu');
    expect(s.selection).toEqual({ kind: 'part', ref: 'U6' });
    expect(focus(loaded, { note: 'x', address: 'net:/VSYS' }).selection).toEqual({ kind: 'net', name: '/VSYS' });
    expect(focus(loaded, { note: 'x', address: 'finding:drc/first' }).selection).toBeNull();
  });

  it('apply a pressed view button the way the agent call would', () => {
    const got: StreamEvent[] = [];
    applyView('open_check', { check: 'drc', finding: 'first' }, (e) => got.push(e));
    applyView('set_layer', { layer: 'top' }, (e) => got.push(e));
    applyView('move_part', { ref: 'U6' }, (e) => got.push(e));
    expect(got).toEqual([{ type: 'focus', note: 'Opened drc', check: 'drc', finding: 'first' }, { type: 'focus', note: 'Showing top copper', layer: 'top' }]);
  });

  it('keep the agents present and update them from the stream', () => {
    expect(loaded.agents.map((a) => a.name)).toEqual(['Claude Code']);
    const s = reduce(loaded, { type: 'event', event: { type: 'presence', agents: [] } });
    expect(s.agents).toEqual([]);
  });

  it('describe the screen in addresses', () => {
    const s = reduce(reduce(reduce(loaded, { type: 'select', selection: { kind: 'part', ref: 'U6' } }), { type: 'view', view: 'split' }), { type: 'drawer', drawer: { check: 'drc' } });
    expect(screenContext(s)).toEqual({ view: 'split', layer: 'all', selection: ['part:U6'], drawer: 'drc' });
    expect(addressSelection('track:abc')).toEqual({ kind: 'track', uuid: 'abc' });
    expect(addressSelection('check:drc')).toBeUndefined();
  });
});

describe('the UI has no private way into the studio', () => {
  it('calls the server only through api.ts', () => {
    const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));
    const src = join(HERE, '../src');
    const offenders = files(src).filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith('/api.ts'))
      .filter((f) => /fetch\(|['"`]\/api\//.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('reaches capabilities only by their declared names', () => {
    const api = readFileSync(join(HERE, '../src/api.ts'), 'utf8');
    // Fixed paths, and paths under the board on screen.
    const routes = [...api.matchAll(/call<[^>]*>\((?:'\/api(\/[^']+)'|`\$\{apiBase\(\)\}(\/[^`]+)`)/g)].map((m) => m[1] ?? m[2]);
    // Files the views draw, not capabilities.
    expect(routes.sort()).toEqual(['/3d', '/schematic.svg']);
  });
});

describe('follow the agent', () => {
  it('moves the person\'s view with the agent only while following', () => {
    const off = reduce(reduce(loaded, { type: 'select', selection: { kind: 'part', ref: 'R1' } }), { type: 'follow', on: false });
    const s = focus(off, { note: 'Look', check: 'drc', layer: 'bottom', select: ['part:U6'] });
    expect(s.focus?.note).toBe('Look');
    expect([s.drawer, s.layer, s.selection]).toEqual([null, 'all', { kind: 'part', ref: 'R1' }]);
    // The person's own press of a view button still applies.
    const own = reduce(off, { type: 'event', event: { type: 'focus', note: 'Opened drc', check: 'drc' }, own: true });
    expect(own.drawer).toEqual({ check: 'drc' });
    const on = focus(reduce(off, { type: 'follow', on: true }), { note: 'Look', select: ['part:U6'] });
    expect(on.selection).toEqual({ kind: 'part', ref: 'U6' });
  });
});
