import { useState } from 'react';
import type { Chart } from '../types';
import { fmtSi, fmtTime, niceTicks } from './format';
import { useWidth } from './useWidth';

const INK = ['#ECECEC', '#8A8F96', '#5A5F66'];
const PAD = { l: 64, r: 16, t: 30, b: 8 };
const PANEL_H = 118;
const AXIS_H = 22;

/** A simulated case: one panel per unit (volts, amps, millitesla), sharing the x axis (time, or distance in mm). Marks are where a measurement landed. */
export function Wave({ chart, title }: { chart: Chart; title?: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const all = chart.panels.flatMap((p) => p.series.flatMap((s) => s.points));
  const x0 = Math.min(...all.map((p) => p[0]));
  const x1 = Math.max(...all.map((p) => p[0]));
  const span = x1 - x0 || 1;
  const w = Math.max(200, width);
  const sx = (x: number) => PAD.l + ((x - x0) / span) * (w - PAD.l - PAD.r);
  const h = chart.panels.length * (PANEL_H + PAD.t) + AXIS_H;
  const tx = niceTicks(x0, x1, Math.max(3, Math.floor(w / 110)));
  const hx = hover === null ? null : x0 + ((hover - PAD.l) / (w - PAD.l - PAD.r)) * span;
  return (
    <div className="wave" ref={ref}>
      {title ? <div className="wave-title">{title}</div> : null}
      <svg width={w} height={h} role="img" aria-label={`${chart.x_unit === "mm" ? "Against distance" : "Waveform"}: ${chart.panels.flatMap((p) => p.series.map((s) => s.name)).join(', ')}`}
        onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); const x = e.clientX - r.left; setHover(x >= PAD.l && x <= w - PAD.r ? x : null); }}
        onMouseLeave={() => setHover(null)}>
        {chart.panels.map((p, k) => {
          const top = PAD.t + k * (PANEL_H + PAD.t);
          const ys = p.series.flatMap((s) => s.points.map((q) => q[1])).concat(p.marks.map((m) => m.y));
          let y0 = Math.min(0, ...ys);
          let y1 = Math.max(0, ...ys);
          // Solver noise around zero (a few µV below it) should not add a whole negative tick.
          if (y0 < 0 && -y0 < (y1 - y0) * 0.01) y0 = 0;
          if (y1 > 0 && y1 < (y1 - y0) * 0.01) y1 = 0;
          if (y1 === y0) y1 = y0 + 1;
          const ty = niceTicks(y0, y1, 3);
          y0 = Math.min(y0, ty[0]!);
          y1 = Math.max(y1, ty[ty.length - 1]!);
          const sy = (y: number) => top + PANEL_H - ((y - y0) / (y1 - y0)) * PANEL_H;
          return (
            <g key={p.unit}>
              {ty.map((t) => (
                <g key={t}>
                  <line x1={PAD.l} x2={w - PAD.r} y1={sy(t)} y2={sy(t)} className={t === 0 ? 'zero' : 'grid'} />
                  <text x={PAD.l - 8} y={sy(t) + 4} className="tick" textAnchor="end">{fmtSi(t, p.unit)}</text>
                </g>
              ))}
              {p.series.map((s, i) => (
                <polyline key={s.name} fill="none" stroke={INK[i] ?? INK[2]} strokeWidth={i ? 1.25 : 1.75} strokeDasharray={i > 1 ? '4 3' : undefined}
                  strokeLinejoin="round" points={s.points.map(([x, y]) => `${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join(' ')} />
              ))}
              <g className="legend">
                {p.series.map((s, i) => (
                  <text key={s.name} x={PAD.l + i * 84} y={top - 10} fill={INK[i] ?? INK[2]}>— {s.name}</text>
                ))}
              </g>
              {p.marks.map((m) => (
                <g key={m.label} className="mark">
                  <line x1={sx(m.x)} x2={sx(m.x)} y1={top} y2={top + PANEL_H} />
                  <circle cx={sx(m.x)} cy={sy(m.y)} r={4} />
                  <text x={sx(m.x) + (sx(m.x) > w - 160 ? -8 : 8)} y={sy(m.y) - top < 28 ? sy(m.y) + 18 : sy(m.y) - 8} textAnchor={sx(m.x) > w - 160 ? 'end' : 'start'}>{m.label}</text>
                </g>
              ))}
              {hx !== null ? p.series.map((s, i) => {
                const q = s.points.reduce((a, b) => (Math.abs(b[0] - hx) < Math.abs(a[0] - hx) ? b : a));
                return <g key={s.name} className="readout"><circle cx={sx(q[0])} cy={sy(q[1])} r={3} fill={INK[i] ?? INK[2]} />
                  <text x={hover! + 8} y={top + 16 + i * 14} fill={INK[i] ?? INK[2]}>{s.name} {fmtSi(q[1], p.unit)}</text></g>;
              }) : null}
            </g>
          );
        })}
        {tx.map((t) => <text key={t} x={sx(t)} y={h - 4} className="tick" textAnchor="middle">{chart.x_unit === 'mm' ? `${Number(t.toPrecision(3))} mm` : fmtTime(t, span)}</text>)}
        {hover !== null ? <line x1={hover} x2={hover} y1={PAD.t} y2={h - AXIS_H} className="cursor" /> : null}
      </svg>
    </div>
  );
}
