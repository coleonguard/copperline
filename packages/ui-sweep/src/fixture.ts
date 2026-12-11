import { test as base } from '@playwright/test';
import { basename } from 'node:path';
import { observe } from './observe';

/**
 * Drop-in for `@playwright/test`'s `test`: with UI_SWEEP=1 every page a test drives is observed (states,
 * invariants, axe, console). Hand-written specs, Playwright-agent specs and Explorbot's saved flows all use it.
 */
export const test = base.extend<{ sweep: void }>({
  sweep: [async ({ page }, use, info) => {
    if (!process.env.UI_SWEEP) { await use(); return; }
    const obs = await observe(page, { scenario: `flow:${basename(info.file).replace(/\.spec\.ts$/, '')}`, test: info.title.slice(0, 80), maxStates: 40 });
    await use();
    await obs.done();
  }, { auto: true }],
});
export { expect } from '@playwright/test';
