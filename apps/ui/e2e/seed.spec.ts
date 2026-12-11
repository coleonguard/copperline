import { SCENARIOS, startStudio, type Studio } from '@copperline/ui-sweep';
import { expect, test } from '@copperline/ui-sweep/fixture';

/**
 * Seed for the Playwright test agents (planner, generator, healer in .claude/agents). It boots a real studio in
 * a UI-sweep scenario and opens its first page; the agents explore from there. Pick the state with
 * UI_SWEEP_SEED_SCENARIO (empty, board, checked, stale, crowded, busy, gone); the default is 'checked'.
 * Tests the agents write should copy this setup and import `test` from '@copperline/ui-sweep/fixture'.
 */
const NAME = process.env.UI_SWEEP_SEED_SCENARIO ?? 'checked';
const scenario = SCENARIOS.find((s) => s.name === NAME)!;
let studio: Studio;
let paths: string[];
test.beforeAll(async () => { studio = await startStudio(4380, { fixture: scenario.fixture }); paths = await scenario.setup(studio); });
test.afterAll(() => studio?.close());

test('seed', async ({ page }) => {
  await page.goto(studio.open(paths[paths.length - 1]!));
  // Hand over once the app is up: the board's top bar, the dashboard, or the studio-gone notice.
  await expect(page.locator('.topbar, .home-main, .ui.loading .dim').first()).toBeVisible();
  if (NAME !== 'gone') await expect(page.locator('.topbar, .home-main').first()).toBeVisible({ timeout: 20_000 });
});
