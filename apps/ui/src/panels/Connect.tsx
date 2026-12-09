import { DEFAULT_GRANTS, PERMISSION_HELP, PERMISSIONS, type Permission } from '@copperline/agent-api';
import { useCallback, useEffect, useState } from 'react';
import { act } from '../api';
import type { Presence } from '../types';

interface Session { id: string; name: string; grants: Permission[]; created_ms: number; last_seen_ms?: number }
interface Created { session: Session; token: string; setup: Record<string, string> }

const SETUP: [string, string][] = [['claude_code', 'Claude Code'], ['cursor', 'Cursor (mcp.json)'], ['codex', 'Codex (config.toml)'], ['env', 'Any MCP client']];

/** Connect an agent: make a session with its own token and permissions, see who is connected, revoke. */
export function Connect({ agents, onClose }: { agents: Presence[]; onClose: () => void }) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [name, setName] = useState('');
  const [grants, setGrants] = useState<Permission[]>([...DEFAULT_GRANTS]);
  const [made, setMade] = useState<Created | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    act<{ sessions: Session[] }>('list_sessions').then((r) => setSessions(r.sessions), (e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  const run = (p: Promise<unknown>) => p.then(() => { setError(null); load(); }, (e: Error) => setError(e.message));
  const toggle = (list: Permission[], p: Permission): Permission[] => (list.includes(p) ? list.filter((x) => x !== p) : [...list, p]);

  return (
    <div className="connect" role="dialog" aria-label="Connect an agent" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="row head">
        <h3>Connect an agent</h3>
        <button className="link" aria-label="Close" onClick={onClose}>✕</button>
      </div>
      {error ? <p className="mut">{error}</p> : null}
      <form className="sess" onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        act<Created>('create_session', { name: name.trim(), grants }).then((r) => { setMade(r); setName(''); setError(null); load(); }, (er: Error) => setError(er.message));
      }}>
        <input type="text" aria-label="Agent name" placeholder="Name, e.g. cursor" value={name} onChange={(e) => setName(e.target.value)} />
        <Grants grants={grants} onToggle={(p) => setGrants(toggle(grants, p))} />
        <button className="tb" type="submit" disabled={!name.trim()}>Make a token</button>
      </form>
      {made ? (
        <div className="sess" aria-label="New token">
          <span className="mut">The token for {made.session.name} is shown once. Paste one of these into the agent:</span>
          {SETUP.map(([k, label]) => (made.setup[k] ? (
            <div key={k}>
              <span className="dim">{label}</span>
              <pre>{made.setup[k]}</pre>
            </div>
          ) : null))}
          <button className="link" onClick={() => setMade(null)}>Done</button>
        </div>
      ) : null}
      {sessions.map((s) => {
        const here = agents.find((a) => a.session === s.id);
        return (
          <div key={s.id} className="sess" aria-label={`Session ${s.name}`}>
            <div className="row">
              <span>{s.name}</span>
              <span className="mut">{here ? `connected${here.name !== s.name ? ` as ${here.name}` : ''}` : s.last_seen_ms ? 'not connected' : 'never used'}</span>
              <button className="link" onClick={() => window.confirm(`Revoke ${s.name}? Its token stops working at once.`) && run(act('revoke_session', { id: s.id }))}>Revoke</button>
            </div>
            <Grants grants={s.grants} onToggle={(p) => run(act('set_grants', { id: s.id, grants: toggle(s.grants, p) }))} />
          </div>
        );
      })}
    </div>
  );
}

function Grants({ grants, onToggle }: { grants: Permission[]; onToggle: (p: Permission) => void }) {
  return (
    <div className="grants">
      {PERMISSIONS.map((p) => (
        <label key={p} title={PERMISSION_HELP[p]}>
          <input type="checkbox" checked={grants.includes(p)} disabled={p === 'read'} onChange={() => onToggle(p)} />{p.replace(/_/g, ' ')}
        </label>
      ))}
    </div>
  );
}
