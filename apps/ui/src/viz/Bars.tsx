import type { EvidenceView, Metric } from '../types';
import { fmtSi } from './format';

/** A value against its limit, as a bar: the limit is a tick, over the limit turns red. */
export function Gauge({ m, label }: { m: Metric; label?: string }) {
  const limit = m.limit ?? m.value;
  const max = Math.max(limit * 1.25, m.value) || 1;
  const over = m.better === 'lower' ? m.value > limit : m.value < limit;
  return (
    <div className="gauge" role="meter" aria-valuenow={m.value} aria-valuemax={max} aria-label={label ?? 'value against its limit'}>
      <div className={`fill ${over ? 'bad' : ''}`} style={{ width: `${(m.value / max) * 100}%` }} />
      {m.limit !== undefined ? <div className="limit" style={{ left: `${(limit / max) * 100}%` }} data-tip={`limit ${m.limit} ${m.unit}`} /> : null}
    </div>
  );
}

/** Power loads as horizontal bars, largest first. Selecting one shows its parts on the board. */
export function PowerBars({ v, selected, onSelect }: { v: EvidenceView; selected?: number; onSelect: (row: number) => void }) {
  const t = v.table!;
  const [name, rail, ua, src] = ['Load', 'Rail', 'Sleep µA', 'Source'].map((c) => t.columns.indexOf(c)) as [number, number, number, number];
  const rows = t.rows.map((r, i) => ({ i, name: String(r[name]), rail: String(r[rail]), ua: Number(r[ua]), src: String(r[src] ?? '') })).sort((a, b) => b.ua - a.ua);
  const max = Math.max(...rows.map((r) => r.ua)) || 1;
  const sleep = v.metrics.sleep_ua;
  const life = v.metrics.life_years;
  const cold = v.metrics.life_years_cold;
  return (
    <div className="power">
      {sleep ? (
        <div className="power-head">
          <div><span className="num">{Number(sleep.value.toPrecision(3))}</span><span className="unit"> µA asleep</span>{sleep.limit !== undefined ? <span className="dim"> · limit {sleep.limit} µA</span> : null}</div>
          <Gauge m={sleep} label="Sleep current against its limit" />
          {life ? <div className="mut">Battery life {life.value} years{cold ? ` · ${cold.value} in the cold` : ''}</div> : null}
        </div>
      ) : null}
      <ul className="bars" aria-label="Sleep current by load">
        {rows.map((r) => (
          <li key={r.i}>
            <button className={`bar-row${selected === r.i ? ' on' : ''}${r.ua === 0 ? ' zero' : ''}`} onClick={() => onSelect(r.i)} data-tip={r.src} aria-pressed={selected === r.i}>
              <span className="bar-name" data-tip={r.name}>{r.name}</span>
              <span className="bar-track"><span className={`bar-fill ${r.rail === 'bat' ? 'bat' : ''}`} style={{ width: `${(r.ua / max) * 100}%` }} /></span>
              <span className="mono bar-val">{fmtSi(r.ua * 1e-6, 'A')}</span>
              <span className="dim mono bar-rail">{r.rail}</span>
              <span className={`dim small bar-src${r.src.startsWith('EST') ? ' est' : ''}`}>{r.src.startsWith('EST') ? 'estimate' : r.src.startsWith('SRC') ? 'datasheet' : r.src.split(' ')[0]}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const STOCK_TONE: Record<string, string> = { ok: 'ok', low: 'warn', short: 'bad', missing: 'bad', mismatch: 'bad' };

/** Stock lines by status as one bar, with counts. */
export function StockBar({ v, thin }: { v: EvidenceView; thin?: boolean }) {
  const t = v.table;
  const col = t ? t.columns.indexOf('Status') : -1;
  if (!t || col < 0) return null;
  const counts = new Map<string, number>();
  for (const r of t.rows) counts.set(String(r[col]), (counts.get(String(r[col])) ?? 0) + 1);
  const order = ['ok', 'low', 'short', 'missing', 'mismatch', 'global', 'not placed'];
  const parts = [...counts].sort((a, b) => (order.indexOf(a[0]) + 99 * +(order.indexOf(a[0]) < 0)) - (order.indexOf(b[0]) + 99 * +(order.indexOf(b[0]) < 0)));
  return (
    <div className={`stockbar${thin ? ' thin' : ''}`}>
      <div className="segs" role="img" aria-label={parts.map(([s, n]) => `${n} ${s}`).join(', ')}>
        {parts.map(([s, n]) => <span key={s} className={`seg ${STOCK_TONE[s] ?? 'dim'}`} style={{ flexGrow: n }} />)}
      </div>
      {thin ? null : <div className="legend-row">{parts.map(([s, n]) => <span key={s}><span className={`pip ${STOCK_TONE[s] ?? 'dim'}`} />{n} {s}</span>)}</div>}
    </div>
  );
}

// The strip gives each picture about 86 px: 6 dots and a count, or 12 ticks, fit on one row.
const MAX_DOTS = 6;
const MAX_TICKS = 12;

/** The small picture under each result in the closed strip. */
export function Mini({ v }: { v: EvidenceView }) {
  const t = v.table;
  const dim = v.stale || v.verdict === 'unknown';
  let body: React.ReactNode = null;
  if (t && t.columns.includes('Status')) body = <StockBar v={v} thin />;
  else if (t && t.columns.includes('Result')) {
    const c = t.columns.indexOf('Result');
    const ok = t.rows.filter((r) => r[c] === 'pass').length;
    body = t.rows.length > MAX_TICKS
      ? <span className="passfail"><span className="ok" style={{ width: `${(ok / t.rows.length) * 100}%` }} /><span className="bad" /></span>
      : <span className="ticks">{t.rows.map((r, i) => <span key={i} className={`tick ${r[c] === 'pass' ? 'ok' : 'bad'}`} />)}</span>;
  } else {
    const m = Object.values(v.metrics).find((x) => x.limit !== undefined && x.unit);
    if (t && m) body = <Gauge m={m} />;
    else {
      const shown = v.items.filter((i) => i.severity !== 'info');
      body = shown.length ? (
        // One row only: errors first, then a count, so a long list never wraps onto the numbers above.
        <span className="dots">{[...shown].sort((a, b) => (a.severity === 'error' ? 0 : 1) - (b.severity === 'error' ? 0 : 1)).slice(0, MAX_DOTS)
          .map((it, i) => <span key={i} className={`dot ${it.severity === 'error' ? 'bad' : 'warn'}`} />)}
          {shown.length > MAX_DOTS ? <span className="more">+{shown.length - MAX_DOTS}</span> : null}</span>
      ) : <span className="dots"><span className="dot none" /></span>;
    }
  }
  return <span className={`mini${dim ? ' dim-all' : ''}`} aria-hidden="true">{body}</span>;
}
