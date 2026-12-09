import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '../../..');

/** A temporary git copy of the fixture with `copperline serve` running on it. */
export async function serveFixture(port: number) {
  const dir = mkdtempSync(join(tmpdir(), 'copperline-e2e-'));
  const home = mkdtempSync(join(tmpdir(), 'copperline-home-'));
  cpSync(join(ROOT, 'fixtures/TL-SN-002'), dir, { recursive: true });
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'E2E Person');
  git('config', 'user.email', 'e2e@example.invalid');
  git('add', '-A');
  git('commit', '-qm', 'fixture');
  const server: ChildProcess = spawn('node', [join(ROOT, 'packages/cli/dist/cli.js'), 'serve', dir, '--port', String(port)], { env: { ...process.env, COPPERLINE_HOME: home } });
  const line = await new Promise<string>((ok, fail) => {
    let out = '';
    server.stdout!.on('data', (d: Buffer) => { out += d; const m = /Open (\S+)/.exec(out); if (m) ok(m[1]!); });
    server.on('exit', (c) => fail(new Error(`server exited ${c}: ${out}`)));
  });
  const u = new URL(line);
  const token = u.searchParams.get('token')!;
  const url = u.origin;
  const call = (path: string, body?: unknown) => fetch(url + path, {
    method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).then((r) => r.json());
  return {
    dir, url, token, git, call,
    close: () => { server.kill(); rmSync(dir, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }); },
  };
}
