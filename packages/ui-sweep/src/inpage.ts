/**
 * Runs inside the page (added as an init script, so it must not import anything). It tells the sweep when
 * the page has settled and measures the screen against rules that need no per-feature test.
 */

export type Box = { x: number; y: number; w: number; h: number };
export type Seen = {
  signature: string;
  title: string;
  covered: { selector: string; by: string; box: Box; inLayer: boolean }[];
  clipped: { selector: string; text: string; box: Box; axis: 'x' | 'y'; ellipsis: boolean; explained: boolean }[];
  offscreen: { selector: string; box: Box }[];
  hscroll: number;
  textOverlap: { a: string; b: string; text: string; box: Box }[];
  colors: { value: string; prop: string; selector: string; count: number; box: Box }[];
  pass: { selector: string; text: string; box: Box; board?: string; context: string }[];
  brokenImages: { selector: string; src: string; box: Box }[];
};

export function installSweep() {
  const w = window as unknown as Record<string, unknown>;
  if (w.__sweepInstalled) return;
  w.__sweepInstalled = true;

  const IGNORE = '[data-sweep-ignore], .board-canvas, canvas';
  const INTERACTIVE = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=menuitem], [role=tab], [role=link], [role=checkbox], [role=switch], [role=option], [tabindex]:not([tabindex="-1"])';
  const LAYER = '[role=menu], [role=listbox], [role=dialog], [role=tooltip], [role=alertdialog], [popover]';

  const box = (r: DOMRect): Box => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const c = el as Element & { checkVisibility?: (o: object) => boolean };
    return c.checkVisibility ? c.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : true;
  };
  const inView = (r: DOMRect) => r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  /** What of a box can actually be seen: cut by every ancestor (and the element itself) that clips overflow. */
  const clipBy = (r: DOMRect, from: Element | null): DOMRect => {
    let x0 = r.left, y0 = r.top, x1 = r.right, y1 = r.bottom;
    for (let p = from; p && p !== document.documentElement; p = p.parentElement) {
      const st = getComputedStyle(p);
      if (st.overflowX === 'visible' && st.overflowY === 'visible') continue;
      const c = p.getBoundingClientRect();
      if (st.overflowX !== 'visible') { x0 = Math.max(x0, c.left); x1 = Math.min(x1, c.right); }
      if (st.overflowY !== 'visible') { y0 = Math.max(y0, c.top); y1 = Math.min(y1, c.bottom); }
    }
    return new DOMRect(x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0));
  };
  /** Opacity as drawn, ancestors included: below this an element is fading in or out. */
  const opacity = (el: Element) => { let o = 1; for (let p: Element | null = el; p; p = p.parentElement) o *= parseFloat(getComputedStyle(p).opacity || '1'); return o; };

  function selectorOf(el: Element): string {
    const parts: string[] = [];
    let e: Element | null = el;
    for (let i = 0; e && i < 4 && e !== document.body; i++, e = e.parentElement) {
      let p = e.tagName.toLowerCase();
      if (e.id) { parts.unshift(`${p}#${e.id}`); break; }
      const label = e.getAttribute('aria-label') ?? e.getAttribute('data-board') ?? e.getAttribute('data-tip');
      const role = e.getAttribute('role');
      if (role) p += `[role=${role}]`;
      if (label && i === 0) p += `[${e.hasAttribute('aria-label') ? 'aria-label' : e.hasAttribute('data-board') ? 'data-board' : 'data-tip'}="${label.slice(0, 40)}"]`;
      const cls = [...e.classList].filter((c) => !/^(is-|active|hover|open)/.test(c)).slice(0, 2);
      if (cls.length) p += '.' + cls.join('.');
      parts.unshift(p);
    }
    return parts.join(' > ');
  }

  function signature(): string {
    const bits = new Set<string>();
    for (const el of document.querySelectorAll(`${INTERACTIVE}, ${LAYER}, h1, h2, h3, [data-state], [aria-expanded=true], [aria-selected=true]`)) {
      if (!shown(el)) continue;
      const cls = [...el.classList].slice(0, 2).join('.');
      bits.add(`${el.tagName}.${el.getAttribute('role') ?? ''}.${cls}.${el.getAttribute('aria-expanded') ?? ''}.${el.getAttribute('aria-selected') ?? ''}.${el.getAttribute('data-state') ?? ''}`);
    }
    const s = location.pathname + '|' + [...bits].sort().join(',');
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return `${location.pathname}#${(h >>> 0).toString(36)}`;
  }

  const rgb = (s: string) => { const m = /rgba?\(([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+))?/.exec(s); return m ? { r: +m[1]!, g: +m[2]!, b: +m[3]!, a: m[4] === undefined ? 1 : +m[4] } : null; };
  const isPass = (s: string) => { const c = rgb(s); return !!c && c.a > 0.3 && Math.abs(c.r - 122) + Math.abs(c.g - 203) + Math.abs(c.b - 152) < 30; };
  const ownText = (el: Element) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent ?? '').join('').trim();

  function measure(): Seen {
    const all = [...document.querySelectorAll('body *')].filter((el) => !el.closest(IGNORE) && shown(el));
    const layers = [...document.querySelectorAll(LAYER)].filter(shown);
    const out: Seen = { signature: signature(), title: document.title, covered: [], clipped: [], offscreen: [], hscroll: 0, textOverlap: [], colors: [], pass: [], brokenImages: [] };

    // Controls something else sits on. A layer over another open layer is always wrong (a tip over a menu);
    // anything else covering a control is wrong unless it is an open layer the person asked for.
    for (const el of all.filter((e) => e.matches(INTERACTIVE))) {
      const r = clipBy(el.getBoundingClientRect(), el.parentElement);
      if (r.width < 2 || r.height < 2 || !inView(r)) continue; // scrolled out of its panel
      const myLayer = el.closest(LAYER);
      for (const layer of layers) {
        if (layer === myLayer || layer.contains(el) || el.contains(layer)) continue;
        const L = layer.getBoundingClientRect();
        const ix = Math.max(0, Math.min(r.right, L.right) - Math.max(r.left, L.left));
        const iy = Math.max(0, Math.min(r.bottom, L.bottom) - Math.max(r.top, L.top));
        if (ix * iy > 0.25 * r.width * r.height && myLayer) {
          // Only when the covering layer came later (painted above): compare document order of the layers.
          if (myLayer.compareDocumentPosition(layer) & Node.DOCUMENT_POSITION_FOLLOWING || layer.getAttribute('role') === 'tooltip') {
            out.covered.push({ selector: selectorOf(el), by: selectorOf(layer), box: box(r), inLayer: true });
          }
        }
      }
      if (myLayer) continue;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      // An open layer (menu, dialog) or a full-window backdrop legitimately covers the page under it.
      const backdrop = (e: Element) => { const b = e.getBoundingClientRect(); return b.width >= innerWidth - 2 && b.height >= innerHeight - 2; };
      if (hit && hit !== el && !el.contains(hit) && !hit.contains(el) && !hit.closest(IGNORE) && !hit.closest(LAYER) && !backdrop(hit)) {
        out.covered.push({ selector: selectorOf(el), by: selectorOf(hit), box: box(r), inLayer: false });
      }
    }

    for (const el of all) {
      const text = ownText(el);
      const st = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (text && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') {
        const hidX = /hidden|clip/.test(st.overflowX), hidY = /hidden|clip/.test(st.overflowY);
        // The full text on hover: a tip, title or label on the element or the control around it.
        const tipEl = el.closest('[data-tip], [title], [aria-label]');
        const full = tipEl && (tipEl === el || tipEl.contains(el)) ? (tipEl.getAttribute('data-tip') ?? tipEl.getAttribute('title') ?? tipEl.getAttribute('aria-label') ?? '') : '';
        if (hidX && el.scrollWidth > el.clientWidth + 1) out.clipped.push({ selector: selectorOf(el), text: text.slice(0, 80), box: box(r), axis: 'x', ellipsis: st.textOverflow === 'ellipsis', explained: full.includes(text.slice(0, 20)) });
        else if (hidY && el.scrollHeight > el.clientHeight + 2 && st.webkitLineClamp === 'none') out.clipped.push({ selector: selectorOf(el), text: text.slice(0, 80), box: box(r), axis: 'y', ellipsis: false, explained: false });
      }
      if (el.matches(INTERACTIVE) && (r.right > innerWidth + 1 || r.left < -1)) {
        let p = el.parentElement, scrolls = false;
        for (; p; p = p.parentElement) { const s = getComputedStyle(p); if (/auto|scroll/.test(s.overflowX)) { scrolls = true; break; } }
        if (!scrolls) out.offscreen.push({ selector: selectorOf(el), box: box(r) });
      }
      // A mark drawn grey (grayscale filter) or faded far down does not read as pass on screen.
      const greyed = () => { for (let p: Element | null = el; p; p = p.parentElement) if (/grayscale\((1|100%)\)/.test(getComputedStyle(p).filter)) return true; return opacity(el) < 0.4; };
      if (((st.color && text && isPass(st.color)) || isPass(st.backgroundColor) || (parseFloat(st.borderLeftWidth) >= 2 && isPass(st.borderLeftColor))) && !greyed()) {
        // What the mark is about: the nearest tip or control around it, and the board card it sits in.
        const around = el.closest('[data-tip]')?.getAttribute('data-tip') ?? el.closest('button, a, li, [role=row], [role=img]')?.textContent ?? el.parentElement?.textContent ?? '';
        out.pass.push({ selector: selectorOf(el), text: (text || (el.textContent ?? '')).trim().slice(0, 60), box: box(r), board: el.closest('[data-board]')?.getAttribute('data-board') ?? undefined, context: around.replace(/\s+/g, ' ').trim().slice(0, 120) });
      }
      if (el.tagName === 'IMG') { const i = el as HTMLImageElement; if (i.complete && i.naturalWidth === 0) out.brokenImages.push({ selector: selectorOf(el), src: i.src.replace(/token=[^&]+/, 'token=…'), box: box(r) }); }
    }
    out.hscroll = Math.max(0, document.documentElement.scrollWidth - innerWidth);

    // Colours as drawn: text colour where there is text, backgrounds and borders that show.
    const colors = new Map<string, Seen['colors'][number]>();
    const note = (value: string, prop: string, el: Element) => {
      const c = rgb(value); if (!c || c.a < 0.05) return;
      const k = `${value}|${prop}`; const had = colors.get(k);
      if (had) had.count++; else colors.set(k, { value, prop, selector: selectorOf(el), count: 1, box: box(el.getBoundingClientRect()) });
    };
    for (const el of all.slice(0, 3000)) {
      const st = getComputedStyle(el);
      if (ownText(el)) note(st.color, 'color', el);
      note(st.backgroundColor, 'background', el);
      if (parseFloat(st.borderTopWidth) > 0) note(st.borderTopColor, 'border', el);
      if (el instanceof SVGElement && !(el instanceof SVGSVGElement)) { if (st.fill !== 'none') note(st.fill, 'fill', el); if (st.stroke !== 'none') note(st.stroke, 'stroke', el); }
    }
    out.colors = [...colors.values()];

    // Words drawn on top of other words.
    const runs: { el: Element; r: DOMRect; t: string }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n && runs.length < 700; n = walker.nextNode()) {
      const t = (n.textContent ?? '').trim(); const el = n.parentElement;
      if (!t || !el || el.closest(`${IGNORE}, svg, script, style`) || !shown(el)) continue;
      if (opacity(el) < 0.6) continue; // mid-fade: a crossfade draws old and new on top of each other on purpose
      const range = document.createRange(); range.selectNodeContents(n);
      const r = clipBy(range.getBoundingClientRect(), el);
      if (r.width > 1 && r.height > 1 && inView(r)) runs.push({ el, r, t });
    }
    for (let i = 0; i < runs.length; i++) for (let j = i + 1; j < runs.length; j++) {
      const a = runs[i]!, b = runs[j]!;
      if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
      if (a.el.closest(LAYER) !== b.el.closest(LAYER)) continue; // an open menu or dialog is drawn over the page on purpose
      const ix = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const iy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (ix > 2 && iy > 2 && ix * iy > 0.3 * Math.min(a.r.width * a.r.height, b.r.width * b.r.height)) {
        out.textOverlap.push({ a: selectorOf(a.el), b: selectorOf(b.el), text: `"${a.t.slice(0, 30)}" / "${b.t.slice(0, 30)}"`, box: box(new DOMRect(Math.max(a.r.left, b.r.left), Math.max(a.r.top, b.r.top), ix, iy)) });
      }
    }
    return out;
  }
  w.__sweepMeasure = measure;
  w.__sweepSignature = signature;

  // Tell the sweep each time the page goes quiet: no DOM change for a moment (or too long without one).
  let quiet: number | undefined, first = 0;
  const fire = () => { first = 0; const f = w.__sweepSettled as ((sig: string) => void) | undefined; if (typeof f === 'function') { try { f(signature()); } catch { /* page leaving */ } } };
  const poke = () => {
    if (!first) first = Date.now();
    clearTimeout(quiet);
    quiet = window.setTimeout(fire, Date.now() - first > 2500 ? 0 : 350);
  };
  const start = () => { new MutationObserver(poke).observe(document, { subtree: true, childList: true, attributes: true, characterData: true }); poke(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
}
