import { Mesh, MeshStandardMaterial, type Material, type Object3D } from 'three';

/** The board's own layers, recoloured to match the studio: near-black mask, dark core, plain metal, white silk. */
export const DARK = {
  mask: 0x0b0c0e,
  body: 0x18191b,
  copper: 0x9a9da2,
  silk: 0xe8e8e8,
} as const;

export type BoardRole = 'mask' | 'body' | 'copper' | 'silk';

/**
 * Which board layer a kicad-cli GLB material is. The export names its materials `mat_N`, so the role comes from
 * what KiCad gives each layer: metal for copper and pads, near-white for silk, a translucent tint for soldermask,
 * and the opaque remainder for the FR4 core.
 */
export function boardRole(m: Material): BoardRole | null {
  if (!(m instanceof MeshStandardMaterial)) return null;
  const { r, g, b } = m.color;
  if (m.metalness > 0.5) return 'copper';
  if (r > 0.85 && g > 0.85 && b > 0.85) return 'silk';
  if (m.opacity < 0.95) return 'mask';
  return 'body';
}

/**
 * Recolour the board layers under `scene`, never a part: anything inside a node whose name `isPart` accepts keeps
 * its model's own colours.
 */
export function darkenBoard(scene: Object3D, isPart: (name: string) => boolean): void {
  const done = new Set<Material>();
  const visit = (o: Object3D) => {
    if (o.name && isPart(o.name)) return;
    if (o instanceof Mesh) {
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (done.has(m)) continue;
        done.add(m);
        const role = boardRole(m);
        if (!role) continue;
        const s = m as MeshStandardMaterial;
        s.color.setHex(DARK[role]);
        if (role === 'mask') { s.opacity = 0.94; s.roughness = 0.42; s.metalness = 0; }
        if (role === 'body') { s.roughness = 0.8; s.metalness = 0; }
        if (role === 'copper') { s.roughness = 0.35; s.metalness = 0.85; }
        if (role === 'silk') { s.roughness = 0.7; s.metalness = 0; }
        s.needsUpdate = true;
      }
    }
    for (const c of o.children) visit(c);
  };
  visit(scene);
}
