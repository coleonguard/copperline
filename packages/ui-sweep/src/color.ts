/** Colour rules from the theme: greys are free; saturated colour must be one of the accents. */

export type Rgb = { r: number; g: number; b: number };

/** The theme's saturated accents (CLAUDE.md). Anything else saturated is off-palette. */
export const ACCENTS: Record<string, string> = {
  pass: '#7ACB98',
  fail: '#E5675F',
  'top copper': '#C8B49C',
  'bottom copper': '#56606C',
};

export function parseColor(css: string): (Rgb & { a: number }) | null {
  const s = css.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (hex) {
    const h = hex[1]!.length === 3 ? [...hex[1]!].map((c) => c + c).join('') : hex[1]!;
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: 1 };
  }
  const m = /^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s);
  if (!m) return null;
  let a = 1;
  if (m[4] !== undefined) a = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  return { r: +m[1]!, g: +m[2]!, b: +m[3]!, a };
}

export function hsl({ r, g, b }: Rgb): { h: number; s: number; l: number } {
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}

const hueGap = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

/** A rough name for a hue, for messages ("purple", "orange"). */
export function hueName(h: number): string {
  if (h < 12 || h >= 345) return 'red';
  if (h < 45) return 'orange';
  if (h < 70) return 'yellow';
  if (h < 165) return 'green';
  if (h < 200) return 'cyan';
  if (h < 250) return 'blue';
  if (h < 300) return 'purple';
  return 'pink';
}

/** Saturation below this reads as grey (the theme's text and hairlines are slightly cool greys). */
export const GREY_S = 0.16;

/**
 * Which accent a colour is, 'grey' when it is unsaturated (or too dark or light to read as a hue),
 * or null when it is off-palette. Matching allows for antialiasing and alpha over the dark ground.
 */
export function classify(c: Rgb): string | null {
  const x = hsl(c);
  if (x.s < GREY_S || x.l < 0.1 || x.l > 0.94) return 'grey';
  for (const [name, hex] of Object.entries(ACCENTS)) {
    const a = hsl(parseColor(hex)!);
    // Same hue as an accent, either about as vivid or a dark tint of it (a muted fail border on the ground).
    if (hueGap(x.h, a.h) <= 9 && (Math.abs(x.s - a.s) <= 0.3 || x.l < 0.3)) return name;
  }
  return null;
}

/** Off-palette colour worth reporting: forbidden hues are named so the message says what the rule says. */
export function offPalette(c: Rgb): { hue: string; forbidden: boolean } | null {
  if (classify(c) !== null) return null;
  const { h } = hsl(c);
  const hue = hueName(h);
  return { hue, forbidden: hue === 'purple' || hue === 'orange' || hue === 'pink' };
}

/** Blend a colour with alpha over the ground, which is what the eye sees. */
export function overGround(c: Rgb & { a: number }, ground: Rgb = { r: 8, g: 9, b: 10 }): Rgb {
  const k = c.a;
  return { r: Math.round(c.r * k + ground.r * (1 - k)), g: Math.round(c.g * k + ground.g * (1 - k)), b: Math.round(c.b * k + ground.b * (1 - k)) };
}
