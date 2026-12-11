import { test } from '@playwright/test';
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { OUT, record, RUN } from '../src/findings';
import { SCENARIOS } from '../src/scenarios';
import { startStudio } from '../src/studio';

/**
 * Explorbot (testomatio/explorbot, Elastic License 2.0: run as a separate dev tool, never shipped): plans and
 * runs its own exploratory tests. Needs Node 24 (installed beside it in .ui-sweep/explorbot) and an AI provider
 * key the owner sets: EXPLORBOT_AI_PROVIDER (openrouter, groq, openai…) and that provider's key variable.
 * Without them this is skipped, and says so.
 */
const run = promisify(execFile);
const HOME = join(OUT, 'explorbot');
const BIN = join(HOME, 'node_modules/.bin');
const only = process.env.UI_SWEEP_SCENARIOS?.split(',');
const KNOWLEDGE = [
  'This is Copperline, a local studio where a person and an AI agent design circuit boards together.',
  'Never press Export, Refresh stock or anything that orders or uploads. Removing a project only takes it off the list.',
  'A pass shown for a check whose result is unknown or stale is a bug. Text cut off or drawn over other text is a bug.',
].join(' ');

for (const [i, sc] of SCENARIOS.entries()) {
  if (!['board', 'crowded'].includes(sc.name) || (only && !only.includes(sc.name))) continue;
  test(`explorbot ${sc.name}`, async () => {
    test.skip(!existsSync(join(BIN, 'explorbot')), 'Explorbot is not installed: see packages/ui-sweep/README.md');
    test.skip(!process.env.EXPLORBOT_AI_PROVIDER, 'Explorbot needs an AI provider key: set EXPLORBOT_AI_PROVIDER and its key (see README)');
    test.setTimeout(1_500_000);
    const studio = await startStudio(4490 + i, { fixture: sc.fixture });
    try {
      const paths = await sc.setup(studio);
      const out = join(RUN, 'explorbot', sc.name);
      const start = paths[paths.length - 1]!;
      const res = await run(join(BIN, 'explorbot'), ['explore', start, '--base-url', studio.open('/'), '--headless', '--max-tests', process.env.UI_SWEEP_EXPLORBOT_TESTS ?? '5', '--max-duration', '20'], {
        env: { ...process.env, PATH: `${BIN}:${process.env.PATH}`, EXPLORBOT_URL: studio.url, EXPLORBOT_OUTPUT: out, EXPLORBOT_NO_BANNER: '1', EXPLORBOT_KNOWLEDGE: KNOWLEDGE },
        maxBuffer: 64 * 1024 * 1024, timeout: 1_440_000,
      }).catch((e: { stdout?: string; stderr?: string }) => e);
      const reports = files(out).filter((f) => /report.*\.md$|\.md$/.test(f) && /report/i.test(f));
      if (!reports.length) { record.finding({ source: 'explorbot', kind: 'tool-failed', severity: 'medium', scenario: sc.name, message: `Explorbot wrote no report: ${String(res.stderr ?? res.stdout ?? '').slice(-400)}` }); return; }
      // Its report lists each test with a verdict; a failed one is a finding with the report and screencast to look at.
      for (const r of reports) for (const line of readFileSync(r, 'utf8').split('\n')) {
        if (/\b(fail(ed)?|✗|✘|error)\b/i.test(line) && line.trim().length > 8) record.finding({ source: 'explorbot', kind: 'explorbot-failed-test', severity: 'medium', scenario: sc.name, test: 'explorbot', message: line.replace(/[#*`|]/g, '').trim().slice(0, 300), extra: { report: r } });
      }
    } finally { await studio.close(); }
  });
}

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else out.push(p); } };
  walk(dir);
  return out;
}
