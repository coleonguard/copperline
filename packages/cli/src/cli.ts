#!/usr/bin/env node
/** copperline serve <dir> [--port N] [--open] | copperline check <dir> [--only a,b] | copperline models fetch <dir> | copperline mcp */
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ALL_CHECKS, EvidenceStore, fetchLcscModel, modelCache, modelFetchPlan, runChecks } from '@copperline/checks';
import { runStdio } from '@copperline/mcp';
import { startServer } from '@copperline/server';

const USAGE = `usage:
  copperline serve <project dir> [--port N] [--open]   run the studio on 127.0.0.1
  copperline check <project dir> [--only erc,drc,...]  run checks; exit 0 only if all pass
  copperline models fetch <project dir> [--dry-run]    download 3D models KiCad lacks, from EasyEDA by LCSC number
  copperline mcp                                       MCP connector on stdio (for Claude Code, Cursor, ...)
`;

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
  if (cmd === 'serve' && rest[0]) {
    const port = flag(rest, '--port');
    const s = await startServer({ dir: resolve(rest[0]), ...(port ? { port: Number(port) } : {}) });
    const link = `${s.url}/?token=${s.token}`;
    write(`Copperline is running for ${resolve(rest[0])}\nOpen ${link}\n`);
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
