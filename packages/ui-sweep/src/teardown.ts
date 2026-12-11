import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { RUN } from './findings';

/** Stop any studio a killed test left running (only pids this sweep started, and only if each is still a studio). */
export default async function teardown() {
  const file = join(RUN, 'studios.pids');
  if (!existsSync(file)) return;
  for (const pid of readFileSync(file, 'utf8').split('\n').filter(Boolean).map(Number)) {
    try {
      // Pids get reused: only stop it if it is still a Copperline studio.
      const cmd = execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' });
      if (cmd.includes('packages/cli/dist/cli.js serve')) process.kill(pid, 'SIGTERM');
    } catch { /* already gone */ }
  }
  rmSync(file, { force: true });
}
