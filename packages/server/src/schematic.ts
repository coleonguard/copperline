import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { CACHE_DIR, filesMatching, hashInputs, kicadCli } from '@copperline/checks';
import { HttpError } from './handlers.js';

const run = promisify(execFile);

/** The schematic as SVG (first sheet), exported by kicad-cli and cached by the schematic's hash. */
export async function schematicSvg(dir: string): Promise<string> {
  const sch = filesMatching(dir, (r) => !r.includes('/') && r.endsWith('.kicad_sch'));
  if (sch.length === 0) throw new HttpError(404, 'This board has no schematic yet');
  if (sch.length > 1) throw new Error(`This board folder has ${sch.length} schematics (${sch.join(', ')}); keep one top-level .kicad_sch`);
  const hash = await hashInputs(dir, [...sch, ...filesMatching(dir, (r) => r.endsWith('.kicad_sym') || r === 'sym-lib-table')]);
  const cached = join(dir, CACHE_DIR, 'schematic', `${hash}.svg`);
  if (existsSync(cached)) return readFileSync(cached, 'utf8');
  const out = mkdtempSync(join(tmpdir(), 'cl-sch-'));
  try {
    await run(kicadCli(), ['sch', 'export', 'svg', '--exclude-drawing-sheet', '--no-background-color', '-o', out, join(dir, sch[0]!)]);
    const svg = readdirSync(out).filter((f) => f.endsWith('.svg')).sort()[0];
    if (!svg) throw new Error('kicad-cli exported no SVG');
    const text = readFileSync(join(out, svg), 'utf8');
    mkdirSync(join(dir, CACHE_DIR, 'schematic'), { recursive: true });
    writeFileSync(cached, text);
    return text;
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
