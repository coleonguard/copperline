import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FIXTURE = fileURLToPath(new URL('../../../fixtures/TL-SN-002/', import.meta.url));
export function tempCopy(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cl-checks-'));
  cpSync(FIXTURE, dir, { recursive: true });
  return dir;
}
