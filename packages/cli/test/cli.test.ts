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
