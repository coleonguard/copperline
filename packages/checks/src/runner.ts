import { EvidenceStore, hashInputs } from './cache.js';
import { headlineFor, withKeys } from './keys.js';
import type { CheckAdapter, Evidence, EvidenceView } from './types.js';

/** What the store keeps, plus keys on every finding and the check's headline. */
const finish = (v: Omit<EvidenceView, 'headline'>): EvidenceView => {
  const items = withKeys(v.items);
  return { ...v, items, headline: headlineFor(v.check)({ ...v, items }) };
};

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Run checks (all, or the ids in only) and store their evidence. A crash is evidence too: verdict unknown. */
export async function runChecks(dir: string, adapters: CheckAdapter[], store: EvidenceStore, only?: string[]): Promise<EvidenceView[]> {
  const chosen = adapters.filter((a) => !only || only.includes(a.id));
  return Promise.all(chosen.map(async (a) => {
    const hash = await hashInputs(dir, await a.inputs(dir));
    const t0 = Date.now();
    let e: Evidence;
    try {
      const r = await a.run(dir);
      e = { check: a.id, inputs_hash: hash, ran_ms: t0, duration_ms: Date.now() - t0, ...r, items: withKeys(r.items) };
    } catch (err) {
      e = { check: a.id, inputs_hash: hash, verdict: 'unknown', metrics: {}, assumptions: [], ran_ms: t0, duration_ms: Date.now() - t0,
        items: [{ severity: 'error', message: `${a.title} could not run: ${message(err)}` }] };
    }
    await store.save(e);
    return finish(store.view(a.id, hash, a.title));
  }));
}

/** Current views of every check, without running anything. */
export async function currentEvidence(dir: string, adapters: CheckAdapter[], store: EvidenceStore): Promise<EvidenceView[]> {
  return Promise.all(adapters.map(async (a) => finish(store.view(a.id, await hashInputs(dir, await a.inputs(dir)), a.title))));
}
