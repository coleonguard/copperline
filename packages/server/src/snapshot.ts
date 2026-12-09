import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CACHE_DIR } from '@copperline/checks';

export interface SnapshotArgs { view?: 'layout' | 'schematic' | '3d'; region?: [number, number, number, number]; layer?: 'all' | 'top' | 'bottom'; overlay?: string }
export interface Snapshot { path: string; png_base64: string; width: number; height: number }

type Browser = { newPage(o: object): Promise<Page>; close(): Promise<void> };
type Page = {
  goto(url: string): Promise<unknown>;
  waitForSelector(s: string, o: object): Promise<unknown>;
  locator(s: string): { screenshot(): Promise<Buffer>; boundingBox(): Promise<{ width: number; height: number } | null> };
  close(): Promise<void>;
};

/**
 * Pictures of the board drawn by the studio's own UI in a headless browser, so every overlay the person sees
 * (a check's map, its marks) is in the agent's picture too. One browser is kept warm and closed with the studio.
 */
export class Snapshots {
  private browser: Promise<Browser> | undefined;

  constructor(private readonly dir: string, private readonly url: () => string, private readonly token: string) {}

  async take(a: SnapshotArgs): Promise<Snapshot> {
    const browser = await (this.browser ??= launch());
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 });
    try {
      const spec = encodeURIComponent(JSON.stringify({ view: a.view ?? 'layout', layer: a.layer ?? 'all', ...(a.region ? { region: a.region } : {}), ...(a.overlay ? { overlay: a.overlay } : {}) }));
      await page.goto(`${this.url()}/?token=${encodeURIComponent(this.token)}&snapshot=${spec}`);
      await page.waitForSelector('[data-snapshot-ready="true"]', { state: 'attached', timeout: 60_000 });
      const target = page.locator('[data-snapshot-target]');
      const png = await target.screenshot();
      const box = await target.boundingBox();
      const out = join(this.dir, CACHE_DIR, 'snapshots');
      mkdirSync(out, { recursive: true });
      const path = join(out, `${new Date().toISOString().replace(/[:.]/g, '-')}-${a.view ?? 'layout'}.png`);
      writeFileSync(path, png);
      return { path, png_base64: png.toString('base64'), width: Math.round(box?.width ?? 0), height: Math.round(box?.height ?? 0) };
    } finally {
      await page.close();
    }
  }

  async close(): Promise<void> {
    const b = this.browser;
    this.browser = undefined;
    if (b) await (await b.catch(() => undefined))?.close();
  }
}

async function launch(): Promise<Browser> {
  const { chromium } = (await import('playwright-core')) as unknown as { chromium: { launch(o: object): Promise<Browser> } };
  try {
    return await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  } catch (e) {
    throw new Error(`snapshots need Playwright's Chromium (pnpm -C apps/ui exec playwright install chromium): ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
  }
}
