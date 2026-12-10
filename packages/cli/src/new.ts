/** `copperline new`: a KiCad project, empty or from a netlist, its footprints taken from KiCad libraries. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { generateBoard } from '@copperline/kicad-format';
import { initProject, kicadLibrary, resolveParts, type PartSpec } from '@copperline/server';

interface Netlist { board?: string; parts: Record<string, { footprint: string; value?: string; pins?: Record<string, string>; dnp?: boolean }> }

const hasBoard = (out: string) => existsSync(out) && readdirSync(out).some((f) => f.endsWith('.kicad_pcb'));

export async function newProject(out: string, netlistFile: string | undefined, opts: { libs?: string[]; w_mm?: number; h_mm?: number; rules?: string }, write: (s: string) => void): Promise<number> {
  if (hasBoard(out)) {
    write(`${out} already has a board; nothing written\n`);
    return 1;
  }
  const rules = opts.rules ? JSON.parse(readFileSync(opts.rules, 'utf8')) as Record<string, unknown> : undefined;
  if (!netlistFile) {
    const name = out.split('/').filter(Boolean).pop() ?? 'board';
    const pcb = await initProject(out, { name, w_mm: opts.w_mm ?? 50, h_mm: opts.h_mm ?? 40, ...(rules ? { rules } : {}) });
    write(`${pcb}: an empty ${opts.w_mm ?? 50} × ${opts.h_mm ?? 40} mm board. Next: copperline serve ${out}, then have an agent add parts (add_parts) or Run → Add parts.\n`);
    return 0;
  }
  const n = JSON.parse(readFileSync(netlistFile, 'utf8')) as Netlist;
  const name = (n.board ?? 'board').replace(/[^\w.-]+/g, '-');
  const base = dirname(netlistFile);
  const near = existsSync(base) ? readdirSync(base).filter((f) => f.endsWith('.pretty')).map((f) => join(base, f)) : [];
  const libs = opts.libs ?? [];
  const specs: PartSpec[] = Object.entries(n.parts).filter(([, p]) => p.footprint).map(([ref, p]) => ({ ref, footprint: p.footprint, ...(p.value ? { value: p.value } : {}), pins: p.pins ?? {} }));
  const { parts, missing } = resolveParts(out, specs, libs, near);
  if (missing.length) {
    const system = kicadLibrary();
    write(`${missing.join('\n')}\nLook in: ${[...libs, ...near, ...(system ? [system] : [])].join(', ') || 'no libraries'} (add --lib <folder of .pretty libraries>)\n`);
    return 1;
  }
  const g = generateBoard({ name, parts, ...(opts.w_mm ? { w_mm: opts.w_mm } : {}), ...(opts.h_mm ? { h_mm: opts.h_mm } : {}) });
  const pcb = await initProject(out, { name, board: g.text, ...(rules ? { rules } : {}) });
  const nets = new Set(parts.flatMap((p) => Object.values(p.pins)));
  write(`${pcb}: ${parts.length} parts, ${nets.size} nets, ${g.w_mm} × ${g.h_mm} mm. Next: copperline serve ${out}, then Run → Place, then Route.\n`);
  return 0;
}
