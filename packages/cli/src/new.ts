/** `copperline new`: a KiCad project from a netlist, its footprints taken from KiCad libraries. */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { generateBoard, parse, type GenPart } from '@copperline/kicad-format';

/** Where the KiCad install keeps its footprint libraries, if it is in a usual place. */
function kicadLibrary(): string | undefined {
  if (process.env.KICAD_FOOTPRINT_DIR) return process.env.KICAD_FOOTPRINT_DIR;
  return [
    join(homedir(), 'Applications/KiCad/KiCad.app/Contents/SharedSupport/footprints'),
    '/Applications/KiCad/KiCad.app/Contents/SharedSupport/footprints',
    '/usr/share/kicad/footprints',
  ].find(existsSync);
}

/**
 * A footprint "Lib:Name", looked for in this order: Lib.pretty/Name.kicad_mod in each --lib folder, Name.kicad_mod
 * in the *.pretty libraries beside the netlist (the project's own), then Lib.pretty in the KiCad install.
 */
function findMod(id: string, libs: string[], near: string[], system: string | undefined): { file: string; text: string } | undefined {
  const [lib, name] = id.includes(':') ? id.split(':', 2) as [string, string] : ['', id];
  const files = [...libs.map((r) => join(r, `${lib}.pretty`, `${name}.kicad_mod`)), ...near.map((d) => join(d, `${name}.kicad_mod`)),
    ...(system ? [join(system, `${lib}.pretty`, `${name}.kicad_mod`)] : [])];
  const f = files.find(existsSync);
  return f ? { file: f, text: readFileSync(f, 'utf8') } : undefined;
}

interface Netlist { board?: string; parts: Record<string, { footprint: string; value?: string; pins?: Record<string, string>; dnp?: boolean }> }

export function newProject(out: string, netlistFile: string, opts: { libs?: string[]; w_mm?: number; h_mm?: number; rules?: string }, write: (s: string) => void): number {
  const n = JSON.parse(readFileSync(netlistFile, 'utf8')) as Netlist;
  const name = (n.board ?? 'board').replace(/[^\w.-]+/g, '-');
  const pcb = join(out, `${name}.kicad_pcb`);
  if (existsSync(pcb) || (existsSync(out) && readdirSync(out).some((f) => f.endsWith('.kicad_pcb')))) {
    write(`${out} already has a board; nothing written\n`);
    return 1;
  }
  const base = dirname(netlistFile);
  const near = existsSync(base) ? readdirSync(base).filter((f) => f.endsWith('.pretty')).map((f) => join(base, f)) : [];
  const libs = opts.libs ?? [];
  const system = kicadLibrary();
  const parts: GenPart[] = [];
  const missing: string[] = [];
  for (const [ref, p] of Object.entries(n.parts)) {
    if (!p.footprint) continue;
    const mod = findMod(p.footprint, libs, near, system);
    if (!mod) { missing.push(`${ref}: ${p.footprint} not found`); continue; }
    try { parse(mod.text); } catch (e) { missing.push(`${ref}: ${mod.file} does not parse (${(e as Error).message})`); continue; }
    parts.push({ ref, value: p.value ?? '', footprint: p.footprint, mod: mod.text, pins: Object.fromEntries(Object.entries(p.pins ?? {}).map(([k, v]) => [String(k), v])) });
  }
  if (missing.length) {
    write(`${missing.join('\n')}\nLook in: ${[...libs, ...near, ...(system ? [system] : [])].join(', ') || 'no libraries'} (add --lib <folder of .pretty libraries>)\n`);
    return 1;
  }
  const g = generateBoard({ name, parts, ...(opts.w_mm ? { w_mm: opts.w_mm } : {}), ...(opts.h_mm ? { h_mm: opts.h_mm } : {}) });
  mkdirSync(out, { recursive: true });
  writeFileSync(pcb, g.text);
  // Design rules: another project's, when given (net classes, clearances), else KiCad's defaults.
  const pro = opts.rules ? JSON.parse(readFileSync(opts.rules, 'utf8')) as Record<string, unknown>
    : { net_settings: { classes: [{ name: 'Default', clearance: 0.2, track_width: 0.25, via_diameter: 0.6, via_drill: 0.3 }] } };
  pro.meta = { ...(pro.meta as object | undefined), filename: `${name}.kicad_pro`, version: 3 };
  writeFileSync(join(out, `${name}.kicad_pro`), JSON.stringify(pro, null, 2) + '\n');
  const nets = new Set(parts.flatMap((p) => Object.values(p.pins)));
  write(`${pcb}: ${parts.length} parts, ${nets.size} nets, ${g.w_mm} × ${g.h_mm} mm. Next: copperline serve ${out}, then Run → Place, then Route.\n`);
  return 0;
}
