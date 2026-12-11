import { motion } from 'motion/react';
import { useState } from 'react';
import { authorTag } from '../describe';
import type { Board, Thread } from '../types';
import { anchorLabel } from './anchor';
import { RichText } from './RichText';

const ease = [0.2, 0.8, 0.2, 1] as const;

interface Props {
  thread: Thread;
  board: Board | null;
  onAct: (thread: string, message: string, index: number) => void;
  onSay: (thread: string, text: string) => void;
  onResolve: (thread: string, resolved: boolean) => void;
  onClose: () => void;
  style?: React.CSSProperties;
}

/** Enter sends; Shift+Enter is a newline. */
export function Composer({ placeholder, onSend, autoFocus }: { placeholder: string; onSend: (text: string) => void; autoFocus?: boolean }) {
  const [text, setText] = useState('');
  return (
    <textarea className="composer" rows={1} aria-label={placeholder} placeholder={placeholder} value={text} autoFocus={autoFocus}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') (e.target as HTMLTextAreaElement).blur();
        if (e.key !== 'Enter' || e.shiftKey) return;
        e.preventDefault();
        if (text.trim()) { onSend(text.trim()); setText(''); }
      }} />
  );
}

export function Messages({ thread, onAct, cont = false }: { thread: Thread; onAct: Props['onAct']; /** Follows a message from the same sender: no name. */ cont?: boolean }) {
  return (
    <ol className="messages">
      {thread.messages.map((m) => {
        const answered = m.actions.some((a) => a.chosen && !a.action);
        return (
          <li key={m.id}>
            {cont ? null : <span className="who dim mono">{m.author.kind === 'person' ? 'You' : m.author.kind === 'agent' ? m.author.name : authorTag(m.author)}</span>}
            {m.text ? <p><RichText text={m.text} /></p> : null}
            {m.actions.length ? (
              <div className="choices">
                {m.actions.map((a, i) => (
                  <button key={i} className={`choice${a.chosen ? ' chosen' : ''}`} aria-pressed={!!a.chosen} disabled={answered && !a.chosen && !a.action}
                    data-tip={a.change_id ? 'Applies the proposed change' : a.action ? 'Shows it here, and tells the agent' : 'Sends this answer'}
                    onClick={() => (a.action || !answered) && onAct(thread.id, m.id, i)}>
                    {a.chosen ? '✓ ' : ''}{a.label}
                  </button>
                ))}
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

/** A thread opened from its pin, floating beside it on the board. */
export function ThreadCard({ thread, board, onAct, onSay, onResolve, onClose, style }: Props) {
  return (
    <motion.div className="thread-card" style={style} role="dialog" aria-label={`Thread on ${anchorLabel(thread.anchor, board)}`}
      initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.25, ease }}
      onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <div className="row head">
        <span className="mono">{anchorLabel(thread.anchor, board)}</span>
        <span className="row tight">
          <button className="link" onClick={() => onResolve(thread.id, !thread.resolved)}>{thread.resolved ? 'Reopen' : 'Resolve'}</button>
          <button className="link" aria-label="Close" onClick={onClose}>✕</button>
        </span>
      </div>
      <Messages thread={thread} onAct={onAct} />
      <Composer placeholder="Reply" onSend={(t) => onSay(thread.id, t)} autoFocus />
    </motion.div>
  );
}

/** A new comment, before it is sent. */
export function DraftCard({ label, onSend, onCancel, style }: { label: string; onSend: (text: string) => void; onCancel: () => void; style?: React.CSSProperties }) {
  return (
    <motion.div className="thread-card" style={style} role="dialog" aria-label={`New comment on ${label}`}
      initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.2, ease }}
      onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && onCancel()}>
      <div className="row head"><span className="mono">{label}</span><button className="link" aria-label="Cancel" onClick={onCancel}>✕</button></div>
      <Composer placeholder="Comment" onSend={onSend} autoFocus />
    </motion.div>
  );
}
