import { describe, expect, it } from 'vitest';
import { attentionOf, tryingChange } from '../src/live';
import type { ToolCall } from '../src/types';

const call = (o: Partial<ToolCall>): ToolCall => ({ id: 'a', agent: 'Claude', name: 'get_part', kind: 'read', state: 'running', started_ms: 1000, ...o });

describe('what the agent is doing, on the board', () => {
  it('marks the part the agent is reading while it runs and briefly after', () => {
    expect(attentionOf([call({ addresses: ['part:U6'] })], 1500)).toMatchObject({ ref: 'U6', note: 'Claude · get_part' });
    expect(attentionOf([call({ addresses: ['part:U6'], state: 'done', ms: 100 })], 4000)).toMatchObject({ ref: 'U6' });
    expect(attentionOf([call({ addresses: ['part:U6'], state: 'done', ms: 100 })], 9000)).toBeNull();
    expect(attentionOf([call({ addresses: ['check:drc'] })], 1500)).toBeNull();
    expect(attentionOf([call({ id: 'a', addresses: ['part:U6'] }), call({ id: 'b', started_ms: 1200, addresses: ['part:J9@F.Cu'] })], 1500)).toMatchObject({ ref: 'J9' });
  });

  it('draws what a preview tried for a short while', () => {
    const t = { agent: 'Claude', ops: [{ kind: 'move_part' as const, ref: 'U6', x_mm: 1, y_mm: 2, rot_deg: 0 }], at_ms: 1000 };
    expect(tryingChange(t, 5000)?.ops).toEqual(t.ops);
    expect(tryingChange(t, 30_000)).toBeNull();
    expect(tryingChange(null, 5000)).toBeNull();
  });
});
