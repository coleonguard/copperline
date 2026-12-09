/** Number formatting for charts: SI prefixes, one time scale per axis, round ticks. */
const MINUS = '−';
const PREFIX: [number, string][] = [[1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n']];

const sig3 = (x: number): string => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));

/** Units that already carry their scale: no further prefix (0.5 mT, never 500 mmT). */
const FIXED = new Set(['mT', '°C', 'mm', 'K']);

export function fmtSi(value: number, unit: string): string {
  if (value === 0) return `0 ${unit}`;
  const a = Math.abs(value);
  if (FIXED.has(unit)) return `${value < 0 ? MINUS : ''}${sig3(a)} ${unit}`;
  const [k, p] = PREFIX.find(([k]) => a >= k * 0.9995) ?? PREFIX[PREFIX.length - 1]!;
  return `${value < 0 ? MINUS : ''}${sig3(a / k)} ${p}${unit}`;
}

/** A time label in the unit that suits the whole axis (span), with no trailing zeros. */
export function fmtTime(t: number, span: number): string {
  const [k, u] = span >= 1 ? [1, 's'] : span >= 1e-3 ? [1e-3, 'ms'] : [1e-6, 'µs'];
  return `${Number((t / k).toPrecision(3))} ${u}`;
}

/** Round ticks that bracket [min, max]. */
export function niceTicks(min: number, max: number, count: number): number[] {
  if (max === min) return [min];
  const raw = (max - min) / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 5, 10].find((m) => m * mag >= raw) ?? 10) * mag;
  const out: number[] = [];
  const end = Math.ceil(max / step - 1e-9) * step;
  for (let v = Math.floor(min / step + 1e-9) * step; v <= end + step * 1e-9; v += step) {
    const x = Math.round(v / step) * step;
    out.push(Math.abs(x) < step * 1e-9 ? 0 : Number(x.toPrecision(12)));
  }
  return out;
}
