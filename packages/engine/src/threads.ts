import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Author, Op } from './types.js';

/** What a thread is about: an address (part:U6, point:150,100@F.Cu, finding:rails/vsys-sag, change:c7…) or null for the general conversation. */
export type Anchor = string | null;
/** Where the pin was when the thread started, so it stays on the board if what it pointed at goes away. */
export interface PinPlace { x_mm: number; y_mm: number; layer?: string }
/** What the person had on screen when they wrote. */
export interface ScreenContext { view: string; layer: string; selection: string[]; drawer?: string; visible?: [number, number, number, number] }
/**
 * A button. change_id: a design action, made a proposal the press accepts. action + args (no change_id): a view
 * action the studio runs on press. Neither: a plain answer.
 */
export interface Action { label: string; change_id?: string; action?: string; args?: Record<string, unknown>; chosen?: boolean }
export interface Message { id: string; author: Author; text: string; at_ms: number; actions: Action[]; context?: ScreenContext; mentions?: string[] }
export interface Thread { id: string; anchor: Anchor; at?: PinPlace; resolved: boolean; created_ms: number; messages: Message[] }
/** A button as the agent offers it: ops make it a proposal; action + args a view action; neither a plain answer. */
export interface ActionInput { label: string; ops?: Op[]; summary?: string; action?: string; args?: Record<string, unknown> }
/** Something that happened that a waiting agent should hear about. */
export interface Activity {
  seq: number;
  at_ms: number;
  kind: 'message' | 'accepted' | 'rejected' | 'resolved' | 'change' | 'outside_change' | 'evidence_delta' | 'job' | 'view';
  /** One line saying what happened. */
  text?: string;
  /** What it is about. */
  addresses?: string[];
  thread?: string;
  change?: string;
  /** @names in a message: only those agents hear it. */
  mentions?: string[];
  /** Anything else the kind carries (an evidence delta, a job, a screen context). */
  data?: Record<string, unknown>;
}

/** @names in a message. */
export const mentionsIn = (text: string): string[] => [...new Set([...text.matchAll(/(?:^|[\s(])@([A-Za-z][\w.-]{0,39})/g)].map((m) => m[1]!.toLowerCase()))];

/** Older threads.json anchors ({ref}, {x_mm, y_mm}, {check, item}) become addresses; their place is kept. */
export function migrateAnchor(a: unknown): { anchor: Anchor; at?: PinPlace } {
  if (a === null || a === undefined) return { anchor: null };
  if (typeof a === 'string') return { anchor: a };
  const x = a as { ref?: string; x_mm?: number; y_mm?: number; check?: string; item?: number };
  const at = typeof x.x_mm === 'number' && typeof x.y_mm === 'number' ? { at: { x_mm: x.x_mm, y_mm: x.y_mm } } : {};
  if (typeof x.check === 'string') return { anchor: `check:${x.check}`, ...at };
  if (typeof x.ref === 'string') return { anchor: `part:${x.ref}`, ...at };
  if (at.at) return { anchor: `point:${+at.at.x_mm.toFixed(3)},${+at.at.y_mm.toFixed(3)}`, ...at };
  return { anchor: null };
}

export const THREADS_FILE = 'copperline/threads.json';
export const MAX_ACTIONS = 3;
export const MAX_LABEL = 24;

export function readThreads(dir: string): Thread[] {
  const file = join(dir, THREADS_FILE);
  if (!existsSync(file)) return [];
  return (JSON.parse(readFileSync(file, 'utf8')) as { threads: (Thread & { anchor: unknown })[] }).threads.map((t) => {
    if (typeof t.anchor === 'string' || t.anchor === null) return t;
    const m = migrateAnchor(t.anchor);
    return { ...t, anchor: m.anchor, ...(t.at ? { at: t.at } : m.at ? { at: m.at } : {}) };
  });
}

export function writeThreads(dir: string, threads: Thread[]): void {
  const file = join(dir, THREADS_FILE);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify({ threads }, null, 1)}\n`);
  renameSync(`${file}.tmp`, file);
}

export function checkActions(actions: ActionInput[]): void {
  if (actions.length > MAX_ACTIONS) throw new Error(`at most three actions per message, got ${actions.length}`);
  for (const a of actions) {
    const label = a.label.trim();
    if (!label) throw new Error('action label is empty');
    if (label.length > MAX_LABEL) throw new Error(`action label "${label}" is longer than 24 characters`);
    if (a.ops && a.ops.length === 0) throw new Error(`action "${label}" has an empty op list`);
    if (a.ops && a.action) throw new Error(`action "${label}" has both ops and a view action`);
  }
}
