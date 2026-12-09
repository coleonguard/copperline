import { AnimatePresence, motion } from 'motion/react';
import { ago, authorLine, authorTag, describeOp, timeline } from '../describe';
import { anchorLabel } from '../threads/anchor';
import { plainText } from '../threads/RichText';
import { Composer, Messages } from '../threads/ThreadCard';
import type { Board, Change, Thread } from '../types';
import { Info } from '../ui/Info';

interface Props {
  history: Change[];
  outside: Change | null;
  board?: Board | null;
  now_ms: number;
  onAccept: (id: string) => void;
  onReject: (id: string) => void;
  onDiff: (id: string) => void;
  onAdopt: () => void;
  threads?: Thread[];
  listening?: boolean;
  onMessage?: (text: string) => void;
  onOpenThread?: (id: string) => void;
  onAct?: (thread: string, message: string, index: number) => void;
  agentName?: string | null;
}
const ease = [0.2, 0.8, 0.2, 1] as const;

export function History({ history, outside, board = null, now_ms, onAccept, onReject, onDiff, onAdopt, threads = [], listening = false, onMessage, onOpenThread, onAct, agentName }: Props) {
  // Choices offered in a thread are answered there, with its buttons.
  const pending = history.filter((c) => (c.state === 'proposed' || c.state === 'out_of_date') && !c.thread);
  const items = timeline(history, threads);
  return (
    <aside className="history" aria-label="History">
      <div className="cap">Activity</div>
      <AnimatePresence initial={false}>
        {outside ? (
          <motion.div key="outside" className="card outside" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.5, ease }}>
            <div className="row tight"><span className="grow">Edited outside the studio</span>
              <Info text="The KiCad files changed outside Copperline. Adopt the edit to keep working; proposals made before it go out of date." /></div>
            <div className="actions"><button className="tb solid" onClick={onAdopt}>Adopt</button></div>
          </motion.div>
        ) : null}
        {pending.map((c) => (
          <motion.div key={c.id} layout className={`card${c.state === 'out_of_date' ? ' stale' : ''}`} initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.5, ease }}>
            <div className="row"><span>{c.summary}</span><span className="dim mono">{authorTag(c.author)}</span></div>
            <div className="mut">{c.ops.map((op) => describeOp(op, board)).join('. ')}</div>
            {c.state === 'out_of_date' ? (
              <>
                <div className="actions"><span className="dim grow row tight">Out of date <Info text={`${c.reason ?? 'The board changed'}. Ask the agent to remake it.`} /></span>
                  <button className="tb" onClick={() => onReject(c.id)}>Dismiss</button></div>
              </>
            ) : (
              <div className="actions">
                <button className="tb solid" onClick={() => onAccept(c.id)}>Accept</button>
                <button className="tb" onClick={() => onReject(c.id)}>Reject</button>
                <button className="tb" onClick={() => onDiff(c.id)}>Diff</button>
              </div>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
      <ol className="timeline">
        <AnimatePresence initial={false}>
          {items.map((it) => {
            if (it.kind === 'change') {
              const c = it.change;
              return (
                <motion.li key={c.id} layout initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease }} className={c.state === 'rejected' ? 'rejected' : ''}>
                  <span className="dim mono">{ago(c.created_ms, now_ms)}</span>
                  <span>{c.summary}</span>
                  <span />
                  <span className="dim">{c.state === 'rejected' ? `Rejected${c.reason ? `: ${c.reason}` : ''} · ` : ''}{authorLine(c.author)}{c.commit ? ` · ${c.commit.slice(0, 7)}` : ''}</span>
                </motion.li>
              );
            }
            if (it.kind === 'message') {
              const m = it.message;
              return (
                <motion.li key={`${it.thread.id}-${m.id}`} layout initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease }} className="msg">
                  <span className="dim mono">{ago(m.at_ms, now_ms)}</span>
                  <Messages thread={{ ...it.thread, messages: [m] }} onAct={onAct ?? (() => undefined)} />
                </motion.li>
              );
            }
            const t = it.thread;
            const last = t.messages.at(-1)!;
            return (
              <motion.li key={t.id} layout initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease }} className={`thread-row${t.resolved ? ' resolved' : ''}`}>
                <span className="dim mono">{ago(it.at_ms, now_ms)}</span>
                <button className="thread-link" onClick={() => onOpenThread?.(t.id)}>
                  <span className="pin-dot" aria-hidden />{anchorLabel(t.anchor, board)}
                </button>
                <span />
                <span className="mut clamp">{last.author.kind === 'agent' ? `${last.author.name}: ` : ''}{plainText(last.text) || last.actions.map((a) => a.label).join(' · ')}</span>
              </motion.li>
            );
          })}
        </AnimatePresence>
        {items.length === 0 && pending.length === 0 && !outside ? <li className="empty dim"><span /><span className="row tight">Nothing yet<Info text="Changes and conversations with the agent appear here." /></span></li> : null}
      </ol>
      {onMessage ? (
        <div className="compose">
          <Composer placeholder="Message the agent" onSend={onMessage} />
          <span className="dim small row tight hint">{listening ? <span>{agentName ?? 'Agent'} listening</span> : <span>No agent listening</span>}
            <Info text={listening ? 'Messages here go to the agent. Press C to comment on a spot on the board.'
              : 'Ask yours to work with you in Copperline, or connect one from the top bar.'} /></span>
        </div>
      ) : null}
    </aside>
  );
}
