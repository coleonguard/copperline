import type { z } from 'zod';

/** What a session may do. Reading is always allowed. */
export const PERMISSIONS = ['read', 'talk', 'view', 'see_my_view', 'propose', 'apply', 'run', 'network', 'export'] as const;
export type Permission = (typeof PERMISSIONS)[number];
/** A new agent session: today's Watch behaviour (track edits apply, part moves are proposals); no network, no export. */
export const DEFAULT_GRANTS: Permission[] = ['read', 'talk', 'view', 'see_my_view', 'propose', 'apply', 'run'];
export const PERMISSION_HELP: Record<Permission, string> = {
  read: 'read the board, results, history and threads',
  talk: 'post in threads and ask the person questions',
  view: 'point at things: focus, open a result, change the layer',
  see_my_view: 'see what the person is looking at',
  propose: 'propose design changes',
  apply: 'apply track edits directly in Watch mode (part moves and locks are always proposals)',
  run: 'run checks and previews',
  network: 'reach the network: JLCPCB stock, 3D models',
  export: 'write the fabrication package',
};

/**
 * One thing the studio can do or tell, declared once. MCP tools, HTTP routes, CLI commands, UI actions,
 * reply buttons, the agent's instructions and the docs are all built from these.
 */
export interface Decl {
  name: string;
  feature: string;
  /** One or two sentences for the tool description and the docs. */
  doc: string;
  input: z.ZodRawShape;
  /** Valid arguments: used by the docs and by the test that calls every tool. */
  example: Record<string, unknown>;
  permission: Permission;
  /** read: no change; design: changes the project (queue, policy, history); view: what the person sees;
   *  conversation: threads; job: starts or reads a long run. */
  kind: 'read' | 'design' | 'view' | 'conversation' | 'job';
  /** Who may call it. Person-only actions never reach agents. */
  who: 'agent' | 'person' | 'both';
  /** How approval works, said in the tool description ("Always a proposal the person accepts"). */
  approval?: string;
}

export interface Feature {
  id: string;
  decls: Decl[];
  /** Event kinds it adds to the feed. */
  events: string[];
  /** A paragraph of advice included in the agent's instructions. */
  guidance: string;
}

export type FeatureInput = Omit<Feature, 'decls'> & { decls: Omit<Decl, 'feature'>[] };
export const defineFeature = (f: FeatureInput): Feature => ({ ...f, decls: f.decls.map((d) => ({ ...d, feature: f.id })) });
