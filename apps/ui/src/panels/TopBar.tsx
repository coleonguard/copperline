import { useEffect, useRef, useState } from 'react';
import { boardPath } from '../route';
import type { BoardPlace, Change, Mode, Presence } from '../types';
import type { Focus } from '../store';

interface Props {
  project: { name: string } | null;
  /** The board's project and its other boards, for the breadcrumb and switcher. */
  place?: BoardPlace | null;
  mode: Mode;
  focus: Focus | null;
  history: Change[];
  connected: boolean;
  now_ms: number;
  onTakeOver: () => void;
  onHandBack: () => void;
  listening?: boolean;
  agentName?: string | null;
  agents?: Presence[];
  onConnect?: () => void;
  follow?: boolean;
  onFollow?: (on: boolean) => void;
  /** The agent's call running right now, if any. */
  working?: string | null;
}

export function TopBar({ project, place = null, mode, focus, history, connected, now_ms, onTakeOver, onHandBack, listening = false, agentName, agents = [], onConnect, follow = true, onFollow, working = null }: Props) {
  const agent = history.find((c) => c.author.kind === 'agent')?.author;
  const known = agentName ?? (agent?.kind === 'agent' ? agent.name : null);
  const name = known ?? 'Agent';
  const active = !!focus && now_ms - focus.at_ms < 10_000;
  const status = !connected ? 'Studio offline' : mode === 'takeover' ? `You have control · ${name} proposes` : active ? `${focus!.note} · ${name}` : working ? `${name} · ${working}`
    : listening ? `${name} listening` : known ? `${name} idle` : 'No agent connected yet';
  return (
    <header className="topbar">
      {place ? <Crumbs place={place} /> : <><span className="brand">Copperline</span><span className="mut">{project?.name ?? '…'}</span></>}
      <span className="grow" />
      <span className="mut status" aria-live="polite">
        <span className={`dot${(active || listening || !!working) && connected ? ' breath' : ''}${connected ? '' : ' off'}`} />
        <span className="status-text" data-tip={status}>{status}</span>
      </span>
      {agents.length ? (
        <span className="agents" aria-label="Agents connected">
          {agents.slice(0, 3).map((a) => <span key={a.name} className="agent-chip" data-tip={a.focus ? `Last: ${a.focus}` : 'Connected'}>{a.name}</span>)}
          {agents.length > 3 ? <span className="dim">+{agents.length - 3}</span> : null}
          {onFollow ? <button className={`link${follow ? ' on' : ''}`} aria-pressed={follow} data-tip="Let the agent open results, change layers and select things on your screen"
            onClick={() => onFollow(!follow)}>{follow ? 'Following' : 'Follow'}</button> : null}
        </span>
      ) : null}
      {onConnect ? <button className="tb" aria-controls="connect-panel" onClick={onConnect}>Connect agent</button> : null}
      {mode === 'watch' ? <button className="tb" onClick={onTakeOver} data-tip="Edit yourself; the agent's changes become proposals">Take over</button> : <button className="tb solid" onClick={onHandBack} data-tip="Let the agent apply changes again">Hand back</button>}
    </header>
  );
}

/** Copperline / Project / Board ▾: back to the dashboard, or to another board of the same project. */
export function Crumbs({ place }: { place: BoardPlace }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close);
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('keydown', close); };
  }, [open]);
  return (
    <nav className="crumbs" aria-label="Where this board is">
      <a className="brand" href="/" data-tip="All projects">Copperline</a>
      <span className="sep">/</span>
      <a className="crumb" href="/" data-tip={`All projects · ${place.project.name}`}>{place.project.name}</a>
      <span className="sep">/</span>
      <span className="switcher" ref={ref}>
        <button aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}
          {...(open ? {} : { 'data-tip': `${place.board.name} · ${place.boards.length > 1 ? 'other boards of this project' : place.board.path || 'project folder'}` })}>
          <span className="crumb">{place.board.name}</span><span className="chev" aria-hidden>▾</span>
        </button>
        {open ? (
          <span className="menu" role="menu">
            {place.boards.map((b) => (
              <a key={b.id} role="menuitem" className={b.id === place.board.id ? 'on' : ''} href={boardPath(`${place.project.id}/${b.id}`)}>
                {b.name}{b.id === place.board.id ? <span className="dim small">open</span> : null}
              </a>
            ))}
            <hr />
            <a role="menuitem" href="/">All projects</a>
          </span>
        ) : null}
      </span>
    </nav>
  );
}
