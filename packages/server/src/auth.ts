import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

export const newToken = (): string => randomBytes(24).toString('base64url');

export const same = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** The token a request carries: the Authorization header, or ?token= (the WebSocket, downloads, the first page load). */
export function bearer(req: IncomingMessage): string | undefined {
  const header = req.headers.authorization ?? '';
  if (header.startsWith('Bearer ')) return header.slice(7);
  return new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('token') ?? undefined;
}

/** Whether a request carries this exact token. */
export const authorised = (req: IncomingMessage, token: string): boolean => {
  const t = bearer(req);
  return t !== undefined && same(t, token);
};

/** Only answer requests addressed to this machine (blocks DNS-rebinding pages from reaching the studio). */
export function localHost(req: IncomingMessage): boolean {
  const host = (req.headers.host ?? '').replace(/:\d+$/, '');
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
}
