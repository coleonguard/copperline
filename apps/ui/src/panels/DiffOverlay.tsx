import { motion } from 'motion/react';
import { authorLine, describeOp, headline, shownVerdict } from '../describe';
import type { Board, Change, EvidenceView } from '../types';

interface Props { change: Change; board: Board | null; evidence: EvidenceView[]; onClose: () => void; onAccept: (id: string) => void; onReject: (id: string) => void }

export function DiffOverlay({ change, board, evidence, onClose, onAccept, onReject }: Props) {
  return (
    <motion.div className="diff" role="dialog" aria-label="Change diff" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }}>
      <div className="row"><span className="cap">Diff</span><button className="tb" onClick={onClose} aria-label="Close diff">Close</button></div>
      <h3>{change.summary}</h3>
      <div className="dim">{authorLine(change.author)} · on {change.base_commit.slice(0, 7)}</div>
      <ul className="ops">{change.ops.map((op, i) => <li key={i}>{describeOp(op, board)}</li>)}</ul>
      <p className="dim">The dashed outline on the board is the proposed state; the solid parts are the current board.</p>
      <table className="checks">
        <thead><tr><th>Check</th><th>Now</th><th>After</th></tr></thead>
        <tbody>
          {evidence.map((v) => {
            const s = shownVerdict(v);
            const h = headline(v);
            return <tr key={v.check}><td>{v.title}</td><td className={s.tone}>{s.word}{s.word === 'unknown' ? '' : ` · ${h.value} ${h.unit}`}</td><td className="dim">not run yet</td></tr>;
          })}
        </tbody>
      </table>
      {change.state === 'proposed' ? (
        <div className="actions"><button className="tb solid" onClick={() => onAccept(change.id)}>Accept</button><button className="tb" onClick={() => onReject(change.id)}>Reject</button></div>
      ) : null}
    </motion.div>
  );
}
