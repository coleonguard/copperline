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
  flows: { testDir: '../../apps/ui/e2e' },
  title: 'Copperline UI sweep',
}));
