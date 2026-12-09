import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  fetchLcscModel, registerByShape, lcscByRef, parseEasyEda, partModels, registerPads, splitObj, type ModelPad,
} from '../src/parts3d.js';
import { tempCopy } from './helpers.js';

// A component in the shape EasyEDA's /api/products/<lcsc>/components returns: canvas units are 10 mil (0.254 mm),
// y down, relative to the canvas origin in head.x/y. A 2-pad part, pads 4 mm apart, model centred on the origin.
function component(uuid = 'abc123', o = { x: 4000, y: 3000 }) {
  const svg = JSON.stringify({
    gId: 'g1', nodeName: 'g',
    attrs: { uuid, title: 'R_0805', c_origin: `${o.x},${o.y}`, z: '0', c_rotation: '0,0,0' },
    childNodes: [{ nodeName: 'polyline', attrs: { points: `${o.x - 10} ${o.y - 5} ${o.x + 10} ${o.y - 5} ${o.x + 10} ${o.y + 5} ${o.x - 10} ${o.y + 5}` } }],
  });
  return {
    success: true,
    result: {
      packageDetail: {
        dataStr: {
          head: { x: o.x, y: o.y },
          shape: [
            `PAD~RECT~${o.x - 7.874}~${o.y}~4~5~1~GND~1~0~~0~gge1~0~~Y~0~0~0.2~${o.x - 7.874},${o.y}`,
            `PAD~RECT~${o.x + 7.874}~${o.y}~4~5~1~VCC~2~0~~0~gge2~0~~Y~0~0~0.2~${o.x + 7.874},${o.y}`,
            `SVGNODE~${svg}`,
          ],
        },
      },
    },
  };
}

// EasyEDA's OBJ carries its materials inline, ahead of the geometry. A 5.08 x 2.54 x 1 mm box, off-centre on purpose.
const OBJ = [
  'newmtl mat0', 'Ka 0.2 0.2 0.2', 'Kd 0.1 0.1 0.1', 'Ks 0 0 0', 'd 1', 'endmtl',
  'v 10 20 5', 'v 15.08 20 5', 'v 15.08 22.54 5', 'v 10 22.54 5',
  'v 10 20 6', 'v 15.08 20 6', 'v 15.08 22.54 6', 'v 10 22.54 6',
  'usemtl mat0', 'f 1 2 3 4', 'f 5 6 7 8',
].join('\n');

describe('EasyEDA component', () => {
  it('reads the model id, its centre and the footprint pads in millimetres, y up', () => {
    const c = parseEasyEda(component());
    expect(c.uuid).toBe('abc123');
    expect(c.pads.map((p) => p.number)).toEqual(['1', '2']);
    expect(c.pads[0]!.x).toBeCloseTo(-2, 3);
    expect(c.pads[1]!.x).toBeCloseTo(2, 3);
    expect(c.pads[0]!.y).toBeCloseTo(0, 6);
    expect(c.centre.x).toBeCloseTo(0, 6);
    expect(c.rotation_deg).toEqual([0, 0, 0]);
  });

  it('says plainly when the part has no 3D model', () => {
    const c = component();
    c.result.packageDetail.dataStr.shape.pop();
    expect(() => parseEasyEda(c)).toThrow(/no 3D model/);
  });
});

describe('EasyEDA OBJ', () => {
  it('splits inline materials from geometry and measures the model', () => {
    const s = splitObj(OBJ);
    expect(s.mtl).toContain('newmtl mat0');
    expect(s.mtl).not.toContain('endmtl');
    expect(s.obj).not.toContain('newmtl');
    expect(s.obj).toContain('usemtl mat0');
    expect(s.min).toEqual([10, 20, 5]);
    expect(s.max[0]).toBeCloseTo(15.08, 6);
    expect(s.max[2]).toBe(6);
  });
});

describe('pad registration', () => {
  const model: ModelPad[] = [{ number: '1', x: -2, y: 0 }, { number: '2', x: 2, y: 0 }, { number: '3', x: 0, y: 1 }];
  it('finds the rotation and offset that put the model pads on the board pads', () => {
    // Model y up -> footprint y down, then 90 degrees, then moved to (100, 50).
    const board = [{ number: '1', x: 100, y: 52 }, { number: '2', x: 100, y: 48 }, { number: '3', x: 99, y: 50 }];
    const r = registerPads(model, board, false)!;
    expect(r.rms_mm).toBeLessThan(1e-6);
    expect(r.matched).toBe(3);
    const [x, y] = r.apply(-2, 0);
    expect(x).toBeCloseTo(100, 6);
    expect(y).toBeCloseTo(52, 6);
  });

  it('uses the centre of pads that share a number (a switch with two pad 1s)', () => {
    const m = [{ number: '1', x: -3, y: 1 }, { number: '1', x: 3, y: 1 }, { number: '2', x: -3, y: -1 }, { number: '2', x: 3, y: -1 }];
    const b = [{ number: '1', x: 10, y: 9 }, { number: '1', x: 16, y: 9 }, { number: '2', x: 10, y: 11 }, { number: '2', x: 16, y: 11 }];
    const r = registerPads(m, b, false)!;
    expect(r.rms_mm).toBeLessThan(1e-6);
    expect(r.apply(0, 0)[0]).toBeCloseTo(13, 6);
  });

  it('mirrors for a part on the bottom', () => {
    const board = [{ number: '1', x: 102, y: 50 }, { number: '2', x: 98, y: 50 }, { number: '3', x: 100, y: 49 }];
    const r = registerPads(model, board, true)!;
    expect(r.rms_mm).toBeLessThan(1e-6);
  });

  it('reports a bad fit when the footprints differ, and nothing when too few pads match', () => {
    const board = [{ number: '1', x: 0, y: 0 }, { number: '2', x: 9, y: 0 }, { number: '3', x: 0, y: 7 }];
    expect(registerPads(model, board, false)!.rms_mm).toBeGreaterThan(1);
    expect(registerPads(model, [{ number: '1', x: 0, y: 0 }], false)).toBeNull();
  });
});

describe('pad registration by shape', () => {
  it('places a switch whose pins EasyEDA numbers 1-4 where the board numbers the pairs 1,1,2,2', () => {
    // EasyEDA's TS-1187A pads (y up), and the board's SW5 (rotated 90 degrees), from the real files.
    const m = [{ number: '1', x: -3, y: 1.85 }, { number: '2', x: 3, y: 1.85 }, { number: '3', x: -3, y: -1.85 }, { number: '4', x: 3, y: -1.85 }];
    const b = [{ number: '1', x: 190.53, y: 147 }, { number: '1', x: 190.53, y: 141 }, { number: '2', x: 194.28, y: 147 }, { number: '2', x: 194.28, y: 141 }];
    expect(registerPads(m, b, false)!.rms_mm).toBeGreaterThan(0.25);
    const r = registerByShape(m, b, false)!;
    expect(r.rms_mm).toBeLessThan(0.05);
    const [x, y] = r.apply(0, 0);
    expect(x).toBeCloseTo(192.405, 2);
    expect(y).toBeCloseTo(144, 2);
  });

  it('gives up when the pad counts differ', () => {
    expect(registerByShape([{ number: '1', x: 0, y: 0 }, { number: '2', x: 1, y: 0 }], [{ number: '1', x: 0, y: 0 }], false)).toBeNull();
  });
});

describe('LCSC numbers', () => {
  it('maps the fixture parts through the sourcing list and the intended netlist', () => {
    const m = lcscByRef(tempCopy());
    expect(m.get('U9')).toBe('C2909890');
    expect(m.get('U10')).toBe('C2887901');
    expect(m.get('SW4')).toBe('C318884');
    expect(m.get('U1')).toBe('C47967030');
  });

  it('prefers an LCSC property on the footprint', () => {
    const dir = tempCopy();
    const pcb = join(dir, 'TL-SN-002.kicad_pcb');
    writeFileSync(pcb, readFileSync(pcb, 'utf8').replace('(property "Reference" "U9"', '(property "LCSC" "C999")\n(property "Reference" "U9"'));
    expect(lcscByRef(dir).get('U9')).toBe('C999');
  });
});

describe('fetching a model', () => {
  function fakeFetch(calls: string[], opts: { obj?: boolean } = {}) {
    return async (url: string) => {
      calls.push(url);
      if (url.includes('/api/products/C2909890/components')) return new Response(JSON.stringify(component('u-sht40')));
      if (url.endsWith('/3dmodel/u-sht40') && opts.obj !== false) return new Response(OBJ);
      return new Response('not found', { status: 404 });
    };
  }

  it('downloads the component and its OBJ once, then uses the cache', async () => {
    const cache = mkdtempSync(join(tmpdir(), 'cl-models-'));
    const calls: string[] = [];
    const a = await fetchLcscModel('C2909890', { cache, fetch: fakeFetch(calls) });
    expect(a.status).toBe('fetched');
    expect(calls).toEqual(['https://easyeda.com/api/products/C2909890/components', 'https://modules.easyeda.com/3dmodel/u-sht40']);
    expect(existsSync(join(cache, 'C2909890', 'model.obj'))).toBe(true);
    const b = await fetchLcscModel('C2909890', { cache, fetch: fakeFetch(calls) });
    expect(b.status).toBe('cached');
    expect(calls.length).toBe(2);
  });

  it('records a part with no model so the reason shows, and never writes a half model', async () => {
    const cache = mkdtempSync(join(tmpdir(), 'cl-models-'));
    const r = await fetchLcscModel('C2909890', { cache, fetch: fakeFetch([], { obj: false }) });
    expect(r.status).toBe('failed');
    expect(r.reason).toMatch(/404/);
    expect(existsSync(join(cache, 'C2909890', 'model.obj'))).toBe(false);
  });

  it('rejects anything that is not an LCSC number before going online', async () => {
    const calls: string[] = [];
    const r = await fetchLcscModel('../../etc', { cache: tmpdir(), fetch: fakeFetch(calls) });
    expect(r.status).toBe('failed');
    expect(calls).toEqual([]);
  });
});

describe('placing fetched models', () => {
  it('puts a cached model on its part, with a matrix that lands its pads on the board pads', async () => {
    const dir = tempCopy();
    const cache = mkdtempSync(join(tmpdir(), 'cl-models-'));
    // SHT40 (U9) is a 4-pad DFN: give EasyEDA's footprint the same pad pattern as the board's, unrotated, in canvas units.
    const o = { x: 4000, y: 3000 };
    const u = 0.8 / 0.254 / 2;
    const c = component('u-sht40', o);
    c.result.packageDetail.dataStr.shape = [
      `PAD~RECT~${o.x - u}~${o.y + 0.7 / 0.254}~1~1~1~~1~0~~0~a`, `PAD~RECT~${o.x + u}~${o.y + 0.7 / 0.254}~1~1~1~~2~0~~0~b`,
      `PAD~RECT~${o.x + u}~${o.y - 0.7 / 0.254}~1~1~1~~3~0~~0~c`, `PAD~RECT~${o.x - u}~${o.y - 0.7 / 0.254}~1~1~1~~4~0~~0~d`,
      c.result.packageDetail.dataStr.shape[2]!,
    ];
    await fetchLcscModel('C2909890', { cache, fetch: async (url) => new Response(url.includes('components') ? JSON.stringify(c) : OBJ) });
    const r = partModels(dir, cache, ['U9', 'U10']);
    const u9 = r.placed.find((p) => p.ref === 'U9')!;
    expect(u9.source).toBe('EasyEDA C2909890');
    expect(u9.rms_mm).toBeLessThan(0.01);
    expect(r.unplaced).toEqual([{ ref: 'U10', reason: 'C2887901: not fetched yet (run copperline models fetch)' }]);
    // The model's centre (bbox centre, at its base) goes to the centre of U9's pads, on top of the 1.6 mm board.
    const [cx, cy, cz] = [12.54, 21.27, 5];
    const m = u9.matrix;
    const X = m[0]! * cx + m[1]! * cy + m[2]! * cz + m[3]!;
    const Y = m[4]! * cx + m[5]! * cy + m[6]! * cz + m[7]!;
    const Z = m[8]! * cx + m[9]! * cy + m[10]! * cz + m[11]!;
    expect(X).toBeCloseTo(193.3, 2);
    expect(Z).toBeCloseTo(110.6, 2);
    expect(Y).toBeCloseTo(1.6, 3);
  });
});
