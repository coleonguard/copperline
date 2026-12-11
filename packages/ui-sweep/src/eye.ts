import { defineEye } from 'watchingeye';
import { SCENARIOS } from './scenarios';
import { startStudio, truthOf } from './studio';

/**
 * Copperline for watchingeye: how to start a studio for a scenario, the theme (CLAUDE.md), and what backs a
 * pass mark (the studio's own evidence, per board). Everything else is the engine's.
 */
export const eye = defineEye({
  name: 'Copperline',
  start: (port, sc) => startStudio(port, { fixture: sc.fixture }),
  scenarios: SCENARIOS,
  theme: {
    ground: '#08090A',
    // Copper colours belong to the board drawing; bottom copper is close enough to grey to count as one.
    accents: { pass: '#7ACB98', fail: '#E5675F', 'top copper': '#C8B49C', 'bottom copper': '#56606C' },
    // Never purple or clay/orange (pink reads as purple).
    forbidden: ['purple', 'orange', 'pink'],
  },
  evidence: {
    pass: '#7ACB98',
    truth: truthOf,
    // A board card names its board; on a board page, the board is in the address.
    scopeAttr: 'data-board',
    scopeOf: (u) => { const m = /\/p\/([^/]+\/[^/?#]+)/.exec(u.pathname); return m ? decodeURIComponent(m[1]!) : undefined; },
  },
  // The board canvas is WebGL: its pixels are still checked for colour, but no DOM rule looks inside it.
  ignore: ['.board-canvas'],
  tipAttrs: ['data-tip', 'title', 'aria-label'],
  ready: async (page, url) => {
    if (/\/p\//.test(new URL(url).pathname)) await page.locator('.board-canvas[data-ready="true"]').waitFor({ state: 'attached', timeout: 30_000 });
  },
  monkey: {
    // Never reach outside the machine (stock refresh calls JLCPCB) or write fab packages.
    avoid: /stock|export|order|upload|fab/i,
  },
  crawl: {
    explorbot: {
      knowledge: [
        'This is Copperline, a local studio where a person and an AI agent design circuit boards together.',
        'Never press Export, Refresh stock or anything that orders or uploads. Removing a project only takes it off the list.',
        'A pass shown for a check whose result is unknown or stale is a bug. Text cut off or drawn over other text is a bug.',
      ].join(' '),
    },
  },
});
