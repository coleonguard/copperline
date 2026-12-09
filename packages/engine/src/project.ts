import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EditError, readBoard, type Board } from '@copperline/kicad-format';
import { Emitter } from './events.js';
import { changeCommits, commit, dirtyDesignFiles, headCommit } from './git.js';
import { HISTORY_FILE, readHistory, writeHistory } from './history.js';
import { applyOps } from './ops.js';
import { decide } from './policy.js';
import { Queue } from './queue.js';
import { watchDesignFiles } from './watcher.js';
import type { Author, Change, EngineEvent, Mode, Op } from './types.js';

export const AGENT_TRAILER = (name: string): string => `Co-Authored-By: ${name} (via Copperline) <noreply@copperline.invalid>`;

export class Project {
  readonly events = new Emitter<EngineEvent>();
  protected readonly queue = new Queue();
  protected changes: Change[];
  protected currentBoard: Board;
  private currentMode: Mode = 'watch';
  private outside: Change | undefined;

  protected constructor(readonly dir: string, readonly pcbFile: string, changes: Change[], board: Board, protected readonly clock: () => number) {
    this.changes = changes;
    this.currentBoard = board;
  }

  static async open(dir: string, clock: () => number = Date.now): Promise<Project> {
    const pcbs = readdirSync(dir).filter((f) => f.endsWith('.kicad_pcb'));
    if (pcbs.length !== 1) throw new Error(`expected one .kicad_pcb in ${dir}, found ${pcbs.length}`);
    const pcbFile = pcbs[0]!;
    const commits = await changeCommits(dir);
    const changes = readHistory(dir).map((c) => (commits.has(c.id) ? { ...c, commit: commits.get(c.id)! } : c));
    return new this(dir, pcbFile, changes, readBoard(readFileSync(join(dir, pcbFile), 'utf8')), clock);
  }

  board(): Board { return this.currentBoard; }
  mode(): Mode { return this.currentMode; }
  setMode(mode: Mode): void {
    this.currentMode = mode;
    this.events.emit({ type: 'mode', mode });
  }
  /** Newest first. */
  history(): Change[] { return [...this.changes].reverse(); }
  focus(note: string, where: { ref?: string; x_mm?: number; y_mm?: number } = {}): void {
    this.events.emit({ type: 'focus', note, ...where });
  }

  submit(author: Author, ops: Op[], summary: string): Promise<Change> {
    return this.queue.run(async () => {
      const change: Change = { id: randomUUID().slice(0, 8), author, ops, summary, state: 'proposed', base_commit: await headCommit(this.dir), created_ms: this.clock() };
      if (decide(author, ops, this.currentMode, this.currentBoard) === 'propose') {
        // Check the ops fit the board now, so a proposal that can never apply is rejected at once.
        try { applyOps(this.readPcb(), ops); } catch (e) { return this.record({ ...change, state: 'rejected', reason: errorText(e) }); }
        return this.record(change);
      }
      return this.applyChange(change);
    });
  }

  accept(id: string): Promise<Change> {
    return this.queue.run(async () => {
      const change = this.find(id);
      if (change.state === 'out_of_date') throw new Error('proposal is out of date');
      if (change.state !== 'proposed') throw new Error(`change ${id} is ${change.state}, not proposed`);
      return this.applyChange(change, true);
    });
  }

  reject(id: string, reason?: string): Promise<Change> {
    return this.queue.run(async () => {
      const change = this.find(id);
      if (change.state !== 'proposed' && change.state !== 'out_of_date') throw new Error(`change ${id} is ${change.state}, not proposed`);
      return this.record({ ...change, state: 'rejected', ...(reason ? { reason } : {}) });
    });
  }

  /** The edit made outside the studio that is waiting to be adopted, if any. */
  pendingOutside(): Change | undefined { return this.outside; }

  /** Start noticing edits made outside the studio (KiCad, an editor, git). Returns a stop function. */
  watch(): () => void {
    return watchDesignFiles(this.dir, () => { void this.queue.run(() => this.checkOutside()); });
  }

  /** Look for design files the studio did not write; announce them once as an outside change. */
  async checkOutside(): Promise<Change | undefined> {
    const dirty = await dirtyDesignFiles(this.dir);
    if (!dirty.length) { this.outside = undefined; return undefined; }
    if (!this.outside) {
      this.outside = { id: 'outside-' + randomUUID().slice(0, 6), author: { kind: 'outside' }, ops: [], summary: 'Edited outside the studio',
        state: 'proposed', base_commit: await headCommit(this.dir), created_ms: this.clock() };
      this.events.emit({ type: 'change', change: this.outside });
    }
    return this.outside;
  }

  /** Commit the outside edits as they are; proposals made against the old version become out of date. */
  adoptOutside(): Promise<Change> {
    return this.queue.run(async () => {
      const dirty = await dirtyDesignFiles(this.dir);
      if (!dirty.length) throw new Error('no outside edits to adopt');
      const change: Change = { ...(this.outside ?? { id: 'outside-' + randomUUID().slice(0, 6), author: { kind: 'outside' } as const, ops: [],
        summary: 'Edited outside the studio', base_commit: await headCommit(this.dir), created_ms: this.clock() }), state: 'applied' };
      this.outside = undefined;
      for (const c of this.changes) {
        if (c.state === 'proposed') {
          Object.assign(c, { state: 'out_of_date', reason: 'the board changed outside the studio' });
          this.events.emit({ type: 'change', change: c });
        }
      }
      this.changes.push(change);
      writeHistory(this.dir, this.changes);
      change.commit = await commit(this.dir, [...dirty, HISTORY_FILE], `${change.summary}\n\nCopperline-Change: ${change.id}`);
      this.currentBoard = readBoard(this.readPcb());
      this.events.emit({ type: 'change', change });
      this.events.emit({ type: 'board', board: this.currentBoard });
      return change;
    });
  }

  protected readPcb(): string { return readFileSync(join(this.dir, this.pcbFile), 'utf8'); }

  protected find(id: string): Change {
    const c = this.changes.find((x) => x.id === id);
    if (!c) throw new Error(`no change ${id}`);
    return c;
  }

  /** Store a change (new or updated) in history and announce it. */
  protected record(change: Change): Change {
    const i = this.changes.findIndex((c) => c.id === change.id);
    if (i >= 0) this.changes[i] = change; else this.changes.push(change);
    writeHistory(this.dir, this.changes);
    this.events.emit({ type: 'change', change });
    return change;
  }

  private async applyChange(change: Change, accepting = false): Promise<Change> {
    if ((await dirtyDesignFiles(this.dir)).length) throw new Error('outside edits pending: adopt or discard them first');
    let text: string;
    try {
      text = applyOps(this.readPcb(), change.ops);
    } catch (e) {
      if (!(e instanceof EditError)) throw e;
      if (accepting) {
        this.record({ ...change, state: 'out_of_date', reason: errorText(e) });
        throw new Error(`proposal is out of date: ${errorText(e)}`);
      }
      return this.record({ ...change, state: 'rejected', reason: errorText(e) });
    }
    writeFileSync(join(this.dir, this.pcbFile), text);
    const applied: Change = { ...change, state: 'applied' };
    const i = this.changes.findIndex((c) => c.id === change.id);
    if (i >= 0) this.changes[i] = applied; else this.changes.push(applied);
    writeHistory(this.dir, this.changes);
    const trailers = [`Copperline-Change: ${change.id}`];
    if (change.author.kind === 'agent') trailers.push(AGENT_TRAILER(change.author.name));
    applied.commit = await commit(this.dir, [this.pcbFile, HISTORY_FILE], `${change.summary}\n\n${trailers.join('\n')}`);
    this.currentBoard = readBoard(text);
    this.events.emit({ type: 'change', change: applied });
    this.events.emit({ type: 'board', board: this.currentBoard });
    return applied;
  }
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
