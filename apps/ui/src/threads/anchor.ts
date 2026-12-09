import type { Anchor, Board, Pt } from '../types';

/** Where on the board a thread's pin sits, or null when it has no place (general chat, or its part is gone). */
export function anchorPoint(anchor: Anchor, board: Board | null): Pt | null {
  if (!anchor) return null;
  if ('x_mm' in anchor && typeof anchor.x_mm === 'number' && typeof anchor.y_mm === 'number') return [anchor.x_mm, anchor.y_mm];
  if ('ref' in anchor && anchor.ref) {
    const f = board?.footprints.find((x) => x.ref === anchor.ref);
    return f ? [f.x_mm, f.y_mm] : null;
  }
  return null;
}

export function anchorLabel(anchor: Anchor, board: Board | null): string {
  if (!anchor) return 'Conversation';
  if ('check' in anchor) return `${anchor.check.toUpperCase()} finding ${anchor.item + 1}`;
  if ('ref' in anchor) {
    const f = board?.footprints.find((x) => x.ref === anchor.ref);
    return f ? `${f.ref} · ${f.value}` : anchor.ref;
  }
  return `${anchor.x_mm.toFixed(1)}, ${anchor.y_mm.toFixed(1)} mm`;
}
