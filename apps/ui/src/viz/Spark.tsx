import type { Chart } from '../types';

/** The first trace of a case, tiny, for the case list. */
export function Spark({ chart, width = 96, height = 22 }: { chart: Chart; width?: number; height?: number }) {
  const s = chart.panels[0]?.series[0];
  if (!s || s.points.length < 2) return null;
  const xs = s.points.map((p) => p[0]);
  const ys = s.points.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const sx = (x: number) => ((x - x0) / (x1 - x0 || 1)) * (width - 2) + 1;
  const sy = (y: number) => height - 2 - ((y - y0) / (y1 - y0 || 1)) * (height - 4);
  return (
    <svg className="spark" width={width} height={height} aria-hidden="true">
      <polyline fill="none" stroke="#ECECEC" strokeWidth={1.25} points={s.points.map(([x, y]) => `${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join(' ')} />
    </svg>
  );
}
