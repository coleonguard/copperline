import { expect, test } from '@copperline/ui-sweep/fixture';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, serveFixture } from './serve';

// The agent interface seen from the person's side: who is connected, links and buttons an agent sends,
// view actions, the Connect panel, and the pictures an agent asks for.
// Under the UI sweep, screenshots go to its run folder, not the committed docs.
const SHOTS = process.env.WATCHINGEYE ? join(ROOT, '.ui-sweep/run/e2e/agent-interface') : join(ROOT, 'docs/design/agent-interface');
mkdirSync(SHOTS, { recursive: true });
let studio: Awaited<ReturnType<typeof serveFixture>>;
test.beforeAll(async () => { studio = await serveFixture(4397); });
test.afterAll(() => studio?.close());
const AGENT = 'Claude Code';

test('an agent shows the person things, and the person connects a second agent', async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  await page.goto(`${studio.url}${studio.page}?token=${studio.token}`);
  await expect(page.locator('.board-canvas[data-ready="true"]')).toBeAttached();

  // Presence: the agent shows up by name once it calls anything.
  await studio.read('whoami', {}, AGENT);
  await expect(page.getByLabel('Agents connected')).toContainText(AGENT);

  // View actions: the agent opens DRC and shows the bottom copper on the person's screen.
  await studio.act('open_check', { check: 'drc' }, AGENT);
  await expect(page.getByRole('tab', { name: /DRC/ })).toHaveAttribute('aria-selected', 'true');
  await studio.act('set_layer', { layer: 'bottom' }, AGENT);
  await expect(page.locator('.layer-rail button[aria-pressed="true"]')).toHaveText(/Bottom/);
  await studio.act('set_layer', { layer: 'all' }, AGENT);
  await expect(page.locator('.layer-rail button[aria-pressed="true"]')).toHaveText(/All/);
  await page.keyboard.press('Escape');
  // Not following: the agent's focus shows, but the person's view stays theirs.
  await page.getByRole('button', { name: 'Following' }).click();
  await studio.act('set_layer', { layer: 'bottom' }, AGENT);
  await expect(page.locator('.topbar')).toContainText('Showing bottom copper');
  await expect(page.locator('.layer-rail button[aria-pressed="true"]')).toHaveText(/All/);
  await page.getByRole('button', { name: 'Follow', exact: true }).click();

  // A message with a link: clicking it selects the part.
  const t = (await studio.act('comment', { anchor: null, text: 'Have a look at [U6](cl:part:U6) next to [J9](cl:part:J9).' }, AGENT)) as { id: string };
  expect(t.id).toBeTruthy();
  await page.locator('.cl-link', { hasText: 'U6' }).first().click();
  await expect(page.locator('.inspector')).toContainText('U6');
  await page.screenshot({ path: join(SHOTS, '01-link-and-presence.png') });

  // What the person says carries what they had on screen.
  const after = ((await studio.read('next_events', { timeout_s: 0.1 }, AGENT)) as { next_after: number }).next_after;
  const compose = page.getByPlaceholder('Message the agent');
  await compose.fill('Why this one?');
  await compose.press('Enter');
  const heard = (await studio.read('next_events', { after, kinds: ['message'], timeout_s: 10 }, AGENT)) as { events: { text: string; data?: { context?: { selection: string[]; view: string } } }[] };
  expect(heard.events[0]!.text).toBe('Why this one?');
  expect(heard.events[0]!.data?.context).toMatchObject({ view: 'layout', selection: ['part:U6'] });

  // Connect a second agent with fewer permissions; its token works and is limited.
  await page.getByRole('button', { name: 'Connect agent' }).click();
  const panel = page.getByRole('dialog', { name: 'Connect an agent' });
  await panel.getByLabel('Agent name').fill('reviewer');
  await panel.getByRole('radio', { name: 'Suggest' }).first().click();
  await panel.getByRole('button', { name: 'Make a token' }).click();
  const setup = panel.getByLabel('New token');
  await expect(setup).toContainText('claude mcp add copperline-reviewer');
  const token = /COPPERLINE_TOKEN=(cla_[\w-]+)/.exec((await setup.textContent())!)![1]!;
  await page.screenshot({ path: join(SHOTS, '02-connect-agent.png') });
  const who = await fetch(`${studio.url}/api/read/whoami`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{}' }).then((r) => r.json()) as { name: string; grants: string[] };
  expect(who.name).toBe('reviewer');
  expect(who.grants).not.toContain('apply');
  await expect(panel.getByLabel('Session reviewer')).toContainText('connected');
  await panel.getByLabel('Session reviewer').getByRole('button', { name: 'Revoke' }).click();
  await expect(panel.getByLabel('Session reviewer')).toHaveCount(0);
  expect((await fetch(`${studio.url}/api/read/whoami`, { method: 'POST', headers: { authorization: `Bearer ${token}` } })).status).toBe(401);
});

test('an agent gets a picture of the board as the person sees it', async () => {
  await studio.act('run_checks', { only: ['thermal'] });
  const shot = (await studio.read('snapshot', { view: 'layout', overlay: 'thermal' }, AGENT)) as { png_base64: string; width: number; height: number; path: string };
  expect(shot.width).toBeGreaterThan(600);
  const png = Buffer.from(shot.png_base64, 'base64');
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  expect(png.length).toBeGreaterThan(20_000);
  writeFileSync(join(SHOTS, '03-agent-snapshot-thermal.png'), png);
  const zoomed = (await studio.read('snapshot', { view: 'layout', region: [180, 110, 200, 130], layer: 'top' }, AGENT)) as { png_base64: string };
  writeFileSync(join(SHOTS, '04-agent-snapshot-region.png'), Buffer.from(zoomed.png_base64, 'base64'));
});

test('a link from outside opens the board at an exact place', async ({ page }) => {
  // The lab (and any other page) links to /p/<project>/<board>?at=<address>.
  await page.goto(`${studio.url}${studio.page}?token=${studio.token}&at=part:U6`);
  await expect(page.locator('.board-canvas[data-ready="true"]')).toBeAttached();
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toContainText('U6');
  // The token and the place leave the address bar, so a reload or a copied link carries neither.
  expect(new URL(page.url()).search).toBe('');
  // A part this board doesn't have, or something that isn't an address, just opens the board.
  await page.goto(`${studio.url}${studio.page}?at=part:NOPE9`);
  await expect(page.getByRole('complementary', { name: 'Inspector' })).not.toBeEmpty();
  await page.goto(`${studio.url}${studio.page}?at=javascript:alert(1)//`);
  await expect(page.locator('.board-canvas[data-ready="true"]')).toBeAttached();
});
