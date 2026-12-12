import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { board3d } from '../src/model3d.js';
import { tempCopy } from './helpers.js';

describe('3D board', () => {
  it('exports the board with library models, lists parts without one, and caches by board content', async (ctx) => {
    const dir = tempCopy();
    const a = await board3d(dir);
    expect(existsSync(a.file)).toBe(true);
    expect(readFileSync(a.file).subarray(0, 4).toString()).toBe('glTF');
    // KiCad's 3D model library is a separate package of several GB (not on CI runners): without it no part has one.
    if (a.models === 0) return ctx.skip('KiCad 3D model library not installed');
    expect(a.missing).toEqual(['J9', 'SW4', 'SW5', 'U1', 'U10', 'U9']); // J9, SW4, SW5, U1: model not in KiCad's library; U9, U10: footprint names none
    expect(a.models).toBeGreaterThan(70);
    const mtime = statSync(a.file).mtimeMs;
    const again = await board3d(dir);
    expect(again.file).toBe(a.file);
    expect(statSync(again.file).mtimeMs).toBe(mtime);
    writeFileSync(join(dir, 'TL-SN-002.kicad_pcb'), readFileSync(join(dir, 'TL-SN-002.kicad_pcb'), 'utf8') + '\n');
    expect((await board3d(dir)).hash).not.toBe(a.hash);
  }, 120_000);

  it('runs one export at a time for the same board', async () => {
    const dir = tempCopy();
    const [x, y] = await Promise.all([board3d(dir), board3d(dir)]);
    expect(x.file).toBe(y.file);
  }, 120_000);
});
