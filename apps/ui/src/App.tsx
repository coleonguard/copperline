import { AnimatePresence } from 'motion/react';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { BoardView } from './board/BoardView';
import { layerOrder, nextLayer } from './board/layers';
import { DiffOverlay } from './panels/DiffOverlay';
import { Drawer } from './panels/Drawer';
import { History } from './panels/History';
import { Inspector } from './panels/Inspector';
import { ResultsStrip } from './panels/ResultsStrip';
import { TopBar } from './panels/TopBar';
import { SchematicView } from './schematic/SchematicView';
import { useStudio } from './store';
import { anchorLabel, anchorPoint } from './threads/anchor';
import { cardPlace, Pins } from './threads/Pins';
import { DraftCard, ThreadCard } from './threads/ThreadCard';
import type { Anchor, EvidenceItem, FabExport } from './types';
import { marksFor } from './viz/marks';

type View = 'layout' | 'schematic' | 'split' | '3d';
const VIEWS: [View, string][] = [['layout', 'Layout'], ['schematic', 'Schematic'], ['split', 'Split'], ['3d', '3D']];
// three.js loads only when the 3D view opens.
const View3D = lazy(() => import('./three/View3D'));

export function App() {
  const studio = useStudio();
  const s = studio.state;
  const [view, setView] = useState<View>('layout');
  const [diffId, setDiffId] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [goTo, setGoTo] = useState<{ x_mm: number; y_mm: number } | null>(null);
  const [exported, setExported] = useState<FabExport | null>(null);
  const [busy, setBusy] = useState<'export' | 'stock' | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 2000); return () => clearInterval(t); }, []);
  useEffect(() => setNow(Date.now()), [s.focus, s.history, s.threads]);

  const proposals = useMemo(() => s.history.filter((c) => c.state === 'proposed'), [s.history]);
  const diff = diffId ? s.history.find((c) => c.id === diffId) : undefined;
  const agentName = useMemo(() => {
    const a = [...s.threads.flatMap((t) => t.messages.map((m) => m.author)), ...s.history.map((c) => c.author)].find((x) => x.kind === 'agent');
    return a?.kind === 'agent' ? a.name : null;
  }, [s.threads, s.history]);
  const marks = useMemo(() => marksFor(s.connected ? s.evidence : [], s.drawer, s.board), [s.evidence, s.drawer, s.board, s.connected]);
  const openThread = s.openThread ? s.threads.find((t) => t.id === s.openThread) : undefined;

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea') || !s.board) return;
      const order = layerOrder(s.board);
      if (e.key === ']') studio.setLayer(nextLayer(order, s.layer, 1));
      else if (e.key === '[') studio.setLayer(nextLayer(order, s.layer, -1));
      else if (e.key === '0') studio.setLayer('all');
      else if (e.key === 'c' || e.key === 'C') { if (!e.metaKey && !e.ctrlKey) studio.setCommentMode(!s.commentMode); }
      else if (e.key === 'Escape') {
        if (s.commentMode || s.draft) studio.setCommentMode(false);
        else if (s.openThread) studio.openThread(null);
        else if (diffId) setDiffId(null);
        else if (s.drawer) studio.setDrawer(null);
        else studio.select(null);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [s.board, s.layer, s.commentMode, s.draft, s.openThread, s.drawer, diffId, studio]);

  if (!s.loaded) {
    return <div className="ui loading"><span className="brand">Copperline</span><span className="dim">{s.error ? `Cannot reach the studio: ${s.error}. Open the link printed by copperline serve.` : 'Opening the project…'}</span></div>;
  }

  const goToItem = (it: EvidenceItem) => {
    if (it.ref) studio.select({ kind: 'part', ref: it.ref });
    const p = typeof it.x_mm === 'number' && typeof it.y_mm === 'number' ? [it.x_mm, it.y_mm] : anchorPoint(it.ref ? { ref: it.ref } : null, s.board);
    if (p) setGoTo({ x_mm: p[0]!, y_mm: p[1]! });
  };
  const ask = (check: string, item: number) => {
    const it = s.evidence.find((e) => e.check === check)?.items[item];
    const anchor: Anchor = { check, item, ...(it?.ref ? { ref: it.ref } : {}), ...(typeof it?.x_mm === 'number' && typeof it?.y_mm === 'number' ? { x_mm: it.x_mm, y_mm: it.y_mm } : {}) };
    void studio.comment(anchor, `Can you look at this ${check.toUpperCase()} finding? ${it?.message ?? ''}`.trim());
    if (it) goToItem(it);
  };
  const doExport = async (force: boolean) => {
    if (force && !window.confirm('Some checks are not passing. Export the JLCPCB package anyway?')) return;
    setBusy('export');
    try { setExported(await api.exportFab(force)); studio.dismissError(); } catch (e) { setExported(null); alert((e as Error).message); } finally { setBusy(null); }
  };
  const doRefresh = async () => {
    setBusy('stock');
    try { await api.refreshStock(); } catch (e) { alert(`Stock refresh failed: ${(e as Error).message}`); } finally { setBusy(null); }
  };

  const stageSize = { w: stage.current?.clientWidth ?? 800, h: stage.current?.clientHeight ?? 600 };
  const board = (
    <BoardView board={s.board} layer={s.layer} selection={s.selection} proposals={diff ? [diff] : proposals}
      focus={s.focus && now - s.focus.at_ms < 30_000 ? s.focus : null} onSelect={studio.select} onLayer={studio.setLayer}
      commentMode={s.commentMode} onCommentMode={studio.setCommentMode} onPlace={studio.startDraft} goTo={goTo} marks={marks}
      overlay={(at) => {
        const openAt = openThread ? anchorPoint(openThread.anchor, s.board) : null;
        const draftAt = s.draft ? anchorPoint(s.draft.anchor, s.board) : null;
        return (
          <>
            <Pins threads={s.threads} board={s.board} at={at} open={s.openThread} onOpen={(id) => studio.openThread(id === s.openThread ? null : id)} />
            {draftAt ? <span className="pin draft" style={{ left: at(draftAt)[0], top: at(draftAt)[1] }}><span>+</span></span> : null}
            <AnimatePresence>
              {openThread ? (
                <ThreadCard key={openThread.id} thread={openThread} board={s.board} style={cardPlace(openAt ? at(openAt) : null, stageSize)}
                  onAct={studio.act} onSay={studio.say} onResolve={(id, r) => { studio.resolve(id, r); if (r) studio.openThread(null); }} onClose={() => studio.openThread(null)} />
              ) : null}
              {s.draft ? (
                <DraftCard key="draft" label={anchorLabel(s.draft.anchor, s.board)} style={cardPlace(draftAt ? at(draftAt) : null, stageSize)}
                  onSend={(text) => void studio.comment(s.draft!.anchor, text)} onCancel={studio.cancelDraft} />
              ) : null}
            </AnimatePresence>
          </>
        );
      }} />
  );
  return (
    <div className="ui app">
      <TopBar project={s.project} mode={s.mode} focus={s.focus} history={s.history} connected={s.connected} now_ms={now} onTakeOver={studio.takeOver} onHandBack={studio.handBack}
        listening={s.listening} agentName={agentName} />
      <div className="body">
        <History history={s.history} outside={s.outside} board={s.board} now_ms={now} onAccept={(id) => { setDiffId(null); studio.accept(id); }}
          onReject={(id) => { setDiffId(null); studio.reject(id); }} onDiff={(id) => setDiffId(id === diffId ? null : id)} onAdopt={studio.adopt}
          threads={s.threads} listening={s.listening} agentName={agentName} onMessage={(t) => void studio.comment(null, t)} onAct={studio.act}
          onOpenThread={(id) => {
            const t = s.threads.find((x) => x.id === id);
            const p = t ? anchorPoint(t.anchor, s.board) : null;
            if (p) setGoTo({ x_mm: p[0], y_mm: p[1] });
            if (t?.anchor && 'ref' in t.anchor && t.anchor.ref) studio.select({ kind: 'part', ref: t.anchor.ref });
            if (view === 'schematic') setView('layout');
            studio.openThread(id);
          }} />
        <main className="center">
          <div className="tabs" role="tablist" aria-label="Views">
            {VIEWS.map(([v, label]) => (
              <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'on' : 'dim'} onClick={() => setView(v)}>{label}</button>
            ))}
          </div>
          <div className={`stage ${view}`} ref={stage}>
            {view === '3d' ? (
              <div className="pane"><Suspense fallback={<div className="view3d-note mut">Loading 3D…</div>}>
                <View3D board={s.board} selection={s.selection} onSelect={studio.select} />
              </Suspense></div>
            ) : null}
            {view === 'layout' || view === 'split' ? <div className="pane">{board}</div> : null}
            {view === 'schematic' || view === 'split' ? <div className="pane"><SchematicView board={s.board} selection={s.selection} onSelect={studio.select} /></div> : null}
            {s.error ? <div className="toast" role="alert"><span className="bad">{s.error}</span><button className="tb" onClick={studio.dismissError}>Dismiss</button></div> : null}
          </div>
          <AnimatePresence initial={false} mode="wait">
            {s.drawer ? (
              <Drawer key="drawer" evidence={s.evidence.map((e) => (s.connected ? e : { ...e, stale: true }))} drawer={s.drawer} onDrawer={studio.setDrawer}
                onGo={goToItem} onAsk={ask} onExport={(f) => void doExport(f)} onRefreshStock={() => void doRefresh()} exported={exported} busy={busy} downloadUrl={api.download} />
            ) : (
              <ResultsStrip key="strip" evidence={s.evidence} connected={s.connected} onSelect={(check) => studio.setDrawer({ check })} />
            )}
          </AnimatePresence>
        </main>
        {diff ? <DiffOverlay key={diff.id} change={diff} board={s.board} evidence={s.evidence} onClose={() => setDiffId(null)}
            onAccept={(id) => { setDiffId(null); studio.accept(id); }} onReject={(id) => { setDiffId(null); studio.reject(id); }} />
          : <Inspector board={s.board} selection={s.selection} evidence={s.evidence} onLock={studio.setLock} onSelect={studio.select} />}
      </div>
    </div>
  );
}
