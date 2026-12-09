import type { Author, Board, EvidenceView, Op } from './types';

const n = (v: number, d = 2): string => (Math.abs(v) < 0.005 ? '0' : v.toFixed(d).replace(/\.?0+$/, ''));
const signed = (v: number): string => (v > 0 ? '+' : '') + n(v) + ' mm';

/** An op in plain words, relative to the board it applies to when that helps. */
export function describeOp(op: Op, board: Board | null): string {
  switch (op.kind) {
    case 'move_part': {
      const f = board?.footprints.find((x) => x.ref === op.ref);
      if (!f) return `Move ${op.ref} to ${n(op.x_mm)}, ${n(op.y_mm)} mm`;
      const turn = ((op.rot_deg - f.rot_deg) % 360 + 540) % 360 - 180;
      return `Move ${op.ref} by ${signed(op.x_mm - f.x_mm)}, ${signed(op.y_mm - f.y_mm)}${turn ? `, turn ${turn > 0 ? '+' : ''}${n(turn, 1)}°` : ''}`;
    }
    case 'delete_track': {
      const t = board?.tracks.find((x) => x.uuid === op.uuid);
      return t ? `Delete a ${n(Math.hypot(t.x2_mm - t.x1_mm, t.y2_mm - t.y1_mm))} mm track on ${t.net.replace(/^\//, '')}` : 'Delete a track';
    }
    case 'add_track':
      return `Add a ${n(Math.hypot(op.x2_mm - op.x1_mm, op.y2_mm - op.y1_mm))} mm, ${n(op.width_mm)} mm wide track on ${op.net.replace(/^\//, '')} (${op.layer === 'F.Cu' ? 'top' : op.layer === 'B.Cu' ? 'bottom' : op.layer})`;
    case 'set_lock': return `${op.locked ? 'Lock' : 'Unlock'} ${op.ref}`;
  }
}

export const authorTag = (a: Author): string => (a.kind === 'agent' ? 'AI' : a.kind === 'person' ? 'You' : 'Outside');
export const authorLine = (a: Author): string => (a.kind === 'agent' ? `AI · ${a.name}` : a.kind === 'person' ? 'You' : 'You, outside the studio');

export function ago(then_ms: number, now_ms: number): string {
  const s = Math.max(0, (now_ms - then_ms) / 1000);
  if (s < 45) return 'now';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

export const netName = (net: string): string => net.replace(/^\//, '');

/** The headline number for a check's results cell. */
export function headline(v: EvidenceView): { value: string; unit: string } {
  const m = v.metrics;
  if ((v.check === 'drc' || v.check === 'erc') && m.errors && m.unwaived_warnings) {
    const issues = m.errors.value + m.unwaived_warnings.value;
    return { value: String(issues), unit: issues === 1 ? 'issue' : 'issues' };
  }
  if (v.check === 'spice' && m.cases && m.failing_cases) return { value: `${m.cases.value - m.failing_cases.value}`, unit: `/ ${m.cases.value} cases pass` };
  if (v.check === 'power' && m.sleep_ua) return { value: n(m.sleep_ua.value, 1), unit: 'µA asleep' };
  if (v.check === 'thermal' && m.hottest_tj_c) return { value: n(m.hottest_tj_c.value, 1), unit: '°C hottest part' };
  if (v.check === 'magnet' && m.close_gap_mm) return { value: n(m.close_gap_mm.value, 1), unit: 'mm door gap closes' };
  if (v.check === 'rails' && m.worst_drop_mv) return { value: n(m.worst_drop_mv.value, 1), unit: 'mV worst rail drop' };
  if (v.check === 'antenna' && m.nearest_large_mm) return { value: n(m.nearest_large_mm.value, 1), unit: 'mm to nearest large part' };
  if (v.check === 'stock' && m.parts_short) return { value: String(m.parts_short.value), unit: 'parts short' };
  const first = Object.entries(m)[0];
  return first ? { value: n(first[1].value), unit: first[1].unit || first[0] } : { value: '—', unit: '' };
}

/** What a verdict looks like on screen: stale or missing evidence is unknown, never pass. */
export function shownVerdict(v: EvidenceView): { word: string; tone: 'ok' | 'bad' | 'dim' } {
  if (v.stale || v.verdict === 'unknown') return { word: 'unknown', tone: 'dim' };
  if (v.verdict === 'pass') return { word: 'pass', tone: 'ok' };
  if (v.verdict === 'needs_bench') return { word: 'needs bench', tone: 'dim' };
  return { word: 'fail', tone: 'bad' };
}

export type TimelineItem =
  | { kind: 'change'; change: import('./types').Change; at_ms: number }
  | { kind: 'thread'; thread: import('./types').Thread; at_ms: number }
  | { kind: 'message'; thread: import('./types').Thread; message: import('./types').Message; at_ms: number };

/** Changes and conversations in one list, newest first. Open proposals are left out: they have their own cards. */
export function timeline(history: import('./types').Change[], threads: import('./types').Thread[]): TimelineItem[] {
  const items: TimelineItem[] = [
    // Choices not taken in a thread stay in the thread, not here.
    ...history.filter((c) => c.state !== 'proposed' && !(c.thread && c.state === 'rejected')).map((c) => ({ kind: 'change' as const, change: c, at_ms: c.created_ms })),
    ...threads.filter((t) => t.anchor !== null && t.messages.length).map((t) => ({ kind: 'thread' as const, thread: t, at_ms: t.messages.at(-1)!.at_ms })),
    // The general conversation reads like a chat: each message is its own entry.
    ...threads.filter((t) => t.anchor === null).flatMap((t) => t.messages.map((m) => ({ kind: 'message' as const, thread: t, message: m, at_ms: m.at_ms }))),
  ];
  return items.sort((a, b) => b.at_ms - a.at_ms);
}
