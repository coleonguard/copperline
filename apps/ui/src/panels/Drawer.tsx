import { motion } from 'motion/react';
import { useState } from 'react';
import { headline, shownVerdict } from '../describe';
import type { Drawer as DrawerState } from '../store';
import type { EvidenceItem, EvidenceView, FabExport } from '../types';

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
  const v = evidence.find((e) => e.check === drawer.check) ?? evidence[0];
  if (!v) return null;
  const failing = evidence.filter((e) => { const w = shownVerdict(e).word; return w !== 'pass' && w !== 'needs bench'; }).length;
  return (
    <motion.section className="drawer" aria-label={`${v.title} details`} initial={{ height: 88 }} animate={{ height: '46%' }} exit={{ height: 88, opacity: 0 }}
      transition={{ duration: 0.45, ease }}>
      <div className="drawer-tabs" role="tablist">
        {evidence.map((e) => {
          const s = shownVerdict(e);
          const h = headline(e);
          return (
            <button key={e.check} role="tab" aria-selected={e.check === v.check} className={e.check === v.check ? 'on' : ''} onClick={() => onDrawer({ check: e.check })}>
              <span className={`pip ${s.tone}`} />{e.title}<span className="dim mono">{s.word === 'unknown' ? '–' : h.value}</span>
            </button>
          );
        })}
        <button className="link close" onClick={() => onDrawer(null)} aria-label="Close details">Esc</button>
      </div>
      <motion.div key={v.check} className="drawer-body" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease }}>
        {v.check === 'stock' ? (
          <div className="row bar">
            <span className="mut">{v.table ? `${v.table.rows.length} lines` : ''}{v.as_of ? ` · stock as of ${v.as_of}` : ''}</span>
            <span className="row tight">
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
        {v.table ? <DetailTable table={v.table} /> : <Findings v={v} onGo={onGo} onAsk={onAsk} drawer={drawer} />}
        {v.table && v.items.some((i) => i.severity !== 'info') ? <Findings v={v} onGo={onGo} onAsk={onAsk} drawer={drawer} onlyProblems /> : null}
        {v.assumptions.length ? <ul className="assumptions dim">{v.assumptions.map((a) => <li key={a}>{a}</li>)}</ul> : null}
        {v.check === 'stock' ? <p className="dim small">Rotations are KiCad's: check every part in JLCPCB's placement preview before you order. Copperline never uploads or orders.</p> : null}
      </motion.div>
    </motion.section>
  );
}

function Findings({ v, onGo, onAsk, drawer, onlyProblems }: { v: EvidenceView; onGo: Props['onGo']; onAsk: Props['onAsk']; drawer: Props['drawer']; onlyProblems?: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const items = v.items.map((it, i) => ({ it, i })).filter(({ it }) => !onlyProblems || it.severity !== 'info');
  if (!items.length) return <p className="mut">Nothing to report.</p>;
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

function DetailTable({ table }: { table: NonNullable<EvidenceView['table']> }) {
  const status = table.columns.indexOf('Status');
  const result = table.columns.indexOf('Result');
  return (
    <div className="detail-wrap">
      <table className="detail">
        <thead><tr>{table.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>
          {table.rows.map((r, i) => (
            <tr key={i}>
              {r.map((cell, j) => {
                const tone = j === status || j === result ? (cell === 'ok' || cell === 'pass' ? 'ok' : cell === 'low' || cell === 'global' || cell === 'not placed' ? 'mut' : 'bad') : '';
                return <td key={j} className={`${typeof cell === 'number' ? 'num-cell mono' : ''} ${tone}`}>{typeof cell === 'number' ? cell.toLocaleString('en-US') : cell}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
