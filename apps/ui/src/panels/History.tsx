import { AnimatePresence, motion } from 'motion/react';
import { ago, authorLine, authorTag, describeOp } from '../describe';
import type { Board, Change } from '../types';

interface Props {
  history: Change[];
  outside: Change | null;
  board?: Board | null;
  now_ms: number;
  onAccept: (id: string) => void;
  onReject: (id: string) => void;
  onDiff: (id: string) => void;
  onAdopt: () => void;
}
const ease = [0.2, 0.8, 0.2, 1] as const;

export function History({ history, outside, board = null, now_ms, onAccept, onReject, onDiff, onAdopt }: Props) {
  const pending = history.filter((c) => c.state === 'proposed' || c.state === 'out_of_date');
  const done = history.filter((c) => c.state === 'applied' || c.state === 'rejected');
  return (
    <aside className="history" aria-label="History">
      <div className="cap">History</div>
      <AnimatePresence initial={false}>
        {outside ? (
          <motion.div key="outside" className="card outside" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.5, ease }}>
            <div className="row"><span>Edited outside the studio</span><span className="dim mono">You</span></div>
            <div className="mut">The KiCad files changed outside Copperline. Adopt the edit to keep working; proposals made before it go out of date.</div>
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
                <div className="dim">Out of date: {c.reason ?? 'the board changed'}. Ask the agent to remake it.</div>
                <div className="actions"><button className="tb" onClick={() => onReject(c.id)}>Dismiss</button></div>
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
          {done.map((c) => (
            <motion.li key={c.id} layout initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease }} className={c.state === 'rejected' ? 'rejected' : ''}>
              <span className="dim mono">{ago(c.created_ms, now_ms)}</span>
              <span>{c.summary}</span>
              <span />
              <span className="dim">{c.state === 'rejected' ? `Rejected${c.reason ? `: ${c.reason}` : ''} · ` : ''}{authorLine(c.author)}{c.commit ? ` · ${c.commit.slice(0, 7)}` : ''}</span>
            </motion.li>
          ))}
        </AnimatePresence>
        {done.length === 0 && pending.length === 0 && !outside ? <li className="empty dim"><span /><span>No changes yet. Edits by you or the agent appear here.</span></li> : null}
      </ol>
    </aside>
  );
}
