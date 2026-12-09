import { useEffect, useRef } from 'react';
import type { Focus } from '../store';
import type { Board, Change, Selection } from '../types';
import { hitTest } from './hit';
import { layerLabel, layerOrder } from './layers';
import { BoardScene } from './scene';

interface Props {
  board: Board | null;
  layer: string;
  selection: Selection;
  proposals: Change[];
  focus: Focus | null;
  onSelect: (s: Selection) => void;
  onLayer: (layer: string) => void;
}

export function BoardView({ board, layer, selection, proposals, focus, onSelect, onLayer }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<BoardScene | null>(null);
  const latest = useRef({ board, layer, selection, proposals, focus });
  latest.current = { board, layer, selection, proposals, focus };

  useEffect(() => {
    const s = new BoardScene();
    scene.current = s;
    void s.init(host.current!).then(() => {
      const l = latest.current;
      if (l.board) s.setBoard(l.board);
      s.setLayer(l.layer);
      s.setSelection(l.selection);
      s.setProposals(l.proposals);
      s.setFocus(l.focus);
      host.current?.setAttribute('data-ready', 'true');
    });
    // Pixi's resizeTo only listens to the window; panes resize on their own (split view).
    const ro = new ResizeObserver(() => s.resize());
    ro.observe(host.current!);
    return () => { ro.disconnect(); s.destroy(); scene.current = null; };
  }, []);
  useEffect(() => { if (board) scene.current?.setBoard(board); }, [board]);
  useEffect(() => { scene.current?.setLayer(layer); }, [layer]);
  useEffect(() => { scene.current?.setSelection(selection); }, [selection]);
  useEffect(() => {
    scene.current?.setProposals(proposals);
    host.current?.setAttribute('data-ghosts', String(proposals.length)); // for tests and assistive tooling
  }, [proposals]);
  useEffect(() => { scene.current?.setFocus(focus); }, [focus]);

  useEffect(() => {
    const el = host.current!;
    let drag: { x: number; y: number; moved: boolean } | null = null;
    const local = (e: MouseEvent): [number, number] => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const [x, y] = local(e);
      if (e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) scene.current?.zoomAt(x, y, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0022)));
      else scene.current?.panBy(-e.deltaX, -e.deltaY);
    };
    const down = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY, moved: false }; el.setPointerCapture(e.pointerId); };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      scene.current?.panBy(dx, dy);
      drag.x = e.clientX;
      drag.y = e.clientY;
      el.style.cursor = 'grabbing';
    };
    const up = (e: PointerEvent) => {
      el.style.cursor = '';
      if (drag && !drag.moved && scene.current && latest.current.board) {
        const [x, y] = local(e);
        const [bx, by] = scene.current.toBoard(x, y);
        onSelectRef.current(hitTest(latest.current.board, bx, by, latest.current.layer));
      }
      drag = null;
    };
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    return () => { el.removeEventListener('wheel', wheel); el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
  }, []);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  const order = board ? layerOrder(board) : [];
  return (
    <div className="board-wrap">
      <div ref={host} className="board-canvas" role="img" aria-label="Board layout" />
      <nav className="layer-rail" aria-label="Layers">
        {['all', ...order].map((l) => (
          <button key={l} className={l === layer ? 'on' : ''} aria-pressed={l === layer} onClick={() => onLayer(l)}>
            <span className="swatch" data-layer={l} />{layerLabel(l)}
          </button>
        ))}
        <span className="dim keys mono">[ ] 0</span>
      </nav>
      <button className="tb fit" onClick={() => scene.current?.fit()}>Fit</button>
    </div>
  );
}
