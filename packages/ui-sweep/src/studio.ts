import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { App, Truth } from 'watchingeye';

// Projects the studio creates (create_project) commit as someone even where git has no identity (a CI runner).
const GIT_PERSON = { GIT_AUTHOR_NAME: 'Sweep Person', GIT_AUTHOR_EMAIL: 'sweep@example.invalid', GIT_COMMITTER_NAME: 'Sweep Person', GIT_COMMITTER_EMAIL: 'sweep@example.invalid' };

/** The repository root. */
export const ROOT = resolve(import.meta.dirname, '../../..');

type StudioExtra = {
  token: string; dir?: string; home: string; projects: string; server: ChildProcess; firstPage: string;
  open(path?: string): string;
  call(path: string, body?: unknown, as?: string): Promise<Record<string, unknown>>;
  read(name: string, args?: unknown, as?: string): Promise<Record<string, unknown>>;
  act(name: string, args?: unknown, as?: string): Promise<Record<string, unknown>>;
  kill(): Promise<void>;
};
export type Studio = App & StudioExtra;

/**
 * A real studio on a throwaway home. With `fixture`, a git copy of fixtures/<fixture> is served as the open
 * board; without, the studio starts on the dashboard with no projects.
 */
export async function startStudio(port: number, opts: { fixture?: string } = {}): Promise<App & StudioExtra> {
  const home = mkdtempSync(join(tmpdir(), 'ui-sweep-home-'));
  const projects = mkdtempSync(join(tmpdir(), 'ui-sweep-projects-'));
  let dir: string | undefined;
  if (opts.fixture) {
    dir = mkdtempSync(join(tmpdir(), 'ui-sweep-board-'));
    cpSync(join(ROOT, 'fixtures', opts.fixture), dir, { recursive: true });
    const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Sweep Person');
    git('config', 'user.email', 'sweep@example.invalid');
    git('add', '-A');
    git('commit', '-qm', 'fixture');
  }
  const args = [join(ROOT, 'packages/cli/dist/cli.js'), 'serve', ...(dir ? [dir] : []), '--port', String(port)];
  const server: ChildProcess = spawn('node', args, { env: { ...process.env, ...GIT_PERSON, COPPERLINE_HOME: home, COPPERLINE_PROJECTS: projects } });
  process.once('exit', () => { if (server.exitCode === null) server.kill(); });
  const link = await new Promise<string>((ok, fail) => {
    let out = '';
    server.stdout!.on('data', (d: Buffer) => { out += d; const m = /Open (\S+)/.exec(out); if (m) ok(m[1]!); });
    server.stderr!.on('data', (d: Buffer) => { out += d; });
    server.on('exit', (c) => fail(new Error(`studio exited ${c}: ${out}`)));
  });
  const u = new URL(link);
  const token = u.searchParams.get('token')!;
  const url = u.origin;
  const agentToken = (JSON.parse(readFileSync(join(home, 'session.json'), 'utf8')) as { agent_token: string }).agent_token;
  const call = async (path: string, body?: unknown, as?: string) => {
    const r = await fetch(url + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${as ? agentToken : token}`, 'content-type': 'application/json', ...(as ? { 'x-copperline-agent': as } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const j = await r.json() as Record<string, unknown>;
    if (!r.ok) throw new Error(`${path}: ${(j as { error?: string }).error ?? r.status}`);
    return j;
  };
  return {
    url, token, dir, home, projects, server, pid: server.pid,
    /** The page the studio opened on (a board, or / for the dashboard). */
    firstPage: u.pathname,
    /** A link that logs the browser in: the token is kept for the tab and removed from the address. */
    open: (path = '/') => `${url}${path}${path.includes('?') ? '&' : '?'}token=${token}`,
    call,
    read: (name: string, args: unknown = {}, as?: string) => call(`/api/read/${name}`, args, as),
    act: (name: string, args: unknown = {}, as?: string) => call(`/api/do/${name}`, args, as),
    /** Stop the studio (the "server gone" state keeps the page open while this runs). */
    kill: async () => {
      const gone = new Promise<void>((ok) => { if (server.exitCode !== null) ok(); else server.once('exit', () => ok()); });
      server.kill();
      await gone;
    },
    close: async () => {
      if (server.exitCode === null) { const gone = new Promise<void>((ok) => server.once('exit', () => ok())); server.kill(); await gone; }
      for (const d of [home, projects, dir]) if (d) rmSync(d, { recursive: true, force: true });
    },
  };
}

/**
 * What the studio says about every check on every board, as the person reads it (no agent session, so
 * nothing shows up as an agent in the UI). Board pages give fresh/stale; the dashboard gives verdicts.
 */
export async function truthOf(s: Studio): Promise<Truth> {
  const list = (await s.read('list_projects')) as { projects: { boards: { key: string; open?: boolean; checks?: Record<string, string> }[] }[] };
  const out: Truth = {};
  for (const b of list.projects.flatMap((p) => p.boards)) {
    out[b.key] = Object.fromEntries(Object.entries(b.checks ?? {}).map(([id, verdict]) => [id, { verdict, stale: false, title: id }]));
    if (!b.open) continue;
    const ev = (await s.call(`/api/p/${b.key}/read/get_evidence`, {}).catch(() => [])) as unknown as { check: string; verdict: string; stale: boolean; title: string }[];
    if (Array.isArray(ev)) for (const e of ev) out[b.key]![e.check] = { verdict: e.verdict, stale: e.stale, title: e.title };
  }
  return out;
}
