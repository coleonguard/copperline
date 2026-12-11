import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { type Finding, readJsonl, RUN } from '../src/findings';
import { keyboardWalk } from '../src/drive';
import { observe } from '../src/observe';

/**
 * A page with one planted bug per rule. Every rule must fire on its bug and stay quiet on the clean twin,
 * or the sweep's silence means nothing.
 */
const PAGE = `<!doctype html><html><head><style>
  body { margin: 0; background: #08090A; color: #ECECEC; font: 14px sans-serif; }
  .clean button { background: #16181B; color: #ECECEC; border: 1px solid #1B1D20; outline-offset: 2px; padding: 6px 12px; }
  #purple { background: #8B5CF6; color: #fff; border: 0; }
  #clip { width: 60px; overflow: hidden; white-space: nowrap; }
  #ell { width: 60px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .a, .b { position: absolute; top: 300px; left: 20px; }
  .b { left: 24px; }
  #menu { position: absolute; top: 120px; left: 300px; background: #16181B; padding: 8px; }
  #tip { position: absolute; top: 120px; left: 300px; width: 160px; height: 40px; background: #1B1D20; pointer-events: none; }
  #wide { position: absolute; left: 0; top: 400px; width: 3000px; height: 2px; }
  .ok { color: #7ACB98; }
  canvas { position: absolute; top: 500px; left: 20px; }
  #cover { position: absolute; top: 200px; left: 20px; width: 120px; height: 30px; background: #08090A; }
</style></head><body>
  <div class="clean"><button>Fine</button></div>
  <button id="purple">Purple</button>
  <div id="clip">Cut off text that is far too long</div>
  <div id="ell">Ellipsis text that is far too long</div>
  <span class="a">Overlapping words</span><span class="b">Overlapping words</span>
  <div id="menu" role="menu"><button role="menuitem">Open board</button></div>
  <div id="tip" role="tooltip">A tip</div>
  <div id="wide"></div>
  <span class="ok">Passing</span>
  <img src="/missing.png" width="40" height="40" alt="x">
  <button style="position:absolute;top:205px;left:30px">Hidden button</button><div id="cover"></div>
  <canvas width="200" height="100"></canvas>
  <script>const c = document.querySelector('canvas').getContext('2d'); c.fillStyle = '#F97316'; c.fillRect(0, 0, 200, 100);</script>
</body></html>`;

test('every rule fires on its planted bug', async ({ page }) => {
  await page.route('**/selftest', (r) => r.fulfill({ contentType: 'text/html', body: PAGE }));
  await page.route('**/missing.png', (r) => r.fulfill({ status: 404, body: '' }));
  const obs = await observe(page, { scenario: 'selftest', test: 'planted', noPass: true });
  await page.goto('http://127.0.0.1:9/selftest');
  await page.waitForTimeout(800);
  await obs.done();
  const got = readJsonl<Finding>(join(RUN, 'findings.jsonl')).filter((f) => f.scenario === 'selftest');
  const has = (kind: string, where?: string) => got.some((f) => f.kind === kind && (!where || `${f.selector ?? ''} ${f.message}`.includes(where)));
  const summary = got.map((f) => `${f.kind} ${f.selector ?? ''} ${f.message}`).join('\n');
  expect.soft(has('forbidden-colour', '#purple') || has('forbidden-colour', 'Purple'), summary).toBe(true);
  expect.soft(has('forbidden-colour', 'pixels:orange'), summary).toBe(true);
  expect.soft(has('clipped', '#clip'), summary).toBe(true);
  expect.soft(has('truncated', '#ell'), summary).toBe(true);
  expect.soft(has('text-overlap'), summary).toBe(true);
  expect.soft(has('covered', 'menuitem'), summary).toBe(true);
  expect.soft(has('covered', 'div#cover'), summary).toBe(true);
  expect.soft(has('sideways-scroll'), summary).toBe(true);
  expect.soft(has('pass-without-evidence'), summary).toBe(true);
  expect.soft(has('broken-image'), summary).toBe(true);
  expect.soft(has('http-error', 'missing.png'), summary).toBe(true);
  expect.soft(got.some((f) => f.source === 'axe'), summary).toBe(true);
  // The clean button draws nothing.
  expect.soft(got.filter((f) => (f.selector ?? '').includes('.clean')), summary).toEqual([]);
});

test('a pass mark the API does not back is flagged; one it backs is not', async ({ page }) => {
  const body = `<!doctype html><html lang="en"><title>t</title><body style="background:#08090A;color:#ECECEC">
    <a href="#" data-board="p/b1"><span data-tip="DRC: pass" style="color:#7ACB98">DRC</span></a>
    <a href="#" data-board="p/b2"><span data-tip="DRC: pass" style="color:#7ACB98">DRC</span></a></body></html>`;
  await page.route('**/truth', (r) => r.fulfill({ contentType: 'text/html', body }));
  const truth = async () => ({ 'p/b1': { drc: { verdict: 'fail', stale: false, title: 'DRC' } }, 'p/b2': { drc: { verdict: 'pass', stale: false, title: 'DRC' } } });
  const obs = await observe(page, { scenario: 'selftest', test: 'truth', truth });
  await page.goto('http://127.0.0.1:9/truth');
  await page.waitForTimeout(600);
  await obs.done();
  const got = readJsonl<Finding>(join(RUN, 'findings.jsonl')).filter((f) => f.scenario === 'selftest' && f.test === 'truth' && f.kind === 'pass-not-backed');
  expect(got.map((f) => f.message)).toEqual([expect.stringContaining('on p/b1, but the studio says fail')]);
});

test('when the studio cannot be reached, every pass mark is flagged, even on a screen that did not change', async ({ page }) => {
  const body = `<!doctype html><html lang="en"><title>t</title><body style="background:#08090A;color:#ECECEC">
    <a href="#" data-board="p/b2"><span data-tip="DRC: pass" style="color:#7ACB98">DRC</span></a>
    <span style="opacity:.25;filter:grayscale(1)"><span data-tip="ERC" style="display:inline-block;width:8px;height:8px;background:#7ACB98"></span></span></body></html>`;
  await page.route('**/gone', (r) => r.fulfill({ contentType: 'text/html', body }));
  let up = true;
  const truth = async () => { if (!up) throw new Error('connection refused'); return { 'p/b2': { drc: { verdict: 'pass', stale: false, title: 'DRC' } } }; };
  const obs = await observe(page, { scenario: 'selftest', test: 'gone', truth });
  await page.goto('http://127.0.0.1:9/gone');
  await page.waitForTimeout(600);
  await obs.snap();
  up = false;
  await obs.snap(true);
  await obs.done();
  const got = readJsonl<Finding>(join(RUN, 'findings.jsonl')).filter((f) => f.scenario === 'selftest' && f.test === 'gone' && f.kind === 'pass-not-backed');
  expect(got.map((f) => f.message)).toEqual([expect.stringContaining('cannot be reached')]);
});

test('text scrolled out of a panel or hidden by a line clamp is not "overlapping"', async ({ page }) => {
  const body = `<!doctype html><html lang="en"><title>t</title><body style="margin:0;background:#08090A;color:#ECECEC;font:14px sans-serif">
    <header style="position:fixed;top:0;left:0;right:0;height:40px;background:#08090A;z-index:1">Header words here</header>
    <aside id="pane" style="position:absolute;top:40px;left:0;width:200px;height:200px;overflow:auto"><div style="height:600px">Scrolled away text</div></aside>
    <p style="position:absolute;top:300px;left:0;width:120px;margin:0;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden">Clamped line one and then much more text that wraps</p>
    <p style="position:absolute;top:318px;left:0;margin:0">Next row</p></body></html>`;
  await page.route('**/clip', (r) => r.fulfill({ contentType: 'text/html', body }));
  const obs = await observe(page, { scenario: 'selftest', test: 'clip', axe: false });
  await page.goto('http://127.0.0.1:9/clip');
  await page.evaluate(() => { document.getElementById('pane')!.scrollTop = 300; });
  await page.waitForTimeout(600);
  await obs.done();
  const got = readJsonl<Finding>(join(RUN, 'findings.jsonl')).filter((f) => f.scenario === 'selftest' && f.test === 'clip' && f.kind === 'text-overlap');
  expect(got).toEqual([]);
});

test('the keyboard walk flags a control with no focus mark and passes one whose wrapper marks it', async ({ page }) => {
  const body = `<!doctype html><html lang="en"><title>t</title><style>
    body { background: #08090A; color: #ECECEC; } button, textarea { outline: none; }
    .wrap { border: 1px solid #26292D; transition: border-color .3s; } .wrap:focus-within { border-color: #5A5F66; }</style><body>
    <button id="bare">Bare</button><div class="wrap"><textarea id="marked"></textarea></div></body></html>`;
  await page.route('**/keys', (r) => r.fulfill({ contentType: 'text/html', body }));
  await page.goto('http://127.0.0.1:9/keys');
  await keyboardWalk(page, { scenario: 'selftest', test: 'keys' }, 4);
  const got = readJsonl<Finding>(join(RUN, 'findings.jsonl')).filter((f) => f.scenario === 'selftest' && f.test === 'keys');
  expect(got.map((f) => `${f.kind} ${f.selector}`)).toEqual(['focus-unmarked button["Bare"]']);
});
