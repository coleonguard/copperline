/**
 * The studio's projects: the workspace store's records joined with the boards found in each project's folder.
 * Making a project or a board writes files and commits them; forgetting a project never touches its files.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { boardSummary, discoverBoards, slug, StoreError, type BoardRef, type BoardSummary, type ProjectRecord, type WorkspaceStore } from '@copperline/workspace';
import { GITIGNORE, initProject } from './library.js';
import { HttpError } from './handlers.js';

const run = promisify(execFile);

export interface BoardView extends BoardRef { project: string; summary: BoardSummary; opened_ms?: number }
export interface ProjectView extends Omit<ProjectRecord, 'source' | 'boards_opened'> { dir: string; boards: BoardView[]; missing?: boolean }
export interface Located { rec: ProjectRecord; dir: string; ref: BoardRef; boardDir: string; key: string }

/** "<project>/<board>": how a board is named across the studio (URLs, the event stream, agent sessions). */
export const boardKey = (project: string, board: string): string => `${project}/${board}`;

export class Workspace {
  constructor(readonly store: WorkspaceStore, readonly owner: string, readonly projectsRoot: string) {}

  /** Where a project's files are. Only local projects can be opened by this studio. */
  dirOf(rec: ProjectRecord): string {
    if (rec.source.kind !== 'local') throw new HttpError(409, `${rec.name} lives in ${rec.source.url}: this studio opens local folders only`);
    return rec.source.dir;
  }

  async record(id: string): Promise<ProjectRecord> {
    const rec = await this.store.get(this.owner, id);
    if (!rec) throw new HttpError(404, `no project ${id}: list_projects shows them`);
    return rec;
  }

  boards(rec: ProjectRecord): BoardRef[] {
    const dir = this.dirOf(rec);
    return existsSync(dir) ? discoverBoards(dir) : [];
  }

  /** A board by ids; without a board id, the project's most recently opened board, or its first. */
  async locate(project: string, board?: string): Promise<Located> {
    const rec = await this.record(project);
    const dir = this.dirOf(rec);
    const boards = this.boards(rec);
    if (!boards.length) throw new HttpError(404, `${rec.name} has no boards yet: create_board makes one`);
    const recent = [...boards].sort((a, b) => (rec.boards_opened?.[b.id] ?? 0) - (rec.boards_opened?.[a.id] ?? 0))[0]!;
    const ref = board ? boards.find((b) => b.id === board) : recent;
    if (!ref) throw new HttpError(404, `${rec.name} has no board ${board}; its boards: ${boards.map((b) => b.id).join(', ')}`);
    return { rec, dir, ref, boardDir: join(dir, ref.path), key: boardKey(rec.id, ref.id) };
  }

  /** Every project, with its boards and their summaries, for the dashboard and list_projects. */
  async list(): Promise<ProjectView[]> {
    const recs = await this.store.list(this.owner);
    return Promise.all(recs.map(async (rec) => {
      const dir = rec.source.kind === 'local' ? rec.source.dir : '';
      const { source: _s, boards_opened, ...rest } = rec;
      if (!dir || !existsSync(dir)) return { ...rest, dir, boards: [], missing: true };
      const boards = await Promise.all(discoverBoards(dir).map(async (b) => ({ ...b, project: rec.id, summary: await boardSummary(dir, b),
        ...(boards_opened?.[b.id] ? { opened_ms: boards_opened[b.id] } : {}) })));
      return { ...rest, dir, boards };
    }));
  }

  /** The project a folder is, registering it if it is not one yet (copperline serve <folder>). */
  async ensure(dirIn: string): Promise<ProjectRecord> {
    const dir = resolve(dirIn);
    const have = (await this.store.list(this.owner)).find((p) => p.source.kind === 'local' && p.source.dir === dir);
    if (have) return have;
    return this.add(dir);
  }

  /** Register a folder that exists. Its name: the one given, else the folder's. */
  async add(dirIn: string, name?: string, description?: string): Promise<ProjectRecord> {
    if (!isAbsolute(dirIn)) throw new HttpError(400, `give the folder's full path (${dirIn} is relative)`);
    const dir = resolve(dirIn);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new HttpError(404, `no folder ${dir}`);
    return this.guard(() => this.store.create({ name: name ?? basename(dir), owner: this.owner, source: { kind: 'local', dir }, ...(description ? { description } : {}) }));
  }

  /** A new project: a git repository in the projects folder, a README, and a first empty board in boards/<name>/. */
  async create(o: { name: string; description?: string; board?: string; w_mm?: number; h_mm?: number }): Promise<{ rec: ProjectRecord; board: Located }> {
    const name = o.name.trim();
    if (!name) throw new HttpError(400, 'a project needs a name');
    mkdirSync(this.projectsRoot, { recursive: true });
    let dir = join(this.projectsRoot, slug(name));
    for (let i = 2; existsSync(dir) && readdirSync(dir).length; i++) dir = join(this.projectsRoot, `${slug(name)}-${i}`);
    mkdirSync(dir, { recursive: true });
    const git = (...a: string[]) => run('git', a, { cwd: dir });
    await git('init', '-q', '-b', 'main');
    const who = await git('config', 'user.name').then(() => [] as string[]).catch(() => ['-c', 'user.name=Copperline', '-c', 'user.email=studio@copperline.invalid']);
    writeFileSync(join(dir, 'README.md'), `# ${name}\n\n${o.description?.trim() ? `${o.description.trim()}\n\n` : ''}Boards are in \`boards/\`, one KiCad project each. Made with Copperline.\n`);
    writeFileSync(join(dir, '.gitignore'), GITIGNORE);
    await git('add', '--', 'README.md', '.gitignore');
    await git(...who, 'commit', '-q', '-m', `New project ${name}`, '--', 'README.md', '.gitignore');
    const rec = await this.guard(() => this.store.create({ name, owner: this.owner, source: { kind: 'local', dir }, ...(o.description ? { description: o.description } : {}) }));
    const board = await this.createBoard(rec.id, o.board ?? name, o.w_mm, o.h_mm);
    return { rec, board };
  }

  /** An empty board (outline only) in boards/<name>/ of a project, committed to its repository. */
  async createBoard(project: string, name: string, w_mm?: number, h_mm?: number): Promise<Located> {
    const rec = await this.record(project);
    const dir = this.dirOf(rec);
    const clean = name.trim();
    if (!clean) throw new HttpError(400, 'a board needs a name');
    const folder = join(dir, 'boards', slug(clean));
    if (existsSync(folder) && readdirSync(folder).length) throw new HttpError(409, `${rec.name} already has boards/${slug(clean)}`);
    await initProject(folder, { name: clean.replace(/[^\w.-]+/g, '-'), w_mm: w_mm ?? 50, h_mm: h_mm ?? 40 });
    const ref = discoverBoards(dir).find((b) => b.path === `boards/${slug(clean)}`);
    if (!ref) throw new HttpError(500, `made boards/${slug(clean)} but cannot find its board`);
    return { rec, dir, ref, boardDir: join(dir, ref.path), key: boardKey(rec.id, ref.id) };
  }

  /** Store errors as HTTP answers. */
  async guard<T>(f: () => Promise<T>): Promise<T> {
    try { return await f(); } catch (e) {
      if (e instanceof StoreError) throw new HttpError(e.code === 'not_found' ? 404 : e.code === 'exists' ? 409 : 400, e.message);
      throw e;
    }
  }
}
