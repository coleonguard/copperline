import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { recolor, refAt, refElements } from '../src/schematic/recolor';

// Exported by kicad-cli 10 from the fixture (see test/data/README).
const svg = readFileSync(resolve(process.cwd(), 'test/data/TL-SN-002.svg'), 'utf8');
const THEME = new Set(['#ECECEC', '#9A9EA5', '#7D828A', '#0C0D0F', '#111316', '#7ACB98', '#E5675F', 'none']);

describe('recolor', () => {
  const out = recolor(svg);
  it('uses only theme colours', () => {
    const colours = [...out.matchAll(/(?:stroke|fill)(?::|=")\s*(#[0-9A-Fa-f]{6}|none)/g)].map((m) => m[1]!.toUpperCase().replace('NONE', 'none'));
    expect(colours.length).toBeGreaterThan(100);
    expect([...new Set(colours)].filter((c) => !THEME.has(c))).toEqual([]);
  });
  it('has no white background', () => {
    expect(out).not.toMatch(/#FFFFFF/i);
  });
});

describe('refElements', () => {
  it('finds U6 and the reference under a clicked element', () => {
    document.body.innerHTML = recolor(svg);
    const root = document.querySelector('svg')!;
    const els = refElements(root, 'U6');
    expect(els.length).toBeGreaterThan(0);
    const path = els[0]!.querySelector('path')!;
    expect(refAt(path)).toBe('U6');
    expect(refElements(root, 'U999')).toEqual([]);
  });
});
