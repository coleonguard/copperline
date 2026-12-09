import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { Board, Selection } from '../types';
import { recolor, refAt, refElements, refNear } from './recolor';

interface Props { board: Board | null; selection: Selection; onSelect: (s: Selection) => void }
const NS = 'http://www.w3.org/2000/svg';

export function SchematicView({ board, selection, onSelect }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const view = useRef({ s: 1, x: 0, y: 0 });

  useEffect(() => {
    let live = true;
    api.schematic().then((t) => { if (live) { setSvg(recolor(t)); setError(null); } }, (e: Error) => live && setError(e.message));
    return () => { live = false; };
  }, [board]);

  const apply = (): void => {
    const inner = host.current?.firstElementChild as HTMLElement | null;
    if (inner) inner.style.transform = `translate(${view.current.x}px, ${view.current.y}px) scale(${view.current.s})`;
  };

  // Highlight the selected parts' references and bring the first into view.
  useEffect(() => {
    const root = host.current?.querySelector('svg');
    if (!root) return;
    root.querySelectorAll('.cl-sel').forEach((n) => n.remove());
    const refs = selection?.kind === 'part' ? [selection.ref]
      : selection?.kind === 'net' && board ? [...new Set(board.footprints.filter((f) => f.pads.some((p) => p.net === selection.name)).map((f) => f.ref))] : [];
    let first: DOMRect | null = null;
    for (const ref of refs) {
      for (const g of refElements(root, ref)) {
        const b = (g as SVGGraphicsElement).getBBox();
        const r = document.createElementNS(NS, 'rect');
        r.setAttribute('class', 'cl-sel');
        r.setAttribute('x', String(b.x - 1.2)); r.setAttribute('y', String(b.y - 1.2));
        r.setAttribute('width', String(b.width + 2.4)); r.setAttribute('height', String(b.height + 2.4));
        r.setAttribute('rx', '0.8');
        root.appendChild(r);
        first ??= g.getBoundingClientRect();
      }
    }
    const box = host.current!.getBoundingClientRect();
    if (first && selection?.kind === 'part' && (first.left < box.left || first.right > box.right || first.top < box.top || first.bottom > box.bottom)) {
      view.current.x += box.left + box.width / 2 - (first.left + first.width / 2);
      view.current.y += box.top + box.height / 2 - (first.top + first.height / 2);
      apply();
    }
  }, [selection, svg, board]);

  useEffect(() => {
    const el = host.current!;
    let drag: { x: number; y: number; moved: boolean } | null = null;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      const v = view.current;
      if (e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        const k = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0022));
        const s = Math.max(0.3, Math.min(40, v.s * k));
        v.x = mx - ((mx - v.x) * s) / v.s;
        v.y = my - ((my - v.y) * s) / v.s;
        v.s = s;
      } else { v.x -= e.deltaX; v.y -= e.deltaY; }
      apply();
    };
    const down = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY, moved: false }; };
    const move = (e: PointerEvent) => {
      if (!drag || (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4)) return;
      drag.moved = true;
      view.current.x += e.clientX - drag.x;
      view.current.y += e.clientY - drag.y;
      drag.x = e.clientX; drag.y = e.clientY;
      apply();
    };
    const up = (e: PointerEvent) => {
      if (drag && !drag.moved) {
        const root = el.querySelector('svg');
        let ref = refAt(e.target as Element);
        if (!ref && root) {
          const ctm = root.getScreenCTM();
          if (ctm) {
            const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
            ref = refNear(root, p.x, p.y);
          }
        }
        onSelectRef.current(ref ? { kind: 'part', ref } : null);
      }
      drag = null;
    };
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    return () => { el.removeEventListener('wheel', wheel); el.removeEventListener('pointerdown', down); window.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
  }, []);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  // Size the SVG to the panel once it arrives.
  useEffect(() => {
    const root = host.current?.querySelector('svg');
    if (!root) return;
    root.removeAttribute('width');
    root.removeAttribute('height');
    root.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    // Fit to the drawing, not the paper: generated sheets often use a small part of a large page.
    const b = (root as SVGGraphicsElement).getBBox();
    if (b.width > 0 && b.height > 0) root.setAttribute('viewBox', `${b.x - 5} ${b.y - 5} ${b.width + 10} ${b.height + 10}`);
    view.current = { s: 1, x: 0, y: 0 };
    apply();
  }, [svg]);

  return (
    <div className="schematic" ref={host} aria-label="Schematic">
      {svg ? <div className="sheet" dangerouslySetInnerHTML={{ __html: svg }} /> : <div className="placeholder dim">{error ? `Schematic unavailable: ${error}` : 'Exporting the schematic…'}</div>}
    </div>
  );
}
