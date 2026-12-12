import { motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { focusDropped } from './ResultsStrip';
import { headline, shownVerdict } from '../describe';
import type { Drawer as DrawerState } from '../store';
import type { Chart, EvidenceItem, EvidenceView, FabExport } from '../types';
import { PowerBars, StockBar } from '../viz/Bars';
import { Spark } from '../viz/Spark';
import { FieldLegend } from '../viz/FieldLegend';
import { Wave } from '../viz/Wave';
import { Info } from '../ui/Info';

const ease = [0.2, 0.8, 0.2, 1] as const;

interface Props {
  evidence: EvidenceView[];
  drawer: NonNullable<DrawerState>;
  onDrawer: (d: DrawerState) => void;
  onGo: (item: EvidenceItem) => void;
  onAsk: (check: string, item: number) => void;
  onExport: (force: boolean) => void;
  onRefreshStock: () => void;
  exported?: FabExport | null;
  busy?: 'export' | 'stock' | null;
  downloadUrl?: (path: string) => string;
}

/** The results strip, opened: one check in detail, the others as small tabs. */
export function Drawer({ evidence, drawer, onDrawer, onGo, onAsk, onExport, onRefreshStock, exported, busy, downloadUrl }: Props) {
  // It replaces the strip, so the result that opened it is gone: focus goes to its tab here, not to the page.
  const root = useRef<HTMLElement>(null);
  useEffect(() => { if (focusDropped()) root.current?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus({ preventScroll: true }); }, []);
  const v = evidence.find((e) => e.check === drawer.check) ?? evidence[0];
  if (!v) return null;
  const failing = evidence.filter((e) => { const w = shownVerdict(e).word; return w !== 'pass' && w !== 'needs bench'; }).length;
  return (
    <motion.section ref={root} className="drawer" aria-label={`${v.title} details`} initial={{ height: 88 }} animate={{ height: '46%' }} exit={{ height: 88, opacity: 0 }}
      transition={{ duration: 0.45, ease }}>
      <div className="drawer-head">
      <div className="drawer-tabs" role="tablist">
        {evidence.map((e) => {
          const s = shownVerdict(e);
          const h = headline(e);
          return (
            <button key={e.check} role="tab" aria-selected={e.check === v.check} className={e.check === v.check ? 'on' : ''} onClick={() => onDrawer({ check: e.check })}>
              <span className={`pip ${s.tone}`} data-eye-check={e.check} />{e.title}<span className="dim mono">{s.word === 'unknown' ? '–' : h.value}</span>
            </button>
          );
        })}
      </div>
        {v.assumptions.length ? <Info text={v.assumptions.join(' · ')} /> : null}
        <button className="icon-btn" onClick={() => onDrawer(null)} aria-label="Close details" data-tip="Close · Esc">✕</button>
      </div>
      <motion.div key={v.check} className="drawer-body" tabIndex={0} role="region" aria-label={`${v.title} details`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease }}>
        {v.check === 'stock' ? (
          <div className="row bar">
            <span className="mut">{v.table ? `${v.table.rows.length} lines` : ''}{v.as_of ? ` · stock as of ${v.as_of}` : ''}</span>
            <span className="row tight">
              <Info text="Rotations are KiCad's: check every part in JLCPCB's placement preview before you order. Copperline never uploads or orders." />
              <button className="tb" disabled={busy === 'stock'} onClick={onRefreshStock}>{busy === 'stock' ? 'Asking JLCPCB…' : 'Refresh stock'}</button>
              <button className="tb solid" disabled={busy === 'export'} onClick={() => onExport(failing > 0)}>
                {busy === 'export' ? 'Exporting…' : failing ? `Export with ${failing} failing` : 'Export for JLCPCB'}
              </button>
            </span>
          </div>
        ) : null}
        {exported && v.check === 'stock' ? (
          <div className="row bar note">
            <span className="mut mono">{exported.zip} · {exported.parts_placed} placed · {exported.not_assembled} not assembled</span>
            <a className="link" href={downloadUrl ? downloadUrl(exported.download) : exported.download}>Download</a>
          </div>
        ) : null}
        {v.stale ? <p className="mut small row tight">Re-running<Info text="These results are from before the last change." /></p> : null}
        {v.check === 'stock' ? <StockBar v={v} /> : null}
        {v.field ? <FieldLegend f={v.field} /> : null}
        {v.charts?.length && v.table && !v.table.columns.includes('Result') ? <Wave chart={v.charts[0]!} /> : null}
        {v.table && v.table.columns.includes('Sleep µA') ? (
          <PowerBars v={v} selected={drawer.item} onSelect={(i) => onDrawer({ check: v.check, item: i })} />
        ) : v.table && v.table.columns.includes('Result') ? (
          <Cases v={v} selected={drawer.item} onSelect={(i) => onDrawer({ check: v.check, item: i })} />
        ) : v.table ? (
          <DetailTable table={v.table} selected={drawer.item} onSelect={(i) => onDrawer({ check: v.check, item: drawer.item === i ? undefined : i })} />
        ) : <Findings v={v} onGo={onGo} onAsk={onAsk} drawer={drawer} />}
        {v.table && v.items.some((i) => i.severity !== 'info') ? <Findings v={v} onGo={onGo} onAsk={onAsk} drawer={drawer} onlyProblems /> : null}
      </motion.div>
    </motion.section>
  );
}

function Findings({ v, onGo, onAsk, drawer, onlyProblems }: { v: EvidenceView; onGo: Props['onGo']; onAsk: Props['onAsk']; drawer: Props['drawer']; onlyProblems?: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const items = v.items.map((it, i) => ({ it, i })).filter(({ it }) => !onlyProblems || it.severity !== 'info');
  if (!items.length) return <p className="mut">Nothing to report</p>;
  return (
    <ul className="findings-list">
      {items.map(({ it, i }) => (
        <li key={i} className={drawer.item === i ? 'on' : ''} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
          <span className={`pip ${it.severity === 'error' ? 'bad' : it.severity === 'warning' ? 'warn' : 'dim'}`} />
          <button className="finding" onClick={() => onGo(it)}>{it.message}</button>
          {it.ref ? <span className="dim mono">{it.ref}</span> : <span />}
          <button className={`link ask${hover === i || drawer.item === i ? ' shown' : ''}`} onClick={() => onAsk(v.check, i)}>Ask agent</button>
        </li>
      ))}
    </ul>
  );
}

/** Simulated cases: the chosen one's waveform (or its numbers, for arithmetic benches) over the list of cases. */
function Cases({ v, selected, onSelect }: { v: EvidenceView; selected?: number; onSelect: (row: number) => void }) {
  const t = v.table!;
  const charts = new Map<number, Chart>((v.charts ?? []).map((c) => [c.row, c]));
  const row = selected ?? v.charts?.[0]?.row ?? 0;
  const r = t.rows[row];
  const chart = charts.get(row);
  const q = v.items[row]?.message.split('. ').slice(1).join('. ');
  return (
    <div className="cases">
      {r ? (
        <div className="case-focus">
          <div className="case-head"><span className="mono">{r[0]}</span> {r[1]} <span className={r[2] === 'pass' ? 'ok' : 'bad'}>{r[2]}</span>{q ? <span className="dim"> · {q}</span> : null}</div>
          {chart ? <Wave chart={chart} /> : (
            <div className="case-values">
              {String(r[3]).split(', ').map((kv) => { const i = kv.lastIndexOf(' '); return <span key={kv}><span className="mut">{kv.slice(0, i)}</span> <span className="num mono">{kv.slice(i + 1)}</span></span>; })}
              <Info text="Worked out by arithmetic, so there is no waveform." />
            </div>
          )}
        </div>
      ) : null}
      <DetailTable table={t} selected={row} onSelect={onSelect} extra={(i) => { const c = charts.get(i); return c ? <Spark chart={c} /> : <span className="dim small" data-tip="No waveform: worked out by arithmetic">—</span>; }} />
    </div>
  );
}

function DetailTable({ table, selected, onSelect, extra }: { table: NonNullable<EvidenceView['table']>; selected?: number; onSelect?: (row: number) => void; extra?: (row: number) => React.ReactNode }) {
  const status = table.columns.indexOf('Status');
  const result = table.columns.indexOf('Result');
  return (
    <div className="detail-wrap">
      <table className="detail">
        <thead><tr>{table.columns.map((c) => <th key={c}>{c}</th>)}{extra ? <th /> : null}</tr></thead>
        <tbody>
          {table.rows.map((r, i) => (
            <tr key={i} className={`${onSelect ? 'pick' : ''}${selected === i ? ' on' : ''}`} onClick={onSelect ? () => onSelect(i) : undefined} aria-selected={onSelect ? selected === i : undefined}>
              {r.map((cell, j) => {
                const tone = j === status || j === result ? (cell === 'ok' || cell === 'pass' ? 'ok' : cell === 'low' || cell === 'global' || cell === 'not placed' ? 'mut' : 'bad') : '';
                return <td key={j} className={`${typeof cell === 'number' ? 'num-cell mono' : ''} ${tone}`}>{typeof cell === 'number' ? cell.toLocaleString('en-US') : cell}</td>;
              })}
              {extra ? <td className="extra">{extra(i)}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
