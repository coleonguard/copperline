import { motion } from 'motion/react';
import type { Board, Pt, Thread } from '../types';
import { anchorPoint } from './anchor';

/** Comment pins on the board, Figma style. The pin's tip sits on the point it is about. */
export function Pins({ threads, board, at, open, onOpen }: { threads: Thread[]; board: Board | null; at: (p: Pt) => Pt; open: string | null; onOpen: (id: string) => void }) {
  return (
    <>
      {threads.filter((t) => !t.resolved || t.id === open).map((t) => {
        const p = anchorPoint(t.anchor, board);
        if (!p) return null;
        const [x, y] = at(p);
        const last = t.messages.at(-1);
        const waiting = last?.author.kind === 'agent' && last.actions.some((a) => !a.chosen) && !last.actions.some((a) => a.chosen);
        return (
          <motion.button key={t.id} className={`pin${t.id === open ? ' on' : ''}${waiting ? ' waiting' : ''}`} style={{ left: x, top: y }}
            initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 500, damping: 30 }}
            aria-label={`Comment thread, ${t.messages.length} message${t.messages.length === 1 ? '' : 's'}`}
            onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}
            onClick={() => onOpen(t.id)}>
            <span>{t.messages.length}</span>
          </motion.button>
        );
      })}
    </>
  );
}

/** Where to float a card next to a pin, kept inside the stage. */
export function cardPlace(p: Pt | null, stage: { w: number; h: number }): React.CSSProperties {
  const W = 320;
  if (!p) return { right: 20, top: 20 };
  const left = p[0] + 26 + W > stage.w - 12 ? Math.max(12, p[0] - 26 - W) : p[0] + 26;
  const top = Math.min(Math.max(12, p[1] - 40), Math.max(12, stage.h - 360));
  return { left, top };
}
