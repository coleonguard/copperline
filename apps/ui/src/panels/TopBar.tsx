import type { Change, Mode } from '../types';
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
}

export function TopBar({ project, mode, focus, history, connected, now_ms, onTakeOver, onHandBack }: Props) {
  const agent = history.find((c) => c.author.kind === 'agent')?.author;
  const name = agent?.kind === 'agent' ? agent.name : 'Agent';
  const active = !!focus && now_ms - focus.at_ms < 10_000;
  const status = !connected ? 'Studio offline' : mode === 'takeover' ? `You have control · ${name} proposes` : active ? `${focus!.note} · ${name}` : agent ? `${name} idle` : 'No agent connected yet';
  return (
    <header className="topbar">
      <span className="brand">Copperline</span>
      <span className="mut">{project?.name ?? '…'}</span>
      <nav aria-label="Phases" className="phases">
        <span className="dim" title="Later milestone">Intent</span>
        <span className="dim" title="Later milestone">Circuit</span>
        <span className="on">Layout</span>
        <span className="dim" title="Later milestone">Verify</span>
        <span className="dim" title="Later milestone">Build</span>
      </nav>
      <span className="mut status" aria-live="polite">
        <span className={`dot${active && connected ? ' breath' : ''}${connected ? '' : ' off'}`} />
        <span className="status-text">{status}</span>
      </span>
      {mode === 'watch' ? <button className="tb" onClick={onTakeOver}>Take over</button> : <button className="tb solid" onClick={onHandBack}>Hand back</button>}
    </header>
  );
}
