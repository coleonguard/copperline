import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { CACHE_DIR, hashInputs } from './cache.js';
import { filesMatching } from './files.js';
import { kicadCli } from './kicad.js';

const run = promisify(execFile);

export interface Board3d {
  /** Absolute path of the GLB: the board with every part's model from KiCad's 3D library. */
  file: string;
  /** Hash of the board file the GLB was made from. */
  hash: string;
  /** Parts with a 3D model in the GLB. */
  models: number;
  /** Parts whose model KiCad could not find, or that name none: shown as boxes, never hidden. */
  missing: string[];
}

const inFlight = new Map<string, Promise<Board3d>>();

/** The board as GLB from `kicad-cli pcb export glb`, cached under .copperline-cache/3d/<hash>.glb. */
export async function board3d(dir: string): Promise<Board3d> {
  const pcb = filesMatching(dir, (f) => f.endsWith('.kicad_pcb') && !f.includes('/'))[0];
  if (!pcb) throw new Error('no .kicad_pcb in the project');
  const hash = await hashInputs(dir, [pcb]);
  const key = `${dir}\0${hash}`;
  const running = inFlight.get(key);
  if (running) return running;
  const p = build(dir, pcb, hash).finally(() => inFlight.delete(key));
  inFlight.set(key, p);
  return p;
}

async function build(dir: string, pcb: string, hash: string): Promise<Board3d> {
  const root = join(dir, CACHE_DIR, '3d');
  const file = join(root, `${hash}.glb`);
  const meta = join(root, `${hash}.json`);
  if (existsSync(file) && existsSync(meta)) return { file, hash, ...(JSON.parse(readFileSync(meta, 'utf8')) as { models: number; missing: string[] }) };
  mkdirSync(root, { recursive: true });
  const tmp = `${file}.tmp.glb`;
  const args = ['pcb', 'export', 'glb', '-f', '-o', tmp, '--include-tracks', '--include-pads', '--include-zones',
    '--include-silkscreen', '--include-soldermask', join(dir, pcb)];
  const out = await run(kicadCli(), args, { maxBuffer: 32 * 1024 * 1024, timeout: 180_000 }).catch((e: { stdout?: string; stderr?: string; message: string }) => {
    if (existsSync(tmp)) return { stdout: e.stdout ?? '', stderr: e.stderr ?? '' }; // warnings can come with a non-zero exit
    throw new Error(`kicad-cli could not export the 3D board: ${(e.stderr ?? e.message).slice(-400)}`);
  });
  const log = `${out.stdout}\n${out.stderr}`;
  const failed = new Set([...log.matchAll(/Could not add 3D model for (\S+?)\./g)].map((m) => m[1]!));
  // Parts that name no model are missing too, unless nothing gets assembled there (holes, fiducials, test pads, jumpers).
  const text = readFileSync(join(dir, pcb), 'utf8');
  let models = 0;
  for (const block of text.split('(footprint ').slice(1)) {
    const ref = /\(property "Reference" "([^"]+)"/.exec(block)?.[1];
    if (!ref) continue;
    const hasModel = block.includes('(model ');
    const boardOnly = /\(attr[^)]*(board_only|exclude_from_bom)/.test(block);
    if (hasModel && !failed.has(ref)) models++;
    else if (!hasModel && !boardOnly) failed.add(ref);
  }
  const missing = [...failed].sort();
  renameSync(tmp, file);
  writeFileSync(meta, JSON.stringify({ models, missing }));
  return { file, hash, models, missing };
}
