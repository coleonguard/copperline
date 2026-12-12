import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef } from 'react';
import { headline, shownVerdict } from '../describe';
import type { EvidenceView } from '../types';
import { Mini } from '../viz/Bars';
import { shortUnit } from '../ui/units';

/** Focus was dropped (on the page itself, or on something no longer there): putting it back takes nothing from anyone. */
export const focusDropped = () => { const a = document.activeElement; return !a || a === document.body || !a.isConnected; };

export function ResultsStrip({ evidence: shown, onSelect, connected = true, focusCheck, onFocused }: {
  evidence: EvidenceView[]; onSelect?: (check: string) => void; connected?: boolean;
  /** The result whose drawer just closed: it gets focus back if focus was dropped. */
  focusCheck?: string | null; onFocused?: () => void;
}) {
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!focusCheck) return;
    const cell = [...(strip.current?.querySelectorAll<HTMLElement>('.cell') ?? [])].find((c) => c.dataset.check === focusCheck);
    if (cell && focusDropped()) cell.focus({ preventScroll: true });
    onFocused?.();
  }, [focusCheck, onFocused]);
  // Without the studio we cannot know the results are current.
  const evidence = connected ? shown : shown.map((v) => ({ ...v, stale: true }));
  return (
    <section ref={strip} className="results" aria-label="Results">
      {evidence.map((v) => {
        const h = headline(v);
        const shown = shownVerdict(v);
        // No aria-label: the cell is named by what it shows (WCAG 2.5.3). The {' '} between parts keep the words
        // apart in that name; flex layout does not draw them.
        return (
          <button key={v.check} className="cell" data-check={v.check} onClick={() => onSelect?.(v.check)}
            data-tip={v.stale || v.verdict === 'unknown' ? `${v.title}: not known yet` : `${h.value} ${h.unit}`}>
            <span className="cap">{v.title}</span>{' '}
            <span className="big">
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span key={h.value + shown.word} className={`num ${shown.tone === 'bad' ? 'bad' : shown.tone === 'dim' ? 'dim' : ''}`}
                  initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }}>
                  {v.stale || v.verdict === 'unknown' ? '—' : h.value}
                </motion.span>
              </AnimatePresence>{' '}
              <span className="unit">{v.stale || v.verdict === 'unknown' ? '' : shortUnit(h.unit)}</span>
            </span>{' '}
            <span className="verdict">
              <span className={shown.tone} data-eye-check={v.check}>{shown.word}</span>{' '}
              {v.regressions.length > 0 && !v.stale ? <span className="worse" data-tip={`Worse than the last pass: ${v.regressions.join(', ')}`}>worse</span> : null}
            </span>
            <Mini v={v} />
          </button>
        );
      })}
    </section>
  );
}
