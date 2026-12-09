import type { Evidence, EvidenceItem } from './types.js';

// A number with an optional unit, not part of a name (U6, R70 and /V3V3 keep their digits).
const NUMBER = /(?<![\w/])[-−+]?\d+(?:[.,]\d+)?\s*(?:%|[a-zA-Zµ°Ω²³/·]+)?/g;

/** A finding's key: what it is about, never its measured numbers, so a re-run with new values keeps it. */
// A pad or pin number names what the finding is about, so it is kept (as "pad3") and put up front.
const PAD = /\b(pad|pin)s?\s+#?([A-Za-z0-9]+)/gi;

export function findingKey(item: Pick<EvidenceItem, 'message' | 'ref'> & Partial<EvidenceItem>): string {
  const pads = [...item.message.matchAll(PAD)].map((m) => `${m[1]!.toLowerCase()}${m[2]!.toLowerCase()}`);
  const text = `${item.ref ?? ''} ${pads.join(' ')} ${item.message.replace(PAD, ' ').replace(NUMBER, ' ')}`;
  const words = text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  // A ref repeated at the start of the message is said once.
  const out = words.filter((w, i) => i === 0 || w !== words[0] || i > 1);
  return out.join('-').slice(0, 80).replace(/-+$/, '') || 'finding';
}

/** Items with a key each: the check's own when it set one, otherwise findingKey, made unique with -2, -3… */
export function withKeys(items: EvidenceItem[]): EvidenceItem[] {
  const seen = new Map<string, number>();
  return items.map((it) => {
    const base = it.key ?? findingKey(it);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { ...it, key: n === 1 ? base : `${base}-${n}` };
  });
}

export type Headline = { value: string; unit: string };
const n = (v: number, d = 2): string => (Math.abs(v) < 0.005 ? '0' : v.toFixed(d).replace(/\.?0+$/, ''));

/** The number the results strip shows for each check, and the agent reads with it. */
const HEADLINES: Record<string, (e: Evidence) => Headline | undefined> = {
  erc: (e) => issues(e), drc: (e) => issues(e),
  spice: ({ metrics: m }) => (m.cases && m.failing_cases ? { value: `${m.cases.value - m.failing_cases.value}`, unit: `/ ${m.cases.value} cases pass` } : undefined),
  power: ({ metrics: m }) => (m.sleep_ua ? { value: n(m.sleep_ua.value, 1), unit: 'µA asleep' } : undefined),
  rails: ({ metrics: m }) => (m.worst_drop_mv ? { value: n(m.worst_drop_mv.value, 1), unit: 'mV worst rail drop' } : undefined),
  thermal: ({ metrics: m }) => (m.hottest_tj_c ? { value: n(m.hottest_tj_c.value, 1), unit: '°C hottest part' } : undefined),
  magnet: ({ metrics: m }) => (m.close_gap_mm ? { value: n(m.close_gap_mm.value, 1), unit: 'mm door gap closes' } : undefined),
  antenna: ({ metrics: m }) => (m.nearest_large_mm ? { value: n(m.nearest_large_mm.value, 1), unit: 'mm to nearest large part' } : undefined),
  stock: ({ metrics: m }) => (m.parts_short ? { value: String(m.parts_short.value), unit: 'parts short' } : undefined),
};
function issues({ metrics: m }: Evidence): Headline | undefined {
  if (!m.errors || !m.unwaived_warnings) return undefined;
  const k = m.errors.value + m.unwaived_warnings.value;
  return { value: String(k), unit: k === 1 ? 'issue' : 'issues' };
}
function firstMetric({ metrics }: Evidence): Headline {
  const first = Object.entries(metrics)[0];
  return first ? { value: n(first[1].value), unit: first[1].unit || first[0] } : { value: '—', unit: '' };
}

/** A check's headline; checks without their own show their first metric. */
export const headlineFor = (id: string) => (e: Evidence): Headline => HEADLINES[id]?.(e) ?? firstMetric(e);
