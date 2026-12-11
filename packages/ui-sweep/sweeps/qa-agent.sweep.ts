import { test } from '@playwright/test';
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { type Finding, OUT, record, RUN } from '../src/findings';
import { SCENARIOS } from '../src/scenarios';
import { startStudio } from '../src/studio';

/**
 * qa-agent (billrichards/qa-agent, MIT): keyboard, mouse, form, accessibility and runtime-error suites per
 * page, run as its own program on the studio's pages. Needs .ui-sweep/venv (see the package README).
 * Its LLM "instructions" mode runs only when ANTHROPIC_API_KEY or OPENAI_API_KEY is set.
 */
const run = promisify(execFile);
const PY = join(OUT, 'venv/bin/qa-agent');
const only = process.env.UI_SWEEP_SCENARIOS?.split(',');
const PICK = ['board', 'crowded', 'busy'];

type QaFinding = Record<string, unknown> & { title?: string; description?: string; severity?: string; category?: string; url?: string; element?: string; selector?: string };

for (const [i, sc] of SCENARIOS.entries()) {
  if (!PICK.includes(sc.name) || (only && !only.includes(sc.name))) continue;
  test(`qa-agent ${sc.name}`, async () => {
    test.skip(!existsSync(PY), 'qa-agent is not installed: see packages/ui-sweep/README.md');
    test.setTimeout(900_000);
    const studio = await startStudio(4480 + i, { fixture: sc.fixture });
    try {
      const paths = await sc.setup(studio);
      const out = join(RUN, 'qa-agent', sc.name);
      const args = ['--mode', 'focused', '--output', 'json', '--output-dir', out, '--screenshots', '--max-interactions', '25', '--rate-limit', '0', '--timeout', '20000',
        ...(process.env.UI_SWEEP_QA_INSTRUCTIONS && (process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY) ? ['--instructions', process.env.UI_SWEEP_QA_INSTRUCTIONS] : []),
        ...paths.map((p) => studio.open(p))];
      const res = await run(PY, args, { maxBuffer: 64 * 1024 * 1024, timeout: 840_000 }).catch((e: { stdout?: string; stderr?: string; code?: number }) => e);
      const json = findJson(out);
      if (!json) { record.finding({ source: 'qa-agent', kind: 'tool-failed', severity: 'medium', scenario: sc.name, message: `qa-agent wrote no report: ${String((res as { stderr?: string }).stderr ?? '').slice(-300)}` }); return; }
      const data = JSON.parse(readFileSync(json, 'utf8')) as { findings?: QaFinding[]; pages?: { url: string; findings?: QaFinding[] }[] };
      const all = [...(data.findings ?? []), ...(data.pages ?? []).flatMap((p) => (p.findings ?? []).map((f) => ({ url: p.url, ...f })))];
      for (const f of all) { const x = fromQa(f, sc.name); if (x) record.finding(x); }
    } finally { await studio.close(); }
  });
}

function findJson(dir: string): string | undefined {
  if (!existsSync(dir)) return undefined;
  const files: string[] = [];
  const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (n.endsWith('.json')) files.push(p); } };
  walk(dir);
  return files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
}

const SEV: Record<string, Finding['severity']> = { critical: 'high', high: 'high', medium: 'medium', low: 'low', info: 'info' };

/**
 * What qa-agent reports that is not a Copperline problem, found by checking its findings against the other
 * tools: driver messages from headless WebGL, and 'meter', a valid ARIA 1.2 role its list lacks.
 */
function noise(f: QaFinding): boolean {
  const warnings = (f.metadata as { warnings?: string[] } | undefined)?.warnings ?? [];
  if (f.category === 'console_error' && warnings.length && warnings.every((w) => /GL Driver Message/.test(w))) return true;
  if (/Invalid ARIA role/i.test(String(f.title)) && /'meter'/.test(String(f.description))) return true;
  return false;
}

export function fromQa(f: QaFinding, scenario: string): Finding | null {
  if (noise(f)) return null;
  let sev = SEV[String(f.severity ?? 'low').toLowerCase()] ?? 'low';
  // qa-agent asks for 44 px targets (WCAG AAA) and skip links; axe already holds the 24 px AA minimum.
  if (/Small click targets|skip navigation/i.test(String(f.title))) sev = 'low';
  const selector = String(f.element_selector ?? f.element_text ?? f.title ?? '').slice(0, 160) || undefined;
  return {
    source: 'qa-agent', kind: `qa:${String(f.category ?? f.test_name ?? 'finding').toLowerCase().replace(/\s+/g, '-')}`, severity: sev, scenario, test: 'qa-agent',
    url: String(f.url ?? '').replace(/token=[^&]+/, 'token=…'), selector,
    message: `${f.title ?? ''}${f.description ? `: ${f.description}` : ''}`.slice(0, 400), extra: { raw: JSON.parse(JSON.stringify(f).replace(/token=[^&"]+/g, 'token=…')) },
  };
}
