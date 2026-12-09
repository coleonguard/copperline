import type { Drawer } from '../store';
import type { Board, EvidenceView, Field } from '../types';
import { fmtSi } from './format';

/** What the open results drawer draws on the board. */
export interface Marks {
  rings: { x_mm: number; y_mm: number; tone: 'bad' | 'warn'; on: boolean }[];
  /** heat: shaded by weight (0..1); bad: outlined red; plain: outlined white. */
  parts: { ref: string; tone: 'heat' | 'bad' | 'plain'; weight: number; on: boolean; label?: string }[];
  nets: { name: string; on: boolean }[];
  /** A map under the marks (temperature, magnetic field). */
  field?: { f: Field };
}

/** The map layer that matches the copper being viewed: bottom copper shows the bottom map. */
export function fieldLayer(f: Field, viewing: string): Field['layers'][number]['name'] {
  const names = f.layers.map((l) => l.name);
  if (names.includes('plane')) return 'plane';
  return viewing === 'B.Cu' && names.includes('bottom') ? 'bottom' : 'top';
}

export const NO_MARKS: Marks = { rings: [], parts: [], nets: [] };
const BAD_STOCK = new Set(['short', 'missing', 'mismatch']);

/** Pure: evidence + drawer -> marks. Stale evidence draws nothing: the board must not show old answers as current. */
export function marksFor(evidence: EvidenceView[], drawer: Drawer, board: Board | null): Marks {
  const v = drawer ? evidence.find((e) => e.check === drawer.check) : undefined;
  if (!v || !board || v.stale || v.verdict === 'unknown') return NO_MARKS;
  const refs = new Set(board.footprints.map((f) => f.ref));
  const nets = new Set(board.nets);
  const t = v.table;
  const item = drawer!.item;

  if (!t) {
    const rings = v.items.flatMap((it, i) => typeof it.x_mm === 'number' && typeof it.y_mm === 'number' && it.severity !== 'info'
      ? [{ x_mm: it.x_mm, y_mm: it.y_mm, tone: it.severity === 'error' ? 'bad' as const : 'warn' as const, on: i === item }] : []);
    const sel = item !== undefined ? v.items[item] : undefined;
    const parts = sel?.ref && refs.has(sel.ref) && typeof sel.x_mm !== 'number' ? [{ ref: sel.ref, tone: 'plain' as const, weight: 1, on: true }] : [];
    return { rings, parts, nets: [] };
  }

  if (v.check === 'power' && t.refs) {
    const col = t.columns.findIndex((c) => /µA|uA/.test(c));
    const sum = new Map<string, { ua: number; on: boolean }>();
    t.refs.forEach((rs, i) => rs.filter((r) => refs.has(r)).forEach((r) => {
      const cur = sum.get(r) ?? { ua: 0, on: false };
      sum.set(r, { ua: cur.ua + Number(t.rows[i]?.[col] ?? 0), on: cur.on || i === item });
    }));
    const max = Math.max(0, ...[...sum.values()].map((s) => s.ua));
    return { rings: [], nets: [], parts: [...sum].map(([ref, s]) => ({ ref, tone: 'heat' as const, weight: max ? s.ua / max : 0, on: s.on, label: fmtSi(s.ua * 1e-6, 'A') })) };
  }

  if (v.check === 'stock' && t.refs) {
    const status = t.columns.indexOf('Status');
    const parts: Marks['parts'] = [];
    t.refs.forEach((rs, i) => {
      const bad = BAD_STOCK.has(String(t.rows[i]?.[status]));
      if (!bad && i !== item) return;
      for (const r of rs) if (refs.has(r)) parts.push({ ref: r, tone: bad ? 'bad' : 'plain', weight: 1, on: i === item });
    });
    return { rings: [], nets: [], parts };
  }

  // A table check (SPICE cases, thermal parts, magnets): only the chosen row, or the first one with a waveform.
  const row = item ?? v.charts?.[0]?.row ?? 0;
  return {
    ...(v.field ? { field: { f: v.field } } : {}),
    rings: [],
    parts: (t.refs?.[row] ?? []).filter((r) => refs.has(r)).map((ref) => ({ ref, tone: 'plain' as const, weight: 1, on: true })),
    nets: (t.nets?.[row] ?? []).filter((n) => nets.has(n)).map((name) => ({ name, on: true })),
  };
}
