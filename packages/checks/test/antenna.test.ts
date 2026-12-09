import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { antenna } from '../src/antenna.js';
import { tempCopy } from './helpers.js';

const PCB = 'TL-SN-002.kicad_pcb';

describe('antenna clearance', () => {
  it('maps the distance from the antenna and names large parts close to it', async () => {
    const r = await antenna.run(tempCopy());
    expect(r.items.filter((i) => i.severity === 'error')).toEqual([]);
    const f = r.field!;
    expect(f.kind).toBe('distance');
    expect(f.unit).toBe('mm');
    expect(f.levels.map((l) => l.value)).toEqual([5, 10, 15]);
    // Inside the keep-out the distance is 0; past the last ring nothing is drawn.
    const at = (x: number, y: number) => f.layers[0]!.values[Math.floor((y - f.y0_mm) / f.cell_mm) * f.cols + Math.floor((x - f.x0_mm) / f.cell_mm)];
    expect(at(128, 102)).toBe(0);
    expect(at(128, 140)).toBeNull();
    expect(at(128, 112)).toBeGreaterThan(5);
    expect(f.shapes.some((s) => /antenna/.test(s.label))).toBe(true);
    // Measured from U1's own antenna area: mounting hole H1 (a screw) is 0.8 mm away; the PIR can U10 is 10.8 mm
    // away, just outside the 10 mm the check looks at.
    const h1 = r.items.find((i) => i.ref === 'H1')!;
    expect(h1.severity).toBe('warning');
    expect(h1.message).toMatch(/H1 .* 0\.8 mm from the antenna/);
    expect(r.items.find((i) => i.ref === 'U10')).toBeUndefined();
    expect(r.verdict).toBe('needs_bench');
    expect(r.metrics.nearest_large_mm!.value).toBe(0.8);
    expect(r.metrics.copper_in_keepout!.value).toBe(0);
    expect(r.table!.refs!.flat()).toEqual(['H1', 'JP2']);
    expect(f.shapes[0]).toMatchObject({ x_mm: 106.9, y_mm: 100 });
  });

  it('fails on a via inside the keep-out, and says where', async () => {
    const dir = tempCopy();
    const text = readFileSync(join(dir, PCB), 'utf8');
    const via = '\t(via\n\t\t(at 140 102)\n\t\t(size 0.6)\n\t\t(drill 0.3)\n\t\t(layers "F.Cu" "B.Cu")\n\t\t(net "/GND")\n\t\t(uuid "00000000-0000-0000-0000-00000000a0a0")\n\t)\n';
    writeFileSync(join(dir, PCB), text.replace(/\n\t\(segment/, `\n${via}\t(segment`));
    const r = await antenna.run(dir);
    expect(r.verdict).toBe('fail');
    const e = r.items.find((i) => i.severity === 'error')!;
    expect(e.message).toMatch(/via .* antenna keep-out/i);
    expect([e.x_mm, e.y_mm]).toEqual([140, 102]);
    expect(r.metrics.copper_in_keepout!.value).toBe(1);
  });

  it('is unknown, not a pass, when the board has no antenna keep-out', async () => {
    const dir = tempCopy();
    writeFileSync(join(dir, PCB), readFileSync(join(dir, PCB), 'utf8').replaceAll(/\(name "(antenna keepout[^"]*|Antenna)"\)/g, '(name "other")'));
    const r = await antenna.run(dir);
    expect(r.verdict).toBe('unknown');
  });

  it('reads the board and its check settings', async () => {
    expect(await antenna.inputs(tempCopy())).toEqual(['copperline/checks.json', PCB]);
  });
});
