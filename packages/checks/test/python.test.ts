import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EvidenceStore, hashInputs } from '../src/cache.js';
import { pythonAdapter } from '../src/python.js';
import { ALL_CHECKS } from '../src/registry.js';
import { runChecks } from '../src/runner.js';
import { tempCopy } from './helpers.js';

describe('python workers', () => {
  it('turns garbage output into unknown evidence', async () => {
    const script = join(mkdtempSync(join(tmpdir(), 'cl-py-')), 'bad.py');
    writeFileSync(script, 'print("not json")\n');
    const dir = tempCopy();
    const [v] = await runChecks(dir, [pythonAdapter('bad', 'Bad', script, [])], new EvidenceStore(dir));
    expect(v!.verdict).toBe('unknown');
    expect(v!.items[0]!.message).toMatch(/could not run/);
  });

  it('runs spice, power and stock on the fixture', async () => {
    const dir = tempCopy();
    const views = await runChecks(dir, ALL_CHECKS, new EvidenceStore(dir), ['spice', 'power', 'stock']);
    expect(views.map((v) => [v.check, v.verdict])).toEqual([['spice', 'pass'], ['power', 'pass'], ['stock', 'pass']]);
    expect(views.find((v) => v.check === 'stock')!.items.some((i) => i.ref === 'U1')).toBe(true);
    const stock = views.find((v) => v.check === 'stock')!;
    expect(stock.table?.columns[0]).toBe('LCSC');
    expect(stock.as_of).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(views.find((v) => v.check === 'power')!.table?.rows.length).toBeGreaterThan(3);
    const spice = views.find((v) => v.check === 'spice')!;
    expect(spice.charts?.length).toBe(2);
    expect(spice.charts![0]!.panels[0]!.series[0]!.points.length).toBeGreaterThan(10);
    expect(spice.table?.nets?.[spice.charts![0]!.row]).toContain('/PIR_VDD');
    expect(views.find((v) => v.check === 'power')!.table?.refs?.some((r) => r.includes('R30'))).toBe(true);
  });

  it('goes stale when the sourcing file changes, not when the board does', async () => {
    const dir = tempCopy();
    const stock = ALL_CHECKS.find((c) => c.id === 'stock')!;
    const before = await hashInputs(dir, await stock.inputs(dir));
    writeFileSync(join(dir, 'TL-SN-002.kicad_pcb'), '(kicad_pcb)');
    expect(await hashInputs(dir, await stock.inputs(dir))).toBe(before);
    writeFileSync(join(dir, 'sourcing/jlc-parts.csv'), 'changed');
    expect(await hashInputs(dir, await stock.inputs(dir))).not.toBe(before);
  });

  it('runs the magnet check with its map, and both physics checks go stale when the board changes', async () => {
    const dir = tempCopy();
    const [magnet] = await runChecks(dir, ALL_CHECKS, new EvidenceStore(dir), ['magnet']);
    expect(magnet!.verdict).toBe('pass');
    expect(magnet!.field?.unit).toBe('mT');
    expect(magnet!.field?.layers[0]!.values.length).toBe(magnet!.field!.rows * magnet!.field!.cols);
    expect(magnet!.charts?.[0]?.x_unit).toBe('mm');
    for (const id of ['thermal', 'magnet']) {
      const c = ALL_CHECKS.find((x) => x.id === id)!;
      const before = await hashInputs(dir, await c.inputs(dir));
      writeFileSync(join(dir, 'TL-SN-002.kicad_pcb'), `(kicad_pcb ${id})`);
      expect(await hashInputs(dir, await c.inputs(dir)), id).not.toBe(before);
    }
  }, 120_000);
});
