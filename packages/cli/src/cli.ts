#!/usr/bin/env node
/** copperline serve <dir> [--port N] [--open] | copperline check <dir> [--only a,b] | copperline models fetch <dir> | copperline mcp */
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { decl, renderDocs } from '@copperline/agent-api';
import { pathToFileURL } from 'node:url';
import { ALL_CHECKS, EvidenceStore, fetchLcscModel, modelCache, modelFetchPlan, runChecks } from '@copperline/checks';
import { runStdio } from '@copperline/mcp';
import { startServer } from '@copperline/server';
import { discoverBoards } from '@copperline/workspace';
import { newProject } from './new.js';

const USAGE = `usage:
  copperline serve [<project dir>] [--port N] [--open] run the studio on 127.0.0.1: its projects, or this folder's board
  copperline check <project dir> [--only erc,drc,...]  run checks; exit 0 only if all pass
  copperline models fetch <project dir> [--dry-run]    download 3D models KiCad lacks, from EasyEDA by LCSC number
  copperline mcp                                       MCP connector on stdio (for Claude Code, Cursor, ...)
  copperline read <name> ['<json args>']               a read, as the default agent session (or COPPERLINE_TOKEN)
  copperline do <name> ['<json args>']                 an action, likewise
  copperline connect <name> [--grants read,talk,...]   a new agent session: prints its token and setup lines
  copperline docs                                      the agent API, generated from its declarations
  copperline new <dir> [--netlist n.json] [--lib d] [--rules p.kicad_pro] [--size WxH]
                                                       a new board: empty, or from a netlist with parts packed for Place
`;

/** A call to the running studio, as an agent (the person's launch token only with asPerson). */
async function studioCall(name: string, args: unknown, how: 'read' | 'do', asPerson = false): Promise<unknown> {
  const home = process.env.COPPERLINE_HOME ?? join(homedir(), '.copperline');
  const file = join(home, 'session.json');
  if (!existsSync(file)) throw new Error('Copperline is not running: start it with `copperline serve <project dir>`');
  const s = JSON.parse(readFileSync(file, 'utf8')) as { url: string; token: string; agent_token?: string };
  const token = asPerson ? s.token : process.env.COPPERLINE_TOKEN ?? s.agent_token;
  let res: Response;
  try {
    res = await fetch(`${s.url}/api/${how}/${name}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-copperline-agent': 'copperline cli' }, body: JSON.stringify(args ?? {}) });
  } catch { throw new Error(`Copperline is not answering at ${s.url}`); }
  const data = (await res.json()) as { error?: string };
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

const flag = (args: string[], name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

export async function main(argv: string[], write: (s: string) => void = (s) => process.stdout.write(s)): Promise<number> {
  const [cmd, ...rest] = argv;
  if (cmd === 'check' && rest[0]) {
    const dir = resolve(rest[0]);
    const only = flag(rest, '--only')?.split(',');
    const views = await runChecks(dir, ALL_CHECKS, new EvidenceStore(dir), only);
    for (const v of views) {
      const head = Object.entries(v.metrics)[0];
      write(`${v.title.padEnd(8)} ${v.verdict.padEnd(12)} ${head ? `${head[0]} ${head[1].value}${head[1].unit ? ' ' + head[1].unit : ''}` : ''}\n`);
      for (const i of v.items.filter((x) => x.severity === 'error').slice(0, 5)) write(`         - ${i.message}\n`);
    }
    return views.every((v) => v.verdict === 'pass' || v.verdict === 'needs_bench') ? 0 : 1;
  }
  if (cmd === 'serve') {
    const port = flag(rest, '--port');
    const given = rest[0] && !rest[0].startsWith('--') ? resolve(rest[0]) : undefined;
    // An empty or new folder: start an empty board there, for an agent (or the person) to build up from a description.
    // A folder with boards in subfolders (a project) is opened as it is.
    if (given && (!existsSync(given) || !discoverBoards(given).length)) {
      if (await newProject(given, undefined, {}, write) !== 0) return 1;
    }
    const s = await startServer({ ...(given ? { dir: given } : {}), ...(port ? { port: Number(port) } : {}) });
    const link = `${s.url}/${s.board ? `p/${s.board}` : ''}?token=${s.token}`;
    write(`Copperline is running${given ? ` for ${given}` : ''}\nOpen ${link}\n`);
    if (rest.includes('--open') && process.platform === 'darwin') execFile('open', [link]);
    const stop = () => { void s.close().then(() => process.exit(0)); };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    await new Promise(() => undefined);
    return 0;
  }
  if (cmd === 'models' && rest[0] === 'fetch' && rest[1]) {
    const dir = resolve(rest[1]);
    const cache = modelCache();
    const plan = await modelFetchPlan(dir, cache);
    for (const p of plan.cached) write(`cached   ${p.lcsc.padEnd(10)} ${p.refs.join(', ')}\n`);
    for (const r of plan.noLcsc) write(`no LCSC  ${r}: add an LCSC property to the footprint or a sourcing row\n`);
    if (!plan.fetch.length) { write('Nothing to download.\n'); return 0; }
    write(`From easyeda.com (part data) and modules.easyeda.com (OBJ model) into ${cache}:\n`);
    for (const p of plan.fetch) write(`fetch    ${p.lcsc.padEnd(10)} ${p.refs.join(', ')}\n`);
    if (rest.includes('--dry-run')) { write('dry run: nothing downloaded\n'); return 0; }
    let failed = 0;
    for (const p of plan.fetch) {
      const r = await fetchLcscModel(p.lcsc, { cache });
      if (r.status === 'failed') failed++;
      write(`${r.status.padEnd(8)} ${p.lcsc.padEnd(10)} ${r.title ?? r.reason ?? ''}\n`);
    }
    return failed ? 1 : 0;
  }
  if ((cmd === 'read' || cmd === 'do') && rest[0]) {
    const d = decl(rest[0]);
    if (!d || d.who === 'person') { write(`no ${cmd === 'read' ? 'read' : 'action'} named ${rest[0]}: see copperline docs\n`); return 2; }
    let args: unknown = {};
    if (rest[1]) { try { args = JSON.parse(rest[1]); } catch { write('arguments must be JSON, e.g. \'{"ref":"U6"}\'\n'); return 2; } }
    write(`${JSON.stringify(await studioCall(d.name, args, d.kind === 'read' ? 'read' : 'do'), null, 1)}\n`);
    return 0;
  }
  if (cmd === 'connect' && rest[0]) {
    const grants = flag(rest, '--grants')?.split(',');
    const r = (await studioCall('create_session', { name: rest[0], ...(grants ? { grants } : {}) }, 'do', true)) as { session: { name: string; grants: string[] }; token: string; setup: Record<string, string> };
    write(`Session ${r.session.name} (${r.session.grants.join(', ')}). The token is shown once.\n\nClaude Code:\n  ${r.setup.claude_code}\n\nCursor (mcp.json):\n${r.setup.cursor}\n\nCodex (config.toml):\n${r.setup.codex}\n\nAny MCP client:\n  ${r.setup.env}\n`);
    return 0;
  }
  if (cmd === 'docs') { write(renderDocs()); return 0; }
  if (cmd === 'new' && rest[0]) {
    const libs = rest.flatMap((a, i) => (a === '--lib' && rest[i + 1] ? [resolve(rest[i + 1]!)] : []));
    const [w, h] = (flag(rest, '--size') ?? '').split('x').map(Number);
    return newProject(resolve(rest[0]), flag(rest, '--netlist') ? resolve(flag(rest, '--netlist')!) : undefined, { libs, ...(w && h ? { w_mm: w, h_mm: h } : {}), ...(flag(rest, '--rules') ? { rules: resolve(flag(rest, '--rules')!) } : {}) }, write);
  }
  if (cmd === 'mcp') {
    await runStdio();
    return 0;
  }
  write(USAGE);
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).then((code) => { if (code !== 0 || process.argv[2] === 'check') process.exit(code); }, (e: unknown) => {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
  });
}
