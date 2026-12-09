import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Change } from './types.js';

export const HISTORY_FILE = 'copperline/history.jsonl';

export function readHistory(dir: string): Change[] {
  const file = join(dir, HISTORY_FILE);
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Change);
}

export function writeHistory(dir: string, changes: Change[]): void {
  mkdirSync(join(dir, 'copperline'), { recursive: true });
  const rows = changes.map(({ commit: _commit, ...c }) => JSON.stringify(c));
  writeFileSync(join(dir, HISTORY_FILE), rows.join('\n') + '\n');
}
