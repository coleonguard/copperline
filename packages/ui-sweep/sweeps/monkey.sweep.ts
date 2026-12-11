import { test } from '@playwright/test';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { monkey, openAndWait } from '../src/drive';
import { RUN } from '../src/findings';
import { observe } from '../src/observe';
import { SCENARIOS } from '../src/scenarios';
import { startStudio, truthOf } from '../src/studio';

/** Random driving under the observer: crashes, errors and states nobody scripted. Seeded, so replayable. */
const STEPS = Number(process.env.UI_SWEEP_MONKEY_STEPS ?? 80);
const SEEDS = (process.env.UI_SWEEP_SEEDS ?? '1').split(',').map(Number);
const only = process.env.UI_SWEEP_SCENARIOS?.split(',');

for (const [i, sc] of SCENARIOS.entries()) {
  if (!sc.monkey || (only && !only.includes(sc.name))) continue;
  for (const seed of SEEDS) {
    test(`monkey ${sc.name} seed ${seed}`, async ({ browser }) => {
      test.setTimeout(600_000);
      const studio = await startStudio(4450 + i * 10 + seed, { fixture: sc.fixture });
      try {
        const paths = await sc.setup(studio);
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const page = await ctx.newPage();
        const name = `monkey#${seed}`;
        const obs = await observe(page, { scenario: sc.name, test: name, noPass: sc.noPass, maxStates: 80, axe: false, truth: () => truthOf(studio) });
        await openAndWait(page, studio.open(paths[paths.length - 1]));
        mkdirSync(join(RUN, 'monkey'), { recursive: true });
        const file = join(RUN, 'monkey', `${sc.name}-${seed}.txt`);
        writeFileSync(file, '');
        await monkey(page, studio.url, seed, STEPS, (line) => appendFileSync(file, `${line}\n`));
        await obs.done();
        await ctx.close();
      } finally { await studio.close(); }
    });
  }
}
