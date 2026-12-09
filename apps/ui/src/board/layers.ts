import type { Board } from '../types';

export const TOP = 0xc8b49c;
export const BOTTOM = 0x56606c;
const INNER = [0x8f9aa6, 0xa69a8a, 0x7f8c80, 0x9a8fa0];
export const DIM_ALPHA = 0.15;

/** Copper layers top to bottom: F.Cu, inner layers in stack order, B.Cu. */
export function layerOrder(board: Board): string[] {
  const copper = board.layers.filter((l) => l.name.endsWith('.Cu')).map((l) => l.name);
  const inner = copper.filter((n) => /^In\d+\.Cu$/.test(n)).sort((a, b) => parseInt(a.slice(2)) - parseInt(b.slice(2)));
  return [...(copper.includes('F.Cu') ? ['F.Cu'] : []), ...inner, ...(copper.includes('B.Cu') ? ['B.Cu'] : [])];
}

export function layerTint(name: string): number {
  if (name === 'F.Cu') return TOP;
  if (name === 'B.Cu') return BOTTOM;
  const n = parseInt(name.slice(2)) || 1;
  return INNER[(n - 1) % INNER.length]!;
}

/** The current layer is bright, the others recede; 'all' shows every layer. */
export function layerStyle(name: string, current: string): { alpha: number; tint: number } {
  return { alpha: current === 'all' || current === name ? 1 : DIM_ALPHA, tint: layerTint(name) };
}

/** Step through 'all' and each layer, wrapping both ways. */
export function nextLayer(order: string[], current: string, step: 1 | -1): string {
  const ring = ['all', ...order];
  const i = Math.max(0, ring.indexOf(current));
  return ring[(i + step + ring.length) % ring.length]!;
}

export const layerLabel = (name: string): string => (name === 'all' ? 'All' : name === 'F.Cu' ? 'Top' : name === 'B.Cu' ? 'Bottom' : name.replace('.Cu', ''));
