import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, connectWorkspace } from './api';
import { ago } from './describe';
import { boardPath, go } from './route';
import { Tips } from './ui/Info';
import type { Workspace, WorkspaceBoard, WorkspaceProject } from './types';

/** The checks a board card shows. Anything not known to be current (never run, stale, board closed) is unknown. */
const CARD_CHECKS: [id: string, label: string][] = [['erc', 'ERC'], ['drc', 'DRC'], ['stock', 'Stock']];

function verdictClass(v: string | undefined): 'ok' | 'bad' | 'unknown' {
  if (v === 'pass') return 'ok';
  if (v === 'fail' || v === 'error') return 'bad';
  return 'unknown';
}

const size = (b: WorkspaceBoard): string | null => (b.summary.w_mm && b.summary.h_mm ? `${round(b.summary.w_mm)} × ${round(b.summary.h_mm)} mm` : null);
const round = (v: number): string => (Math.round(v * 10) / 10).toString();
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function BoardCard({ b, now_ms }: { b: WorkspaceBoard; now_ms: number }) {
  const s = b.summary;
  const facts = [plural(s.parts, 'part'), `${s.copper_layers} layer${s.copper_layers === 1 ? '' : 's'}`, size(b)].filter(Boolean).join(' · ');
  return (
    <a className="bcard" href={boardPath(b.key)} data-board={b.key} onClick={(e) => { if (!e.metaKey && !e.ctrlKey) { e.preventDefault(); go(boardPath(b.key)); } }}>
      <span className="thumb">{s.error ? <span className="dim">Cannot read this board</span> : <img src={api.thumb(b.key)} alt="" loading="lazy" />}</span>
      <span className="bname">{b.name}</span>
      <span className="dim mono small">{b.path || 'project folder'}</span>
      <span className="mut small">{s.error ? s.error : facts}</span>
      <span className="checks" aria-label="Checks">
        {CARD_CHECKS.map(([id, label]) => {
          const v = b.checks?.[id];
          const c = verdictClass(v);
          return (
            <span key={id} className={`chk ${c}`} data-tip={c === 'unknown' ? (b.open ? `${label}: not checked since the last change` : `${label}: open the board to check`) : `${label}: ${v}`}>
              <span className="cdot" />{label}
            </span>
          );
        })}
      </span>
      <span className="dim small last" data-tip={s.last_change ? `${s.last_change.summary} · ${s.last_change.author}` : undefined}>{s.last_change ? `${s.last_change.summary} · ${s.last_change.author} · ${ago(s.last_change.at_ms, now_ms)}` : 'Not committed yet'}</span>
    </a>
  );
}

function NewBoard({ project, onDone }: { project: WorkspaceProject; onDone: (key: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try { onDone((await api.createBoard(project.id, name.trim())).board); } catch (x) { setError((x as Error).message); setBusy(false); }
  };
  if (!open) return <button className="bcard add" onClick={() => setOpen(true)} data-tip={`An empty board in boards/ of ${project.name}, committed`}>+ New board</button>;
  return (
    <form className="bcard add form" onSubmit={submit}>
      <label className="cap" htmlFor={`nb-${project.id}`}>Board name</label>
      <input id={`nb-${project.id}`} className="in" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. display" maxLength={60} />
      {error ? <span className="bad small">{error}</span> : null}
      <span className="row">
        <button className="tb solid" type="submit" disabled={busy || !name.trim()}>{busy ? 'Making…' : 'Make board'}</button>
        <button className="tb" type="button" onClick={() => { setOpen(false); setError(null); }}>Cancel</button>
      </span>
    </form>
  );
}

function ProjectRow({ p, now_ms, onChanged }: { p: WorkspaceProject; now_ms: number; onChanged: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const opened = p.opened_ms ?? p.updated_ms;
  return (
    <section className="prow" data-project={p.id}>
      <header className="phead">
        <span className="pname" data-tip={p.name}>{p.name}</span>
        {p.description ? <span className="mut">{p.description}</span> : null}
        <span className="grow" />
        <span className="dim small">{plural(p.boards.length, 'board')} · opened {ago(opened, now_ms)}</span>
        <button className={`link${p.pinned ? ' on' : ''}`} aria-pressed={!!p.pinned} data-tip={p.pinned ? 'Unpin' : 'Keep at the top'}
          onClick={() => { void api.updateProject(p.id, { pinned: !p.pinned }).then(onChanged, onChanged); }}>{p.pinned ? 'Pinned' : 'Pin'}</button>
        {confirm ? (
          <span className="row">
            <span className="mut small">Take {p.name} off the list? Its files stay.</span>
            <button className="tb" onClick={() => { void api.removeProject(p.id).then(onChanged, onChanged); }}>Remove</button>
            <button className="link" onClick={() => setConfirm(false)}>Keep</button>
          </span>
        ) : <button className="link" onClick={() => setConfirm(true)} data-tip="Take it off this list. The folder and its files are kept.">Remove</button>}
      </header>
      <div className="dim mono small pdir">{p.dir}</div>
      {p.missing ? <div className="bad small">The folder is missing: was it moved or deleted?</div> : (
        <div className="bgrid">
          {p.boards.map((b) => <BoardCard key={b.id} b={b} now_ms={now_ms} />)}
          <NewBoard project={p} onDone={(key) => go(boardPath(key))} />
        </div>
      )}
    </section>
  );
}

type Dialog = null | 'project' | 'folder';

function NewProjectForm({ onCancel }: { onCancel: () => void }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [board, setBoard] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.createProject({ name: name.trim(), ...(description.trim() ? { description: description.trim() } : {}), ...(board.trim() ? { board: board.trim() } : {}) });
      go(boardPath(r.board));
    } catch (x) { setError((x as Error).message); setBusy(false); }
  };
  return (
    <form className="panel-form" onSubmit={submit} aria-label="New project">
      <span className="cap">New project</span>
      <span className="mut small">A git repository in your projects folder, with a README and a first, empty board.</span>
      <label className="small mut" htmlFor="np-name">Name</label>
      <input id="np-name" className="in" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="e.g. Power meter" />
      <label className="small mut" htmlFor="np-desc">What it is (optional)</label>
      <input id="np-desc" className="in" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} placeholder="e.g. USB-C power meter with a small display" />
      <label className="small mut" htmlFor="np-board">First board (optional)</label>
      <input id="np-board" className="in" value={board} onChange={(e) => setBoard(e.target.value)} maxLength={60} placeholder={name.trim() || 'main'} />
      {error ? <span className="bad small">{error}</span> : null}
      <span className="row">
        <button className="tb solid" type="submit" disabled={busy || !name.trim()}>{busy ? 'Making…' : 'Make project'}</button>
        <button className="tb" type="button" onClick={onCancel}>Cancel</button>
      </span>
    </form>
  );
}

function AddFolderForm({ onCancel, onAdded }: { onCancel: () => void; onAdded: () => void }) {
  const [dir, setDir] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try { await api.addProject(dir.trim()); onAdded(); } catch (x) { setError((x as Error).message); }
  };
  return (
    <form className="panel-form" onSubmit={submit} aria-label="Add a folder">
      <span className="cap">Add a folder</span>
      <span className="mut small">A folder on this computer with KiCad boards in it. Nothing in it changes until you work on a board.</span>
      <label className="small mut" htmlFor="af-dir">Full path</label>
      <input id="af-dir" className="in mono" autoFocus value={dir} onChange={(e) => setDir(e.target.value)} placeholder="/Users/you/hardware/my-board" />
      {error ? <span className="bad small">{error}</span> : null}
      <span className="row">
        <button className="tb solid" type="submit" disabled={!dir.trim()}>Add</button>
        <button className="tb" type="button" onClick={onCancel}>Cancel</button>
      </span>
    </form>
  );
}

/** Pinned first, then most recently opened. */
export function orderProjects(ps: WorkspaceProject[]): WorkspaceProject[] {
  const at = (p: WorkspaceProject) => p.opened_ms ?? p.updated_ms;
  return [...ps].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || at(b) - at(a));
}

/** Boards opened most recently, across projects. */
export function recentBoards(ps: WorkspaceProject[], n = 4): WorkspaceBoard[] {
  return ps.flatMap((p) => p.boards.filter((b) => b.opened_ms)).sort((a, b) => b.opened_ms! - a.opened_ms!).slice(0, n);
}

export function matches(p: WorkspaceProject, q: string): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  return [p.name, p.description ?? '', p.dir, ...p.boards.map((b) => b.name)].some((x) => x.toLowerCase().includes(t));
}

const wallClock = (): number => Date.now();

/** The dashboard: every project and its boards. `now` must be stable (it is an effect dependency). */
export function Home({ now = wallClock }: { now?: () => number }) {
  const [ws, setWs] = useState<Workspace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [q, setQ] = useState('');
  const [now_ms, setNow] = useState(now());
  const load = useCallback(() => {
    api.workspace().then((w) => { setWs(w); setError(null); setNow(now()); }, (e: Error) => setError(e.message));
  }, [now]);
  useEffect(() => {
    load();
    const stop = connectWorkspace(load);
    const t = setInterval(() => setNow(now()), 30_000);
    return () => { stop(); clearInterval(t); };
  }, [load, now]);

  const projects = useMemo(() => orderProjects(ws?.projects ?? []).filter((p) => matches(p, q)), [ws, q]);
  const recent = useMemo(() => recentBoards(ws?.projects ?? []), [ws]);
  const boards = ws?.projects.reduce((n, p) => n + p.boards.length, 0) ?? 0;

  return (
    <Tips>
    <div className="ui home">
      <header className="topbar">
        <span className="brand">Copperline</span>
        <span className="mut">Projects</span>
        <span className="grow" />
        {ws ? <span className="dim small">{plural(ws.projects.length, 'project')} · {plural(boards, 'board')}</span> : null}
        <button className="tb" onClick={() => setDialog('folder')}>Add folder</button>
        <button className="tb solid" onClick={() => setDialog('project')}>New project</button>
      </header>
      <main className="home-main">
        <h1 className="sr-only">Projects</h1>
        {error ? <div className="bad">Cannot reach the studio: {error}. Open the link printed by copperline serve.</div> : null}
        {dialog === 'project' ? <NewProjectForm onCancel={() => setDialog(null)} /> : null}
        {dialog === 'folder' ? <AddFolderForm onCancel={() => setDialog(null)} onAdded={() => { setDialog(null); load(); }} /> : null}
        {!ws && !error ? <div className="dim">Loading projects…</div> : null}
        {ws && !ws.projects.length && !dialog ? (
          <div className="home-empty">
            <span className="pname">No projects yet</span>
            <span className="mut">Make one to start a board from a description, or add a folder that already holds KiCad boards.</span>
            <span className="row"><button className="tb solid" onClick={() => setDialog('project')}>New project</button><button className="tb" onClick={() => setDialog('folder')}>Add folder</button></span>
            <span className="dim small">New projects go in <span className="mono">{ws.projects_root}</span></span>
          </div>
        ) : null}
        {recent.length ? (
          <section className="recent">
            <span className="cap">Recent</span>
            <div className="bgrid">{recent.map((b) => <BoardCard key={b.key} b={b} now_ms={now_ms} />)}</div>
          </section>
        ) : null}
        {ws && ws.projects.length ? (
          <section className="all">
            <span className="row between">
              <span className="cap">All projects</span>
              <input className="in search" type="search" aria-label="Search projects" placeholder="Search projects and boards" value={q} onChange={(e) => setQ(e.target.value)} />
            </span>
            {projects.map((p) => <ProjectRow key={p.id} p={p} now_ms={now_ms} onChanged={load} />)}
            {!projects.length ? <div className="dim">Nothing matches “{q}”.</div> : null}
          </section>
        ) : null}
      </main>
    </div>
    </Tips>
  );
}
