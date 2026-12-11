import { test } from '@playwright/test';
import { keyboardWalk, openAndWait } from '../src/drive';
import { observe } from '../src/observe';
import { SCENARIOS } from '../src/scenarios';
import { startStudio, truthOf } from '../src/studio';

/** Every scenario, every page it names, at each width: screenshot, invariants, axe, keyboard, baseline diff. */
const VIEWPORTS = [{ width: 1440, height: 900 }, { width: 1024, height: 700 }];
const only = process.env.UI_SWEEP_SCENARIOS?.split(',');

for (const [i, sc] of SCENARIOS.entries()) {
  if (only && !only.includes(sc.name)) continue;
  test(`${sc.name}: ${sc.about}`, async ({ browser }) => {
    test.setTimeout(300_000);
    const studio = await startStudio(4410 + i, { fixture: sc.fixture });
    try {
      const paths = await sc.setup(studio);
      for (const vp of VIEWPORTS) {
        const ctx = await browser.newContext({ viewport: vp });
        const page = await ctx.newPage();
        const name = `routes@${vp.width}`;
        const obs = await observe(page, { scenario: sc.name, test: name, noPass: sc.noPass, baseline: true, truth: () => truthOf(studio), expected: sc.expected });
        await openAndWait(page, studio.open(paths[0]));
        for (const p of paths) {
          if (p !== paths[0]) await openAndWait(page, `${studio.url}${p}`);
          await obs.snap();
          await keyboardWalk(page, { scenario: sc.name, test: name });
          await obs.snap();
        }
        if (sc.after && vp === VIEWPORTS[VIEWPORTS.length - 1]) { await sc.after(studio); await page.waitForTimeout(4000); await obs.snap(true); }
        await obs.done();
        await ctx.close();
      }
    } finally { await studio.close(); }
  });
}
