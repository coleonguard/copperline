import { useEffect, useMemo, useState } from 'react';
import { BoardView } from './board/BoardView';
import { layerOrder, nextLayer } from './board/layers';
import { DiffOverlay } from './panels/DiffOverlay';
import { History } from './panels/History';
import { Inspector } from './panels/Inspector';
import { ResultsStrip } from './panels/ResultsStrip';
import { TopBar } from './panels/TopBar';
import { SchematicView } from './schematic/SchematicView';
import { useStudio } from './store';

type View = 'layout' | 'schematic' | 'split';

export function App() {
  const studio = useStudio();
  const s = studio.state;
  const [view, setView] = useState<View>('layout');
  const [diffId, setDiffId] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 2000); return () => clearInterval(t); }, []);
  useEffect(() => setNow(Date.now()), [s.focus, s.history]);

  const proposals = useMemo(() => s.history.filter((c) => c.state === 'proposed'), [s.history]);
  const diff = diffId ? s.history.find((c) => c.id === diffId) : undefined;

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea') || !s.board) return;
      const order = layerOrder(s.board);
      if (e.key === ']') studio.setLayer(nextLayer(order, s.layer, 1));
      else if (e.key === '[') studio.setLayer(nextLayer(order, s.layer, -1));
      else if (e.key === '0') studio.setLayer('all');
      else if (e.key === 'Escape') { setDiffId(null); studio.select(null); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [s.board, s.layer, studio]);

  if (!s.loaded) {
    return <div className="ui loading"><span className="brand">Copperline</span><span className="dim">{s.error ? `Cannot reach the studio: ${s.error}. Open the link printed by copperline serve.` : 'Opening the project…'}</span></div>;
  }
  const board = (
    <BoardView board={s.board} layer={s.layer} selection={s.selection} proposals={diff ? [diff] : proposals}
      focus={s.focus && now - s.focus.at_ms < 30_000 ? s.focus : null} onSelect={studio.select} onLayer={studio.setLayer} />
  );
  return (
    <div className="ui app">
      <TopBar project={s.project} mode={s.mode} focus={s.focus} history={s.history} connected={s.connected} now_ms={now} onTakeOver={studio.takeOver} onHandBack={studio.handBack} />
      <div className="body">
        <History history={s.history} outside={s.outside} board={s.board} now_ms={now} onAccept={(id) => { setDiffId(null); studio.accept(id); }}
          onReject={(id) => { setDiffId(null); studio.reject(id); }} onDiff={(id) => setDiffId(id === diffId ? null : id)} onAdopt={studio.adopt} />
        <main className="center">
          <div className="tabs" role="tablist" aria-label="Views">
            {(['layout', 'schematic', 'split'] as View[]).map((v) => (
              <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'on' : 'dim'} onClick={() => setView(v)}>{v[0]!.toUpperCase() + v.slice(1)}</button>
            ))}
            <span className="dim" title="Milestone 2">3D</span>
            <span className="legend dim"><span><i className="top" /> Top</span><span><i className="bottom" /> Bottom</span></span>
          </div>
          <div className={`stage ${view}`}>
            {view !== 'schematic' ? <div className="pane">{board}</div> : null}
            {view !== 'layout' ? <div className="pane"><SchematicView board={s.board} selection={s.selection} onSelect={studio.select} /></div> : null}
            {s.error ? <div className="toast" role="alert"><span className="bad">{s.error}</span><button className="tb" onClick={studio.dismissError}>Dismiss</button></div> : null}
          </div>
          <ResultsStrip evidence={s.evidence} connected={s.connected} />
        </main>
        {diff ? <DiffOverlay key={diff.id} change={diff} board={s.board} evidence={s.evidence} onClose={() => setDiffId(null)}
            onAccept={(id) => { setDiffId(null); studio.accept(id); }} onReject={(id) => { setDiffId(null); studio.reject(id); }} />
            : <Inspector board={s.board} selection={s.selection} evidence={s.evidence} onLock={studio.setLock} onSelect={studio.select} />}
      </div>
    </div>
  );
}
