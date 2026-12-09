import { watch } from 'node:fs';

const DESIGN = /\.(kicad_pcb|kicad_sch|kicad_pro)$/;

/** Calls onChange (debounced) when a KiCad design file in dir changes. Returns a stop function. */
export function watchDesignFiles(dir: string, onChange: () => void, debounce_ms = 300): () => void {
  let timer: NodeJS.Timeout | undefined;
  const watcher = watch(dir, { recursive: true }, (_event, name) => {
    const n = String(name ?? '');
    // Design files, plus HEAD and branch refs so a commit, pull or checkout made outside is noticed.
    const gitRef = n === '.git/HEAD' || n.startsWith('.git/refs/heads') || n === '.git/packed-refs';
    if (!n || (!gitRef && (!DESIGN.test(n) || n.includes('.git/')))) return;
    clearTimeout(timer);
    timer = setTimeout(onChange, debounce_ms);
  });
  return () => {
    clearTimeout(timer);
    watcher.close();
  };
}
