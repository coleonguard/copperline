import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import type { LayoutJob, Selection } from '../types';

type Kind = LayoutJob['kind'];
interface Item { id: string; label: string; kind: Kind; help: string; rip?: boolean; needsScope?: boolean }
const ITEMS: Item[] = [
  { id: 'place', label: 'Place', kind: 'place', help: 'Move parts to shorten wiring, with decoupling next to its IC. Rips up the routing it breaks.' },
  { id: 'route', label: 'Route', kind: 'route', help: 'Connect what is open, on both layers with vias, at each net class width.' },
  { id: 'reroute', label: 'Re-route', kind: 'route', rip: true, needsScope: true, help: 'Rip up and route again from scratch.' },
  { id: 'repair', label: 'Repair', kind: 'repair', help: 'Rip up tracks in clearance violations and reconnect them.' },
  { id: 'silk', label: 'Clean silk', kind: 'silk', help: 'Move references off pads, each other and the edge.' },
  { id: 'marks', label: 'Draw marks', kind: 'marks', help: 'Housing and keep-out marks from copperline/marks.json.' },
];

/** What a job runs on: the selected part or net, or the whole board. */
function scopeOf(sel: Selection): { label: string; refs?: string[]; nets?: string[] } {
  if (sel?.kind === 'part') return { label: sel.ref, refs: [sel.ref] };
  if (sel?.kind === 'net') return { label: sel.name.replace(/^\//, ''), nets: [sel.name] };
  return { label: 'Whole board' };
}

interface Props { selection: Selection; running: LayoutJob | null; onRun: (kind: Kind, args: Record<string, unknown>) => void; onStop: (id: string) => void }

/** The layout jobs, on the board's toolbar. Each ends as a proposal; while one runs this is its Stop button. */
export function RunMenu({ selection, running, onRun, onStop }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', key); };
  }, [open]);
  if (running) {
    return (
      <button className="tb run-btn running" onClick={() => onStop(running.id)} data-tip="Stop it: nothing it did is kept">
        <span className="spin" aria-hidden />Stop · {running.title} {Math.round(running.progress * 100)}%
      </button>
    );
  }
  const scope = scopeOf(selection);
  const args = (it: Item): Record<string, unknown> => {
    const where = it.kind === 'route' ? { ...(scope.refs ? { refs: scope.refs } : {}), ...(scope.nets ? { nets: scope.nets } : {}) }
      : it.kind === 'place' || it.kind === 'silk' ? (scope.refs ? { refs: scope.refs } : {}) : {};
    return { ...where, ...(it.rip ? { rip_up: true } : {}) };
  };
  const items = ITEMS.filter((it) => !it.needsScope || scope.refs || scope.nets);
  return (
    <div className="run" ref={root}>
      <button className={`tb run-btn${open ? ' solid' : ''}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>Run</button>
      <AnimatePresence>
        {open ? (
          <motion.div className="run-menu" role="menu" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.16 }}>
            <div className="run-scope"><span className="dim">On</span> <span>{scope.label}</span></div>
            {items.map((it) => (
              <button key={it.id} role="menuitem" className="run-item" data-tip={it.help} onClick={() => { setOpen(false); onRun(it.kind, args(it)); }}>{it.label}</button>
            ))}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
