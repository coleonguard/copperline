import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { BoardView } from './board/BoardView';
import { SchematicView } from './schematic/SchematicView';
import { useStudio } from './store';
import { FieldLegend } from './viz/FieldLegend';
import { marksFor } from './viz/marks';

const View3D = lazy(() => import('./three/View3D'));
const LAYERS: Record<string, string> = { all: 'all', top: 'F.Cu', bottom: 'B.Cu' };

export interface SnapshotSpec { view: 'layout' | 'schematic' | '3d'; layer?: 'all' | 'top' | 'bottom'; region?: [number, number, number, number]; overlay?: string }

/** The spec a headless browser asks for in ?snapshot=, or null for the normal studio. */
export function snapshotSpec(search: string): SnapshotSpec | null {
  const raw = new URLSearchParams(search).get('snapshot');
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Partial<SnapshotSpec>;
    return { view: s.view === 'schematic' || s.view === '3d' ? s.view : 'layout', ...(s.layer ? { layer: s.layer } : {}),
      ...(Array.isArray(s.region) && s.region.length === 4 && s.region.every(Number.isFinite) ? { region: s.region as SnapshotSpec['region'] } : {}),
      ...(typeof s.overlay === 'string' ? { overlay: s.overlay } : {}) };
  } catch { return null; }
}

/**
 * One view drawn the way the person sees it, with nothing around it, for an agent's snapshot. Marks
 * data-snapshot-ready once the picture is complete; read-only, and never reports a view of its own.
 */
export function Snapshot({ spec }: { spec: SnapshotSpec }) {
  const studio = useStudio({ passive: true });
  const s = studio.state;
  const host = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const drawer = spec.overlay ? { check: spec.overlay } : null;
  const marks = useMemo(() => marksFor(s.evidence, drawer, s.board), [s.evidence, s.board, spec.overlay]); // eslint-disable-line react-hooks/exhaustive-deps
  const field = spec.overlay ? s.evidence.find((e) => e.check === spec.overlay)?.field : undefined;

  useEffect(() => {
    if (!s.loaded || ready) return;
    // Ready when the view has drawn: the board scene, the schematic SVG or the 3D model says so.
    const t = setInterval(() => {
      const el = host.current;
      const drawn = spec.view === 'schematic' ? !!el?.querySelector('svg') : !!el?.querySelector('[data-ready="true"]');
      if (!drawn) return;
      clearInterval(t);
      // Two frames for the last draw to reach the screen.
      // Fonts first, so labels are drawn in the studio's type and not a fallback.
      void document.fonts.ready.then(() => requestAnimationFrame(() => requestAnimationFrame(() => setReady(true))));
    }, 100);
    return () => clearInterval(t);
  }, [s.loaded, ready, spec.view]);

  if (s.error) return <div className="ui loading" data-snapshot-ready="true" data-snapshot-target>{`Cannot draw: ${s.error}`}</div>;
  return (
    <div className="ui snapshot" data-snapshot-ready={ready ? 'true' : 'false'}>
      <div className="stage" ref={host} data-snapshot-target style={{ position: 'fixed', inset: 0 }}>
        {!s.board ? null : spec.view === 'schematic' ? <SchematicView board={s.board} selection={null} onSelect={() => undefined} />
          : spec.view === '3d' ? <Suspense fallback={null}><View3D board={s.board} selection={null} onSelect={() => undefined} /></Suspense>
            : <BoardView board={s.board} layer={LAYERS[spec.layer ?? 'all'] ?? 'all'} selection={null} proposals={[]} focus={null} onSelect={() => undefined}
              onLayer={() => undefined} marks={marks} {...(spec.region ? { region: spec.region } : {})} />}
        {field && spec.view === 'layout' ? <div style={{ position: 'absolute', left: 16, bottom: 16, width: 320 }}><FieldLegend f={field} /></div> : null}
      </div>
    </div>
  );
}
