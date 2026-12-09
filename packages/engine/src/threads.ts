import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Author, Op } from './types.js';

/** What a thread is about: a part, a point on the board, a check finding, or nothing (general chat). */
export type Anchor =
  | { ref: string }
  | { x_mm: number; y_mm: number }
  | { check: string; item: number; ref?: string; x_mm?: number; y_mm?: number }
  | null;
export interface Action { label: string; change_id?: string; chosen?: boolean }
export interface Message { id: string; author: Author; text: string; at_ms: number; actions: Action[] }
export interface Thread { id: string; anchor: Anchor; resolved: boolean; created_ms: number; messages: Message[] }
/** An action as the agent offers it: ops make it a proposal, no ops make it a quick reply. */
export interface ActionInput { label: string; ops?: Op[]; summary?: string }
/** Something the person did that a waiting agent should hear about. */
export interface Activity {
  seq: number;
  at_ms: number;
  kind: 'message' | 'accepted' | 'rejected' | 'resolved';
  thread?: string;
  change?: string;
  text?: string;
}

export const THREADS_FILE = 'copperline/threads.json';
export const MAX_ACTIONS = 3;
export const MAX_LABEL = 24;

export function readThreads(dir: string): Thread[] {
  const file = join(dir, THREADS_FILE);
  if (!existsSync(file)) return [];
  return (JSON.parse(readFileSync(file, 'utf8')) as { threads: Thread[] }).threads;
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
  }
}
