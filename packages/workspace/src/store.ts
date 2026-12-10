/**
 * The workspace directory: which projects exist, what they are called, where their files are, and when the person
 * last opened them. Only what the project's repository cannot say itself; boards, parts and history are read from
 * the repository. The interface is async and keyed by owner so a hosted driver (Supabase Postgres, with
 * row-level security by owner) can implement it unchanged; `FileWorkspaceStore` is the local one.
 */
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Where a project's files are. Only `local` is built; `git` is reserved for a hosted studio cloning into its volume. */
export type ProjectSource = { kind: 'local'; dir: string } | { kind: 'git'; url: string; branch: string };

export interface ProjectRecord {
  /** Short, URL-safe, unique in the workspace (from the name). */
  id: string;
  name: string;
  description?: string;
  /** Who it belongs to: "local" on a person's computer; a user id when hosted. */
  owner: string;
  source: ProjectSource;
  created_ms: number;
  updated_ms: number;
  /** When the person last opened the project, and each of its boards (by board id). */
  opened_ms?: number;
  boards_opened?: Record<string, number>;
  pinned?: boolean;
}

export type NewProject = Pick<ProjectRecord, 'name' | 'owner' | 'source'> & Partial<Pick<ProjectRecord, 'description' | 'pinned'>>;
export type ProjectPatch = Partial<Pick<ProjectRecord, 'name' | 'description' | 'pinned'>>;

export interface WorkspaceStore {
  /** Which driver this is ("file", later "postgres"). */
  readonly driver: string;
  /** The owner's projects, most recently opened (or made) first. */
  list(owner: string): Promise<ProjectRecord[]>;
  get(owner: string, id: string): Promise<ProjectRecord | undefined>;
  /** Refuses a second project with the same files (local: the same folder). */
  create(p: NewProject): Promise<ProjectRecord>;
  update(owner: string, id: string, patch: ProjectPatch): Promise<ProjectRecord>;
  /** Note that the person opened the project, or one of its boards. */
  opened(owner: string, id: string, board?: string, at_ms?: number): Promise<void>;
  /** Forget the project. Its files are never touched. */
  remove(owner: string, id: string): Promise<void>;
}

export class StoreError extends Error {
  constructor(readonly code: 'not_found' | 'exists' | 'bad_input', message: string) { super(message); }
}

/** A URL-safe id from a name: lower case, dashes, at most 40 characters. */
export const slug = (name: string): string =>
  name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'project';

const sameSource = (a: ProjectSource, b: ProjectSource): boolean =>
  a.kind === 'local' && b.kind === 'local' ? a.dir === b.dir : a.kind === 'git' && b.kind === 'git' ? a.url === b.url && a.branch === b.branch : false;

export function cleanName(name: string): string {
  const n = name.replace(/[\r\n\t]/g, ' ').trim().slice(0, 80);
  if (!n) throw new StoreError('bad_input', 'a project needs a name');
  return n;
}

const recent = (p: ProjectRecord) => Math.max(p.opened_ms ?? 0, p.created_ms);

/** The local driver: one JSON file in the Copperline home (mode 0600, written atomically). */
export class FileWorkspaceStore implements WorkspaceStore {
  readonly driver = 'file';
  private projects: ProjectRecord[];

  constructor(readonly file: string, private readonly clock: () => number = Date.now) {
    this.projects = existsSync(file) ? ((JSON.parse(readFileSync(file, 'utf8')) as { projects?: ProjectRecord[] }).projects ?? []) : [];
  }

  async list(owner: string): Promise<ProjectRecord[]> {
    return this.projects.filter((p) => p.owner === owner).sort((a, b) => recent(b) - recent(a) || a.name.localeCompare(b.name)).map(copy);
  }

  async get(owner: string, id: string): Promise<ProjectRecord | undefined> {
    const p = this.projects.find((x) => x.owner === owner && x.id === id);
    return p && copy(p);
  }

  async create(p: NewProject): Promise<ProjectRecord> {
    const name = cleanName(p.name);
    const twin = this.projects.find((x) => x.owner === p.owner && sameSource(x.source, p.source));
    if (twin) throw new StoreError('exists', `that project is already in the workspace as "${twin.name}" (${twin.id})`);
    const base = slug(name);
    let id = base;
    for (let i = 2; this.projects.some((x) => x.owner === p.owner && x.id === id); i++) id = `${base}-${i}`;
    const now = this.clock();
    const rec: ProjectRecord = { id, name, owner: p.owner, source: p.source, created_ms: now, updated_ms: now,
      ...(p.description?.trim() ? { description: p.description.trim().slice(0, 500) } : {}), ...(p.pinned ? { pinned: true } : {}) };
    this.projects.push(rec);
    this.save();
    return copy(rec);
  }

  async update(owner: string, id: string, patch: ProjectPatch): Promise<ProjectRecord> {
    const p = this.find(owner, id);
    if (patch.name !== undefined) p.name = cleanName(patch.name);
    if (patch.description !== undefined) { if (patch.description.trim()) p.description = patch.description.trim().slice(0, 500); else delete p.description; }
    if (patch.pinned !== undefined) { if (patch.pinned) p.pinned = true; else delete p.pinned; }
    p.updated_ms = this.clock();
    this.save();
    return copy(p);
  }

  async opened(owner: string, id: string, board?: string, at_ms: number = this.clock()): Promise<void> {
    const p = this.find(owner, id);
    p.opened_ms = at_ms;
    if (board) p.boards_opened = { ...p.boards_opened, [board]: at_ms };
    this.save();
  }

  async remove(owner: string, id: string): Promise<void> {
    this.find(owner, id);
    this.projects = this.projects.filter((x) => !(x.owner === owner && x.id === id));
    this.save();
  }

  private find(owner: string, id: string): ProjectRecord {
    const p = this.projects.find((x) => x.owner === owner && x.id === id);
    if (!p) throw new StoreError('not_found', `no project ${id}`);
    return p;
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${randomUUID().slice(0, 8)}.tmp`;
    writeFileSync(tmp, JSON.stringify({ version: 1, projects: this.projects }, null, 1), { mode: 0o600 });
    renameSync(tmp, this.file);
    chmodSync(this.file, 0o600);
  }
}

const copy = (p: ProjectRecord): ProjectRecord => structuredClone(p);

/** The store the studio uses: COPPERLINE_STORE picks the driver ("file", the default). */
export function openStore(home: string, env: NodeJS.ProcessEnv = process.env): WorkspaceStore {
  const driver = env.COPPERLINE_STORE ?? 'file';
  if (driver === 'file') return new FileWorkspaceStore(`${home}/workspace.json`);
  throw new StoreError('bad_input', `COPPERLINE_STORE=${driver}: only the "file" driver is built so far (a Postgres driver for Supabase is next; see docs/design/projects/schema.sql)`);
}
