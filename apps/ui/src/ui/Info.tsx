import { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * One themed tooltip for the whole page. Any element with `data-tip` gets it on hover (after a short pause) or
 * keyboard focus, drawn on top of everything so panels that clip their content never cut it off.
 */
export function Tips({ children }: { children: React.ReactNode }) {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; below: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = useCallback((el: HTMLElement | null, wait: number) => {
    clearTimeout(timer.current);
    const at = el?.closest<HTMLElement>('[data-tip]');
    const text = at?.dataset.tip;
    if (!at || !text) { setTip(null); return; }
    const place = () => {
      const r = at.getBoundingClientRect();
      const below = r.top < 72;
      setTip({ text, x: Math.min(Math.max(r.left + r.width / 2, 140), window.innerWidth - 140), y: below ? r.bottom + 8 : r.top - 8, below });
    };
    if (wait) timer.current = setTimeout(place, wait); else place();
  }, []);
  const hide = useCallback(() => { clearTimeout(timer.current); setTip(null); }, []);
  // A press focuses what was pressed: that focus is not a request for its tip (it would cover a menu the press opened).
  const pressed = useRef(false);
  return (
    <div style={{ display: 'contents' }}
      onPointerOver={(e) => show(e.target as HTMLElement, 350)} onPointerOut={hide}
      onPointerDown={() => { hide(); pressed.current = true; setTimeout(() => { pressed.current = false; }, 0); }}
      onFocus={(e) => { if (!pressed.current) show(e.target as HTMLElement, 0); }} onBlur={hide}>
      {children}
      {tip ? createPortal(
        <div role="tooltip" className={`tip${tip.below ? ' below' : ''}`} style={{ left: tip.x, top: tip.y }}>{tip.text}</div>, document.body) : null}
    </div>
  );
}

/** A small "i": the explanation lives in its tooltip instead of on the page. */
export function Info({ text, className = '' }: { text: string; className?: string }) {
  return (
    <button type="button" className={`info ${className}`} data-tip={text} aria-label={text} onClick={(e) => e.stopPropagation()}>
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><circle cx="7" cy="7" r="6.25" fill="none" stroke="currentColor" strokeWidth="1" />
        <rect x="6.4" y="6" width="1.2" height="4.2" rx=".6" fill="currentColor" /><circle cx="7" cy="4.1" r=".75" fill="currentColor" /></svg>
    </button>
  );
}
