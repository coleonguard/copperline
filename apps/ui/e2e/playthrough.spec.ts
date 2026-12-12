import type { Page } from '@playwright/test';
import { expect, test } from '@copperline/ui-sweep/fixture';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, serveFixture } from './serve';

// Walks through milestone 1.5 as a person would, with an agent answering over the studio API
// (what the MCP tools call). Saves numbered screenshots to docs/design/milestone-1.5/.
// Under the UI sweep, screenshots go to its run folder, not the committed docs.
const SHOTS = process.env.WATCHINGEYE ? join(ROOT, '.ui-sweep/run/e2e/milestone-1.5') : join(ROOT, 'docs/design/milestone-1.5');
mkdirSync(SHOTS, { recursive: true });
let studio: Awaited<ReturnType<typeof serveFixture>>;
test.beforeAll(async () => { studio = await serveFixture(4399); });
test.afterAll(() => studio?.close());

const AGENT = 'Claude Code';
type Fp = { ref: string; x_mm: number; y_mm: number; rot_deg: number };
type Thread = { id: string; anchor: unknown; messages: { id: string; text: string; actions: { label: string; change_id?: string; chosen?: boolean }[] }[] };
const shot = (page: Page, name: string) => page.waitForTimeout(900).then(() => page.screenshot({ path: join(SHOTS, `${name}.png`) }));

/** Screen position of a board point, using the same fit as the board view (36 px padding, centred). */
async function boardPoint(page: Page, x_mm: number, y_mm: number) {
  const box = (await page.locator('.board-canvas').boundingBox())!;
  const st = (await studio.read('state')) as { board: { outline: { a: [number, number]; b: [number, number] }[] } };
  const pts = st.board.outline.flatMap((s) => [s.a, s.b]);
  const xs = pts.map((p) => p[0]); const ys = pts.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  // The same padding as scene.ts fit(): room for the layer rail and the top buttons.
  const padX = box.width > 720 ? 128 : 36; const padY = box.height > 420 ? 60 : 36;
  const s = Math.min((box.width - 2 * padX) / (x1 - x0), (box.height - 2 * padY) / (y1 - y0));
  const ox = (box.width - (x1 - x0) * s) / 2 - x0 * s;
  const oy = (box.height - (y1 - y0) * s) / 2 - y0 * s;
  return { x: box.x + ox + x_mm * s, y: box.y + oy + y_mm * s };
}

test('comment on a part, choose the agent’s fix, chat, open results, export for JLCPCB', async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  // The agent starts listening, as Claude Code does after "work with me in Copperline".
  let after = 0;
  const listen = () => studio.read('wait_for_activity', { after, timeout_s: 30 }, AGENT) as Promise<{ next_after: number; activity: { kind: string; thread?: string; text?: string }[] }>;
  // Each wait reads from the cursor, so it is opened just before it is needed: one opened at the start could
  // time out empty while a slow machine is still loading the page.
  let heard: ReturnType<typeof listen>;
  // Claude Code loops on wait_for_activity; keep one long poll open the whole time so the studio shows it listening.
  let stop = false;
  void (async () => {
    let c = ((await studio.read('next_events', { timeout_s: 0.1 }, AGENT)) as { next_after: number }).next_after;
    while (!stop) c = ((await studio.read('wait_for_activity', { after: c, timeout_s: 20 }, AGENT).catch(() => ({ next_after: c }))) as { next_after: number }).next_after;
  })();

  await page.goto(`${studio.url}${studio.page}?token=${studio.token}`);
  await expect(page.locator('.board-canvas[data-ready="true"]')).toBeAttached();
  await expect(page.locator('.cell', { hasText: 'DRC' }).locator('.verdict')).toHaveText(/pass/);
  await expect(page.locator('.topbar')).toContainText('listening');
  await shot(page, '01-studio');

  // 1. Comment on U6: press C, click the part, type.
  const st = (await studio.read('state')) as { board: { footprints: Fp[] } };
  const u6 = st.board.footprints.find((f) => f.ref === 'U6')!;
  await page.keyboard.press('c');
  const at = await boardPoint(page, u6.x_mm, u6.y_mm);
  await page.mouse.click(at.x, at.y);
  const draft = page.getByRole('dialog', { name: /New comment on U6/ });
  await expect(draft).toBeVisible();
  await draft.locator('textarea').fill('Is U6 too close to J9? Worried about the connector body.');
  await shot(page, '02-comment-draft');
  await draft.locator('textarea').press('Enter');
  const card = page.getByRole('dialog', { name: /Thread on U6/ });
  await expect(card).toContainText('Worried about the connector body');
  // A card anchored under the board's buttons (Run, Comment, Fit) is drawn over them, so its own controls stay
  // reachable: moved there, its Close button is what a click at its centre hits. The card goes back after.
  const reachable = await card.evaluate((el) => {
    const c = el as HTMLElement; const was = { top: c.style.top, left: c.style.left };
    const a = document.querySelector('.board-actions')!.getBoundingClientRect();
    const box = c.offsetParent!.getBoundingClientRect();
    Object.assign(c.style, { top: `${a.top - box.top}px`, left: `${a.right - box.left - c.offsetWidth}px` });
    const close = c.querySelector('button[aria-label="Close"]')!.getBoundingClientRect();
    const hit = document.elementFromPoint(close.left + close.width / 2, close.top + close.height / 2);
    Object.assign(c.style, was);
    return !!hit && c.contains(hit);
  });
  expect(reachable, 'the thread card is drawn under the board actions').toBe(true);

  // 2. The agent hears it and answers with three buttons.
  let got = await listen();
  expect(got.activity[0]).toMatchObject({ kind: 'message', text: expect.stringContaining('Is U6 too close') });
  after = got.next_after;
  const tid = got.activity[0]!.thread!;
  await studio.act('set_focus', { note: 'Measuring U6 to J9', address: 'part:U6' }, AGENT);
  await studio.act('reply', { thread_id: tid, text: 'Yes: its courtyard overlaps [J9](cl:part:J9) by about 0.4 mm. Three options:', actions: [
    { label: 'Move 3 mm left', summary: 'Move U6 3 mm left, clear of J9', action: 'move_part', args: { ref: 'U6', x_mm: u6.x_mm - 3, y_mm: u6.y_mm, rot_deg: u6.rot_deg } },
    { label: 'Rotate 90°', summary: 'Rotate U6 90°', action: 'move_part', args: { ref: 'U6', x_mm: u6.x_mm, y_mm: u6.y_mm, rot_deg: (u6.rot_deg + 90) % 360 } },
    { label: 'Keep as is' },
  ] }, AGENT);
  await expect(card.getByRole('button', { name: 'Move 3 mm left' })).toBeVisible();
  await shot(page, '03-agent-offers-choices');

  // 3. Press one: it applies (one commit), the other proposal is withdrawn.
  heard = listen();
  await card.getByRole('button', { name: 'Move 3 mm left' }).click();
  await expect(card.getByRole('button', { name: /Move 3 mm left/ })).toHaveAttribute('aria-pressed', 'true');
  got = await heard;
  expect(got.activity.map((a) => a.kind)).toContain('accepted');
  after = got.next_after;
  expect(studio.git('log', '-1', '--format=%B')).toMatch(/Move U6 3 mm left[\s\S]*Co-Authored-By: Claude Code \(via Copperline\)/);
  await studio.act('reply', { thread_id: tid, text: 'Moved. Its tracks now need rerouting: [DRC](cl:check:drc) lists them. I can reroute next.' }, AGENT);
  await shot(page, '04-choice-applied');
  await page.keyboard.press('Escape');

  // 4. General chat in the Activity column.
  heard = listen();
  const compose = page.getByPlaceholder('Message the agent');
  await compose.fill('Can you get this ready for JLCPCB?');
  await compose.press('Enter');
  got = await heard;
  after = got.next_after;
  const general = got.activity[0]!.thread!;
  await studio.act('reply', { thread_id: general,
    text: 'Stock covers 5 boards, but DRC fails until U6 is rerouted. Look at DRC first, or export anyway?', actions: [{ label: 'Check DRC first', action: 'open_check', args: { check: 'drc' } }, { label: 'Export anyway' }] }, AGENT);
  await studio.act('open_check', { check: 'stock' }, AGENT);
  await expect(page.locator('.drawer')).toContainText('LCSC');
  await shot(page, '05-chat-and-parts');

  // 5. The person asks to see DRC first: the drawer switches; a finding can go to the agent.
  const seen = ((await studio.read('next_events', { timeout_s: 0.1 }, AGENT)) as { next_after: number }).next_after;
  await page.getByRole('button', { name: 'Check DRC first' }).click();
  // A view button answers nothing: the agent hears it as a view event and the question stays open.
  const pressed = (await studio.read('next_events', { after: seen, kinds: ['view'], timeout_s: 10 }, AGENT)) as { events: { text: string }[] };
  expect(pressed.events.map((e) => e.text)).toContain('The person pressed "Check DRC first"');
  await expect(page.getByRole('button', { name: 'Export anyway' })).toBeEnabled();
  // The button carried a view action: the DRC results open on their own.
  await expect(page.getByRole('tab', { name: /DRC/ })).toHaveAttribute('aria-selected', 'true');
  await shot(page, '06-drc-details');

  // 6. Parts and export.
  await page.getByRole('tab', { name: /Stock/ }).click();
  const exportBtn = page.locator('.drawer').getByRole('button', { name: /^Export (for JLCPCB|with)/ });
  await exportBtn.click();
  await expect(page.locator('.drawer')).toContainText('.zip', { timeout: 90_000 });
  await expect(page.getByRole('link', { name: 'Download' })).toBeVisible();
  await shot(page, '07-exported-for-jlcpcb');
  await page.keyboard.press('Escape');

  // 7. Split view: schematic beside the layout, pins stay on the board.
  await page.getByRole('tab', { name: 'Split' }).click();
  await page.waitForTimeout(2500);
  await shot(page, '08-split-with-schematic');
  stop = true;
});
