import { useEffect, useRef, useState } from 'react';
import {
  ACESFilmicToneMapping, Box3, BoxGeometry, BoxHelper, Color, EdgesGeometry, Group, LineBasicMaterial, LineSegments, Mesh,
  MeshStandardMaterial, type Object3D, PerspectiveCamera, PMREMGenerator, Raycaster, Scene, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { api } from '../api';
import type { Board, Board3dInfo, Selection } from '../types';
import { darkenBoard } from './darkBoard';
import { easyedaModel } from './easyeda';

const REF = /^[A-Z]+\d+[A-Z]?$/;
const THICK_MM = 1.6;

interface Props { board: Board | null; selection: Selection; onSelect: (s: Selection) => void }

/**
 * The board in 3D, from `kicad-cli pcb export glb`: every part's model from KiCad's own 3D library.
 * The GLB is in metres with board x -> x, board y -> z, height -> y; the scene is scaled to millimetres, so
 * scene (x, z) are board (x_mm, y_mm). Parts with no model are grey boxes from their courtyard, never hidden.
 */
export default function View3D({ board, selection, onSelect }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [info, setInfo] = useState<Board3dInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const api3 = useRef<{ fit: (side?: 'top' | 'bottom') => void; select: (s: Selection) => void } | null>(null);
  const pick = useRef(onSelect);
  pick.current = onSelect;

  useEffect(() => {
    let alive = true;
    const el = host.current!;
    const renderer = new WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;
    el.appendChild(renderer.domElement);
    const scene = new Scene();
    scene.background = new Color(0x08090a);
    const pmrem = new PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    const camera = new PerspectiveCamera(32, 1, 0.5, 5000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    const root = new Group();
    scene.add(root);
    const parts = new Map<string, Object3D>();
    let helper: BoxHelper | null = null;
    let frame = 0;

    const size = () => {
      const w = el.clientWidth || 800;
      const h = el.clientHeight || 600;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(el);

    const fit = (side: 'top' | 'bottom' = 'top') => {
      const box = new Box3().setFromObject(root);
      if (box.isEmpty()) return;
      const c = box.getCenter(new Vector3());
      const r = box.getSize(new Vector3()).length() / 2;
      const d = r / Math.sin((camera.fov * Math.PI) / 360) * 0.92;
      const dir = side === 'top' ? new Vector3(0, 0.82, 0.57) : new Vector3(0, -0.82, 0.57);
      camera.position.copy(c).addScaledVector(dir.normalize(), d);
      controls.target.copy(c);
      controls.update();
    };
    const select = (s: Selection) => {
      if (helper) { scene.remove(helper); helper.dispose(); helper = null; }
      const o = s?.kind === 'part' ? parts.get(s.ref) : undefined;
      if (o) {
        helper = new BoxHelper(o, 0xffffff);
        // Drawn over everything, so a part under another (or a grey placeholder) still shows as selected.
        (helper.material as LineBasicMaterial).depthTest = false;
        helper.renderOrder = 10;
        scene.add(helper);
      }
    };
    api3.current = { fit, select };

    const loop = () => {
      frame = requestAnimationFrame(loop);
      controls.update();
      helper?.update();
      renderer.render(scene, camera);
    };
    loop();

    // Click (not drag) picks the part under the cursor.
    const ray = new Raycaster();
    let down: [number, number] | null = null;
    const onDown = (e: PointerEvent) => { down = [e.clientX, e.clientY]; };
    const onUp = (e: PointerEvent) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
      const r = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
      for (const hit of ray.intersectObjects(root.children, true)) {
        let o: Object3D | null = hit.object;
        while (o && !(o.name && parts.get(o.name) === o)) o = o.parent;
        if (o) { pick.current({ kind: 'part', ref: o.name }); return; }
      }
      pick.current(null);
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);

    void (async () => {
      try {
        const meta = await api.board3d();
        if (!alive) return;
        setInfo(meta);
        const gltf = await new GLTFLoader().loadAsync(api.download(meta.url));
        if (!alive) return;
        gltf.scene.scale.setScalar(1000);
        darkenBoard(gltf.scene, (n) => REF.test(n));
        root.add(gltf.scene);
        gltf.scene.traverse((o) => { if (REF.test(o.name) && !parts.has(o.name)) parts.set(o.name, o); });
        // Placeholders for parts without a model: courtyard footprint, 1.2 mm tall, on the side the part sits.
        const boxMat = new MeshStandardMaterial({ color: 0x3a3e44, transparent: true, opacity: 0.7, roughness: 0.9 });
        const edgeMat = new LineBasicMaterial({ color: 0x9a9ea5 });
        // Parts filled from EasyEDA (fetched by LCSC number, placed by matching pads); a failed load stays a box.
        const filled = new Set<string>();
        await Promise.all((meta.parts ?? []).map(async (p) => {
          try {
            const g = easyedaModel(await api.partModel(p.url), p.matrix, p.ref);
            if (!alive) return;
            root.add(g);
            parts.set(p.ref, g);
            filled.add(p.ref);
          } catch { /* shown as a box below */ }
        }));
        if (!alive) return;
        for (const ref of meta.missing) {
          if (filled.has(ref)) continue;
          const f = board?.footprints.find((x) => x.ref === ref);
          const pts = f?.courtyard.length ? f.courtyard : f?.pads.map((p) => [p.x_mm, p.y_mm] as [number, number]);
          if (!f || !pts?.length) continue;
          // Clip to the board: a module's courtyard can include an antenna keep-out past the edge.
          const ox = board!.outline.flatMap((sg) => [sg.a[0], sg.b[0]]);
          const oy = board!.outline.flatMap((sg) => [sg.a[1], sg.b[1]]);
          const clampX = (x: number) => (ox.length ? Math.min(Math.max(x, Math.min(...ox)), Math.max(...ox)) : x);
          const clampY = (y: number) => (oy.length ? Math.min(Math.max(y, Math.min(...oy)), Math.max(...oy)) : y);
          const xs = pts.map((p) => clampX(p[0]));
          const ys = pts.map((p) => clampY(p[1]));
          const [w, d] = [Math.max(0.6, Math.max(...xs) - Math.min(...xs)), Math.max(0.6, Math.max(...ys) - Math.min(...ys))];
          const h = 1.2;
          const g = new BoxGeometry(w, h, d);
          const m = new Mesh(g, boxMat);
          m.add(new LineSegments(new EdgesGeometry(g), edgeMat));
          m.position.set((Math.max(...xs) + Math.min(...xs)) / 2, f.layer === 'B.Cu' ? -h / 2 : THICK_MM + h / 2, (Math.max(...ys) + Math.min(...ys)) / 2);
          m.name = ref;
          parts.set(ref, m);
          root.add(m);
        }
        fit();
        setLoaded(true);
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    })();

    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      ro.disconnect();
      controls.dispose();
      pmrem.dispose();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointerup', onUp);
      root.traverse((o) => { if (o instanceof Mesh) { o.geometry.dispose(); } });
      renderer.dispose();
      renderer.domElement.remove();
      api3.current = null;
    };
    // The GLB follows the board file; reload when the board changes.
  }, [board]);

  useEffect(() => { if (loaded) api3.current?.select(selection); }, [selection, loaded]);
  const stillMissing = info ? info.missing.filter((r) => !info.parts?.some((p) => p.ref === r)) : [];

  return (
    <div className="view3d" ref={host} data-ready={loaded ? 'true' : 'false'}>
      <div className="board-tools">
        <button className="tb" onClick={() => api3.current?.fit('top')}>Top</button>
        <button className="tb" onClick={() => api3.current?.fit('bottom')}>Bottom</button>
      </div>
      {!loaded && !error ? <div className="view3d-note mut">Building the board in 3D from KiCad’s part libraries…</div> : null}
      {error ? <div className="view3d-note bad">3D view unavailable: {error}</div> : null}
      {info && loaded ? (
        <div className="view3d-missing">
          <span className="mut small">
            {info.models} parts from KiCad’s 3D library
            {info.parts?.length ? `, ${info.parts.length} from EasyEDA by LCSC number` : ''}
          </span>
          {stillMissing.length ? (
            <span className="small">
              <span className="warn">No 3D model</span>{' '}
              {stillMissing.map((r) => (
                <button key={r} className="link mono" title={info.unplaced?.find((u) => u.ref === r)?.reason}
                  onClick={() => onSelect({ kind: 'part', ref: r })}>{r}</button>
              ))}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
