import { Group, Matrix4, Mesh, MeshStandardMaterial, type Material, type MeshPhongMaterial } from 'three';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';

/**
 * One part's EasyEDA model, placed by the server's pad registration. `matrix` is row-major and maps the OBJ's raw
 * millimetres straight into the scene (x = board x, y = height, z = board y), so nothing here guesses at origins.
 */
export function easyedaModel(m: { obj: string; mtl: string }, matrix: number[], ref: string): Group {
  const mats = new MTLLoader().parse(m.mtl, '');
  mats.preload();
  const obj = new OBJLoader().setMaterials(mats).parse(m.obj);
  // MTL gives Phong; the view lights with an environment map, which only standard materials take.
  const lit = new Map<Material, MeshStandardMaterial>();
  const swap = (x: Material) => {
    let s = lit.get(x);
    if (!s) {
      const p = x as MeshPhongMaterial;
      s = new MeshStandardMaterial({ color: p.color?.clone(), roughness: 0.55, metalness: 0.1, transparent: p.opacity < 1, opacity: p.opacity ?? 1 });
      lit.set(x, s);
      x.dispose();
    }
    return s;
  };
  obj.traverse((o) => {
    if (o instanceof Mesh) o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
  });
  const g = new Group();
  g.name = ref;
  obj.matrixAutoUpdate = false;
  obj.matrix.copy(new Matrix4().set(...(matrix as Parameters<Matrix4['set']>)));
  g.add(obj);
  return g;
}
