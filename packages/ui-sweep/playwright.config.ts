import { defineConfig } from '@playwright/test';
import { join } from 'node:path';
import { sweepConfig } from 'watchingeye';
import { ROOT } from './src/studio';

/**
 * The UI sweep, run by watchingeye. Projects: selftest, routes, monkey, crawl (sweeps/eye.sweep.ts) and flows
 * (the apps/ui/e2e specs under the observer). `pnpm build` first: it runs the built studio.
 */
export default defineConfig(sweepConfig({
  out: join(ROOT, '.ui-sweep'),
  sweeps: 'sweeps',
  // Twice the test time of apps/ui/playwright.config.ts: every screen is also checked here, and CI machines vary.
  flows: { testDir: '../../apps/ui/e2e', timeout: 240_000, expect: { timeout: 30_000 } },
  title: 'Copperline UI sweep',
}));
