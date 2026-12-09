import { useState } from 'react';
import { netName } from '../describe';
import type { Board, EvidenceView, Selection } from '../types';
import { Info } from '../ui/Info';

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

/** A part's nets: the named ones, a few at a time; unconnected pads only as a count. */
function NetChips({ nets, onSelect }: { nets: string[]; onSelect: (s: Selection) => void }) {
  const [all, setAll] = useState(false);
  const named = nets.filter((n) => !/^unconnected-/i.test(n));
  const open = nets.length - named.length;
  const shown = all ? named : named.slice(0, 12);
  return (
    <div className="chips">
      {shown.map((n) => <button key={n} className="chip mono" onClick={() => onSelect({ kind: 'net', name: n })}>{netName(n)}</button>)}
      {named.length > shown.length ? <button className="chip" onClick={() => setAll(true)}>+{named.length - shown.length}</button> : null}
      {open ? <span className="chip dim" data-tip="Pads with nothing connected">{open} unconnected</span> : null}
    </div>
  );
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
      actions = <button className="tb" data-tip={f.locked ? 'Let the agent change this part directly again' : 'The agent can then only propose changes to this part'} onClick={() => onLock(f.ref, !f.locked)}>{f.locked ? 'Unlock' : 'Lock'}</button>;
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
      {kind !== 'Board' ? <h2 className="mono title">{title}</h2> : null}
      <Rows rows={rows} />
      {nets.length ? (
        <>
          <div className="cap">Nets</div>
          <NetChips nets={nets} onSelect={onSelect} />
        </>
      ) : null}
      {refs.length ? (
        <>
          <div className="cap">Checks</div>
          {items.length ? <ul className="findings">{items.map((i, k) => <li key={k}><span className={i.severity === 'error' ? 'bad' : 'mut'}>{i.check}</span> {i.message}</li>)}</ul>
            : <div className="dim">No findings</div>}
        </>
      ) : null}
      {actions ? <div className="actions">{actions}</div> : null}
      {locked.length ? <div className="foot mut row tight"><span className="grow">Locked <span className="mono">{locked.join(', ')}</span></span>
        <Info text="The agent can only propose changes to locked parts." /></div> : null}
    </aside>
  );
}
