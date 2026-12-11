import { describe, expect, it } from 'vitest';
import { classify, offPalette, overGround, parseColor } from '../src/color';

const c = (s: string) => parseColor(s)!;

describe('theme colour rules', () => {
  it('reads hex and rgb(a) forms', () => {
    expect(c('#7ACB98')).toEqual({ r: 122, g: 203, b: 152, a: 1 });
    expect(c('rgba(1, 2, 3, 0.5)')).toEqual({ r: 1, g: 2, b: 3, a: 0.5 });
    expect(c('rgb(1 2 3 / 50%)')).toEqual({ r: 1, g: 2, b: 3, a: 0.5 });
    expect(parseColor('transparent')).toBeNull();
  });

  it('accepts the greys and every accent', () => {
    for (const g of ['#08090A', '#16181B', '#1B1D20', '#ECECEC', '#9A9EA5', '#7D828A', '#FFFFFF']) expect(classify(c(g))).toBe('grey');
    expect(classify(c('#7ACB98'))).toBe('pass');
    expect(classify(c('#E5675F'))).toBe('fail');
    expect(classify(c('#C8B49C'))).toBe('top copper');
    expect(classify(c('#56606C'))).toBe('grey'); // bottom copper is nearly grey
  });

  it('accepts a dark tint of an accent (a muted fail border)', () => {
    expect(classify(c('#3A2524'))).toBe('fail');
  });

  it('accepts an accent faded over the ground', () => {
    expect(classify(overGround({ ...c('#7ACB98'), a: 0.35 }))).not.toBeNull();
  });

  it('names purple and orange as forbidden', () => {
    expect(offPalette(c('#8B5CF6'))).toEqual({ hue: 'purple', forbidden: true });
    expect(offPalette(c('#F97316'))).toEqual({ hue: 'orange', forbidden: true });
    expect(offPalette(c('#D97757'))?.forbidden).toBe(true); // clay
    expect(offPalette(c('#3B82F6'))).toEqual({ hue: 'blue', forbidden: false });
  });

  it('keeps copper apart from orange', () => {
    expect(offPalette(c('#C8B49C'))).toBeNull();
    expect(offPalette(c('#E08A3C'))?.hue).toBe('orange');
  });
});
