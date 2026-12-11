import { palette, parseColor } from 'watchingeye';
import { describe, expect, it } from 'vitest';
import { eye } from '../src/eye';

const c = (s: string) => parseColor(s)!;
const { classify, offPalette, overGround } = palette(eye.theme);

describe("Copperline's theme, as the sweep judges it", () => {
  it('accepts the greys and every accent of CLAUDE.md', () => {
    for (const g of ['#08090A', '#16181B', '#1B1D20', '#ECECEC', '#9A9EA5', '#7D828A', '#FFFFFF']) expect(classify(c(g))).toBe('grey');
    expect(classify(c('#7ACB98'))).toBe('pass');
    expect(classify(c('#E5675F'))).toBe('fail');
    expect(classify(c('#C8B49C'))).toBe('top copper');
    expect(classify(c('#56606C'))).toBe('grey'); // bottom copper is nearly grey
    expect(classify(c('#3A2524'))).toBe('fail'); // a muted fail border
    expect(classify(overGround({ ...c('#7ACB98'), a: 0.35 }))).not.toBeNull();
  });

  it('forbids purple, orange and clay, and keeps copper apart from orange', () => {
    expect(offPalette(c('#8B5CF6'))).toEqual({ hue: 'purple', forbidden: true });
    expect(offPalette(c('#F97316'))).toEqual({ hue: 'orange', forbidden: true });
    expect(offPalette(c('#D97757'))?.forbidden).toBe(true); // clay
    expect(offPalette(c('#E08A3C'))?.hue).toBe('orange');
    expect(offPalette(c('#3B82F6'))).toEqual({ hue: 'blue', forbidden: false });
  });

  it('finds the board a page is about from its address', () => {
    expect(eye.evidence!.scopeOf!(new URL('http://x/p/z%C3%BCrich/main'))).toBe('zürich/main');
    expect(eye.evidence!.scopeOf!(new URL('http://x/'))).toBeUndefined();
  });

  it('gives every scenario its own name, and never drives the gone studio at random', () => {
    expect(new Set(eye.scenarios.map((s) => s.name)).size).toBe(eye.scenarios.length);
    expect(eye.scenarios.find((s) => s.name === 'gone')?.monkey).toBeFalsy();
  });
});
