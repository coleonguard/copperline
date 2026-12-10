/**
 * Where the person is: the dashboard (/) or a board (/p/<project>/<board>). The path decides the page; moving
 * between pages is a full load, so a board's store never carries another board's state.
 */
export type Route = { page: 'home' } | { page: 'board'; project: string; board: string; key: string };

export function parseRoute(pathname: string): Route {
  const m = /^\/p\/([a-z0-9-]+)\/([a-z0-9-]+)\/?$/.exec(pathname);
  return m ? { page: 'board', project: m[1]!, board: m[2]!, key: `${m[1]}/${m[2]}` } : { page: 'home' };
}

export const route = (): Route => parseRoute(window.location.pathname);

export const boardPath = (key: string): string => `/p/${key}`;

/** Open a page. Same tab; the token stays in this tab's session storage. */
export function go(path: string): void {
  window.location.assign(path);
}
