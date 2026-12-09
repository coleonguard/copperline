import { netName } from '../describe';
import type { Board, EvidenceView, Selection } from '../types';

interface Props {
  board: Board | null;
  selection: Selection;
  evidence: EvidenceView[];
  onLock: (ref: string, locked: boolean) => void;
  onSelect: (s: Selection) => void;
}
const len = (t: { x1_mm: number; y1_mm: number; x2_mm: number; y2_mm: number }): number => Math.hypot(t.x2_mm - t.x1_mm, t.y2_mm - t.y1_mm);
const side = (l: string): string => (l === 'F.Cu' ? 'Top' : l === 'B.Cu' ? 'Bottom' : l);

function Rows({ rows }: { rows: [string, string][] }) {
  return <dl className="props">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="mono">{v}</dd></div>)}</dl>;
}

export function Inspector({ board, selection, evidence, onLock, onSelect }: Props) {
  if (!board) return <aside className="inspector" aria-label="Inspector" />;
  const locked = board.footprints.filter((f) => f.locked).map((f) => f.ref);
  let title = board.footprints.length ? 'Board' : '';
  let kind = 'Board';
  let rows: [string, string][] = [];
  let refs: string[] = [];
  let actions = null;
  let nets: string[] = [];
  if (selection?.kind === 'part') {
    const f = board.footprints.find((x) => x.ref === selection.ref);
    if (f) {
      kind = 'Part'; title = f.ref; refs = [f.ref];
      nets = [...new Set(f.pads.map((p) => p.net).filter(Boolean))].sort();
      rows = [['Value', f.value], ['Position', `${f.x_mm.toFixed(2)}, ${f.y_mm.toFixed(2)} mm`], ['Rotation', `${f.rot_deg}°`], ['Side', side(f.layer)], ['Pads', String(f.pads.length)], ['Locked', f.locked ? 'yes' : 'no']];
      actions = <button className="tb" onClick={() => onLock(f.ref, !f.locked)}>{f.locked ? 'Unlock' : 'Lock'}</button>;
    }
  } else if (selection?.kind === 'net') {
    const ts = board.tracks.filter((t) => t.net === selection.name);
    const vs = board.vias.filter((v) => v.net === selection.name);
    const pads = board.footprints.flatMap((f) => f.pads.filter((p) => p.net === selection.name).map(() => f.ref));
    kind = 'Net'; title = netName(selection.name); refs = [...new Set(pads)];
    const widths = [...new Set(ts.map((t) => t.width_mm))].sort((a, b) => a - b);
    rows = [['Length', `${ts.reduce((s, t) => s + len(t), 0).toFixed(1)} mm`], ['Width', widths.length ? `${widths.map((w) => w.toFixed(2)).join(' / ')} mm` : '—'],
      ['Layers', [...new Set(ts.map((t) => side(t.layer)))].join(', ') || '—'], ['Vias', String(vs.length)], ['Pads', String(pads.length)]];
  } else if (selection?.kind === 'track') {
    const t = board.tracks.find((x) => x.uuid === selection.uuid);
    if (t) {
      kind = 'Track'; title = netName(t.net);
      rows = [['Length', `${len(t).toFixed(2)} mm`], ['Width', `${t.width_mm.toFixed(2)} mm`], ['Layer', side(t.layer)], ['From', `${t.x1_mm.toFixed(2)}, ${t.y1_mm.toFixed(2)}`], ['To', `${t.x2_mm.toFixed(2)}, ${t.y2_mm.toFixed(2)}`]];
      actions = <button className="tb" onClick={() => onSelect({ kind: 'net', name: t.net })}>Whole net</button>;
    }
  } else {
    rows = [['Parts', String(board.footprints.length)], ['Tracks', String(board.tracks.length)], ['Vias', String(board.vias.length)], ['Nets', String(board.nets.length)],
      ['Copper layers', String(board.layers.filter((l) => l.name.endsWith('.Cu')).length)]];
  }
  const items = evidence.flatMap((v) => v.items.filter((i) => i.severity !== 'info' && (refs.length ? i.ref && refs.includes(i.ref) : false)).map((i) => ({ ...i, check: v.title })));
  return (
    <aside className="inspector" aria-label="Inspector">
      <div className="cap">{kind}</div>
      <h2 className="mono title">{title}</h2>
      <Rows rows={rows} />
      {nets.length ? (
        <>
          <div className="cap">Nets</div>
          <div className="chips">{nets.map((n) => <button key={n} className="chip mono" onClick={() => onSelect({ kind: 'net', name: n })}>{netName(n)}</button>)}</div>
        </>
      ) : null}
      {refs.length ? (
        <>
          <div className="cap">Checks</div>
          {items.length ? <ul className="findings">{items.map((i, k) => <li key={k}><span className={i.severity === 'error' ? 'bad' : 'mut'}>{i.check}</span> {i.message}</li>)}</ul>
            : <div className="dim">No check findings on {kind === 'Part' ? 'this part' : 'these parts'}.</div>}
        </>
      ) : null}
      {actions ? <div className="actions">{actions}</div> : null}
      <div className="foot mut">{locked.length ? `Locked: ${locked.join(', ')}. The agent can only propose changes to these.` : 'Nothing locked. Lock a part to make the agent propose changes to it instead of applying them.'}</div>
    </aside>
  );
}
