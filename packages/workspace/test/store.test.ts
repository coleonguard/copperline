import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FileWorkspaceStore, openStore, slug } from '../src/store.js';
import { storeContract } from './contract.js';

storeContract('file', (clock) => new FileWorkspaceStore(join(mkdtempSync(join(tmpdir(), 'cl-ws-')), 'workspace.json'), clock));

describe('the file driver', () => {
  it('keeps the directory across restarts, readable only by the person', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'cl-ws-')), 'home', 'workspace.json');
    await new FileWorkspaceStore(file).create({ name: 'Kept', owner: 'local', source: { kind: 'local', dir: '/p/kept' } });
    expect((await new FileWorkspaceStore(file).list('local')).map((p) => p.name)).toEqual(['Kept']);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, 'utf8')).version).toBe(1);
  });

  it('is the default; another driver stops with what to do instead of falling back', () => {
    const home = mkdtempSync(join(tmpdir(), 'cl-ws-'));
    expect(openStore(home, {}).driver).toBe('file');
    expect(() => openStore(home, { COPPERLINE_STORE: 'postgres' })).toThrow(/only the "file" driver/);
  });

  it('makes URL-safe ids', () => {
    expect(slug('TL-SN-002 Sensor Node')).toBe('tl-sn-002-sensor-node');
    expect(slug('Über ✓ board')).toBe('uber-board');
    expect(slug('***')).toBe('project');
  });
});
