import type { Field } from '../types';
import { fieldColor, fieldShade } from './contour';
import { fmtSi } from './format';

/** The map's scale as it is shaded on the board, with its contour levels marked. */
export function FieldLegend({ f }: { f: Field }) {
  const lo = f.kind === 'magnetic' ? 0.5 : f.min;
  const hi = f.kind === 'magnetic' ? Math.max(...f.levels.map((l) => l.value)) : f.max;
  const stops = Array.from({ length: 11 }, (_, i) => {
    const t = i / 10;
    const v = f.kind === 'magnetic' ? lo * (hi / lo) ** t : lo + (hi - lo) * t;
    const [r, g, b, a] = fieldColor(f, v);
    return `rgba(${r},${g},${b},${a.toFixed(3)}) ${i * 10}%`;
  });
  // Where a value sits along the ramp, left to right (the distance map shades backwards, so not by shade).
  const along = (v: number) => (f.kind === 'magnetic' ? fieldShade(f, v) : hi > lo ? (v - lo) / (hi - lo) : 0);
  const pos = (v: number) => `${Math.min(100, Math.max(0, along(v) * 100))}%`;
  return (
    <div className="field-legend">
      <div className="ramp" style={{ background: `linear-gradient(90deg, ${stops.join(', ')})` }}>
        {f.levels.map((l) => <span key={l.value} className="lvl" style={{ left: pos(l.value) }} data-tip={l.label} />)}
      </div>
      <div className="lvl-labels mono small">
        {f.levels.map((l, i) => {
          // Labels closer than a sixth of the bar alternate rows so they do not run together.
          const prev = f.levels[i - 1];
          const low = !!prev && along(l.value) - along(prev.value) < 1 / 6 && i % 2 === 1;
          return <span key={l.value} className={low ? 'low' : ''} style={{ left: pos(l.value) }}>{l.label}</span>;
        })}
      </div>
      <div className="row ends mono small">
        <span>{fmtSi(lo, f.unit)}</span>
        <span>{fmtSi(hi, f.unit)}{f.kind === 'magnetic' ? ' and above' : ''}</span>
      </div>
      <p className="mut small field-note">{f.note}</p>
    </div>
  );
}
