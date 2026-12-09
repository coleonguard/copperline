import { parseAddress } from '@copperline/agent-api';
import type { Anchor, Board, Pt, Thread } from '../types';

/** The address of what is under a click: a part, or the spot itself. */
export const pointAnchor = (x_mm: number, y_mm: number): string => `point:${Math.round(x_mm * 100) / 100},${Math.round(y_mm * 100) / 100}`;

/**
 * Where on the board a thread's pin sits, or null when it has no place (general chat, or what it points at is
 * gone and it never had a place of its own). A part follows the part; anything else stays where it was pinned.
 */
export function anchorPoint(anchor: Anchor, board: Board | null, at?: Thread['at']): Pt | null {
  const a = anchor ? parseAddress(anchor) : null;
  if (a?.kind === 'part' || a?.kind === 'pad') {
    const f = board?.footprints.find((x) => x.ref === a.id.split('/')[0]);
    if (f) return [f.x_mm, f.y_mm];
  }
  if (a?.kind === 'point') {
    const [x, y] = a.id.split(',').map(Number);
    if (Number.isFinite(x) && Number.isFinite(y)) return [x!, y!];
  }
  return at ? [at.x_mm, at.y_mm] : null;
}

export const threadPoint = (t: Thread, board: Board | null): Pt | null => anchorPoint(t.anchor, board, t.at);

export function anchorLabel(anchor: Anchor, board: Board | null): string {
  const a = anchor ? parseAddress(anchor) : null;
  if (!a) return 'Conversation';
  switch (a.kind) {
    case 'part': {
      const f = board?.footprints.find((x) => x.ref === a.id);
      return f ? `${f.ref} · ${f.value}` : a.id;
    }
    case 'point': {
      const [x, y] = a.id.split(',').map(Number);
      return `${x!.toFixed(1)}, ${y!.toFixed(1)} mm`;
    }
    case 'finding': {
      const [check, ...key] = a.id.split('/');
      return `${check!.toUpperCase()}: ${key.join('/').replace(/-/g, ' ')}`;
    }
    case 'check': return `${a.id.toUpperCase()} results`;
    case 'net': return `Net ${a.id}`;
    default: return anchor!;
  }
}

/** The part an anchor names, if any. */
export const anchorRef = (anchor: Anchor): string | undefined => {
  const a = anchor ? parseAddress(anchor) : null;
  return a?.kind === 'part' ? a.id : a?.kind === 'pad' ? a.id.split('/')[0] : undefined;
};
