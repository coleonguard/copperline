import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EvidenceStore, hashInputs } from '../src/cache.js';
import type { Evidence } from '../src/types.js';
import { tempCopy } from './helpers.js';

const ev = (over: Partial<Evidence>): Evidence => ({
  check: 'power', inputs_hash: 'h1', verdict: 'pass', metrics: {}, items: [], assumptions: [], ran_ms: 1, duration_ms: 1, ...over,
});

describe('hashInputs', () => {
  it('changes when an input changes and not when another file does', async () => {
    const dir = tempCopy();
    const files = ['TL-SN-002.kicad_pcb'];
    const a = await hashInputs(dir, files);
    writeFileSync(join(dir, 'notes.txt'), 'unrelated');
    expect(await hashInputs(dir, files)).toBe(a);
    appendFileSync(join(dir, 'TL-SN-002.kicad_pcb'), '\n');
    expect(await hashInputs(dir, files)).not.toBe(a);
  });
});

describe('EvidenceStore', () => {
  it('is stale when the inputs changed since the last run', async () => {
    const store = new EvidenceStore(tempCopy());
    await store.save(ev({ inputs_hash: 'h1' }));
    expect(store.view('power', 'h1').stale).toBe(false);
    expect(store.view('power', 'h2').stale).toBe(true);
  });

  it('is unknown and stale when the check never ran', () => {
    const v = new EvidenceStore(tempCopy()).view('drc', 'h1');
    expect(v.verdict).toBe('unknown');
    expect(v.stale).toBe(true);
  });

  it('flags a metric that got worse while still passing', async () => {
    const store = new EvidenceStore(tempCopy());
    const m = (value: number) => ({ margin_v: { value, unit: 'V', limit: 3.2, better: 'higher' as const } });
    await store.save(ev({ inputs_hash: 'h1', ran_ms: 1, metrics: m(3.21) }));
    await store.save(ev({ inputs_hash: 'h2', ran_ms: 2, metrics: m(3.2) }));
    expect(store.view('power', 'h2').regressions).toEqual(['margin_v']);
  });

  it('survives reopening', async () => {
    const dir = tempCopy();
    await new EvidenceStore(dir).save(ev({ inputs_hash: 'h9' }));
    expect(new EvidenceStore(dir).latest('power')?.inputs_hash).toBe('h9');
  });
});
