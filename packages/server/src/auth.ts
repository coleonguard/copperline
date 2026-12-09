import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

export const newToken = (): string => randomBytes(24).toString('base64url');

const same = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Token from the Authorization header, or ?token= (used by the WebSocket and the first page load). */
export function authorised(req: IncomingMessage, token: string): boolean {
  const header = req.headers.authorization ?? '';
  if (header.startsWith('Bearer ') && same(header.slice(7), token)) return true;
  const q = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('token');
  return q !== null && same(q, token);
}

/** Only answer requests addressed to this machine (blocks DNS-rebinding pages from reaching the studio). */
export function localHost(req: IncomingMessage): boolean {
  const host = (req.headers.host ?? '').replace(/:\d+$/, '');
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
}
