/**
 * What every WorkspaceStore driver must do. The file driver runs it now; the Postgres (Supabase) driver will run
 * the same suite, so the studio behaves the same whichever stores its directory.
 */
import { describe, expect, it } from 'vitest';
import { StoreError, type WorkspaceStore } from '../src/store.js';

export function storeContract(driver: string, make: (clock: () => number) => Promise<WorkspaceStore> | WorkspaceStore): void {
  const local = (dir: string) => ({ kind: 'local', dir }) as const;
  describe(`workspace store contract: ${driver}`, () => {
    it('makes a project with an id from its name, unique within the owner', async () => {
      let t = 1_000;
      const s = await make(() => t);
      const a = await s.create({ name: 'Power Meter!', owner: 'u1', source: local('/p/a'), description: '  USB power meter  ' });
      expect(a).toMatchObject({ id: 'power-meter', name: 'Power Meter!', description: 'USB power meter', created_ms: 1_000, updated_ms: 1_000 });
      t = 2_000;
      expect((await s.create({ name: 'power meter', owner: 'u1', source: local('/p/b') })).id).toBe('power-meter-2');
      // Another owner's ids are their own.
      expect((await s.create({ name: 'Power meter', owner: 'u2', source: local('/p/a') })).id).toBe('power-meter');
      expect((await s.list('u1')).map((p) => p.id).sort()).toEqual(['power-meter', 'power-meter-2']);
      expect(await s.get('u2', 'power-meter-2')).toBeUndefined();
    });

    it('refuses the same files twice, and a project without a name', async () => {
      const s = await make(() => 1);
      await s.create({ name: 'A', owner: 'u1', source: local('/p/a') });
      await expect(s.create({ name: 'B', owner: 'u1', source: local('/p/a') })).rejects.toMatchObject({ code: 'exists' });
      await expect(s.create({ name: '   ', owner: 'u1', source: local('/p/c') })).rejects.toBeInstanceOf(StoreError);
    });

    it('lists the most recently opened first, and remembers which board was opened when', async () => {
      let t = 1;
      const s = await make(() => t);
      await s.create({ name: 'Old', owner: 'u1', source: local('/p/old') });
      t = 2;
      await s.create({ name: 'New', owner: 'u1', source: local('/p/new') });
      expect((await s.list('u1')).map((p) => p.id)).toEqual(['new', 'old']);
      await s.opened('u1', 'old', 'main', 10);
      expect((await s.list('u1')).map((p) => p.id)).toEqual(['old', 'new']);
      expect((await s.get('u1', 'old'))!.boards_opened).toEqual({ main: 10 });
    });

    it('renames, describes and pins; forgets without touching anything else', async () => {
      let t = 1;
      const s = await make(() => t);
      await s.create({ name: 'A', owner: 'u1', source: local('/p/a') });
      t = 5;
      const u = await s.update('u1', 'a', { name: 'Alpha', description: 'first', pinned: true });
      expect(u).toMatchObject({ id: 'a', name: 'Alpha', description: 'first', pinned: true, updated_ms: 5 });
      expect((await s.update('u1', 'a', { description: '', pinned: false })).description).toBeUndefined();
      await expect(s.update('u1', 'nope', { name: 'x' })).rejects.toMatchObject({ code: 'not_found' });
      await s.remove('u1', 'a');
      expect(await s.list('u1')).toEqual([]);
      await expect(s.remove('u1', 'a')).rejects.toMatchObject({ code: 'not_found' });
    });

    it('hands out copies: changing a returned record changes nothing stored', async () => {
      const s = await make(() => 1);
      const a = await s.create({ name: 'A', owner: 'u1', source: local('/p/a') });
      a.name = 'changed';
      expect((await s.get('u1', 'a'))!.name).toBe('A');
    });
  });
}
