/**
 * One string address for everything a person or an agent can point at: comment pins, focus, selection,
 * links in text (`[label](cl:part:U6)`) and deep links all use it.
 */
export const ADDRESS_KINDS = ['part', 'pad', 'net', 'track', 'via', 'zone', 'point', 'check', 'finding', 'row', 'chart',
  'change', 'thread', 'message', 'job', 'view'] as const;
export type AddressKind = (typeof ADDRESS_KINDS)[number];
export interface Address { kind: AddressKind; id: string; layer?: string }

export const VIEWS = ['layout', 'schematic', 'split', '3d'] as const;
/** What each kind's id looks like, for the docs. */
export const ADDRESS_HELP: Record<AddressKind, string> = {
  part: 'part:U6 (reference designator)', pad: 'pad:U6/3', net: 'net:/VSYS', track: 'track:<uuid>', via: 'via:<uuid>',
  zone: 'zone:<uuid>', point: 'point:106.9,100@F.Cu (board mm, layer optional)', check: 'check:rails',
  finding: 'finding:rails/vsys-sag (check id / finding key)', row: 'row:rails//VSYS (check id / first column)',
  chart: 'chart:magnet/0/closes (check / panel / mark)', change: 'change:c7', thread: 'thread:t12',
  message: 'message:t12/m3', job: 'job:j3', view: 'view:layout@B.Cu (layout, schematic, split or 3d)',
};

const NUM = String.raw`-?\d+(?:\.\d+)?`;
const POINT = new RegExp(`^${NUM},${NUM}$`);

export function parseAddress(s: string): Address | null {
  const m = /^([a-z]+):(\S+)$/.exec(s);
  if (!m) return null;
  const kind = m[1] as AddressKind;
  if (!ADDRESS_KINDS.includes(kind)) return null;
  let id = m[2]!;
  let layer: string | undefined;
  if (kind === 'point' || kind === 'view') {
    const at = id.lastIndexOf('@');
    if (at >= 0) { layer = id.slice(at + 1); id = id.slice(0, at); if (!layer) return null; }
  }
  if (!id) return null;
  if (kind === 'point' && !POINT.test(id)) return null;
  if (kind === 'view' && !(VIEWS as readonly string[]).includes(id)) return null;
  return layer ? { kind, id, layer } : { kind, id };
}

export const formatAddress = (a: Address): string => `${a.kind}:${a.id}${a.layer ? `@${a.layer}` : ''}`;

/** Addresses linked in text as [label](cl:<address>), in order. */
export function links(text: string): string[] {
  return [...text.matchAll(/\]\(cl:([^)\s]+)\)/g)].map((m) => m[1]!).filter((s) => parseAddress(s) !== null);
}

/** A point address for board coordinates. */
export const pointAddress = (x_mm: number, y_mm: number, layer?: string): string =>
  formatAddress({ kind: 'point', id: `${+x_mm.toFixed(3)},${+y_mm.toFixed(3)}`, ...(layer ? { layer } : {}) });
