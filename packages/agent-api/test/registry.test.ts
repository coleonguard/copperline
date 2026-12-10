import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { agentDecls, decl, DEFAULT_GRANTS, FEATURES, instructions, PERMISSIONS, personDecls, renderDocs } from '../src/index.js';

const LEGACY = ['add_track', 'board_summary', 'comment', 'delete_track', 'export_fab', 'get_evidence', 'get_history', 'get_part', 'get_threads',
  'move_part', 'refresh_stock', 'reply', 'resolve_thread', 'run_checks', 'set_focus', 'wait_for_activity'];
const all = FEATURES.flatMap((f) => f.decls);

describe('the registry', () => {
  it('has unique names', () => {
    expect(new Set(all.map((d) => d.name)).size).toBe(all.length);
  });
  it.each(all.map((d) => [d.name, d] as const))('%s is fully declared', (_n, d) => {
    expect(d.doc.length).toBeGreaterThanOrEqual(20);
    expect(PERMISSIONS).toContain(d.permission);
    expect(() => z.object(d.input).parse(d.example)).not.toThrow();
    expect(decl(d.name)).toBe(d);
  });
  it('keeps every tool agents already use', () => {
    const names = agentDecls().map((d) => d.name);
    for (const n of LEGACY) expect(names).toContain(n);
  });
  it('never offers person-only actions to agents', () => {
    const agent = new Set(agentDecls().map((d) => d.name));
    for (const n of ['accept', 'reject', 'set_mode', 'adopt_outside', 'press', 'create_session', 'revoke_session', 'set_grants', 'list_sessions', 'report_view']) {
      expect(agent.has(n)).toBe(false);
      expect(personDecls().map((d) => d.name)).toContain(n);
    }
  });
  it('grants by default what keeps Watch as it is, but not network or export', () => {
    expect(DEFAULT_GRANTS).toEqual(expect.arrayContaining(['read', 'talk', 'view', 'see_my_view', 'propose', 'apply', 'run']));
    expect(DEFAULT_GRANTS).not.toContain('network');
    expect(DEFAULT_GRANTS).not.toContain('export');
  });
  it('builds the instructions from every feature', () => {
    const text = instructions();
    for (const f of FEATURES) expect(text).toContain(f.guidance);
  });
  it('documents every agent tool and every address kind', () => {
    const doc = renderDocs();
    for (const d of agentDecls()) expect(doc).toContain(`\`${d.name}\``);
    expect(doc).toContain('finding:rails/vsys-sag');
  });
  it('accepts the old shapes agents already send', () => {
    const reply = z.object(decl('reply')!.input);
    expect(() => reply.parse({ thread_id: 't1', text: 'ok', actions: [{ label: 'Move it', move_part: { ref: 'U6', x_mm: 1, y_mm: 2, rot_deg: 0 } }] })).not.toThrow();
    const comment = z.object(decl('comment')!.input);
    expect(() => comment.parse({ anchor: { check: 'drc', item: 2 }, text: 'look' })).not.toThrow();
    expect(() => comment.parse({ anchor: 'part:U6', text: 'look' })).not.toThrow();
    expect(() => z.object(decl('set_focus')!.input).parse({ note: 'here', check: 'drc', item: 0 })).not.toThrow();
  });
});

describe('permission presets', () => {
  it('go from looking only to everything, each including the one before, and the default is one of them', async () => {
    const { PRESETS, presetOf, DEFAULT_GRANTS, PERMISSIONS } = await import('../src/registry.js');
    expect(PRESETS.map((p) => p.id)).toEqual(['look', 'suggest', 'edit', 'full', 'auto']);
    for (let i = 1; i < PRESETS.length; i++) expect(PRESETS[i]!.grants).toEqual(expect.arrayContaining(PRESETS[i - 1]!.grants));
    expect(PRESETS.every((p) => p.grants.includes('read') && p.help.length > 10)).toBe(true);
    expect(presetOf(DEFAULT_GRANTS)).toBe('edit');
    expect(presetOf([...PERMISSIONS])).toBe('auto');
    expect(PRESETS.find((p) => p.id === 'full')!.grants).not.toContain('autopilot');
    expect(presetOf(['read', 'export'])).toBeNull();
    expect(PRESETS.find((p) => p.id === 'suggest')!.grants).not.toContain('apply');
  });
});
