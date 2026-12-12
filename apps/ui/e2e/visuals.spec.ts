import type { Page } from '@playwright/test';
import { expect, test } from '@copperline/ui-sweep/fixture';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ROOT, serveFixture } from './serve';

// Results as pictures, what they mark on the board, and the 3D board. Screenshots go to docs/design/milestone-1.6/.
// Under the UI sweep, screenshots go to its run folder, not the committed docs.
const SHOTS = process.env.WATCHINGEYE ? join(ROOT, '.ui-sweep/run/e2e/milestone-1.6') : join(ROOT, 'docs/design/milestone-1.6');
mkdirSync(SHOTS, { recursive: true });
let studio: Awaited<ReturnType<typeof serveFixture>>;
test.beforeAll(async () => { studio = await serveFixture(4396); });
test.afterAll(() => studio?.close());
const shot = (page: Page, name: string) => page.waitForTimeout(900).then(() => page.screenshot({ path: join(SHOTS, `${name}.png`) }));
// Thermal, rails and magnet run local simulators (kisi, Thermal Sim, magpylib) installed by hand, not on CI runners.
// Without them those checks say "unknown" and their pictures are not drawn: those parts of the spec need the tools.
const tools = (p: string) => p.replace(/^~/, homedir());
const SIMS = existsSync(tools(process.env.KISI_MJS ?? '~/.cache/talos-tools/kisi-bin/kisi.mjs'))
  && existsSync(tools(process.env.COPPERLINE_SIM_PYTHON ?? '~/.cache/talos-tools/venv-sim/bin/python'));
// A CI runner has two cores and re-runs every check after each change: the same steps take about twice as long.
const SLOW = process.env.CI ? 2 : 1;
const marks = (page: Page) => page.locator('.board-canvas').getAttribute('data-marks').then(Number);

test('results as pictures, on the board, and the board in 3D', async ({ page }) => {
  test.setTimeout(240_000 * SLOW);
  await page.goto(`${studio.url}${studio.page}?token=${studio.token}`);
  await expect(page.locator('.board-canvas[data-ready="true"]')).toBeAttached();
  await expect(page.locator('.cell', { hasText: 'Stock' }).locator('.verdict')).toHaveText(/pass/, { timeout: 60_000 });
  await expect(page.locator('.cell', { hasText: 'SPICE' }).locator('.verdict')).toHaveText(/pass/, { timeout: 60_000 });
  await expect(page.locator('.cell .mini .tick.ok')).toHaveCount(8, { timeout: 15_000 });
  await shot(page, '01-strip-pictures');

  // SPICE: the PIR rail case's waveform, its net and expander on the board.
  await page.locator('.cell', { hasText: 'SPICE' }).click();
  await expect(page.getByRole('img', { name: /Waveform/ })).toBeVisible();
  await expect.poll(() => marks(page)).toBeGreaterThan(0);
  await page.getByRole('img', { name: /Waveform/ }).hover({ position: { x: 420, y: 60 } });
  await shot(page, '02-spice-waveform-and-net');
  await page.locator('tr', { hasText: 'VBUS 4.4 V, cells 2.2 V' }).click();
  await expect(page.getByRole('button', { name: 'Worked out by arithmetic, so there is no waveform.' })).toBeVisible();
  await shot(page, '03-spice-arithmetic-case');

  // Power: loads as bars, parts shaded by sleep current.
  await page.getByRole('tab', { name: /Power/ }).click();
  await expect(page.getByRole('list', { name: 'Sleep current by load' })).toBeVisible();
  await shot(page, '04-power-bars-and-heat');
  await page.getByRole('button', { name: /Tamper loop/ }).click();
  await shot(page, '05-power-load-selected');

  // Stock: status at a glance.
  await page.getByRole('tab', { name: /Stock/ }).click();
  await expect(page.locator('.drawer .stockbar .segs')).toBeVisible();
  await page.locator('.drawer tr', { hasText: 'C1525' }).click();
  await shot(page, '06-stock-line-on-board');

  if (!SIMS) test.info().annotations.push({ type: 'skipped', description: 'thermal, magnet and rails pictures: kisi and magpylib are not installed here' });
  if (SIMS) {
  // Thermal: kisi's part temperatures, Thermal Sim's map of the copper, isotherms on the board.
  await expect(page.getByRole('tab', { name: /Thermal \d/ })).toBeVisible({ timeout: 90_000 });
  await page.getByRole('tab', { name: /Thermal/ }).click();
  await expect(page.locator('.board-canvas')).toHaveAttribute('data-field', 'temperature');
  await expect(page.locator('.field-legend')).toBeVisible();
  await shot(page, '11-thermal-map');
  await page.getByRole('navigation', { name: 'Layers' }).getByRole('button', { name: 'Bottom' }).click();
  await shot(page, '12-thermal-bottom-copper');
  await page.getByRole('navigation', { name: 'Layers' }).getByRole('button', { name: 'All' }).click();

  // Magnet: the field in the board plane from the door magnet past U6's edge, the close and open contours.
  await expect(page.getByRole('tab', { name: /Magnet \d/ })).toBeVisible({ timeout: 120_000 });
  await page.getByRole('tab', { name: /Magnet/ }).click();
  await expect(page.locator('.board-canvas')).toHaveAttribute('data-field', 'magnetic');
  await expect(page.getByRole('img', { name: /Against distance/ })).toBeVisible();
  await shot(page, '13-magnet-field');

  // Rails: each rail's copper shaded by how far it sags below its source; the worst rail first in the table.
  await expect(page.getByRole('tab', { name: /Rails \d/ })).toBeVisible({ timeout: 120_000 });
  await page.getByRole('tab', { name: /Rails/ }).click();
  await expect(page.locator('.board-canvas')).toHaveAttribute('data-field', 'voltage');
  await expect(page.locator('.drawer-body')).toContainText('/VSYS');
  await shot(page, '18-rail-voltage-drop');
  }

  // Antenna: distance from the module's antenna, rings at 5/10/15 mm, large parts close to it.
  await page.getByRole('tab', { name: /Antenna/ }).click();
  await expect(page.locator('.board-canvas')).toHaveAttribute('data-field', 'distance');
  await expect(page.locator('.drawer-body')).toContainText('H1');
  await shot(page, '19-antenna-clearance');
  await page.keyboard.press('Escape');
  await expect.poll(() => marks(page)).toBe(0);

  // 3D from KiCad's libraries.
  await page.getByRole('tab', { name: '3D' }).click();
  await expect(page.locator('.view3d[data-ready="true"]')).toBeAttached({ timeout: 120_000 });
  await expect(page.locator('.view3d-missing')).toContainText('No 3D model');
  await page.waitForTimeout(1500);
  await shot(page, '07-3d-board');
  await page.locator('.view3d-missing').getByRole('button', { name: 'U1', exact: true }).click();
  await expect(page.locator('.inspector')).toContainText('U1');
  await shot(page, '08-3d-missing-model-selected');
  await page.getByRole('button', { name: 'Bottom' }).click();
  await shot(page, '09-3d-bottom');

  // DRC after a bad move: every finding ringed on the board, the chosen one strong.
  await page.getByRole('tab', { name: 'Layout' }).click();
  const st = (await studio.read('state')) as { board: { footprints: { ref: string; x_mm: number; y_mm: number; rot_deg: number }[] } };
  const u6 = st.board.footprints.find((f) => f.ref === 'U6')!;
  await studio.act('move_part', { ref: 'U6', x_mm: u6.x_mm - 3, y_mm: u6.y_mm, rot_deg: u6.rot_deg, summary: 'Move U6 3 mm left' });
  await expect(page.locator('.cell', { hasText: 'DRC' }).locator('.verdict')).toHaveText(/fail/, { timeout: 60_000 * SLOW });
  await page.locator('.cell', { hasText: 'DRC' }).click();
  await page.locator('.findings-list .finding').nth(2).click();
  await expect.poll(() => marks(page)).toBeGreaterThan(5);
  await shot(page, '10-drc-rings');

  if (!SIMS) return;
  // The same move takes U6 3 mm further from the magnet: the magnet check re-runs on the new board and fails.
  await page.getByRole('tab', { name: /Magnet/ }).click();
  await expect(page.locator('.drawer-body')).toContainText('Closes only within 3.4 mm', { timeout: 60_000 });
  await expect(page.locator('.board-canvas')).toHaveAttribute('data-field', 'magnetic');
  await shot(page, '14-magnet-after-moving-u6');
});
