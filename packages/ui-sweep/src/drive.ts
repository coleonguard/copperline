import type { Page } from '@playwright/test';
import type { Finding } from './findings';
import { record } from './findings';

/** Open a path and wait until the studio has drawn it (the board canvas reports ready). */
export async function openAndWait(page: Page, url: string) {
  await page.goto(url);
  if (/\/p\//.test(new URL(url).pathname)) await page.locator('.board-canvas[data-ready="true"]').waitFor({ state: 'attached', timeout: 30_000 }).catch(() => undefined);
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
  await page.waitForTimeout(400);
}

/**
 * Tab through the page: every stop should be a visible element with a visible focus mark. Reports the stops
 * that are not, once each.
 */
export async function keyboardWalk(page: Page, base: Pick<Finding, 'scenario' | 'test'>, stops = 40) {
  const seen = new Set<string>();
  for (let i = 0; i < stops; i++) {
    await page.keyboard.press('Tab');
    const f = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return { where: 'body' };
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      // A focus mark is anything that changes when focus leaves: outline, shadow, border or background, on the
      // element or the two boxes around it (a field often marks its wrapper with :focus-within).
      const look = () => [el, el.parentElement, el.parentElement?.parentElement].map((e) => { if (!e) return ''; const s = getComputedStyle(e); return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.borderColor, s.backgroundColor].join(';'); }).join('|');
      // Transitions would hide the change for a moment: switch them off while comparing.
      const boxes = [el, el.parentElement, el.parentElement?.parentElement].filter((e): e is HTMLElement => !!e);
      const saved = boxes.map((e) => e.style.transition);
      boxes.forEach((e) => { e.style.transition = 'none'; });
      const on = look();
      const ring = (st.outlineStyle !== 'none' && parseFloat(st.outlineWidth) > 0) || st.boxShadow !== 'none' || (() => { el.blur(); const off = look(); (el as HTMLElement & { focus(o?: { focusVisible?: boolean }): void }).focus({ focusVisible: true }); return off !== on; })();
      boxes.forEach((e, i) => { e.style.transition = saved[i]!; });
      const label = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40);
      const sel = `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.split(/\s+/).slice(0, 2).join('.') : ''}${label ? `["${label}"]` : ''}`;
      const visible = r.width > 1 && r.height > 1 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
      return { where: sel, ring, visible, box: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } };
    });
    if (f.where === 'body') { if (i === 0) record.finding({ ...base, source: 'keyboard', kind: 'no-tab-stops', severity: 'medium', url: page.url(), message: 'Tab does not reach anything on this page' }); break; }
    if (seen.has(f.where)) continue;
    seen.add(f.where);
    if (!f.visible) record.finding({ ...base, source: 'keyboard', kind: 'focus-hidden', severity: 'medium', selector: f.where, url: page.url(), message: `Tab stops on ${f.where}, which is not on screen` });
    else if (!f.ring) record.finding({ ...base, source: 'keyboard', kind: 'focus-unmarked', severity: 'low', selector: f.where, box: f.box, url: page.url(), message: `Tab stops on ${f.where} with no visible focus mark` });
  }
  await page.keyboard.press('Escape');
}

/** A small seeded random generator, so a monkey run can be replayed. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const WORDS = ['', 'R1', 'Zürich ', 'a'.repeat(120), '<b>x</b>', '-1', '1e9', '   ', 'display'];

/**
 * Drive the page at random for `steps` actions: clicks on what is on screen, typing into fields, Escape and
 * Tab. Stays on the studio's origin. Returns the log so a finding can be replayed.
 */
export async function monkey(page: Page, origin: string, seed: number, steps: number, onStep: (line: string) => void = () => {}) {
  const r = rng(seed);
  const log: string[] = [];
  const push = log.push.bind(log);
  // Written as it goes, so a run that hangs still says what it last did.
  log.push = (...lines: string[]) => { lines.forEach((l) => onStep(l)); return push(...lines); };
  for (let i = 0; i < steps; i++) {
    if (!page.url().startsWith(origin)) { log.push('back'); await page.goBack().catch(() => page.goto(origin)); continue; }
    const stepStart = Date.now();
    const pick = r();
    if (pick < 0.08) { await page.keyboard.press('Escape'); log.push('Escape'); continue; }
    if (pick < 0.13) { await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); log.push('Tab Enter'); continue; }
    // A click can navigate mid-step: then there is nothing to read until the new page loads.
    const targets = await page.evaluate(() => {
      const q = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=menuitem], [role=tab], [role=option], [role=checkbox], [role=switch]';
      return [...document.querySelectorAll<HTMLElement>(q)].map((el, i) => {
        el.setAttribute('data-monkey', String(i));
        const r = el.getBoundingClientRect();
        const ok = r.width > 2 && r.height > 2 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth && !(el as HTMLButtonElement).disabled;
        const href = el.getAttribute('href') ?? '';
        const words = (el.getAttribute('aria-label') ?? el.textContent ?? '') + ' ' + (el.getAttribute('data-tip') ?? '');
        // Never reach outside the machine (stock refresh calls JLCPCB) or write fab packages.
        if (/stock|export|order|upload|fab/i.test(words)) return null;
        return ok && !/^https?:/.test(href.replace(location.origin, '')) && !href.includes('/download') ? { i, tag: el.tagName, type: (el as HTMLInputElement).type ?? '', label: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30) } : null;
      }).filter((x) => x !== null);
    }).catch(() => null);
    if (!targets) { await page.waitForLoadState('domcontentloaded').catch(() => undefined); log.push('page changed'); continue; }
    if (!targets.length) { await page.mouse.click(Math.floor(r() * 800) + 50, Math.floor(r() * 600) + 50); log.push('click empty'); continue; }
    const t = targets[Math.floor(r() * targets.length)]!;
    const el = page.locator(`[data-monkey="${t.i}"]`);
    try {
      if ((t.tag === 'INPUT' && !/checkbox|radio|button|submit|file/.test(t.type)) || t.tag === 'TEXTAREA') {
        const w = WORDS[Math.floor(r() * WORDS.length)]!;
        await el.fill(w, { timeout: 2000 });
        if (r() < 0.5) await el.press('Enter', { timeout: 2000 });
        log.push(`type ${JSON.stringify(w.slice(0, 20))} into ${t.label || t.tag}`);
      } else if (t.tag === 'SELECT') {
        await el.selectOption({ index: 0 }, { timeout: 2000 });
        log.push(`select in ${t.label}`);
      } else if (t.type === 'file') {
        log.push('skip file input');
      } else {
        await el.click({ timeout: 2000 });
        log.push(`click ${t.label || t.tag}`);
      }
    } catch { log.push(`miss ${t.label || t.tag}`); }
    await page.waitForTimeout(150);
    if (Date.now() - stepStart > 20_000) log.push(`slow step (${Date.now() - stepStart} ms)`);
  }
  return log;
}
