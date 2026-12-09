import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Sessions } from '../src/sessions.js';

const home = () => mkdtempSync(join(tmpdir(), 'cl-sess-'));

describe('agent sessions', () => {
  it('issue a token that finds its session, with the default grants', () => {
    const s = new Sessions(home());
    const { session, token } = s.create('cursor');
    expect(s.byToken(token)?.id).toBe(session.id);
    expect(session.grants).toEqual(['read', 'talk', 'view', 'see_my_view', 'propose', 'apply', 'run']);
    expect(s.byToken('nope')).toBeUndefined();
  });
  it('survive a restart, keep only a hash of the token, and stay private', () => {
    const h = home();
    const { token } = new Sessions(h).create('claude', ['read', 'talk']);
    const again = new Sessions(h);
    expect(again.byToken(token)?.name).toBe('claude');
    expect(again.byToken(token)?.grants).toEqual(['read', 'talk']);
    const file = readFileSync(join(h, 'sessions.json'), 'utf8');
    expect(file).not.toContain(token);
    expect(statSync(join(h, 'sessions.json')).mode & 0o777).toBe(0o600);
  });
  it('stop working when revoked, also after a restart', () => {
    const h = home();
    const s = new Sessions(h);
    const { session, token } = s.create('ci');
    s.revoke(session.id);
    expect(s.byToken(token)).toBeUndefined();
    expect(new Sessions(h).byToken(token)).toBeUndefined();
  });
  it('change grants, refusing names that are not permissions', () => {
    const s = new Sessions(home());
    const { session, token } = s.create('ci');
    s.setGrants(session.id, ['read', 'export']);
    expect(s.byToken(token)?.grants).toEqual(['read', 'export']);
    expect(() => s.setGrants(session.id, ['read', 'root'])).toThrow(/root/);
    expect(() => s.create('x', ['sudo'])).toThrow(/sudo/);
  });
  it('always keep read, and record when a session was last seen', () => {
    let now = 1000;
    const s = new Sessions(home(), () => now);
    const { session, token } = s.create('ci', ['talk']);
    expect(s.byToken(token)?.grants).toEqual(['read', 'talk']);
    now = 5000;
    s.seen(session.id);
    expect(s.list()[0]!.last_seen_ms).toBe(5000);
  });
});
