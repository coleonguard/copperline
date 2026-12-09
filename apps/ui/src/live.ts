import type { Focus } from './store';
import type { Change, LayoutJob, ToolCall, Trying } from './types';

/** How long the board keeps marking what the agent just read, and keeps a preview's ghost. */
export const ATTENTION_MS = 4000;
export const TRYING_MS = 15_000;

/** The part the agent is reading or editing right now, for the board's focus ring (its own focus actions win). */
export function attentionOf(tools: ToolCall[], now_ms: number): Focus | null {
  for (let i = tools.length - 1; i >= 0; i--) {
    const c = tools[i]!;
    const end = c.started_ms + (c.ms ?? 0);
    if (c.state !== 'running' && now_ms - end > ATTENTION_MS) return null;
    const part = c.addresses?.map((a) => /^part:([^@]+)/.exec(a)?.[1]).find(Boolean);
    if (part) return { note: `${c.agent} · ${c.name}`, ref: part, by: c.agent, at_ms: c.started_ms };
  }
  return null;
}

/** A preview's edits as a ghost change, while they are recent. */
export function tryingChange(t: Trying | null, now_ms: number): Change | null {
  if (!t || now_ms - t.at_ms > TRYING_MS) return null;
  return { id: 'trying', ops: t.ops, summary: `${t.agent} trying`, state: 'proposed', author: { kind: 'agent', name: t.agent }, created_ms: t.at_ms } as unknown as Change;
}

/** What the running layout job has done so far, as a ghost change the board draws live. */
export function jobChange(jobs: LayoutJob[]): Change | null {
  const j = jobs.find((x) => x.state === 'running');
  if (!j || !j.preview.length) return null;
  return { id: 'job', ops: j.preview, summary: j.title, state: 'proposed', author: j.by, created_ms: j.started_ms } as unknown as Change;
}
