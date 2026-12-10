import type { z } from 'zod';

/** What a session may do. Reading is always allowed. */
export const PERMISSIONS = ['read', 'talk', 'view', 'see_my_view', 'propose', 'apply', 'run', 'network', 'export', 'autopilot'] as const;
export type Permission = (typeof PERMISSIONS)[number];
/** A new agent session: today's Watch behaviour (track edits apply, part moves are proposals); no network, no export. */
export const DEFAULT_GRANTS: Permission[] = ['read', 'talk', 'view', 'see_my_view', 'propose', 'apply', 'run'];
/** The bubbles the person picks from; each includes the one before. "Custom" is anything else. */
export const PRESETS: { id: 'look' | 'suggest' | 'edit' | 'full' | 'auto'; label: string; help: string; grants: Permission[] }[] = [
  { id: 'look', label: 'Look', help: 'Reads the design and talks with you. Changes nothing.', grants: ['read', 'talk', 'view', 'see_my_view'] },
  { id: 'suggest', label: 'Suggest', help: 'Also runs checks and proposes changes for you to accept.', grants: ['read', 'talk', 'view', 'see_my_view', 'propose', 'run'] },
  { id: 'edit', label: 'Edit', help: 'Also applies track edits directly. Part moves stay proposals.', grants: ['read', 'talk', 'view', 'see_my_view', 'propose', 'run', 'apply'] },
  { id: 'full', label: 'Full', help: 'Also reaches the network (stock, 3D models) and writes the fab package.', grants: PERMISSIONS.filter((p) => p !== 'autopilot') },
  { id: 'auto', label: 'Autopilot', help: 'Also applies everything it does without waiting for you: new parts, placement, routing. Every change is still a commit you can undo, and taking over stops it.', grants: [...PERMISSIONS] },
];
/** The preset these grants are exactly, or null for a custom set. */
export function presetOf(grants: readonly Permission[]): (typeof PRESETS)[number]['id'] | null {
  const have = new Set(grants);
  return PRESETS.find((p) => p.grants.length === have.size && p.grants.every((g) => have.has(g)))?.id ?? null;
}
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
  autopilot: 'apply its own part moves, new parts and layout results without waiting for you (Watch mode only); every change is a commit you can undo',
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
  /** workspace: about projects and boards, answered by the studio itself, not by one board. Default: board. */
  scope?: 'workspace';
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
