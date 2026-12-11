import { expect, test } from '@copperline/ui-sweep/fixture';
import { serveFixture } from './serve';

// Keyboard use of the studio: closing what a key or press opened puts focus back where it came from.
let studio: Awaited<ReturnType<typeof serveFixture>>;
test.beforeAll(async () => { studio = await serveFixture(4394); });
test.afterAll(() => studio?.close());

test('Escape closes a result\'s drawer and focus goes back to the result that opened it', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(`${studio.url}${studio.page}?token=${studio.token}`);
  await expect(page.locator('.board-canvas[data-ready="true"]')).toBeAttached();
  const cell = page.locator('.cell', { hasText: 'Antenna' });
  await cell.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.drawer')).toBeVisible();
  // Opening it does not drop focus either: it goes to the result's tab in the drawer.
  await expect(page.locator('.drawer [role=tab][aria-selected=true]')).toBeFocused();
  // Focus inside the drawer (its explanation button), then close it.
  await page.locator('.drawer .info').first().focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('.drawer')).toHaveCount(0);
  await expect(cell).toBeFocused();
});
