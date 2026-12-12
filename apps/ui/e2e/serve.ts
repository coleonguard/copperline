import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Projects the studio creates (create_project) commit as someone even where git has no identity (a CI runner).
const GIT_PERSON = { GIT_AUTHOR_NAME: 'E2E Person', GIT_AUTHOR_EMAIL: 'e2e@example.invalid', GIT_COMMITTER_NAME: 'E2E Person', GIT_COMMITTER_EMAIL: 'e2e@example.invalid' };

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
  const server: ChildProcess = spawn('node', [join(ROOT, 'packages/cli/dist/cli.js'), 'serve', dir, '--port', String(port)], { env: { ...process.env, ...GIT_PERSON, COPPERLINE_HOME: home } });
  const line = await new Promise<string>((ok, fail) => {
    let out = '';
    server.stdout!.on('data', (d: Buffer) => { out += d; const m = /Open (\S+)/.exec(out); if (m) ok(m[1]!); });
    server.on('exit', (c) => fail(new Error(`server exited ${c}: ${out}`)));
  });
  const u = new URL(line);
  const token = u.searchParams.get('token')!;
  const url = u.origin;
  /** The board's page, as the printed link gives it (/p/<project>/<board>); / is the dashboard. */
  const page = u.pathname;
  const agentToken = (JSON.parse(readFileSync(join(home, 'session.json'), 'utf8')) as { agent_token: string }).agent_token;
  const call = (path: string, body?: unknown, as?: string) => fetch(url + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${as ? agentToken : token}`, 'content-type': 'application/json', ...(as ? { 'x-copperline-agent': as } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(`${path}: ${(j as { error?: string }).error ?? r.status}`); return j; });
  /** A read or an action, as the person or (with `as`) as an agent of that name. */
  const read = (name: string, args: unknown = {}, as?: string) => call(`/api/read/${name}`, args, as);
  const act = (name: string, args: unknown = {}, as?: string) => call(`/api/do/${name}`, args, as);
  return {
    dir, url, page, token, agentToken, git, call, read, act,
    /** Stop the studio and wait for it to exit, so the next spec can take the port. */
    close: async () => {
      const gone = new Promise<void>((ok) => { if (server.exitCode !== null) ok(); else server.once('exit', () => ok()); });
      server.kill();
      await gone;
      rmSync(dir, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    },
  };
}
