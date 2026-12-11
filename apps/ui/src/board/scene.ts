/** WebGL board scene (PixiJS 8). Board millimetres are world units; the view zooms and pans the world. */
import { Application, Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import type { Board, Change, Field, Footprint, Pt, Selection, Track, Via } from '../types';
import { diffBoards, GLIDE, routeDelays, SETTLE } from './animate';
import { layerOrder, layerStyle, layerTint } from './layers';
import { contour, fieldColor } from '../viz/contour';
import { fieldLayer, type Marks, NO_MARKS } from '../viz/marks';

const deg = Math.PI / 180;
const C = { warn: 0xd9b76e, board: 0x0c0d0f, edge: 0x2a2d31, body: 0x111316, bodyLine: 0x3a3e44, label: 0x9a9ea5, white: 0xececec, bad: 0xe5675f, via: 0x7d828a };

/** Board point -> footprint-local point (inverse of KiCad's counter-clockwise rotation, y down). */
function toLocal(f: Footprint, [x, y]: Pt): Pt {
  const dx = x - f.x_mm;
  const dy = y - f.y_mm;
  const c = Math.cos(-f.rot_deg * deg);
  const s = Math.sin(-f.rot_deg * deg);
  return [dx * c + dy * s, -dx * s + dy * c];
}
function rectPoly(cx: number, cy: number, w: number, h: number, rot_deg: number): number[] {
  const c = Math.cos(rot_deg * deg);
  const s = Math.sin(rot_deg * deg);
  return ([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]] as Pt[]).flatMap(([x, y]) => [cx + x * c + y * s, cy - x * s + y * c]);
}
/** Sutherland–Hodgman: a polygon clipped to an axis-aligned rectangle (marks stay on the board). */
export function clipToRect(poly: Pt[], [x0, y0, x1, y1]: [number, number, number, number]): Pt[] {
  const edges: [(p: Pt) => boolean, (a: Pt, b: Pt) => Pt][] = [
    [(p) => p[0] >= x0, (a, b) => [x0, a[1] + ((b[1] - a[1]) * (x0 - a[0])) / (b[0] - a[0])]],
    [(p) => p[0] <= x1, (a, b) => [x1, a[1] + ((b[1] - a[1]) * (x1 - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= y0, (a, b) => [a[0] + ((b[0] - a[0]) * (y0 - a[1])) / (b[1] - a[1]), y0]],
    [(p) => p[1] <= y1, (a, b) => [a[0] + ((b[0] - a[0]) * (y1 - a[1])) / (b[1] - a[1]), y1]],
  ];
  let out = poly;
  for (const [inside, cut] of edges) {
    const src = out;
    out = [];
    src.forEach((cur, i) => {
      const prev = src[(i + src.length - 1) % src.length]!;
      if (inside(cur)) { if (!inside(prev)) out.push(cut(prev, cur)); out.push(cur); }
      else if (inside(prev)) out.push(cut(prev, cur));
    });
  }
  return out;
}
function lighten(c: number, k: number): number {
  const ch = (sh: number) => Math.round(((c >> sh) & 255) + (255 - ((c >> sh) & 255)) * k);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}
function dashed(g: Graphics, a: Pt, b: Pt, dash: number, gap: number): void {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!len) return;
  const ux = (b[0] - a[0]) / len;
  const uy = (b[1] - a[1]) / len;
  for (let d = 0; d < len; d += dash + gap) {
    const e = Math.min(len, d + dash);
    g.moveTo(a[0] + ux * d, a[1] + uy * d).lineTo(a[0] + ux * e, a[1] + uy * e);
  }
}

interface FpView { root: Container; pads: Map<string, Graphics>; fp: Footprint }
/** One running animation. `owner` is what it draws on: once that is destroyed (the board redrew), it ends unrun. */
export interface Tween { t0: number; delay?: number; dur: number; ease: (t: number) => number; step: (p: number) => void; done?: () => void; owner?: { destroyed: boolean } }

/** Advance every animation to `now`; returns the ones still running. */
export function stepTweens(tweens: Tween[], now: number): Tween[] {
  return tweens.filter((t) => {
    if (t.owner?.destroyed) return false;
    const p = Math.max(0, Math.min(1, (now - t.t0) / t.dur));
    t.step(t.ease(p));
    if (p >= 1) { t.done?.(); return false; }
    return true;
  });
}
export interface FocusMark { note: string; ref?: string; x_mm?: number; y_mm?: number; at_ms: number }

export class BoardScene {
  private app = new Application();
  private world = new Container();
  private copper = new Map<string, Container>();
  private viaLayer = new Container();
  private parts = new Container();
  private fps = new Map<string, FpView>();
  private highlight = new Graphics();
  private ghosts = new Graphics();
  private ghostFill = new Graphics();
  private ghostCopper = new Graphics();
  /** Silkscreen references where the board prints them, shown once they are big enough to read. */
  private silk: Container | null = null;
  private silkMinMm = Infinity;
  private ghostLabels = new Container();
  private markG = new Graphics();
  private markLabels = new Container();
  private marks: Marks = NO_MARKS;
  /** The map under the marks: a texture of the field, and its contour lines cached per field and layer. */
  private fieldC = new Container();
  private fieldKey = '';
  private fieldSegs: { level: Field['levels'][number]; segs: [number, number, number, number][] }[] = [];
  private focusMark = new Container();
  private focusRing = new Graphics();
  private focusText = new Text({ text: '', style: { fontFamily: 'JetBrains Mono', fontSize: 12, fill: C.white } });
  private focusBg = new Graphics();
  private tweens: Tween[] = [];
  private board: Board | null = null;
  private layer = 'all';
  private selection: Selection = null;
  private proposals: Change[] = [];
  private focus: FocusMark | null = null;
  private focusAt: Pt | null = null;
  private fitted = false;
  private userMoved = false;
  private ready = false;
  private destroyed = false;
  readonly reducedMotion = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  onViewChange: () => void = () => undefined;

  async init(host: HTMLElement): Promise<void> {
    // Labels are drawn once into textures: load their font first, or they keep a fallback face.
    await loadLabelFont();
    await this.app.init({ resizeTo: host, antialias: true, backgroundAlpha: 0, resolution: Math.min(window.devicePixelRatio || 1, 2), autoDensity: true });
    if (this.destroyed) { this.app.destroy(true); return; }
    host.appendChild(this.app.canvas);
    this.app.stage.addChild(this.world, this.focusMark);
    this.focusMark.addChild(this.focusRing, this.focusBg, this.focusText);
    this.focusText.position.set(18, -9);
    this.app.ticker.add(() => this.tick());
    this.app.renderer.on('resize', () => { if (!this.userMoved) this.fit(); else this.viewChanged(); });
    this.ready = true;
    if (this.board) this.build(this.board);
  }

  destroy(): void {
    this.destroyed = true;
    // Late calls (a resize, an agent's focus) must find the scene not running, not a destroyed renderer.
    const was = this.ready;
    this.ready = false;
    if (was) this.app.destroy(true, { children: true });
  }

  get scale(): number { return this.world.scale.x; }

  /** Screen (CSS px within the canvas) -> board mm. */
  toBoard(sx: number, sy: number): Pt {
    return [(sx - this.world.x) / this.world.scale.x, (sy - this.world.y) / this.world.scale.y];
  }
  toScreen([x, y]: Pt): Pt { return [this.world.x + x * this.world.scale.x, this.world.y + y * this.world.scale.y]; }

  resize(): void {
    if (this.ready) this.app.resize();
  }

  fit(): void {
    if (!this.board || !this.ready) return;
    this.userMoved = false;
    const pts = this.board.outline.flatMap((s) => [s.a, s.b]);
    // Things a map draws past the board (the door magnet) are part of the picture: fit them in too.
    const extra = (this.marks.field?.f.shapes ?? []).flatMap((sh): Pt[] => [[sh.x_mm, sh.y_mm], [sh.x_mm + sh.w_mm, sh.y_mm + sh.h_mm + 2]]);
    const all = pts.length ? [...pts, ...extra] : this.board.footprints.map((f) => [f.x_mm, f.y_mm] as Pt);
    if (!all.length) return;
    const xs = all.map((p) => p[0]);
    const ys = all.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const { width, height } = this.app.screen;
    // Room for the layer rail on the left and the buttons along the top, when the view is big enough to spare it.
    const padX = width > 720 ? 128 : 36;
    const padY = height > 420 ? 60 : 36;
    const s = Math.min((width - 2 * padX) / (x1 - x0 || 1), (height - 2 * padY) / (y1 - y0 || 1));
    this.world.scale.set(s);
    this.world.position.set((width - (x1 - x0) * s) / 2 - x0 * s, (height - (y1 - y0) * s) / 2 - y0 * s);
    this.viewChanged();
  }

  /** Show exactly this board rectangle (mm), as large as fits. */
  fitRect(x0: number, y0: number, x1: number, y1: number): void {
    if (!this.ready) return;
    this.userMoved = true;
    const { width, height } = this.app.screen;
    const s = Math.min(width / (Math.abs(x1 - x0) || 1), height / (Math.abs(y1 - y0) || 1));
    const [lx, ly] = [Math.min(x0, x1), Math.min(y0, y1)];
    this.world.scale.set(s);
    this.world.position.set((width - Math.abs(x1 - x0) * s) / 2 - lx * s, (height - Math.abs(y1 - y0) * s) / 2 - ly * s);
    this.viewChanged();
  }

  zoomAt(sx: number, sy: number, factor: number): void {
    this.userMoved = true;
    const [bx, by] = this.toBoard(sx, sy);
    const s = Math.max(0.5, Math.min(400, this.world.scale.x * factor));
    this.world.scale.set(s);
    this.world.position.set(sx - bx * s, sy - by * s);
    this.viewChanged();
  }

  /** Bring a board point to the middle of the view, zooming in to at least `minScale` px/mm. */
  centerOn(x_mm: number, y_mm: number, minScale = 12): void {
    if (!this.ready) return;
    this.userMoved = true;
    const s = Math.max(this.world.scale.x, minScale);
    const { width, height } = this.app.screen;
    this.world.scale.set(s);
    this.world.position.set(width / 2 - x_mm * s, height / 2 - y_mm * s);
    this.viewChanged();
  }

  panBy(dx: number, dy: number): void {
    this.userMoved = true;
    this.world.position.set(this.world.x + dx, this.world.y + dy);
    this.viewChanged();
  }

  setBoard(next: Board): void {
    const prev = this.board;
    this.board = next;
    if (!this.ready) return;
    this.build(next);
    if (prev) this.animateChange(prev, next);
  }

  setLayer(layer: string): void {
    this.layer = layer;
    this.updateField();
    this.applyLayers();
    this.drawHighlight();
  }

  setSelection(sel: Selection): void {
    this.selection = sel;
    this.drawHighlight();
  }

  setProposals(changes: Change[]): void {
    this.proposals = changes;
    this.drawGhosts();
  }

  setMarks(marks: Marks): void {
    const shapes = (m: Marks) => JSON.stringify(m.field?.f.shapes ?? []);
    const refit = shapes(marks) !== shapes(this.marks) && !this.userMoved && this.fitted;
    this.marks = marks;
    if (refit) this.fit();
    this.updateField();
    this.applyLayers();
    this.drawMarks();
  }

  setFocus(focus: FocusMark | null): void {
    this.focus = focus;
    // Not running yet (drawn by build once it starts) or already closed: nothing to draw on.
    if (!this.ready) return;
    if (!focus || !this.board) { this.focusAt = null; this.placeFocus(); return; }
    const f = focus.ref ? this.board.footprints.find((x) => x.ref === focus.ref) : undefined;
    const target: Pt | null = typeof focus.x_mm === 'number' && typeof focus.y_mm === 'number' ? [focus.x_mm, focus.y_mm] : f ? [f.x_mm, f.y_mm] : null;
    this.focusText.text = focus.note.length > 48 ? focus.note.slice(0, 47) + '…' : focus.note;
    const b = this.focusText.getLocalBounds();
    this.focusBg.clear().roundRect(12, -13, b.width + 14, 26, 5).fill({ color: 0x0c0d0f, alpha: 0.92 }).stroke({ width: 1, color: 0x26292d });
    if (!target) { this.focusAt = null; this.placeFocus(); return; }
    const from = this.focusAt;
    if (!from || this.reducedMotion) { this.focusAt = target; this.placeFocus(); return; }
    this.tween(900, GLIDE, (p) => { this.focusAt = [from[0] + (target[0] - from[0]) * p, from[1] + (target[1] - from[1]) * p]; this.placeFocus(); });
  }

  // ---- building ------------------------------------------------------------------------------------

  private build(board: Board): void {
    const keep = new Set<Container>([this.fieldC, this.highlight, this.ghostFill, this.ghostCopper, this.ghosts, this.ghostLabels, this.markG, this.markLabels]);
    this.world.removeChildren().forEach((c) => { if (!keep.has(c)) c.destroy({ children: true }); });
    this.copper.clear();
    this.fps.clear();
    const base = new Graphics();
    const pts = board.outline.flatMap((s) => [s.a, s.b]);
    if (pts.length) {
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      base.rect(Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)).fill({ color: C.board });
      for (const s of board.outline) base.moveTo(s.a[0], s.a[1]).lineTo(s.b[0], s.b[1]);
      base.stroke({ width: 1, color: C.edge, pixelLine: true });
    }
    this.world.addChild(base);
    // Copper, bottom layer first so the top draws over it.
    for (const name of [...layerOrder(board)].reverse()) {
      const layer = new Container();
      const tint = layerTint(name);
      const g = new Graphics();
      for (const z of board.zones.filter((z) => !z.keepout && z.layer === name && z.outline.length > 2)) {
        g.poly(z.outline.flat()).fill({ color: tint, alpha: 0.05 }).stroke({ width: 1, color: tint, alpha: 0.18, pixelLine: true });
      }
      for (const t of board.tracks) if (t.layer === name) g.moveTo(t.x1_mm, t.y1_mm).lineTo(t.x2_mm, t.y2_mm).stroke({ width: t.width_mm, color: tint, cap: 'round' });
      layer.addChild(g);
      this.copper.set(name, layer);
      this.world.addChild(layer);
    }
    const vias = new Graphics();
    for (const v of board.vias) vias.circle(v.x_mm, v.y_mm, v.size_mm / 2).fill({ color: C.via }).circle(v.x_mm, v.y_mm, v.drill_mm / 2).fill({ color: C.board });
    this.viaLayer = new Container();
    this.viaLayer.addChild(vias);
    this.world.addChild(this.viaLayer, this.fieldC);
    this.parts = new Container();
    for (const f of board.footprints) this.parts.addChild(this.buildFootprint(f));
    this.silk = this.buildSilk(board);
    this.world.addChild(this.buildMarks(board), this.parts, this.silk, this.markG, this.markLabels, this.highlight, this.ghostFill, this.ghostCopper, this.ghosts, this.ghostLabels);
    this.applyLayers();
    this.drawMarks();
    this.drawHighlight();
    this.drawGhosts();
    if (!this.fitted) { this.fit(); this.fitted = true; }
    this.setFocus(this.focus);
  }

  private buildFootprint(f: Footprint): Container {
    const root = new Container();
    root.position.set(f.x_mm, f.y_mm);
    root.rotation = -f.rot_deg * deg;
    const body = new Graphics();
    const court = f.courtyard.map((p) => toLocal(f, p));
    if (court.length > 2) body.poly(court.flat()).fill({ color: C.body, alpha: 0.55 }).stroke({ width: 1, color: f.locked ? 0x5a5e64 : C.bodyLine, pixelLine: true });
    root.addChild(body);
    const pads = new Map<string, Graphics>();
    for (const p of f.pads) {
      const layers = p.layers.includes('*.Cu') ? [...this.copper.keys()] : p.layers.filter((l) => l.endsWith('.Cu'));
      for (const l of layers) {
        let g = pads.get(l);
        if (!g) { g = new Graphics(); pads.set(l, g); root.addChild(g); }
        const [lx, ly] = toLocal(f, [p.x_mm, p.y_mm]);
        const color = lighten(layerTint(l), 0.18);
        if (p.shape === 'circle') g.circle(lx, ly, p.w_mm / 2).fill({ color });
        else g.poly(rectPoly(lx, ly, p.w_mm, p.h_mm, p.rot_deg - f.rot_deg)).fill({ color });
        if (p.drill_mm) g.circle(lx, ly, p.drill_mm / 2).fill({ color: C.board });
      }
    }
    if (court.length > 2) {
      const xs = court.map((p) => p[0]);
      const ys = court.map((p) => p[1]);
      const size = Math.max(0.45, Math.min(1.6, Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 0.32));
      const label = new Text({ text: f.ref, style: { fontFamily: 'JetBrains Mono', fontSize: 48, fill: C.label } });
      label.anchor.set(0.5);
      label.scale.set(size / 48);
      label.rotation = f.rot_deg * deg; // keep text upright on the board
      label.alpha = 0.85;
      root.addChild(label);
    }
    this.fps.set(f.ref, { root, pads, fp: f });
    return root;
  }

  private applyLayers(): void {
    // While results are drawn on the board, the copper steps back so they read.
    const k = this.marks.field ? 0.3 : this.marks.parts.length || this.marks.nets.length ? 0.4 : 1;
    for (const [name, c] of this.copper) c.alpha = layerStyle(name, this.layer).alpha * k;
    for (const v of this.fps.values()) for (const [name, g] of v.pads) g.alpha = layerStyle(name, this.layer).alpha;
    this.viaLayer.alpha = (this.layer === 'all' ? 1 : 0.6) * k;
  }

  private updateField(): void {
    const mf = this.marks.field;
    const name = mf ? fieldLayer(mf.f, this.layer) : 'top';
    const key = mf ? `${mf.f.kind}:${mf.f.x0_mm}:${mf.f.y0_mm}:${mf.f.rows}x${mf.f.cols}:${mf.f.max}:${name}` : '';
    if (key === this.fieldKey) return;
    this.fieldKey = key;
    this.fieldC.removeChildren().forEach((c) => c.destroy({ texture: true, textureSource: true } as never));
    this.fieldSegs = [];
    if (!mf || typeof document === 'undefined') return;
    const f = mf.f;
    const vals = f.layers.find((l) => l.name === name)?.values ?? [];
    const canvas = document.createElement('canvas');
    canvas.width = f.cols;
    canvas.height = f.rows;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(f.cols, f.rows);
    vals.forEach((v, i) => {
      if (v === null) return;
      const [r, g, b, a] = fieldColor(f, v);
      img.data.set([r, g, b, Math.round(255 * a)], i * 4);
    });
    ctx.putImageData(img, 0, 0);
    const tex = Texture.from(canvas);
    tex.source.scaleMode = 'linear';
    const sprite = new Sprite(tex);
    sprite.position.set(f.x0_mm, f.y0_mm);
    sprite.scale.set(f.cell_mm);
    this.fieldC.addChild(sprite);
    // Contours need area to read; on a rail's thin tracks they break into stray labels, so the legend carries the levels.
    this.fieldSegs = f.kind === 'voltage' ? [] : f.levels.map((level) => ({ level, segs: contour(f, name, level.value) })).filter((c) => c.segs.length);
  }

  private drawMarks(): void {
    const g = this.markG.clear();
    this.markLabels.removeChildren().forEach((c) => c.destroy());
    const b = this.board;
    if (!b) return;
    const px = 1 / this.scale;
    const bx = b.outline.flatMap((sg) => [sg.a[0], sg.b[0]]);
    const by = b.outline.flatMap((sg) => [sg.a[1], sg.b[1]]);
    const rect: [number, number, number, number] = bx.length ? [Math.min(...bx), Math.min(...by), Math.max(...bx), Math.max(...by)] : [-1e6, -1e6, 1e6, 1e6];
    const outline = (ref: string): number[] | null => {
      const f = b.footprints.find((x) => x.ref === ref);
      if (!f) return null;
      if (f.courtyard.length > 2) { const c = clipToRect(f.courtyard, rect); return c.length > 2 ? c.flat() : null; }
      if (!f.pads.length) return null;
      const xs = f.pads.flatMap((p) => [p.x_mm - p.w_mm / 2, p.x_mm + p.w_mm / 2]);
      const ys = f.pads.flatMap((p) => [p.y_mm - p.h_mm / 2, p.y_mm + p.h_mm / 2]);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      return [x0, y0, x1, y0, x1, y1, x0, y1];
    };
    const placed: Pt[] = [];
    // The visible board rectangle, and each part's box, so map labels stay on screen and off parts.
    // Before the renderer is up there is no screen yet: treat the whole plane as in view.
    const { width: sw, height: sh } = this.ready ? this.app.screen : { width: 0, height: 0 };
    const [v0, v1]: [Pt, Pt] = this.ready ? [this.toBoard(0, 0), this.toBoard(sw, sh)] : [[-1e6, -1e6], [1e6, 1e6]];
    const view: [number, number, number, number] = [v0[0], v0[1], v1[0], v1[1]];
    const courts = b.footprints.filter((f) => f.courtyard.length > 2).map((f): [number, number, number, number] => {
      const xs = f.courtyard.map((q) => q[0]);
      const ys = f.courtyard.map((q) => q[1]);
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    });
    const free = (at: Pt, w: number): boolean => !placed.some(([x, y]) => Math.abs(x - at[0]) < w * px && Math.abs(y - at[1]) < 16 * px);
    type Box = [number, number, number, number];
    // A label's box on the board (monospace: 0.6 em a character).
    const boxOf = (text: string, size: number, at: Pt, anchor: [number, number]): Box => {
      const [w, h] = [text.length * size * 0.6 * px, size * 1.2 * px];
      const [x, y] = [at[0] - anchor[0] * w, at[1] - anchor[1] * h];
      return [x, y, x + w, y + h];
    };
    const hits = (a: Box, c: Box) => a[0] < c[2] && c[0] < a[2] && a[1] < c[3] && c[1] < a[3];
    const boxes: Box[] = [];
    const label = (text: string, at: Pt, size: number, alpha: number, anchor: [number, number] = [0, 1]): void => {
      const t = new Text({ text, style: { fontFamily: 'JetBrains Mono', fontSize: 48, fill: C.white } });
      t.anchor.set(...anchor);
      t.scale.set((size * px) / 48);
      t.position.set(at[0], at[1]);
      t.alpha = alpha;
      // A faint backing in the board's colour, so a label stays readable where lines cross it.
      const [x0, y0, x1, y1] = boxOf(text, size, at, anchor);
      const back = new Graphics().roundRect(x0 - 3 * px, y0 - 1.5 * px, x1 - x0 + 6 * px, y1 - y0 + 3 * px, 3 * px).fill({ color: C.board, alpha: 0.72 });
      this.markLabels.addChild(back, t);
    };
    for (const sh of this.marks.field?.f.shapes ?? []) {
      g.rect(sh.x_mm, sh.y_mm, sh.w_mm, sh.h_mm).fill({ color: C.white, alpha: 0.12 }).stroke({ width: 1.5 * px, color: C.white, alpha: 0.95 });
      const spot: Pt = [sh.x_mm + sh.w_mm / 2, sh.y_mm + sh.h_mm + 6 * px];
      placed.push(spot);
      boxes.push(boxOf(sh.label, 10.5, spot, [0.5, 0]));
      label(sh.label, spot, 10.5, 0.9, [0.5, 0]);
    }
    // Map contours: one hairline per level, labelled once where the line is furthest right (inside the view).
    this.fieldSegs.forEach(({ level, segs }, i) => {
      const strong = i === this.fieldSegs.length - 1 || /closes|opens/.test(level.label);
      for (const [x1, y1, x2, y2] of segs) g.moveTo(x1, y1).lineTo(x2, y2);
      g.stroke({ width: (strong ? 1.5 : 1) * px, color: C.white, alpha: strong ? 0.95 : 0.55 });
      // Labelled once, at the line's top, left, bottom or right: the first spot in view, off parts and other labels.
      const ends = segs.flatMap(([x1, y1, x2, y2]): Pt[] => [[x1, y1], [x2, y2]]);
      const by = (k: (p: Pt) => number) => ends.reduce((a, c) => (k(c) < k(a) ? c : a));
      type Try = { at: Pt; anchor: [number, number] };
      const tries: Try[] = ([
        { at: by((p) => p[1]), anchor: [0.5, 1] }, { at: by((p) => p[0]), anchor: [1, 0.5] },
        { at: by((p) => -p[1]), anchor: [0.5, 0] }, { at: by((p) => -p[0]), anchor: [0, 0.5] },
      ] as Try[]).map(({ at, anchor }) => ({ at: [at[0] + (anchor[0] - 0.5) * -6 * px, at[1] + (anchor[1] - 0.5) * -6 * px] as Pt, anchor }));
      const box = (t: Try) => boxOf(level.label, 10.5, t.at, t.anchor);
      const inView = (t: Try) => { const [x0, y0, x1, y1] = box(t); return x0 > view[0] && x1 < view[2] && y0 > view[1] && y1 < view[3]; };
      const clear = (t: Try) => !boxes.some((c) => hits(box(t), c));
      const offParts = (t: Try) => !courts.some((c) => hits(box(t), c));
      const pick = tries.find((t) => inView(t) && clear(t) && offParts(t)) ?? tries.find((t) => inView(t) && clear(t));
      if (pick) { boxes.push(box(pick)); placed.push(pick.at); label(level.label, pick.at, 10.5, strong ? 1 : 0.75, pick.anchor); }
    });
    for (const n of this.marks.nets) {
      for (const t of b.tracks) if (t.net === n.name) g.moveTo(t.x1_mm, t.y1_mm).lineTo(t.x2_mm, t.y2_mm).stroke({ width: t.width_mm + 0.06, color: C.white, cap: 'round', alpha: 0.95 });
      for (const f of b.footprints) for (const p of f.pads) if (p.net === n.name) g.poly(rectPoly(p.x_mm, p.y_mm, p.w_mm, p.h_mm, p.rot_deg)).fill({ color: C.white, alpha: 0.9 });
      for (const v of b.vias) if (v.net === n.name) g.circle(v.x_mm, v.y_mm, v.size_mm / 2).fill({ color: C.white, alpha: 0.9 });
      for (const z of b.zones) if (z.net === n.name && z.outline.length > 2) g.poly(z.outline.flat()).fill({ color: C.white, alpha: 0.1 });
    }
    const labels: { p: Marks['parts'][number]; poly: number[] }[] = [];
    // Selected parts draw last, on top.
    for (const p of [...this.marks.parts].sort((a, c) => Number(a.on) - Number(c.on))) {
      const poly = outline(p.ref);
      if (!poly) continue;
      const color = p.tone === 'bad' ? C.bad : C.white;
      const fill = p.tone === 'heat' ? 0.05 + 0.3 * p.weight : p.tone === 'bad' ? 0.14 : 0.08;
      g.poly(poly).fill({ color, alpha: fill }).stroke({ width: (p.on ? 2.5 : 1.25) * px, color, alpha: p.on ? 1 : p.tone === 'heat' ? 0.35 + 0.6 * p.weight : 0.85 });
      if (p.label && (p.on || p.weight >= 0.5)) labels.push({ p, poly });
    }
    // Labels: selected first, then the biggest; one per spot, so none sits on another.
    for (const { p, poly } of labels.sort((a, c) => Number(c.p.on) - Number(a.p.on) || c.p.weight - a.p.weight)) {
      const xs = poly.filter((_, i) => i % 2 === 0);
      const ys = poly.filter((_, i) => i % 2 === 1);
      const at: Pt = [Math.max(...xs) + 4 * px, Math.min(...ys) - 2 * px];
      if (placed.some(([x, y]) => Math.abs(x - at[0]) < 70 * px && Math.abs(y - at[1]) < 16 * px)) continue;
      placed.push(at);
      const t = new Text({ text: p.label!, style: { fontFamily: 'JetBrains Mono', fontSize: 48, fill: C.white } });
      t.anchor.set(0, 1);
      t.scale.set((p.on ? 12 : 10.5) * px / 48);
      t.position.set(at[0], at[1]);
      t.alpha = p.on ? 1 : 0.8;
      this.markLabels.addChild(t);
    }
    for (const r of [...this.marks.rings].sort((a, c) => Number(a.on) - Number(c.on))) {
      const color = r.tone === 'bad' ? C.bad : C.warn;
      g.circle(r.x_mm, r.y_mm, (r.on ? 11 : 6) * px).stroke({ width: (r.on ? 2.5 : 1.5) * px, color, alpha: r.on ? 1 : 0.8 });
      if (r.on) g.circle(r.x_mm, r.y_mm, 2.5 * px).fill({ color });
    }
  }

  private drawHighlight(): void {
    const g = this.highlight.clear();
    const b = this.board;
    const sel = this.selection;
    if (!b || !sel) return;
    if (sel.kind === 'part') {
      const f = b.footprints.find((x) => x.ref === sel.ref);
      if (!f) return;
      if (f.courtyard.length > 2) g.poly(f.courtyard.flat()).stroke({ width: 1.5 / this.scale, color: C.white, alpha: 0.95 });
    } else {
      const tracks = sel.kind === 'net' ? b.tracks.filter((t) => t.net === sel.name) : b.tracks.filter((t) => t.uuid === sel.uuid);
      for (const t of tracks) g.moveTo(t.x1_mm, t.y1_mm).lineTo(t.x2_mm, t.y2_mm).stroke({ width: t.width_mm + 0.08, color: C.white, cap: 'round', alpha: this.layer === 'all' || t.layer === this.layer ? 0.95 : 0.45 });
      if (sel.kind === 'net') {
        for (const f of b.footprints) for (const p of f.pads) if (p.net === sel.name) g.poly(rectPoly(p.x_mm, p.y_mm, p.w_mm, p.h_mm, p.rot_deg)).fill({ color: C.white, alpha: 0.9 });
        for (const v of b.vias) if (v.net === sel.name) g.circle(v.x_mm, v.y_mm, v.size_mm / 2).fill({ color: C.white, alpha: 0.9 });
      }
    }
  }

  private drawGhosts(): void {
    const g = this.ghosts.clear();
    this.ghostFill.clear();
    const cu = this.ghostCopper.clear();
    this.ghostLabels.removeChildren().forEach((c) => c.destroy());
    const b = this.board;
    if (!b) return;
    const px = 1 / this.scale;
    const label = (text: string, x: number, y: number, size: number, alpha = 0.9) => {
      const t = new Text({ text, style: { fontFamily: 'JetBrains Mono', fontSize: 48, fill: C.white } });
      t.anchor.set(0.5);
      t.scale.set(size / 48);
      t.position.set(x, y);
      t.alpha = alpha;
      this.ghostLabels.addChild(t);
    };
    const rect = (x0: number, y0: number, x1: number, y1: number) => {
      const c: Pt[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
      c.forEach((a, i) => dashed(g, a, c[(i + 1) % 4]!, 4 * px, 3 * px));
    };
    const removed: { tracks: Track[]; vias: Via[] } = { tracks: [], vias: [] };
    for (const ch of this.proposals) {
      // A layout job's result (or one running now) has too many edits for arrows and labels: new copper is drawn as copper.
      const many = ch.id === 'job' || ch.ops.length > 30;
      for (const op of ch.ops) {
        if (op.kind === 'move_part') {
          const f = b.footprints.find((x) => x.ref === op.ref);
          if (!f || f.courtyard.length < 3) continue;
          // Going to the other side mirrors the part: its own y changes sign (as KiCad flips it).
          const flips = !!op.side && (op.side === 'bottom') !== (f.layer === 'B.Cu');
          const local = f.courtyard.map((p) => toLocal(f, p)).map(([x, y]) => [x, flips ? -y : y] as Pt);
          const c = Math.cos(op.rot_deg * deg);
          const s = Math.sin(op.rot_deg * deg);
          const moved = local.map(([x, y]) => [op.x_mm + x * c + y * s, op.y_mm - x * s + y * c] as Pt);
          moved.forEach((a, i) => dashed(g, a, moved[(i + 1) % moved.length]!, 5 * px, 4 * px));
          // What an agent is only trying, or a job is still working on, gets a soft fill so even a small part shows.
          if (ch.id === 'trying' || ch.id === 'job') this.ghostFill.poly(moved.flat()).fill({ color: C.white, alpha: ch.id === 'job' ? 0.1 : 0.14 });
          if (!many) {
            dashed(g, [f.x_mm, f.y_mm], [op.x_mm, op.y_mm], 2 * px, 4 * px);
            label(ch.id === 'trying' ? `${op.ref} ?` : op.ref, op.x_mm, op.y_mm, Math.max(0.45, 11 * px));
          }
        } else if (op.kind === 'add_track') {
          if (many) cu.moveTo(op.x1_mm, op.y1_mm).lineTo(op.x2_mm, op.y2_mm).stroke({ width: op.width_mm, color: layerTint(op.layer), alpha: 0.95, cap: 'round' });
          else dashed(g, [op.x1_mm, op.y1_mm], [op.x2_mm, op.y2_mm], 5 * px, 4 * px);
        } else if (op.kind === 'add_via') {
          cu.circle(op.x_mm, op.y_mm, op.size_mm / 2).fill({ color: C.white, alpha: 0.9 }).circle(op.x_mm, op.y_mm, op.drill_mm / 2).fill({ color: C.board });
        } else if (op.kind === 'delete_track') {
          const t = b.tracks.find((x) => x.uuid === op.uuid);
          if (t) { removed.tracks.push(t); if (!many) dashed(g, [t.x1_mm, t.y1_mm], [t.x2_mm, t.y2_mm], 3 * px, 3 * px); }
        } else if (op.kind === 'delete_via') {
          const v = b.vias.find((x) => x.uuid === op.uuid);
          if (v) removed.vias.push(v);
        } else if (op.kind === 'move_ref_text') {
          const f = b.footprints.find((x) => x.ref === op.ref);
          const size = f?.ref_text?.size_mm ?? 0.8;
          const w = 0.72 * size * op.ref.length;
          rect(op.x_mm - w / 2, op.y_mm - size / 2, op.x_mm + w / 2, op.y_mm + size / 2);
          // A label only once it is big enough to read; smaller, the box alone says where it goes.
          if (size / px >= 9) label(op.ref, op.x_mm, op.y_mm, size * 0.9, op.layer ? 0.45 : 0.9);
          if (f?.ref_text) dashed(g, [f.ref_text.x_mm, f.ref_text.y_mm], [op.x_mm, op.y_mm], 2 * px, 3 * px);
        } else if (op.kind === 'set_outline') {
          // A new outline (a placement that grew the board): drawn dashed, with its size.
          rect(op.x0_mm, op.y0_mm, op.x1_mm, op.y1_mm);
          label(`${(op.x1_mm - op.x0_mm).toFixed(1)} × ${(op.y1_mm - op.y0_mm).toFixed(1)} mm`, (op.x0_mm + op.x1_mm) / 2, op.y0_mm - Math.max(0.8, 14 * px), Math.max(0.6, 11 * px), 0.8);
        } else if (op.kind === 'set_marks') {
          for (const r of op.rects) {
            rect(r.x0_mm, r.y0_mm, r.x1_mm, r.y1_mm);
            if (r.label) label(r.label, (r.x0_mm + r.x1_mm) / 2, (r.y0_mm + r.y1_mm) / 2, Math.max(0.4, 9 * px), 0.75);
          }
        }
      }
    }
    g.stroke({ width: 1.5 * px, color: C.white, alpha: 0.9 });
    for (const t of removed.tracks) g.moveTo(t.x1_mm, t.y1_mm).lineTo(t.x2_mm, t.y2_mm).stroke({ width: t.width_mm, color: C.bad, alpha: 0.35, cap: 'round' });
    for (const v of removed.vias) g.circle(v.x_mm, v.y_mm, v.size_mm / 2).fill({ color: C.bad, alpha: 0.35 });
  }

  private buildSilk(board: Board): Container {
    const c = new Container();
    this.silkMinMm = Infinity;
    for (const f of board.footprints) {
      const r = f.ref_text;
      if (!r || r.hidden || !r.layer.endsWith('SilkS')) continue;
      const t = new Text({ text: f.ref, style: { fontFamily: 'JetBrains Mono', fontSize: 48, fill: C.white } });
      t.anchor.set(0.5);
      t.scale.set((r.size_mm * 0.9) / 48);
      t.position.set(r.x_mm, r.y_mm);
      t.alpha = 0.7;
      c.addChild(t);
      this.silkMinMm = Math.min(this.silkMinMm, r.size_mm);
    }
    c.visible = this.silkMinMm * this.scale >= 9;
    return c;
  }

  /** Drawings layout jobs keep on the board (housing and keep-out marks): faint outlines with their labels. */
  private buildMarks(board: Board): Container {
    const c = new Container();
    const g = new Graphics();
    for (const m of board.marks ?? []) g.rect(m.x0_mm, m.y0_mm, m.x1_mm - m.x0_mm, m.y1_mm - m.y0_mm);
    g.stroke({ width: 1, color: C.label, alpha: 0.6, pixelLine: true });
    c.addChild(g);
    for (const m of board.marks ?? []) {
      if (!m.label) continue;
      const t = new Text({ text: m.label, style: { fontFamily: 'JetBrains Mono', fontSize: 48, fill: C.label } });
      t.anchor.set(0.5, 0);
      t.scale.set(1.0 / 48);
      t.position.set((m.x0_mm + m.x1_mm) / 2, m.y0_mm + 0.3);
      t.alpha = 0.75;
      c.addChild(t);
    }
    return c;
  }

  private placeFocus(): void {
    this.focusMark.visible = !!this.focusAt;
    if (!this.focusAt || !this.ready) return;
    const [sx, sy] = this.toScreen(this.focusAt);
    this.focusMark.position.set(sx, sy);
    // Keep the label on screen: put it on the left of the ring near the right edge.
    const w = this.focusText.getLocalBounds().width + 14;
    const flip = sx + 12 + w > this.app.screen.width - 8;
    // Flipped, it also goes above the ring so it never covers what the agent is pointing at (or trying) to the left.
    this.focusBg.position.set(flip ? -(w + 4) : 0, flip ? -26 : 0);
    this.focusText.position.set(flip ? -(w + 4) + 18 : 18, flip ? -35 : -9);
    this.focusRing.clear().circle(0, 0, 6).stroke({ width: 1.5, color: C.white });
  }

  private viewChanged(): void {
    if (this.silk) this.silk.visible = this.silkMinMm * this.scale >= 9;
    this.placeFocus();
    this.drawMarks();
    this.drawGhosts();
    this.drawHighlight();
    this.onViewChange();
  }

  // ---- motion --------------------------------------------------------------------------------------

  private tween(dur: number, ease: (t: number) => number, step: (p: number) => void, done?: () => void, delay = 0, owner?: { destroyed: boolean }): void {
    if (this.reducedMotion) { step(1); done?.(); return; }
    this.tweens.push({ t0: performance.now() + delay, dur, ease, step, ...(done ? { done } : {}), ...(owner ? { owner } : {}) });
    step(0);
  }

  private tick(): void {
    if (this.tweens.length) this.tweens = stepTweens(this.tweens, performance.now());
  }

  private animateChange(prev: Board, next: Board): void {
    const d = diffBoards(prev, next);
    for (const m of d.moved) {
      const v = this.fps.get(m.ref);
      if (!v) continue;
      const [fx, fy, fr] = m.from;
      const [tx, ty, tr] = m.to;
      const turn = ((tr - fr) % 360 + 540) % 360 - 180;
      this.tween(1100, GLIDE, (p) => {
        v.root.position.set(fx + (tx - fx) * p, fy + (ty - fy) * p);
        v.root.rotation = -(fr + turn * p) * deg;
      }, undefined, 0, v.root);
    }
    const delays = routeDelays(d.added);
    for (const t of d.added) this.drawIn(t, delays.get(t.uuid) ?? 0);
    for (const t of d.removed) this.fadeOut(t);
  }

  private drawIn(t: Track, delay = 0): void {
    const layer = this.copper.get(t.layer);
    if (!layer) return;
    const g = new Graphics();
    // Hide the track in the static layer graphics by drawing over it with the board colour first.
    const mask = new Graphics().moveTo(t.x1_mm, t.y1_mm).lineTo(t.x2_mm, t.y2_mm).stroke({ width: t.width_mm + 0.02, color: C.board, cap: 'round' });
    layer.addChild(mask);
    layer.addChild(g);
    this.tween(delay ? 420 : 1200, SETTLE, (p) => {
      g.clear().moveTo(t.x1_mm, t.y1_mm).lineTo(t.x1_mm + (t.x2_mm - t.x1_mm) * p, t.y1_mm + (t.y2_mm - t.y1_mm) * p).stroke({ width: t.width_mm, color: lighten(layerTint(t.layer), 0.35 * (1 - p)), cap: 'round' });
    }, () => { mask.destroy(); }, delay, g);
  }

  private fadeOut(t: Track): void {
    const layer = this.copper.get(t.layer);
    if (!layer) return;
    const g = new Graphics().moveTo(t.x1_mm, t.y1_mm).lineTo(t.x2_mm, t.y2_mm).stroke({ width: t.width_mm, color: layerTint(t.layer), cap: 'round' });
    layer.addChild(g);
    this.tween(400, SETTLE, (p) => { g.alpha = 1 - p; }, () => g.destroy(), 0, g);
  }
}

/** The board's label font, loaded before anything is drawn. Gives up after 3 s rather than block the board. */
export async function loadLabelFont(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts?.load) return;
  await Promise.race([
    Promise.all(['400 48px "JetBrains Mono"', '500 12px "JetBrains Mono"'].map((f) => document.fonts.load(f))).catch(() => undefined),
    new Promise((r) => setTimeout(r, 3000)),
  ]);
}
