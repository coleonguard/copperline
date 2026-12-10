/**
 * A board as a small SVG for the dashboard: outline, copper pours, tracks, pads and vias in the board view's
 * colours (top copper warm, bottom copper slate), drawn from the board file so it is never out of date.
 */
import type { Board } from '@copperline/kicad-format';

const TOP = '#C8B49C';
const BOTTOM = '#56606C';
const EDGE = '#ECECEC';
const f = (v: number) => String(Math.round(v * 100) / 100);

export function boardSvg(board: Board): string {
  const pts = [...board.outline.flatMap((s) => [s.a, s.b]), ...(board.outline.length ? [] : board.footprints.flatMap((fp) => fp.courtyard))];
  if (!pts.length) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>`;
  const x0 = Math.min(...pts.map((p) => p[0])), y0 = Math.min(...pts.map((p) => p[1]));
  const x1 = Math.max(...pts.map((p) => p[0])), y1 = Math.max(...pts.map((p) => p[1]));
  const m = Math.max(x1 - x0, y1 - y0) * 0.04 + 0.5;
  const out: string[] = [];
  const top = (layer: string) => layer.startsWith('F.') || layer === '*.Cu' || layer === 'F&B.Cu';
  for (const z of board.zones) {
    if (z.keepout || z.outline.length < 3 || !z.layer.endsWith('.Cu')) continue;
    out.push(`<polygon points="${z.outline.map((p) => `${f(p[0])},${f(p[1])}`).join(' ')}" fill="${top(z.layer) ? TOP : BOTTOM}" fill-opacity="0.12"/>`);
  }
  // Bottom copper first, so the top sits over it as in the board view.
  for (const pass of [false, true]) {
    for (const t of board.tracks) {
      if (top(t.layer) !== pass) continue;
      out.push(`<line x1="${f(t.x1_mm)}" y1="${f(t.y1_mm)}" x2="${f(t.x2_mm)}" y2="${f(t.y2_mm)}" stroke="${pass ? TOP : BOTTOM}" stroke-width="${f(Math.max(t.width_mm, 0.12))}" stroke-linecap="round"/>`);
    }
  }
  for (const fp of board.footprints) {
    const color = fp.layer === 'B.Cu' ? BOTTOM : TOP;
    for (const p of fp.pads) {
      const w = Math.max(p.w_mm, 0.2), h = Math.max(p.h_mm, 0.2);
      const shape = p.shape === 'circle' ? `<circle cx="${f(p.x_mm)}" cy="${f(p.y_mm)}" r="${f(w / 2)}"` : `<rect x="${f(p.x_mm - w / 2)}" y="${f(p.y_mm - h / 2)}" width="${f(w)}" height="${f(h)}"${p.rot_deg ? ` transform="rotate(${f(-p.rot_deg)} ${f(p.x_mm)} ${f(p.y_mm)})"` : ''}`;
      out.push(`${shape} fill="${p.drill_mm ? TOP : color}"/>`);
    }
  }
  for (const v of board.vias) out.push(`<circle cx="${f(v.x_mm)}" cy="${f(v.y_mm)}" r="${f(v.size_mm / 2)}" fill="${EDGE}" fill-opacity="0.8"/>`);
  for (const s of board.outline) out.push(`<line x1="${f(s.a[0])}" y1="${f(s.a[1])}" x2="${f(s.b[0])}" y2="${f(s.b[1])}" stroke="${EDGE}" stroke-opacity="0.55" stroke-width="${f(m * 0.08)}"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(x0 - m)} ${f(y0 - m)} ${f(x1 - x0 + 2 * m)} ${f(y1 - y0 + 2 * m)}" preserveAspectRatio="xMidYMid meet">${out.join('')}</svg>`;
}
