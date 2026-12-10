import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import type { LayoutJob, Selection } from '../types';

type Kind = LayoutJob['kind'];
interface Item { id: string; label: string; kind: Kind; help: string; rip?: boolean; needsScope?: boolean; extra?: Record<string, unknown> }
const ITEMS: Item[] = [
  { id: 'place', label: 'Place', kind: 'place', help: 'Move parts to shorten wiring, with decoupling next to its IC. Rips up the routing it breaks.' },
  { id: 'place-both', label: 'Place on both sides', kind: 'place', extra: { sides: 'both' }, help: 'Place, letting surface-mount parts go to the bottom where that saves room or wiring. A second assembly side costs more.' },
  { id: 'place-grow', label: 'Place, growing the board', kind: 'place', extra: { grow: true }, help: 'Place, making the board bigger when the parts do not fit. The new outline is part of the proposal.' },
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

/** A file's text (FileReader works everywhere File.text() might not). */
const readText = (f: Blob): Promise<string> => new Promise((ok, fail) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result));
  r.onerror = () => fail(r.error ?? new Error('could not read the file'));
  r.readAsText(f);
});

type PartSpec = { ref: string; footprint: string; value?: string; pins: Record<string, string> };

/** A netlist file as add_parts takes it: {parts: {REF: {footprint, value, pins}}} (as `copperline new` reads) or {parts: [{ref, ...}]}. */
export function netlistParts(n: unknown): PartSpec[] {
  const parts = (n as { parts?: unknown } | null)?.parts;
  const one = (ref: string, p: Record<string, unknown>): PartSpec => ({ ref, footprint: String(p.footprint ?? ''), ...(p.value ? { value: String(p.value) } : {}),
    pins: Object.fromEntries(Object.entries((p.pins ?? {}) as Record<string, unknown>).map(([k, v]) => [String(k), String(v)])) });
  if (Array.isArray(parts)) return parts.map((p: Record<string, unknown>) => one(String(p.ref), p));
  if (parts && typeof parts === 'object') return Object.entries(parts as Record<string, Record<string, unknown>>).filter(([, p]) => p.footprint && !p.dnp).map(([r, p]) => one(r, p));
  throw new Error('a netlist needs "parts": {REF: {footprint, value, pins}}');
}

interface Props {
  selection: Selection; running: LayoutJob | null; onRun: (kind: Kind, args: Record<string, unknown>) => void; onStop: (id: string) => void;
  /** Building the board itself: add_parts and set_outline. */
  onBuild?: (action: 'add_parts' | 'set_outline', args: Record<string, unknown>) => void;
  onError?: (message: string) => void;
}

/** The layout jobs, on the board's toolbar. Each ends as a proposal; while one runs this is its Stop button. */
export function RunMenu({ selection, running, onRun, onStop, onBuild, onError }: Props) {
  const [open, setOpen] = useState(false);
  const [outline, setOutline] = useState<{ w: string; h: string } | null>(null);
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
    return { ...where, ...(it.rip ? { rip_up: true } : {}), ...(it.extra ?? {}) };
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
            {onBuild ? (
              <>
                <div className="run-sep" />
                <label role="menuitem" className="run-item" data-tip="Put parts on the board from a netlist file: {&quot;parts&quot;: {&quot;C1&quot;: {&quot;footprint&quot;: &quot;Lib:Name&quot;, &quot;value&quot;: &quot;1u&quot;, &quot;pins&quot;: {&quot;1&quot;: &quot;VIN&quot;}}}}. Then Place.">
                  Add parts…
                  <input type="file" accept=".json,application/json" aria-label="Add parts from a netlist" className="hidden-file"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (!f) return;
                      setOpen(false);
                      void readText(f).then((t) => onBuild('add_parts', { parts: netlistParts(JSON.parse(t)) })).catch((err: unknown) => onError?.(`${f.name}: ${(err as Error).message}`));
                    }} />
                </label>
                {outline ? (
                  <form className="run-form" onSubmit={(e) => { e.preventDefault(); const w = Number(outline.w), h = Number(outline.h); if (w > 0 && h > 0) { setOpen(false); setOutline(null); onBuild('set_outline', { w_mm: w, h_mm: h }); } }}>
                    <input aria-label="Width mm" inputMode="decimal" value={outline.w} onChange={(e) => setOutline({ ...outline, w: e.target.value })} placeholder="W" />
                    <span className="dim">×</span>
                    <input aria-label="Height mm" inputMode="decimal" value={outline.h} onChange={(e) => setOutline({ ...outline, h: e.target.value })} placeholder="H" />
                    <span className="dim">mm</span>
                    <button className="tb solid" type="submit">Set outline</button>
                  </form>
                ) : (
                  <button role="menuitem" className="run-item" data-tip="Make the board outline a rectangle of the size you give, keeping its top-left corner." onClick={() => setOutline({ w: '', h: '' })}>Outline…</button>
                )}
              </>
            ) : null}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
