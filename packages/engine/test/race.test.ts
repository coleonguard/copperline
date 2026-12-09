import { expect, it } from 'vitest';
import { Project } from '../src/project.js';
import { tempProject } from './helpers.js';

it('runs racing edits in order: the second delete of one track is rejected', async () => {
  const project = await Project.open(await tempProject());
  const uuid = project.board().tracks[0]!.uuid;
  const op = { kind: 'delete_track', uuid } as const;
  const [a, b] = await Promise.all([
    project.submit({ kind: 'agent', name: 'agent' }, [op], 'Agent removes a track'),
    project.submit({ kind: 'person' }, [op], 'Person removes the same track'),
  ]);
  expect(a.state).toBe('applied');
  expect(b.state).toBe('rejected');
  expect(b.reason).toMatch(/track not found/);
});
