/**
 * Keeping a drawn schematic in step with the board. A board built in the studio (from a netlist, or part by part)
 * has no schematic of its own; Copperline draws one from the board so ERC runs and DRC can compare the two. It is
 * redrawn whenever the parts or their nets change, in the same commit. A schematic someone wrote is never touched.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateSchematic, isGeneratedSchematic, SYMBOL_LIB, type Board } from '@copperline/kicad-format';

export interface FileWrite { file: string; text: string }

/** The files to write so the drawn schematic matches this board; none when it already does or the schematic is someone's own. */
export function schematicWrites(dir: string, pcbFile: string, board: Board): FileWrite[] {
  if (!board.footprints.length) return [];
  const schs = readdirSync(dir).filter((f) => f.endsWith('.kicad_sch'));
  if (schs.length > 1) return [];
  const schFile = schs[0] ?? pcbFile.replace(/\.kicad_pcb$/, '.kicad_sch');
  const read = (f: string): string | undefined => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : undefined);
  const old = read(schFile);
  if (old !== undefined && !isGeneratedSchematic(old)) return [];
  const g = generateSchematic(board, pcbFile.replace(/\.kicad_pcb$/, ''));
  const out: FileWrite[] = [];
  if (old !== g.sch) out.push({ file: schFile, text: g.sch });
  const symFile = `${SYMBOL_LIB}.kicad_sym`;
  const oldSym = read(symFile);
  if (oldSym === undefined || (oldSym.includes('(generator "copperline")') && oldSym !== g.sym)) out.push({ file: symFile, text: g.sym });
  const table = read('sym-lib-table');
  if (table === undefined) out.push({ file: 'sym-lib-table', text: g.symTable });
  else if (!new RegExp(`\\(name\\s+"?${SYMBOL_LIB}"?\\)`).test(table)) {
    const entry = g.symTable.slice(g.symTable.indexOf('\t(lib'), g.symTable.lastIndexOf(')'));
    out.push({ file: 'sym-lib-table', text: table.slice(0, table.lastIndexOf(')')) + entry + ')\n' });
  }
  return out;
}
