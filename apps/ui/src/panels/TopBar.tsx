import type { Change, Mode, Presence } from '../types';
import type { Focus } from '../store';

interface Props {
  project: { name: string } | null;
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

export function TopBar({ project, mode, focus, history, connected, now_ms, onTakeOver, onHandBack, listening = false, agentName, agents = [], onConnect, follow = true, onFollow, working = null }: Props) {
  const agent = history.find((c) => c.author.kind === 'agent')?.author;
  const known = agentName ?? (agent?.kind === 'agent' ? agent.name : null);
  const name = known ?? 'Agent';
  const active = !!focus && now_ms - focus.at_ms < 10_000;
  const status = !connected ? 'Studio offline' : mode === 'takeover' ? `You have control · ${name} proposes` : active ? `${focus!.note} · ${name}` : working ? `${name} · ${working}`
    : listening ? `${name} listening` : known ? `${name} idle` : 'No agent connected yet';
  return (
    <header className="topbar">
      <span className="brand">Copperline</span>
      <span className="mut">{project?.name ?? '…'}</span>
      <span className="grow" />
      <span className="mut status" aria-live="polite">
        <span className={`dot${(active || listening || !!working) && connected ? ' breath' : ''}${connected ? '' : ' off'}`} />
        <span className="status-text">{status}</span>
      </span>
      {agents.length ? (
        <span className="agents" aria-label="Agents connected">
          {agents.slice(0, 3).map((a) => <span key={a.name} className="agent-chip" data-tip={a.focus ? `Last: ${a.focus}` : 'Connected'}>{a.name}</span>)}
          {agents.length > 3 ? <span className="dim">+{agents.length - 3}</span> : null}
          {onFollow ? <button className={`link${follow ? ' on' : ''}`} aria-pressed={follow} data-tip="Let the agent open results, change layers and select things on your screen"
            onClick={() => onFollow(!follow)}>{follow ? 'Following' : 'Follow'}</button> : null}
        </span>
      ) : null}
      {onConnect ? <button className="tb" onClick={onConnect}>Connect agent</button> : null}
      {mode === 'watch' ? <button className="tb" onClick={onTakeOver} data-tip="Edit yourself; the agent's changes become proposals">Take over</button> : <button className="tb solid" onClick={onHandBack} data-tip="Let the agent apply changes again">Hand back</button>}
    </header>
  );
}
