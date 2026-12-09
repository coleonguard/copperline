import { describe, expect, it } from 'vitest';
import { atomValue, children, head, parse } from '../src/sexpr.js';
import { fixturePcb } from './fixture.js';

describe('parse', () => {
  it('reads the fixture board with kicad_pcb at the root', () => {
    const root = parse(fixturePcb());
    expect(head(root)).toBe('kicad_pcb');
  });

  it('finds every top-level footprint', () => {
    const text = fixturePcb();
    const expected = text.split('\n').filter((l) => l.startsWith('\t(footprint ')).length;
    expect(expected).toBeGreaterThan(20);
    expect(children(parse(text), 'footprint')).toHaveLength(expected);
  });

  it('unescapes quoted strings with quotes, newlines and non-ASCII', () => {
    const root = parse('(x "a \\"b\\"\\nc é")');
    expect(atomValue(root.items[1]!)).toBe('a "b"\nc é');
  });

  it('records offsets that slice back to the exact source', () => {
    const text = '(a (b "c d") e)';
    const root = parse(text);
    const b = root.items[1]!;
    expect(text.slice(b.start, b.end)).toBe('(b "c d")');
  });

  it('rejects unbalanced input and names the offset', () => {
    expect(() => parse('(a (b c)')).toThrow(/offset 0/);
    expect(() => parse('(a) )')).toThrow(/offset 4/);
  });
});
