import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { filesMatching } from './files.js';
import type { CheckAdapter, CheckResult } from './types.js';

const run = promisify(execFile);
export const WORKERS_DIR = fileURLToPath(new URL('../../../workers/', import.meta.url));
const python = (): string => process.env.COPPERLINE_PYTHON ?? 'python3';

function parseResult(stdout: string): CheckResult {
  const r = JSON.parse(stdout.trim().split('\n').pop() ?? '') as CheckResult & { stock_checked?: string };
  if (!['pass', 'fail', 'needs_bench', 'unknown'].includes(r.verdict) || typeof r.metrics !== 'object' || !Array.isArray(r.items)) {
    throw new Error('worker output is not evidence JSON');
  }
  const table = r.table && Array.isArray(r.table.columns) && Array.isArray(r.table.rows) ? { table: r.table } : {};
  const charts = Array.isArray(r.charts) ? { charts: r.charts } : {};
  const asOf = typeof r.stock_checked === 'string' ? { as_of: r.stock_checked } : {};
  return { verdict: r.verdict, metrics: r.metrics, items: r.items, assumptions: r.assumptions ?? [], ...table, ...charts, ...asOf };
}

/**
 * A check run by a Python worker: `python3 -I <script> --project <dir> --json`, one JSON object on stdout.
 * Inputs are the project files it reads plus the worker's own source, so editing a model makes evidence stale.
 */
export function pythonAdapter(id: string, title: string, script: string, projectInputs: (string | RegExp)[], toolFiles: string[] = [script]): CheckAdapter {
  return {
    id,
    title,
    inputs: async (dir) => [
      ...filesMatching(dir, (r) => projectInputs.some((p) => (typeof p === 'string' ? r === p : p.test(r)))),
      ...toolFiles,
    ],
    run: async (dir) => {
      try {
        const { stdout } = await run(python(), ['-I', script, '--project', dir, '--json'], { timeout: 300_000, maxBuffer: 16 * 1024 * 1024 });
        return parseResult(stdout);
      } catch (e) {
        const err = e as { stderr?: string; message: string };
        throw new Error((err.stderr?.trim().split('\n').pop() ?? '') || err.message);
      }
    },
  };
}

const talos = (f: string): string => join(WORKERS_DIR, 'talos', f);
const vendor = (f: string): string => join(WORKERS_DIR, 'talos', 'vendor', f);
export const CHECKS_CONFIG = 'copperline/checks.json';

export const spice = pythonAdapter('spice', 'SPICE', talos('spice.py'), [CHECKS_CONFIG], [talos('spice.py'), talos('common.py'), vendor('spice_sim.py')]);
export const power = pythonAdapter('power', 'Power', talos('power.py'), [CHECKS_CONFIG], [talos('power.py'), talos('common.py'), vendor('power_budget.py'), vendor('power_budget_sn2.py')]);
export const stock = pythonAdapter('stock', 'Stock', talos('stock.py'), [CHECKS_CONFIG, 'intended-netlist.json', 'sourcing/jlc-parts.csv', 'sourcing/jlc-stock.json'], [talos('stock.py'), talos('common.py')]);
