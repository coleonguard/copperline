/**
 * KiCad footprint libraries, and starting a board from nothing: what `copperline new`, `find_footprint`,
 * `get_footprint` and `add_parts` share.
 */
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import { addParts, blankBoard, generateBoard, ORIGIN, parse, readBoard, type Board, type GenPart } from '@copperline/kicad-format';
import { schematicWrites, type Op } from '@copperline/engine';

const run = promisify(execFile);

/** Where the KiCad install keeps its footprint libraries, if it is in a usual place. */
export function kicadLibrary(): string | undefined {
  if (process.env.KICAD_FOOTPRINT_DIR) return process.env.KICAD_FOOTPRINT_DIR;
  return [
    join(homedir(), 'Applications/KiCad/KiCad.app/Contents/SharedSupport/footprints'),
    '/Applications/KiCad/KiCad.app/Contents/SharedSupport/footprints',
    '/usr/share/kicad/footprints',
  ].find(existsSync);
}

/** The project's own .pretty libraries: in its folder and one level down (e.g. lib/My.pretty). */
export function projectLibraries(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (f.endsWith('.pretty')) out.push(p);
    else if (!f.startsWith('.') && f !== 'node_modules' && statSync(p).isDirectory()) {
      for (const g of readdirSync(p)) if (g.endsWith('.pretty')) out.push(join(p, g));
    }
  }
  return out;
}

/**
 * A footprint "Lib:Name", looked for in this order: Lib.pretty/Name.kicad_mod in each extra folder, Name.kicad_mod
 * in the project's own libraries (any library name), then Lib.pretty in the KiCad install.
 */
export function findMod(id: string, extra: string[], own: string[], system = kicadLibrary()): { file: string; text: string } | undefined {
  const [lib, name] = id.includes(':') ? id.split(':', 2) as [string, string] : ['', id];
  const files = [...extra.map((r) => join(r, `${lib}.pretty`, `${name}.kicad_mod`)),
    ...own.filter((d) => !lib || d.endsWith(`${lib}.pretty`)).map((d) => join(d, `${name}.kicad_mod`)),
    ...own.map((d) => join(d, `${name}.kicad_mod`)),
    ...(system ? [join(system, `${lib}.pretty`, `${name}.kicad_mod`)] : [])];
  const f = files.find(existsSync);
  return f ? { file: f, text: readFileSync(f, 'utf8') } : undefined;
}

let index: { at: string; ids: string[] } | undefined;
/** Every "Lib:Name" in the install and the project's libraries. The install's list is read once. */
function allIds(dir: string): string[] {
  const sys = kicadLibrary() ?? '';
  if (index?.at !== sys) {
    const ids: string[] = [];
    if (sys && existsSync(sys)) {
      for (const l of readdirSync(sys).filter((x) => x.endsWith('.pretty'))) {
        for (const m of readdirSync(join(sys, l))) if (m.endsWith('.kicad_mod')) ids.push(`${l.slice(0, -7)}:${m.slice(0, -10)}`);
      }
    }
    index = { at: sys, ids };
  }
  const own = projectLibraries(dir).flatMap((l) => readdirSync(l).filter((m) => m.endsWith('.kicad_mod'))
    .map((m) => `${l.split('/').pop()!.slice(0, -7)}:${m.slice(0, -10)}`));
  return [...own, ...index.ids];
}

/** Footprints whose "Lib:Name" holds every word of the text (case ignored); shorter names first. */
export function searchFootprints(dir: string, text: string, limit = 20): string[] {
  const words = text.toLowerCase().split(/[\s,]+/).filter(Boolean);
  return allIds(dir).filter((id) => { const l = id.toLowerCase(); return words.every((w) => l.includes(w)); })
    .sort((a, b) => a.length - b.length || a.localeCompare(b)).slice(0, limit);
}

/** A library footprint as it would sit on a board at the origin: its pads, courtyard and description. */
export function footprintInfo(dir: string, id: string) {
  const mod = findMod(id, [], projectLibraries(dir));
  if (!mod) throw Object.assign(new Error(`${id} not found (try find_footprint)`), { status: 404 });
  const probe = readBoard(addParts(blankBoard('probe', 10, 10), [{ part: { ref: 'X', value: '', footprint: id, mod: mod.text, pins: {} }, x_mm: 0, y_mm: 0, rot_deg: 0 }]));
  const f = probe.footprints[0]!;
  const box = (pts: [number, number][]) => pts.length
    ? [Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1])) - Math.min(...pts.map((p) => p[1]))]
    : [0, 0];
  const descr = /\(descr\s+"((?:[^"\\]|\\.)*)"/.exec(mod.text)?.[1];
  return {
    id, ...(descr ? { description: descr } : {}),
    size_mm: box(f.courtyard).map((v) => Math.round(v * 100) / 100),
    pads: f.pads.map((p) => ({ number: p.number, x_mm: p.x_mm, y_mm: p.y_mm, w_mm: p.w_mm, h_mm: p.h_mm, shape: p.shape, ...(p.drill_mm ? { drill_mm: p.drill_mm } : {}) })),
  };
}

export interface PartSpec { ref: string; footprint: string; value?: string; pins?: Record<string, string> }

/** Library footprints for a netlist, or the list of what could not be found or read. */
export function resolveParts(dir: string, specs: PartSpec[], extra: string[] = [], near: string[] = []): { parts: GenPart[]; missing: string[]; files: Record<string, string> } {
  const own = [...near, ...projectLibraries(dir)];
  const parts: GenPart[] = [];
  const missing: string[] = [];
  const files: Record<string, string> = {};
  const seen = new Set<string>();
  for (const p of specs) {
    if (seen.has(p.ref)) { missing.push(`${p.ref}: listed twice`); continue; }
    seen.add(p.ref);
    const mod = findMod(p.footprint, extra, own);
    if (!mod) { missing.push(`${p.ref}: ${p.footprint} not found`); continue; }
    try { parse(mod.text); } catch (e) { missing.push(`${p.ref}: ${mod.file} does not parse (${(e as Error).message})`); continue; }
    files[p.footprint] = mod.file;
    parts.push({ ref: p.ref, value: p.value ?? '', footprint: p.footprint, mod: mod.text, pins: Object.fromEntries(Object.entries(p.pins ?? {}).map(([k, v]) => [String(k), String(v)])) });
  }
  return { parts, missing, files };
}

const outlineBox = (b: Board): [number, number, number, number] | undefined => {
  if (!b.outline.length) return undefined;
  const xs = b.outline.flatMap((s) => [s.a[0], s.b[0]]);
  const ys = b.outline.flatMap((s) => [s.a[1], s.b[1]]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

/**
 * The edits that put these parts on the board: packed in rows inside the outline on an empty board (sized to fit,
 * or to w × h), or in rows below the board with the outline grown to hold them.
 */
export function partOps(board: Board, parts: GenPart[], size: { w_mm?: number; h_mm?: number } = {}): Op[] {
  const taken = new Set(board.footprints.map((f) => f.ref));
  const dup = parts.filter((p) => taken.has(p.ref)).map((p) => p.ref);
  if (dup.length) throw Object.assign(new Error(`already on the board: ${dup.join(', ')}`), { status: 409 });
  const box = outlineBox(board) ?? [ORIGIN[0], ORIGIN[1], ORIGIN[0], ORIGIN[1]];
  const empty = board.footprints.length === 0;
  const g = generateBoard({ name: 'parts', parts, ...(empty ? size : { w_mm: Math.max(box[2] - box[0], 20) }) });
  const dx = box[0] - ORIGIN[0];
  const dy = (empty ? box[1] : box[3] + 2) - ORIGIN[1];
  const outline: [number, number, number, number] = empty
    ? [box[0], box[1], box[0] + g.w_mm, box[1] + g.h_mm]
    : [box[0], box[1], Math.max(box[2], box[0] + g.w_mm), box[3] + 2 + g.h_mm];
  const r = (v: number) => Math.round(v * 1e4) / 1e4;
  return [
    { kind: 'set_outline', x0_mm: r(outline[0]), y0_mm: r(outline[1]), x1_mm: r(outline[2]), y1_mm: r(outline[3]) },
    ...parts.map((p): Op => ({ kind: 'add_part', ref: p.ref, footprint: p.footprint, value: p.value, mod: p.mod, pins: p.pins,
      x_mm: r(g.positions[p.ref]![0] + dx), y_mm: r(g.positions[p.ref]![1] + dy), rot_deg: 0 })),
  ];
}

/** KiCad's default rules, used when a new project is given none. */
/** Rules for JLCPCB's standard two-layer process (the ones TL-SN-002 uses), not KiCad's generic defaults, whose 0.25 mm
 * hole clearance fails KiCad's own USB-C footprints. */
export const DEFAULT_RULES = {
  board: { design_settings: { rules: { min_clearance: 0.15, min_track_width: 0.15, min_via_diameter: 0.45, min_via_annular_width: 0.1, min_through_hole_diameter: 0.3,
    min_hole_clearance: 0.15, min_hole_to_hole: 0.5, min_copper_edge_clearance: 0.3 } } },
  net_settings: { classes: [{ name: 'Default', clearance: 0.2, track_width: 0.25, via_diameter: 0.6, via_drill: 0.3 }] },
};

/**
 * A new, empty project: a board with only an outline, design rules (another project's, or KiCad's defaults) and a git
 * repository with one commit. Refuses a folder that already holds a board.
 */
/** What a Copperline repository leaves out: caches it rebuilds, KiCad's per-person view settings, exported packages. */
export const GITIGNORE = '# Made by Copperline\n.copperline-cache/\n*.kicad_prl\ncopperline/out/\n*-backups/\n*.lck\n';

/** A board's file name from the name the person gave: letters of any script kept, the rest dashes, none at the ends. */
export const fileName = (name: string): string =>
  name.normalize('NFC').replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[-.]+|-+$/g, '') || 'board';

export async function initProject(dir: string, opts: { name?: string; w_mm?: number; h_mm?: number; rules?: Record<string, unknown>; board?: string } = {}): Promise<string> {
  if (existsSync(dir) && readdirSync(dir).some((f) => f.endsWith('.kicad_pcb'))) throw new Error(`${dir} already has a board`);
  const name = fileName(opts.name ?? dir.split('/').filter(Boolean).pop() ?? 'board');
  mkdirSync(dir, { recursive: true });
  const pcb = join(dir, `${name}.kicad_pcb`);
  writeFileSync(pcb, opts.board ?? blankBoard(name, opts.w_mm ?? 50, opts.h_mm ?? 40));
  const pro = structuredClone(opts.rules ?? DEFAULT_RULES) as Record<string, unknown>;
  pro.meta = { ...(pro.meta as object | undefined), filename: `${name}.kicad_pro`, version: 3 };
  writeFileSync(join(dir, `${name}.kicad_pro`), JSON.stringify(pro, null, 2) + '\n');
  const git = (...a: string[]) => run('git', a, { cwd: dir });
  // A board inside a project's repository (boards/<name>/) joins it; anywhere else it starts its own.
  const fresh = !(await git('rev-parse', '--is-inside-work-tree').then((r) => r.stdout.trim() === 'true').catch(() => false));
  if (fresh) {
    await git('init', '-q', '-b', 'main');
    if (!existsSync(join(dir, '.gitignore'))) writeFileSync(join(dir, '.gitignore'), GITIGNORE);
  }
  // Commit as the person if git knows them; otherwise as Copperline, so the studio can start.
  const who = await git('config', 'user.name').then(() => [] as string[]).catch(() => ['-c', 'user.name=Copperline', '-c', 'user.email=studio@copperline.invalid']);
  const board = readBoard(readFileSync(pcb, 'utf8'));
  ensureLibTable(dir, board.footprints.map((f) => f.lib ?? ''));
  // A board from a netlist gets its schematic drawn, as the studio draws one when parts are added.
  const sch = schematicWrites(dir, `${name}.kicad_pcb`, board);
  for (const w of sch) writeFileSync(join(dir, w.file), w.text);
  const files = [`${name}.kicad_pcb`, `${name}.kicad_pro`, ...(existsSync(join(dir, 'fp-lib-table')) ? ['fp-lib-table'] : []), ...sch.map((w) => w.file),
    ...(fresh && existsSync(join(dir, '.gitignore')) ? ['.gitignore'] : [])];
  await git('add', '--', ...files);
  // Only the new board's files: anything else staged in the repository stays as it was.
  await git(...who, 'commit', '-q', '-m', `New board ${name}`, '--', ...files);
  return pcb;
}

let kicadMajor: number | undefined;
/** KiCad's major version, for its footprint-folder variable (KICAD10_FOOTPRINT_DIR). */
function kicadVersion(): number {
  if (kicadMajor === undefined) {
    try {
      const cli = process.env.KICAD_CLI ?? join(homedir(), 'Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli');
      kicadMajor = Number(/^(\d+)/.exec(execFileSync(cli, ['version'], { encoding: 'utf8', timeout: 10_000 }).trim())?.[1]) || 10;
    } catch { kicadMajor = 10; }
  }
  return kicadMajor;
}

/**
 * Name every footprint library the board uses in the project's fp-lib-table, as a KiCad project does: KiCad run
 * without one reports each part's library as missing. Project libraries are given relative to the project, KiCad's
 * own through its footprint-folder variable. Entries already there are kept as they are. Returns the names added.
 */
export function ensureLibTable(dir: string, ids: string[]): string[] {
  const file = join(dir, 'fp-lib-table');
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '(fp_lib_table\n\t(version 7)\n)\n';
  const have = new Set([...text.matchAll(/\(name\s+"?([^")\s]+)"?\)/g)].map((m) => m[1]!));
  const own = projectLibraries(dir);
  const system = kicadLibrary();
  const add: string[] = [];
  for (const lib of [...new Set(ids.map((id) => id.split(':')[0]!).filter(Boolean))].sort()) {
    if (have.has(lib)) continue;
    const mine = own.find((d) => d.endsWith(`/${lib}.pretty`));
    const uri = mine ? `\${KIPRJMOD}/${relative(dir, mine)}` : system && existsSync(join(system, `${lib}.pretty`)) ? `\${KICAD${kicadVersion()}_FOOTPRINT_DIR}/${lib}.pretty` : undefined;
    if (!uri) continue;
    add.push(`\t(lib\n\t\t(name "${lib}")\n\t\t(type "KiCad")\n\t\t(uri "${uri}")\n\t\t(options "")\n\t\t(descr "")\n\t)\n`);
  }
  if (!add.length) return [];
  const end = text.lastIndexOf(')');
  writeFileSync(file, text.slice(0, end) + add.join('') + text.slice(end));
  return add.map((a) => /name "([^"]+)"/.exec(a)![1]!);
}
