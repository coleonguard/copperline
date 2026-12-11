import { DEFAULT_GRANTS, PERMISSION_HELP, PERMISSIONS, PRESETS, presetOf, type Permission } from '@copperline/agent-api';
import { useCallback, useEffect, useRef, useState } from 'react';
import { act } from '../api';
import type { Presence } from '../types';
import { Info } from '../ui/Info';
import { Toggle } from '../ui/Toggle';

interface Session { id: string; name: string; grants: Permission[]; created_ms: number; last_seen_ms?: number }
interface Created { session: Session; token: string; setup: Record<string, string> }

const SETUP: [string, string][] = [['claude_code', 'Claude Code'], ['cursor', 'Cursor'], ['codex', 'Codex'], ['env', 'Other']];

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
  // A press anywhere else closes it (its own toggle in the top bar excepted), so it never sits over another popover.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (t && !root.current?.contains(t) && !t.closest?.('[data-toggles="connect-panel"]')) onClose();
    };
    window.addEventListener('mousedown', away);
    return () => window.removeEventListener('mousedown', away);
  }, [onClose]);
  // Closing it (Escape, ✕) puts focus back on what opened it, if focus was dropped with the dialog.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    return () => {
      const a = document.activeElement;
      const dropped = !a || a === document.body || !a.isConnected || !!root.current?.contains(a);
      if (dropped && opener?.isConnected) setTimeout(() => opener.focus({ preventScroll: true }), 0);
    };
  }, []);
  const run = (p: Promise<unknown>) => p.then(() => { setError(null); load(); }, (e: Error) => setError(e.message));
  const toggle = (list: Permission[], p: Permission): Permission[] => (list.includes(p) ? list.filter((x) => x !== p) : [...list, p]);

  return (
    <div ref={root} id="connect-panel" className="connect" role="dialog" aria-label="Connect an agent" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="row head">
        <h3 className="row tight">Connect an agent<Info text="Each agent gets its own token and permissions. Hover a preset to see what it allows." /></h3>
        <button className="icon-btn" aria-label="Close" onClick={onClose}>✕</button>
      </div>
      {error ? <p className="mut">{error}</p> : null}
      <form className="sess" onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        act<Created>('create_session', { name: name.trim(), grants }).then((r) => { setMade(r); setName(''); setError(null); load(); }, (er: Error) => setError(er.message));
      }}>
        <div className="row tight">
          <input type="text" className="field grow" aria-label="Agent name" placeholder="Agent name" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="tb solid" type="submit" disabled={!name.trim()}>Make a token</button>
        </div>
        <Grants grants={grants} onToggle={(p) => setGrants(toggle(grants, p))} onSet={setGrants} />
      </form>
      {made ? (
        <Setup made={made} onDone={() => setMade(null)} />
      ) : null}
      {sessions.map((s) => {
        const here = agents.find((a) => a.session === s.id);
        return (
          <div key={s.id} className="sess" aria-label={`Session ${s.name}`}>
            <div className="row">
              <span>{s.name}</span>
              <span className="row tight"><span className={`pip ${here ? 'ok' : 'dim'}`} />
                <span className="mut small">{here ? `connected${here.name !== s.name ? ` as ${here.name}` : ''}` : s.last_seen_ms ? 'offline' : 'never used'}</span></span>
              <button className="link small" onClick={() => window.confirm(`Revoke ${s.name}? Its token stops working at once.`) && run(act('revoke_session', { id: s.id }))}>Revoke</button>
            </div>
            <Grants grants={s.grants} onToggle={(p) => run(act('set_grants', { id: s.id, grants: toggle(s.grants, p) }))} onSet={(g) => run(act('set_grants', { id: s.id, grants: g }))} />
          </div>
        );
      })}
    </div>
  );
}

/** Preset bubbles; the single permissions appear only under Custom. */
function Grants({ grants, onToggle, onSet }: { grants: Permission[]; onToggle: (p: Permission) => void; onSet: (g: Permission[]) => void }) {
  const preset = presetOf(grants);
  const [custom, setCustom] = useState(preset === null);
  const showCustom = custom || preset === null;
  return (
    <div className="grants-wrap">
      <div className="bubbles" role="radiogroup" aria-label="Permissions">
        {PRESETS.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={!showCustom && preset === p.id} className={`bubble${!showCustom && preset === p.id ? ' on' : ''}`}
            data-tip={p.help} onClick={() => { setCustom(false); onSet([...p.grants]); }}>{p.label}</button>
        ))}
        <button type="button" role="radio" aria-checked={showCustom} className={`bubble${showCustom ? ' on' : ''}`} data-tip="Pick single permissions"
          onClick={() => setCustom(true)}>Custom</button>
      </div>
      {showCustom ? (
        <div className="grants">
          {PERMISSIONS.map((p) => (
            <Toggle key={p} label={p.replace(/_/g, ' ')} on={grants.includes(p)} disabled={p === 'read'} help={PERMISSION_HELP[p]} onChange={() => onToggle(p)} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The new token's setup, one client at a time, with copy. */
function Setup({ made, onDone }: { made: Created; onDone: () => void }) {
  const kinds = SETUP.filter(([k]) => made.setup[k]);
  const [pick, setPick] = useState(kinds[0]?.[0] ?? 'env');
  const [copied, setCopied] = useState(false);
  const text = made.setup[pick] ?? '';
  return (
    <div className="sess" aria-label="New token">
      <div className="row tight"><span className="grow">Token for {made.session.name}</span>
        <Info text="Shown once. Paste it into the agent; you can revoke it here any time." /></div>
      <div className="seg" role="tablist" aria-label="Agent">
        {kinds.map(([k, label]) => <button key={k} role="tab" aria-selected={pick === k} className={pick === k ? 'on' : ''} onClick={() => { setPick(k); setCopied(false); }}>{label}</button>)}
      </div>
      <pre>{text}</pre>
      <div className="row tight">
        <button className="tb" onClick={() => { void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => undefined); }}>{copied ? 'Copied' : 'Copy'}</button>
        <span className="grow" />
        <button className="link" onClick={onDone}>Done</button>
      </div>
    </div>
  );
}
