import { describe, expect, it } from 'vitest';
import { main } from '../src/cli.js';
import { tempProject } from './helpers.js';

const capture = () => { let out = ''; return { write: (s: string) => { out += s; }, text: () => out }; };

describe('copperline check', () => {
  it('exits 1 when kicad-cli is missing (unknown is never a pass)', async () => {
    const old = process.env.KICAD_CLI;
    process.env.KICAD_CLI = '/nonexistent/kicad-cli';
    try {
      const o = capture();
      expect(await main(['check', await tempProject(), '--only', 'drc,power'], o.write)).toBe(1);
      expect(o.text()).toMatch(/DRC\s+unknown/);
      expect(o.text()).toMatch(/Power\s+pass/);
    } finally {
      if (old === undefined) delete process.env.KICAD_CLI; else process.env.KICAD_CLI = old;
    }
  });

  it('exits 0 when the chosen checks pass', async () => {
    const o = capture();
    expect(await main(['check', await tempProject(), '--only', 'power,stock'], o.write)).toBe(0);
  });

  it('prints usage for an unknown command', async () => {
    const o = capture();
    expect(await main(['nope'], o.write)).toBe(2);
    expect(o.text()).toMatch(/usage/i);
  });
});

describe('copperline models', () => {
  it('lists the models a fetch would download, without going online', async () => {
    const o = capture();
    const home = (await import('node:fs')).mkdtempSync((await import('node:path')).join((await import('node:os')).tmpdir(), 'cl-home-'));
    const old = process.env.COPPERLINE_HOME;
    process.env.COPPERLINE_HOME = home;
    try {
      expect(await main(['models', 'fetch', await tempProject(), '--dry-run'], o.write)).toBe(0);
    } finally {
      if (old === undefined) delete process.env.COPPERLINE_HOME; else process.env.COPPERLINE_HOME = old;
    }
    expect(o.text()).toMatch(/C2909890\s+U9/);
    expect(o.text()).toMatch(/C318884\s+SW4, SW5/);
    expect(o.text()).toMatch(/modules\.easyeda\.com/);
    expect(o.text()).toMatch(/dry run: nothing downloaded/);
  }, 120_000);
});
