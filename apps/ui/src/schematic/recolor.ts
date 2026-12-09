/** Maps KiCad's default schematic colours to the studio theme, and finds reference designators in the SVG. */
const STROKE: Record<string, string> = {
  '#840000': '#ECECEC', // symbol bodies
  '#A90000': '#9A9EA5', // pins
  '#006464': '#9A9EA5', // reference and value text
  '#009600': '#9A9EA5', // wires
  '#000084': '#9A9EA5', // buses
  '#DC090D': '#E5675F', // no-connect / error marks
};
const FILL: Record<string, string> = {
  '#FFFFC2': '#111316', // symbol body fill
  '#EAEAE7': '#0C0D0F',
  '#FFFFFF': '#0C0D0F',
  '#840000': '#ECECEC',
};

export function recolor(svg: string): string {
  return svg.replace(/(stroke|fill)(:\s*|=")(#[0-9A-Fa-f]{6})/g, (_m, prop: string, sep: string, colour: string) => {
    const c = colour.toUpperCase();
    const mapped = prop === 'stroke' ? STROKE[c] ?? '#9A9EA5' : FILL[c] ?? '#7D828A';
    return `${prop}${sep}${mapped}`;
  });
}

const REF = /^[A-Z]+[0-9]+$/;

/** The stroked-text groups that draw a reference designator. */
export function refElements(root: Element, ref: string): Element[] {
  return [...root.querySelectorAll('g.stroked-text')].filter((g) => g.querySelector('desc')?.textContent === ref);
}

/** The reference designator drawn by (or containing) an element, if any. */
export function refAt(el: Element | null): string | null {
  const g = el?.closest('g.stroked-text');
  const t = g?.querySelector('desc')?.textContent ?? '';
  return REF.test(t) ? t : null;
}

/** The nearest reference designator to a point in SVG units (KiCad exports text positions as hidden <text>). */
export function refNear(root: Element, x: number, y: number, max = 12): string | null {
  let best: { ref: string; d: number } | null = null;
  for (const t of root.querySelectorAll('text')) {
    const ref = t.textContent ?? '';
    if (!REF.test(ref)) continue;
    const d = Math.hypot(Number(t.getAttribute('x')) - x, Number(t.getAttribute('y')) - y);
    if (d < max && (!best || d < best.d)) best = { ref, d };
  }
  return best?.ref ?? null;
}
