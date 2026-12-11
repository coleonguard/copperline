import { pointAnchor } from '../threads/anchor';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Focus } from '../store';
import type { Anchor, Board, Change, Pt, Selection } from '../types';
import { hitTest } from './hit';
import { layerLabel, layerOrder } from './layers';
import { BoardScene } from './scene';
import { type Marks, NO_MARKS } from '../viz/marks';

interface Props {
  board: Board | null;
  layer: string;
  selection: Selection;
  proposals: Change[];
  focus: Focus | null;
  onSelect: (s: Selection) => void;
  onLayer: (layer: string) => void;
  /** In comment mode a click places a comment instead of selecting. */
  commentMode?: boolean;
  onPlace?: (anchor: Anchor) => void;
  onCommentMode?: (on: boolean) => void;
  /** Rendered over the board, re-rendered whenever the view moves; `at` maps board mm to pixels in this view. */
  overlay?: (at: (p: Pt) => Pt) => ReactNode;
  /** Centre the view here (a new object each time). */
  goTo?: { x_mm: number; y_mm: number } | null;
  /** A board rectangle [x0, y0, x1, y1] in mm to show, instead of the whole board. */
  region?: [number, number, number, number];
  /** What the open results drawer shows on the board. */
  marks?: Marks;
  /** More toolbar buttons, left of Comment (the Run menu). */
  tools?: ReactNode;
}

export function BoardView({ board, layer, selection, proposals, focus, onSelect, onLayer, commentMode = false, onPlace, onCommentMode, overlay, goTo, marks = NO_MARKS, region, tools}: Props) {
  const [, setViewTick] = useState(0);
  const mode = useRef({ commentMode, onPlace });
  mode.current = { commentMode, onPlace };
  const host = useRef<HTMLDivElement>(null);
  const regionRef = useRef<Props['region']>(undefined);
  const scene = useRef<BoardScene | null>(null);
  const latest = useRef({ board, layer, selection, proposals, focus, marks });
  latest.current = { board, layer, selection, proposals, focus, marks };

  useEffect(() => {
    const s = new BoardScene();
    scene.current = s;
    s.onViewChange = () => setViewTick((n) => n + 1);
    void s.init(host.current!).then(() => {
      const l = latest.current;
      if (l.board) s.setBoard(l.board);
      s.setLayer(l.layer);
      s.setSelection(l.selection);
      s.setProposals(l.proposals);
      s.setFocus(l.focus);
      s.setMarks(l.marks);
      if (regionRef.current) s.fitRect(...regionRef.current);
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
  useEffect(() => { scene.current?.setMarks(marks); host.current?.setAttribute('data-marks', String(marks.rings.length + marks.parts.length + marks.nets.length)); host.current?.setAttribute('data-field', marks.field?.f.kind ?? ''); }, [marks]);
  useEffect(() => { if (goTo) scene.current?.centerOn(goTo.x_mm, goTo.y_mm); }, [goTo]);
  const regionKey = region?.join(',');
  regionRef.current = region;
  useEffect(() => { if (region && board) scene.current?.fitRect(...region); }, [regionKey, board, marks]); // eslint-disable-line react-hooks/exhaustive-deps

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
        const hit = hitTest(latest.current.board, bx, by, latest.current.layer);
        if (mode.current.commentMode && mode.current.onPlace) {
          // Anchor to the part under the click, otherwise to the spot.
          mode.current.onPlace(hit?.kind === 'part' ? `part:${hit.ref}` : pointAnchor(bx, by));
        } else onSelectRef.current(hit);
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
      <div ref={host} className={`board-canvas${commentMode ? ' commenting' : ''}`} role="img" aria-label="Board layout" />
      {overlay && scene.current ? <div className="board-overlay">{overlay((p) => scene.current!.toScreen(p))}</div> : null}
      <nav className="layer-rail" aria-label="Layers">
        {['all', ...order].map((l) => (
          <button key={l} className={l === layer ? 'on' : ''} aria-pressed={l === layer} onClick={() => onLayer(l)}>
            <span className="swatch" data-layer={l} />{layerLabel(l)}
          </button>
        ))}

      </nav>
      {/* One row, so a wider button (comment mode, a running job) pushes the others along instead of covering them. */}
      <div className="board-actions">
        {tools ? <div className="board-tools">{tools}</div> : null}
        <button className={`tb comment-btn${commentMode ? ' solid' : ''}`} aria-pressed={commentMode} data-tip="Comment on a spot or part · C"
          onClick={() => onCommentMode?.(!commentMode)}>{commentMode ? 'Click to place · Esc' : 'Comment'}</button>
        <button className="tb fit" data-tip="Fit the board · 0   Layers · [ ]" onClick={() => scene.current?.fit()}>Fit</button>
      </div>
    </div>
  );
}
