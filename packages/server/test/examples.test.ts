import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FEATURES, PERMISSIONS } from '@copperline/agent-api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer, type Running } from '../src/server.js';
import { tempProject } from './helpers.js';

// Every declared capability, called with its own example by the caller it is for. An example that the
// declaration rejects (400) or a handler that crashes (500) fails; "no such thing" (404) and refusals the
// engine explains (409) are fine, since examples name things that may not exist on this board.
// snapshot (a browser) and refresh_stock (the network) are exercised in the E2E suite and by hand.
const SKIP = new Set(['snapshot', 'refresh_stock']);
let s: Running;
let all: string;
beforeAll(async () => {
  s = await startServer({ dir: await tempProject(), home: mkdtempSync(join(tmpdir(), 'cl-home-')), runOnStart: false, checks: [] });
  all = ((await (await fetch(`${s.url}/api/do/create_session`, { method: 'POST', headers: { authorization: `Bearer ${s.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'everything', grants: PERMISSIONS }) })).json()) as { token: string }).token;
});
afterAll(() => s.close());

describe('every declaration', () => {
  for (const d of FEATURES.flatMap((f) => f.decls)) {
    if (SKIP.has(d.name)) continue;
    it(`${d.name} accepts its example`, async () => {
      const token = d.who === 'person' ? s.token : all;
      const r = await fetch(`${s.url}/api/${d.kind === 'read' ? 'read' : 'do'}/${d.name}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(d.example) });
      const body = (await r.json()) as { error?: string };
      expect([200, 404, 409], `${d.name}: ${r.status} ${body.error ?? ''}`).toContain(r.status);
    }, 60_000);
  }
});
