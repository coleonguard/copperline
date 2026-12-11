import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { activity, ago, authorLine, authorTag, describeOp, opsSummary, type ActivityItem } from '../describe';
import { anchorLabel } from '../threads/anchor';
import { plainText } from '../threads/RichText';
import { Composer, Messages } from '../threads/ThreadCard';
import type { LayoutJob } from '../types';
import type { Board, Change, Presence, Thread, ToolCall } from '../types';
import { Info } from '../ui/Info';

interface Props {
  history: Change[];
  outside: Change | null;
  board?: Board | null;
  now_ms: number;
  onAccept: (id: string) => void;
  /** Take back an applied change (a new commit; later changes stay). */
  onUndo?: (id: string) => void;
  onReject: (id: string) => void;
  onDiff: (id: string) => void;
  onAdopt: () => void;
  threads?: Thread[];
  listening?: boolean;
  onMessage?: (text: string) => void;
  onOpenThread?: (id: string) => void;
  onAct?: (thread: string, message: string, index: number) => void;
  agentName?: string | null;
  /** The agent's work right now, as the top bar says it (between calls it is still working, not listening). */
  working?: string | null;
  tools?: ToolCall[];
  agents?: Presence[];
  /** Layout jobs, running and recent. */
  layout?: LayoutJob[];
}
const ease = [0.2, 0.8, 0.2, 1] as const;

export function History({ history, outside, board = null, now_ms, onUndo, onAccept, onReject, onDiff, onAdopt, threads = [], listening = false, onMessage, onOpenThread, onAct, agentName, tools = [], agents = [], layout = [], working = null }: Props) {
  // Choices offered in a thread are answered there, with its buttons.
  const pending = history.filter((c) => (c.state === 'proposed' || c.state === 'out_of_date') && !c.thread);
  const items = activity(history, threads, tools, layout);
  const last = items.at(-1);
  // The agent has picked up the person's message (it stopped listening) but has not called anything yet.
  const thinking = last?.kind === 'message' && last.message.author.kind === 'person' && agents.length > 0 && !listening && now_ms - last.at_ms < 120_000;
  const list = useRef<HTMLOListElement>(null);
  const count = items.length + (last?.kind === 'work' ? last.calls.length : 0);
  useEffect(() => {
    const el = list.current?.parentElement;
    if (el && typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [count, thinking]);
  return (
    <aside className="history" aria-label="History">
      <div className="history-scroll">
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
            exit={{ opacity: 0, height: 0, overflow: 'hidden' }} transition={{ duration: 0.5, ease }}>
            <div className="row"><span>{c.summary}</span><span className="dim mono">{authorTag(c.author)}</span></div>
            <div className="mut">{c.ops.length > 3 ? opsSummary(c.ops) : c.ops.map((op) => describeOp(op, board)).join('. ')}</div>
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
      <ol className="timeline chat" ref={list}>
        <AnimatePresence initial={false}>
          {items.map((it, k) => {
            if (it.kind === 'job') {
              return (
                <motion.li key={`j-${it.job.id}`} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease }} className="work-item">
                  <span className="dim mono">{it.job.state === 'running' ? '' : ago(it.at_ms, now_ms)}</span>
                  <JobCard job={it.job} now_ms={now_ms} />
                </motion.li>
              );
            }
            if (it.kind === 'work') {
              const live = it.running || (k === items.length - 1 && !listening && now_ms - it.end_ms < 30_000);
              return (
                <motion.li key={`w-${it.calls[0]!.id}`} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease }} className="work-item">
                  <span />
                  <Work item={it} live={live} now_ms={now_ms} />
                </motion.li>
              );
            }
            if (it.kind === 'change') {
              const c = it.change;
              return (
                <motion.li key={c.id} layout initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease }} className={c.state === 'rejected' ? 'rejected' : ''}>
                  <span className="dim mono">{ago(c.created_ms, now_ms)}</span>
                  <span>{c.summary}</span>
                  <span />
                  <span className="dim">{c.state === 'rejected' ? `Rejected${c.reason ? `: ${c.reason}` : ''} · ` : ''}{authorLine(c.author)}{c.commit ? ` · ${c.commit.slice(0, 7)}` : ''}
                    {c.undone_by ? ' · undone' : c.state === 'applied' && c.commit && !c.undoes && onUndo && c.author.kind !== 'outside'
                      ? <> · <button className="undo-btn" aria-label={`Undo ${c.summary}`} data-tip="Take this change back as a new change; later changes stay" onClick={() => onUndo(c.id)}>Undo</button></> : null}</span>
                </motion.li>
              );
            }
            if (it.kind === 'message') {
              const m = it.message;
              const before = items[k - 1];
              const same = (a: typeof m.author, b: typeof m.author) => a.kind === b.kind && (a.kind !== 'agent' || (b.kind === 'agent' && a.name === b.name));
              const cont = before?.kind === 'message' && same(before.message.author, m.author) && m.at_ms - before.at_ms < 120_000;
              return (
                <motion.li key={`${it.thread.id}-${m.id}`} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease }}
                  className={`msg ${m.author.kind === 'person' ? 'mine' : 'theirs'}${cont ? ' cont' : ''}`}>
                  <span className="dim mono">{cont ? '' : ago(m.at_ms, now_ms)}</span>
                  <Messages thread={{ ...it.thread, messages: [m] }} onAct={onAct ?? (() => undefined)} cont={cont} />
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
        {thinking ? (
          <li className="work-item"><span />
            <div className="work live" role="status" aria-label={`${agentName ?? 'The agent'} is thinking`}>
              <div className="work-head"><span className="dots" aria-hidden><i /><i /><i /></span><span className="mut">{agentName ?? 'Agent'}</span></div>
            </div>
          </li>
        ) : null}
        {items.length === 0 && pending.length === 0 && !outside ? <li className="empty dim"><span /><span className="row tight">Nothing yet<Info text="Changes and conversations with the agent appear here." /></span></li> : null}
      </ol>
      </div>
      {onMessage ? (
        <div className="compose">
          <Composer placeholder="Message the agent" onSend={onMessage} />
          <span className="dim small row tight hint">{listening ? <span>{agentName ?? 'Agent'} listening</span> : working ? <span>{agentName ?? 'Agent'} working · not listening</span> : <span>No agent listening</span>}
            <Info text={listening ? 'Messages here go to the agent. Press C to comment on a spot on the board.'
              : working ? 'Your message waits here until the agent listens again.'
              : 'Ask yours to work with you in Copperline, or connect one from the top bar.'} /></span>
        </div>
      ) : null}
    </aside>
  );
}

const secs = (ms: number): string => (ms < 1000 ? `${Math.max(0, Math.round(ms))} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s` : `${Math.round(ms / 60_000)} min`);

function CallRow({ c, now_ms }: { c: ToolCall; now_ms: number }) {
  return (
    <li className={`call ${c.state}`} data-tip={c.error ?? (c.addresses?.join(', ') || undefined)}>
      <span className="ico" aria-hidden>{c.state === 'running' ? <i className="spin" /> : c.state === 'error' ? '✕' : '✓'}</span>
      <span className="mono name">{c.name}</span>
      {c.target ? <span className="dim tgt">{c.target}</span> : <span />}
      <span className="dim mono t">{c.state === 'running' ? secs(now_ms - c.started_ms) : secs(c.ms ?? 0)}</span>
    </li>
  );
}

/** A stretch of an agent's tool calls: live while it works, then one line that opens to the steps. */
function Work({ item, live, now_ms }: { item: Extract<ActivityItem, { kind: 'work' }>; live: boolean; now_ms: number }) {
  const [open, setOpen] = useState(false);
  const failed = item.calls.filter((c) => c.state === 'error').length;
  if (live) {
    const shown = item.calls.slice(-5);
    return (
      <div className="work live" role="status" aria-label={`${item.agent} is working`}>
        <div className="work-head"><span className="dot breath" /><span>{item.agent}</span><span className="dim">working · {secs(now_ms - item.at_ms)}</span></div>
        {item.calls.length > shown.length ? <div className="dim small more">{item.calls.length - shown.length} earlier</div> : null}
        <ol className="calls">{shown.map((c) => <CallRow key={c.id} c={c} now_ms={now_ms} />)}</ol>
      </div>
    );
  }
  const n = item.calls.length;
  return (
    <div className="work">
      <button className="work-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className={`chev${open ? ' open' : ''}`} aria-hidden>›</span>
        <span>{n} step{n === 1 ? '' : 's'}</span>
        {item.changes.length ? <span>· {item.changes.length} edit{item.changes.length === 1 ? '' : 's'}</span> : null}
        <span className="dim">· {secs(item.end_ms - item.at_ms)}</span>
        {failed ? <span className="bad">· {failed} failed</span> : null}
      </button>
      {open ? <ol className="calls">{item.calls.map((c) => <CallRow key={c.id} c={c} now_ms={now_ms} />)}</ol> : null}
    </div>
  );
}

/** The numbers worth a glance for each kind of job, in order. */
const SCORES: [string, string][] = [['routed', 'routed'], ['open', 'open'], ['failed', 'failed'], ['vias', 'vias'], ['parts', 'parts'], ['wirelength_mm', 'mm of wire'],
  ['moved', 'moved'], ['to_fab', 'to fab'], ['marks', 'marks']];
const scoreLine = (job: LayoutJob, max = 4): string[] =>
  SCORES.filter(([k]) => typeof job.score[k] === 'number' && (job.score[k] !== 0 || k === 'open' || k === 'routed')).slice(0, max).map(([k, label]) => `${Math.round(job.score[k]!)} ${label}`);

function JobCard({ job, now_ms }: { job: LayoutJob; now_ms: number }) {
  const [open, setOpen] = useState(false);
  const by = job.by.kind === 'agent' ? job.by.name : 'You';
  if (job.state === 'running') {
    const pct = Math.round(job.progress * 100);
    return (
      <div className="work live job" role="status" aria-label={`${job.title} running`}>
        <div className="work-head"><span className="spin" aria-hidden /><span>{job.title}</span><span className="dim">{by} · {secs(now_ms - job.started_ms)}</span></div>
        <div className="bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${pct}%` }} /></div>
        <div className="job-score">{scoreLine(job).map((t) => <span key={t}>{t}</span>)}</div>
        <div className="dim small job-note">{job.note}</div>
      </div>
    );
  }
  const first = scoreLine(job, 1)[0];
  const took = job.ended_ms ? secs(job.ended_ms - job.started_ms) : '';
  return (
    <div className="work">
      <button className="work-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className={`chev${open ? ' open' : ''}`} aria-hidden>›</span>
        <span>{job.title}</span>
        {first ? <span>· {first}</span> : null}
        {took ? <span className="dim">· {took}</span> : null}
        {job.state !== 'done' ? <span className={job.state === 'failed' ? 'bad' : 'dim'}>· {job.state}</span> : null}
      </button>
      {open ? (
        <div className="job-detail">
          {job.summary ? <div>{job.summary}</div> : null}
          {job.error ? <div className="bad">{job.error}</div> : null}
          {job.failed?.length ? <div className="dim small">{job.kind === 'place' ? 'Did not fit' : 'Not routed'}: {job.failed.slice(0, 6).join(', ')}{job.failed.length > 6 ? '…' : ''}</div> : null}
          <div className="dim small">{by}{job.change ? ' · proposal above' : ''}</div>
        </div>
      ) : null}
    </div>
  );
}
