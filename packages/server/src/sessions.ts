import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_GRANTS, PERMISSIONS, type Permission } from '@copperline/agent-api';

/** An agent's session: who it is, what it may do. The token itself is never stored, only its hash. */
export interface Session { id: string; name: string; grants: Permission[]; created_ms: number; last_seen_ms: number; hash: string }
export type PublicSession = Omit<Session, 'hash'>;

const hash = (token: string): string => createHash('sha256').update(token).digest('hex');

export function checkGrants(grants: string[]): Permission[] {
  const bad = grants.filter((g) => !(PERMISSIONS as readonly string[]).includes(g));
  if (bad.length) throw new Error(`not a permission: ${bad.join(', ')} (permissions: ${PERMISSIONS.join(', ')})`);
  // Reading is always allowed.
  return PERMISSIONS.filter((p) => p === 'read' || grants.includes(p));
}

/** Agent sessions, kept across restarts in <home>/sessions.json (mode 0600). */
export class Sessions {
  private readonly file: string;
  private list_: Session[];

  constructor(readonly home: string, private readonly clock: () => number = Date.now) {
    this.file = join(home, 'sessions.json');
    this.list_ = existsSync(this.file) ? (JSON.parse(readFileSync(this.file, 'utf8')) as { sessions: Session[] }).sessions : [];
  }

  create(name: string, grants: string[] = DEFAULT_GRANTS): { session: PublicSession; token: string } {
    const clean = name.trim().replace(/[\r\n<>@]/g, '').slice(0, 40);
    if (!clean) throw new Error('a session needs a name');
    const token = `cla_${randomBytes(24).toString('base64url')}`;
    const s: Session = { id: `s${randomUUID().slice(0, 7)}`, name: clean, grants: checkGrants(grants), created_ms: this.clock(), last_seen_ms: 0, hash: hash(token) };
    this.list_.push(s);
    this.save();
    return { session: strip(s), token };
  }

  byToken(token: string): PublicSession | undefined {
    const h = hash(token);
    const s = this.list_.find((x) => x.hash === h);
    return s && strip(s);
  }

  revoke(id: string): void {
    const before = this.list_.length;
    this.list_ = this.list_.filter((s) => s.id !== id);
    if (this.list_.length === before) throw new Error(`no session ${id}`);
    this.save();
  }

  setGrants(id: string, grants: string[]): PublicSession {
    const s = this.find(id);
    s.grants = checkGrants(grants);
    this.save();
    return strip(s);
  }

  /** Renames are how a client's own name replaces "agent" on the default session. */
  rename(id: string, name: string): void {
    const s = this.find(id);
    const clean = name.trim().replace(/[\r\n<>@]/g, '').slice(0, 40);
    if (clean && clean !== s.name) { s.name = clean; this.save(); }
  }

  seen(id: string): void {
    const s = this.list_.find((x) => x.id === id);
    if (s) s.last_seen_ms = this.clock(); // kept in memory; saved with the next change
  }

  list(): PublicSession[] { return this.list_.map(strip); }

  private find(id: string): Session {
    const s = this.list_.find((x) => x.id === id);
    if (!s) throw new Error(`no session ${id}`);
    return s;
  }

  private save(): void {
    mkdirSync(this.home, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ sessions: this.list_ }, null, 1), { mode: 0o600 });
    renameSync(tmp, this.file);
    chmodSync(this.file, 0o600);
  }
}

const strip = ({ hash: _h, ...s }: Session): PublicSession => ({ ...s, grants: [...s.grants] });
