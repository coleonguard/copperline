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

describe('copperline read, do, connect and docs', () => {
  it('reach the running studio as an agent, and make a session', async () => {
    const { mkdtempSync, readFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { startServer } = await import('@copperline/server');
    const home = mkdtempSync(join(tmpdir(), 'cl-home-'));
    const old = process.env.COPPERLINE_HOME;
    process.env.COPPERLINE_HOME = home;
    const s = await startServer({ dir: await tempProject(), home, runOnStart: false, checks: [] });
    try {
      let o = capture();
      expect(await main(['read', 'get', '{"address":"part:U6"}'], o.write)).toBe(0);
      expect(JSON.parse(o.text()).address).toBe('part:U6');
      o = capture();
      expect(await main(['read', 'whoami'], o.write)).toBe(0);
      expect(JSON.parse(o.text()).name).toBe('copperline cli');
      o = capture();
      expect(await main(['do', 'accept', '{"id":"x"}'], o.write)).toBe(2);
      await expect(main(['do', 'move_part', '{"ref":"U6"}'], capture().write)).rejects.toThrow(/x_mm/);
      o = capture();
      expect(await main(['connect', 'cursor', '--grants', 'read,talk'], o.write)).toBe(0);
      expect(o.text()).toMatch(/Session cursor \(read, talk\)/);
      expect(o.text()).toMatch(/claude mcp add copperline-cursor -e COPPERLINE_TOKEN=cla_/);
      expect(readFileSync(join(home, 'sessions.json'), 'utf8')).not.toContain(/COPPERLINE_TOKEN=(\S+)/.exec(o.text())![1]);
    } finally {
      await s.close();
      if (old === undefined) delete process.env.COPPERLINE_HOME; else process.env.COPPERLINE_HOME = old;
    }
  });

  it('keeps docs/agent-api.md the same as the declarations (run `copperline docs` to refresh it)', async () => {
    const { readFileSync } = await import('node:fs');
    const o = capture();
    expect(await main(['docs'], o.write)).toBe(0);
    expect(readFileSync(new URL('../../../docs/agent-api.md', import.meta.url), 'utf8')).toBe(o.text());
  });
});
