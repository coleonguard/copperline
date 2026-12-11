import { expect, test } from '@copperline/ui-sweep/fixture';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, serveFixture } from './serve';

// Under the UI sweep, screenshots go to its run folder, not the committed docs.
const SHOTS = process.env.WATCHINGEYE ? join(ROOT, '.ui-sweep/run/e2e/projects') : join(ROOT, 'docs/design/projects');
let studio: Awaited<ReturnType<typeof serveFixture>>;
test.beforeAll(async () => { studio = await serveFixture(4395); mkdirSync(SHOTS, { recursive: true }); });
test.afterAll(() => studio?.close());

test('the dashboard lists projects and boards; an agent adds a project with two boards; the person moves between them', async ({ page }) => {
  const AGENT = 'e2e-agent';
  // The agent makes a project, works on its first board, adds a second and keeps to it.
  const made = (await studio.act('create_project', { name: 'Power Meter', description: 'USB-C power meter', board: 'main' }, AGENT)) as { board: string };
  expect(made.board).toBe('power-meter/main');
  const parts = (await studio.act('add_parts', { parts: [
    { ref: 'R1', footprint: 'Resistor_SMD:R_0805_2012Metric', value: '0.1R', pins: { 1: 'VIN', 2: 'VOUT' } },
    { ref: 'C1', footprint: 'Capacitor_SMD:C_0402_1005Metric', value: '100n', pins: { 1: 'VIN', 2: 'GND' } },
  ] }, AGENT)) as { id: string; state: string };
  if (parts.state === 'proposed') await studio.call('/api/p/power-meter/main/do/accept', { id: parts.id });
  expect(((await studio.act('create_board', { project: 'power-meter', name: 'Display', w_mm: 30, h_mm: 20 }, AGENT)) as { board: string }).board).toBe('power-meter/display');
  const mine = (await studio.read('board_summary', {}, AGENT)) as { project: string };
  expect(mine.project).toBe('Display');

  // The dashboard: the fixture's project and the agent's, with thumbnails and unknown checks for unchecked boards.
  await page.goto(`${studio.url}/?token=${studio.token}`);
  await expect(page.locator('.prow')).toHaveCount(2);
  const main = page.locator('.prow .bcard[data-board="power-meter/main"]');
  await expect(main).toContainText('2 parts');
  await expect(page.locator('.prow .bcard[data-board="power-meter/display"] .chk.ok')).toHaveCount(0);
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('.bcard img')].every((i) => i.complete && i.naturalWidth > 0));
  await page.screenshot({ path: join(SHOTS, 'dashboard.png') });

  // Search narrows to a board's project.
  await page.getByLabel('Search projects').fill('display');
  await expect(page.locator('.prow')).toHaveCount(1);
  await page.getByLabel('Search projects').fill('');

  // Open a board from its card; the breadcrumb and switcher lead to the other board and back home.
  await main.click();
  await expect(page).toHaveURL(/\/p\/power-meter\/main$/);
  await expect(page.locator('.board-canvas[data-ready="true"]')).toBeAttached();
  await expect(page.getByRole('navigation', { name: 'Where this board is' })).toContainText('Power Meter');
  await page.locator('.switcher > button').click();
  await expect(page.locator('[role=tooltip]')).toHaveCount(0);
  await page.screenshot({ path: join(SHOTS, 'board-switcher.png') });
  await page.getByRole('menuitem', { name: 'Display' }).click();
  await expect(page).toHaveURL(/\/p\/power-meter\/display$/);
  await expect(page.locator('.board-canvas[data-ready="true"]')).toBeAttached();
  await page.getByRole('link', { name: 'Copperline' }).click();
  await expect(page.locator('.recent .bcard')).not.toHaveCount(0);
});
