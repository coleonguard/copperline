import { defineConfig } from '@playwright/test';

// The e2e specs import their `test` from the sweep fixture, which observes every page only when this is set.
process.env.UI_SWEEP = '1';

/**
 * The UI sweep. Projects: routes (every scenario and page, two widths), monkey (seeded random driving),
 * flows (apps/ui/e2e specs under the observer). `pnpm build` first: it runs the built studio.
 */
export default defineConfig({
  timeout: 600_000,
  workers: Number(process.env.UI_SWEEP_WORKERS ?? 3),
  reporter: [['list'], ['./src/reporter.ts']],
  globalTeardown: './src/teardown.ts',
  use: { launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } },
  projects: [
    { name: 'selftest', testDir: 'sweeps', testMatch: 'selftest.sweep.ts' },
    { name: 'routes', testDir: 'sweeps', testMatch: 'routes.sweep.ts' },
    { name: 'monkey', testDir: 'sweeps', testMatch: 'monkey.sweep.ts' },
    { name: 'crawl', testDir: 'sweeps', testMatch: ['qa-agent.sweep.ts', 'explorbot.sweep.ts'] },
    { name: 'flows', testDir: '../../apps/ui/e2e', use: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 } },
  ],
});
