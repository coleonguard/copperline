import { AnimatePresence } from 'motion/react';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { api, takeAt } from './api';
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
import { Tips } from './ui/Info';
import { attentionOf, jobChange, tryingChange } from './live';
import { RunMenu } from './panels/RunMenu';
import { Connect } from './panels/Connect';
import { anchorLabel, anchorPoint, anchorRef, threadPoint } from './threads/anchor';
import { GoTo } from './threads/RichText';
import { addressSelection } from './store';
import { parseAddress } from '@copperline/agent-api';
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
  const view = s.view;
  const setView = studio.setView;
  const [diffId, setDiffId] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [goTo, setGoTo] = useState<{ x_mm: number; y_mm: number } | null>(null);
  const [exported, setExported] = useState<FabExport | null>(null);
  const [busy, setBusy] = useState<'export' | 'stock' | null>(null);
  const [connecting, setConnecting] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  // A faster tick while an agent call is running, so its timer and the board's marks keep up.
  const busyAgent = s.tools.some((t) => t.state === 'running');
  const ticking = busyAgent || s.layout.some((j) => j.state === 'running');
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ticking ? 500 : 2000); return () => clearInterval(t); }, [ticking]);
  useEffect(() => setNow(Date.now()), [s.focus, s.history, s.threads, s.tools, s.trying]);

  const proposals = useMemo(() => s.history.filter((c) => c.state === 'proposed'), [s.history]);
  const diff = diffId ? s.history.find((c) => c.id === diffId) : undefined;
  const agentName = useMemo(() => {
    const a = [...s.threads.flatMap((t) => t.messages.map((m) => m.author)), ...s.history.map((c) => c.author)].find((x) => x.kind === 'agent');
    return a?.kind === 'agent' ? a.name : s.agents[0]?.name ?? null;
  }, [s.threads, s.history, s.agents]);
  const marks = useMemo(() => marksFor(s.connected ? s.evidence : [], s.drawer, s.board), [s.evidence, s.drawer, s.board, s.connected]);
  const trying = tryingChange(s.trying, now);
  const jobGhost = jobChange(s.layout);
  // Between calls the agent is still working until it listens again (or goes quiet).
  const lastCall = s.tools.at(-1);
  const agentWorking = lastCall && (lastCall.state === 'running' || (!s.listening && now - (lastCall.started_ms + (lastCall.ms ?? 0)) < 15_000))
    ? (lastCall.state === 'running' ? lastCall.name.replace(/_/g, ' ') : 'working') : null;
  const openThread = s.openThread ? s.threads.find((t) => t.id === s.openThread) : undefined;

  // The drawer and the results strip take each other's place. When the drawer closes, the strip comes back with
  // focus on the result that was open, so a keyboard user carries on from it (not from the top of the page).
  const [returnTo, setReturnTo] = useState<string | null>(null);
  const openCheck = useRef<string | null>(null);
  useEffect(() => {
    const now = s.drawer?.check ?? null;
    if (!now && openCheck.current) setReturnTo(openCheck.current);
    openCheck.current = now;
  }, [s.drawer?.check]);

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

  // A link from outside names the place to open at; go() is made below, once the board is loaded.
  const [at, setAt] = useState(takeAt);
  const goRef = useRef<(address: string) => void>(() => undefined);
  useEffect(() => {
    if (!at || !s.loaded || !s.board) return;
    goRef.current(at);
    setAt(null);
  }, [at, s.loaded, s.board]);

  if (!s.loaded) {
    return <div className="ui loading"><span className="brand">Copperline</span><span className="dim">{s.error ? `Cannot reach the studio: ${s.error}. Open the link printed by copperline serve.` : 'Opening the project…'}</span></div>;
  }

  const goToItem = (it: EvidenceItem) => {
    if (it.ref) studio.select({ kind: 'part', ref: it.ref });
    const p = typeof it.x_mm === 'number' && typeof it.y_mm === 'number' ? [it.x_mm, it.y_mm] : anchorPoint(it.ref ? `part:${it.ref}` : null, s.board);
    if (p) setGoTo({ x_mm: p[0]!, y_mm: p[1]! });
  };
  const ask = (check: string, item: number) => {
    const it = s.evidence.find((e) => e.check === check)?.items[item];
    const anchor: Anchor = it?.key ? `finding:${check}/${it.key}` : `check:${check}`;
    const p = typeof it?.x_mm === 'number' && typeof it?.y_mm === 'number' ? [it.x_mm, it.y_mm] : anchorPoint(it?.ref ? `part:${it.ref}` : null, s.board);
    void studio.comment(anchor, `Can you look at this ${check.toUpperCase()} finding? ${it?.message ?? ''}`.trim(), p ? { x_mm: p[0]!, y_mm: p[1]! } : undefined);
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

  /** Where a `cl:` link in a message takes the person. */
  const go = (address: string) => {
    const a = parseAddress(address);
    if (!a) return;
    // A part that isn't on this board (renamed, or another board's): stay where you are.
    if (a.kind === 'part' && !anchorPoint(address, s.board)) return;
    const sel = addressSelection(address);
    if (sel) studio.select(sel);
    if (a.kind === 'part') { const p = anchorPoint(address, s.board); if (p) setGoTo({ x_mm: p[0], y_mm: p[1] }); }
    if (a.kind === 'point') { const p = anchorPoint(address, s.board); if (p) setGoTo({ x_mm: p[0], y_mm: p[1] }); }
    if (a.kind === 'check' || a.kind === 'finding') {
      const [check, ...key] = a.id.split('/');
      const i = s.evidence.find((e) => e.check === check)?.items.findIndex((x) => x.key === key.join('/')) ?? -1;
      studio.setDrawer({ check: check!, ...(i >= 0 ? { item: i } : {}) });
    }
    if (a.kind === 'thread') studio.openThread(a.id);
    if (a.kind === 'change') setDiffId(a.id);
    if (a.kind === 'view' && ['layout', 'schematic', 'split', '3d'].includes(a.id)) setView(a.id as 'layout');
    if ((a.kind === 'part' || a.kind === 'point') && view === 'schematic') setView('layout');
  };
  goRef.current = go;

  const stageSize = { w: stage.current?.clientWidth ?? 800, h: stage.current?.clientHeight ?? 600 };
  const board = (
    <BoardView board={s.board} layer={s.layer} selection={s.selection} proposals={[...(diff ? [diff] : proposals), ...(trying ? [trying] : []), ...(jobGhost ? [jobGhost] : [])]}
      focus={s.focus && now - s.focus.at_ms < 30_000 ? s.focus : attentionOf(s.tools, now)} onSelect={studio.select} onLayer={studio.setLayer}
      commentMode={s.commentMode} onCommentMode={studio.setCommentMode} onPlace={studio.startDraft} goTo={goTo} marks={marks}
      tools={<RunMenu selection={s.selection} running={s.layout.find((j) => j.state === 'running') ?? null}
        onRun={studio.runLayout} onStop={studio.stopLayout} onBuild={studio.build} onError={studio.fail} />}
      overlay={(at) => {
        const openAt = openThread ? threadPoint(openThread, s.board) : null;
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
    <GoTo.Provider value={go}>
    <Tips>
    <div className="ui app">
      <h1 className="sr-only">{s.place ? `${s.place.project.name} · ${s.place.board.name}` : s.project?.name ?? 'Board'}</h1>
      <TopBar project={s.project} place={s.place} mode={s.mode} focus={s.focus} history={s.history} connected={s.connected} now_ms={now} onTakeOver={studio.takeOver} onHandBack={studio.handBack}
        listening={s.listening} agentName={agentName} agents={s.agents} onConnect={() => setConnecting(!connecting)} follow={s.follow} onFollow={studio.setFollow}
        working={agentWorking} />
      {connecting ? <Connect agents={s.agents} onClose={() => setConnecting(false)} /> : null}
      <div className="body">
        <History history={s.history} outside={s.outside} board={s.board} now_ms={now} onUndo={studio.undo} onAccept={(id) => { setDiffId(null); studio.accept(id); }}
          onReject={(id) => { setDiffId(null); studio.reject(id); }} onDiff={(id) => setDiffId(id === diffId ? null : id)} onAdopt={studio.adopt}
          threads={s.threads} listening={s.listening} working={agentWorking} agentName={agentName} tools={s.tools} agents={s.agents} layout={s.layout} onMessage={(t) => void studio.comment(null, t)} onAct={studio.act}
          onOpenThread={(id) => {
            const t = s.threads.find((x) => x.id === id);
            const p = t ? threadPoint(t, s.board) : null;
            if (p) setGoTo({ x_mm: p[0], y_mm: p[1] });
            const ref = t ? anchorRef(t.anchor) : undefined;
            if (ref) studio.select({ kind: 'part', ref });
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
              <ResultsStrip key="strip" evidence={s.evidence} connected={s.connected} onSelect={(check) => studio.setDrawer({ check })}
                focusCheck={returnTo} onFocused={() => setReturnTo(null)} />
            )}
          </AnimatePresence>
        </main>
        {diff ? <DiffOverlay key={diff.id} change={diff} board={s.board} evidence={s.evidence} onClose={() => setDiffId(null)}
            onAccept={(id) => { setDiffId(null); studio.accept(id); }} onReject={(id) => { setDiffId(null); studio.reject(id); }} />
          : <Inspector board={s.board} selection={s.selection} evidence={s.evidence} onLock={studio.setLock} onSelect={studio.select} />}
      </div>
    </div>
    </Tips>
    </GoTo.Provider>
  );
}
