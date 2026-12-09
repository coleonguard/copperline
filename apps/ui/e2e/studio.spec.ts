import { expect, test } from '@playwright/test';
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../../..');
const SHOTS = join(ROOT, 'docs/design/milestone-1');
let dir = '';
let home = '';
let server: ChildProcess;
let url = '';
let token = '';

const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
const post = (path: string, body: unknown) =>
  fetch(url + path, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'copperline-e2e-'));
  home = mkdtempSync(join(tmpdir(), 'copperline-home-'));
  cpSync(join(ROOT, 'fixtures/TL-SN-002'), dir, { recursive: true });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'E2E Person');
  git('config', 'user.email', 'e2e@example.invalid');
  git('add', '-A');
  git('commit', '-qm', 'fixture');
  server = spawn('node', [join(ROOT, 'packages/cli/dist/cli.js'), 'serve', dir, '--port', '4398'], { env: { ...process.env, COPPERLINE_HOME: home } });
  const line = await new Promise<string>((ok, fail) => {
    let out = '';
    server.stdout!.on('data', (d: Buffer) => { out += d; const m = /Open (\S+)/.exec(out); if (m) ok(m[1]!); });
    server.on('exit', (c) => fail(new Error(`server exited ${c}: ${out}`)));
  });
  const u = new URL(line);
  token = u.searchParams.get('token')!;
  url = u.origin;
});

test.afterAll(() => {
  server?.kill();
  rmSync(dir, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

test('an agent proposal is reviewed, accepted and committed', async ({ page }) => {
  await page.goto(`${url}/?token=${token}`);
  await expect(page.locator('.board-canvas[data-ready="true"]')).toBeAttached();
  const drc = page.locator('.cell', { hasText: 'DRC' });
  await expect(drc.locator('.verdict')).toHaveText(/pass/);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(SHOTS, 'main.png') });

  const state = await fetch(`${url}/api/state`, { headers: { authorization: `Bearer ${token}` } }).then((r) => r.json());
  const u6 = state.board.footprints.find((f: { ref: string }) => f.ref === 'U6');
  const change = await post('/api/ops', { author: { kind: 'agent', name: 'e2e' }, summary: 'Give U6 room from the edge', ops: [{ kind: 'move_part', ref: 'U6', x_mm: u6.x_mm - 6, y_mm: u6.y_mm + 3, rot_deg: 90 }] });
  expect(change.state).toBe('proposed');

  const card = page.locator('.history .card', { hasText: 'Give U6 room from the edge' });
  await expect(card.getByRole('button', { name: 'Accept' })).toBeVisible();
  await expect(page.locator('.board-canvas')).toHaveAttribute('data-ghosts', '1');
  await card.getByRole('button', { name: 'Diff' }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(SHOTS, 'proposal.png') });

  const before = git('rev-parse', 'HEAD').trim();
  await card.getByRole('button', { name: 'Accept' }).click();
  await expect(page.locator('.history .timeline li', { hasText: 'e2e' })).toBeVisible();
  await expect(page.locator('.board-canvas')).toHaveAttribute('data-ghosts', '0');
  await expect.poll(() => git('rev-parse', 'HEAD').trim()).not.toBe(before);
  expect(git('log', '-1', '--format=%B')).toMatch(/Co-Authored-By: e2e \(via Copperline\)/);
  expect(git('log', '-1', '--format=%B')).toMatch(/Copperline-Change: /);
  // Checks re-run on the new board. U6 now sits on J9, so DRC must fail rather than keep the old pass.
  await expect(drc.locator('.verdict')).toHaveText(/fail/);

  await page.keyboard.press(']');
  await page.keyboard.press(']');
  await expect(page.locator('.layer-rail button[aria-pressed="true"]')).toHaveText(/Bottom/);
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(SHOTS, 'bottom-layer.png') });
});
