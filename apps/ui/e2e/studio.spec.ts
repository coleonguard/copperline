import { expect, test } from '@copperline/ui-sweep/fixture';
import { join } from 'node:path';
import { ROOT, serveFixture } from './serve';

// Under the UI sweep, screenshots go to its run folder, not the committed docs.
const SHOTS = process.env.WATCHINGEYE ? join(ROOT, '.ui-sweep/run/e2e/milestone-1') : join(ROOT, 'docs/design/milestone-1');
let studio: Awaited<ReturnType<typeof serveFixture>>;
test.beforeAll(async () => { studio = await serveFixture(4398); });
test.afterAll(() => studio?.close());

test('an agent proposal is reviewed, accepted and committed', async ({ page }) => {
  await page.goto(`${studio.url}${studio.page}?token=${studio.token}`);
  await expect(page.locator('.board-canvas[data-ready="true"]')).toBeAttached();
  const drc = page.locator('.cell', { hasText: 'DRC' });
  await expect(drc.locator('.verdict')).toHaveText(/pass/);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(SHOTS, 'main.png') });

  const state = (await studio.read('state')) as { board: { footprints: { ref: string; x_mm: number; y_mm: number }[] } };
  const u6 = state.board.footprints.find((f) => f.ref === 'U6')!;
  const change = (await studio.act('move_part', { summary: 'Give U6 room from the edge', ref: 'U6', x_mm: u6.x_mm - 6, y_mm: u6.y_mm + 3, rot_deg: 90 }, 'e2e')) as { state: string };
  expect(change.state).toBe('proposed');

  const card = page.locator('.history .card', { hasText: 'Give U6 room from the edge' });
  await expect(card.getByRole('button', { name: 'Accept' })).toBeVisible();
  await expect(page.locator('.board-canvas')).toHaveAttribute('data-ghosts', '1');
  await card.getByRole('button', { name: 'Diff' }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(SHOTS, 'proposal.png') });

  const before = studio.git('rev-parse', 'HEAD').trim();
  await card.getByRole('button', { name: 'Accept' }).click();
  await expect(page.locator('.history .timeline li', { hasText: 'e2e' })).toBeVisible();
  await expect(page.locator('.board-canvas')).toHaveAttribute('data-ghosts', '0');
  await expect.poll(() => studio.git('rev-parse', 'HEAD').trim()).not.toBe(before);
  expect(studio.git('log', '-1', '--format=%B')).toMatch(/Co-Authored-By: e2e \(via Copperline\)/);
  expect(studio.git('log', '-1', '--format=%B')).toMatch(/Copperline-Change: /);
  // Checks re-run on the new board. U6 now sits on J9, so DRC must fail rather than keep the old pass.
  await expect(drc.locator('.verdict')).toHaveText(/fail/);

  await page.keyboard.press(']');
  await page.keyboard.press(']');
  await expect(page.locator('.layer-rail button[aria-pressed="true"]')).toHaveText(/Bottom/);
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(SHOTS, 'bottom-layer.png') });
});
