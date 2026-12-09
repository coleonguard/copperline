import { describe, expect, it } from 'vitest';
import { Color, Group, Mesh, BoxGeometry, MeshStandardMaterial } from 'three';
import { boardRole, darkenBoard, DARK } from '../src/three/darkBoard';

// The material colours kicad-cli writes into the GLB for TL-SN-002 (linear RGB, from the file).
const mat = (rgb: [number, number, number], opacity = 1, metalness = 0) => {
  const m = new MeshStandardMaterial({ metalness, opacity, transparent: opacity < 1 });
  m.color.setRGB(...rgb);
  return m;
};

describe('boardRole', () => {
  it('tells the board layers apart by their KiCad colours', () => {
    expect(boardRole(mat([0.08, 0.2, 0.14], 0.83))).toBe('mask');
    expect(boardRole(mat([0.42, 0.45, 0.29]))).toBe('body');
    expect(boardRole(mat([0.7, 0.61, 0], 1, 1))).toBe('copper');
    expect(boardRole(mat([0.5, 0.5, 0.5], 1, 1))).toBe('copper');
    expect(boardRole(mat([1, 1, 1], 0.9))).toBe('silk');
  });
});

describe('darkenBoard', () => {
  it('turns the green board near-black and leaves the parts alone', () => {
    const scene = new Group();
    const layers = new Group();
    layers.name = '=>[0:1:1:44]';
    const mask = new Mesh(new BoxGeometry(), mat([0.08, 0.2, 0.14], 0.83));
    const body = new Mesh(new BoxGeometry(), mat([0.42, 0.45, 0.29]));
    layers.add(mask, body);
    const part = new Group();
    part.name = 'U6';
    const greenPart = new Mesh(new BoxGeometry(), mat([0.08, 0.2, 0.14]));
    part.add(greenPart);
    scene.add(layers, part);

    darkenBoard(scene, (n) => /^[A-Z]+\d+[A-Z]?$/.test(n));

    const m = mask.material as MeshStandardMaterial;
    expect(m.color.equals(new Color(DARK.mask))).toBe(true);
    expect(m.opacity).toBeGreaterThan(0.9);
    expect((body.material as MeshStandardMaterial).color.equals(new Color(DARK.body))).toBe(true);
    // A part's own green (a connector body, a LED lens) is the part's real colour: untouched.
    expect((greenPart.material as MeshStandardMaterial).color.getHex()).not.toBe(new Color(DARK.mask).getHex());
  });
});

describe('EasyEDA part models', () => {
  it('builds the model with lit materials and puts it where the matrix says', async () => {
    const { easyedaModel } = await import('../src/three/easyeda');
    const g = easyedaModel({ obj: 'v 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl a\nf 1 2 3', mtl: 'newmtl a\nKd 0.9 0.1 0.1\nd 1' },
      [1, 0, 0, 10, 0, 0, 1, 1.6, 0, -1, 0, 20, 0, 0, 0, 1], 'U9');
    expect(g.name).toBe('U9');
    const meshes: Mesh[] = [];
    g.traverse((o) => { if (o instanceof Mesh) meshes.push(o); });
    expect(meshes.length).toBe(1);
    // MTL gives Phong, which the view's image-based lighting doesn't reach: it must come back as a standard material.
    const m = meshes[0]!.material as MeshStandardMaterial;
    expect(m).toBeInstanceOf(MeshStandardMaterial);
    expect(m.color.r).toBeGreaterThan(m.color.g);
    g.updateMatrixWorld(true);
    const p = meshes[0]!.geometry.getAttribute('position');
    const { Vector3 } = await import('three');
    const v = new Vector3(p.getX(1), p.getY(1), p.getZ(1)).applyMatrix4(meshes[0]!.matrixWorld);
    expect([v.x, v.y, v.z]).toEqual([11, 1.6, 20]);
  });
});
