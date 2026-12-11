import type { Studio } from './studio';

/**
 * The states the sweep puts the studio in before it looks. Each is set up through the same API an agent or
 * the person uses, so a scenario is a real state, not a mock.
 */
export type Scenario = {
  name: string;
  about: string;
  fixture?: string;
  /** No boards at all: any pass colour on screen would be a lie. Elsewhere pass marks are checked against the API. */
  noPass: boolean;
  /** Set the state up; returns the pages worth visiting (paths). */
  setup: (s: Studio) => Promise<string[]>;
  /** After the pages are open: kill the server, and so on. */
  after?: (s: Studio) => Promise<void>;
  /** Worth driving at random (monkey). */
  monkey?: boolean;
  /** Console and request errors this scenario causes on purpose (the server is gone). */
  expected?: RegExp[];
};

const AGENT = 'sweep-agent';
const boardPath = (key: string) => `/p/${key}`;

async function fixtureKey(s: Studio) {
  const list = (await s.read('list_projects')) as { projects: { id: string; boards: { key: string }[] }[] };
  return list.projects[0]!.boards[0]!.key;
}

async function useFixture(s: Studio) {
  const key = await fixtureKey(s);
  const [project, board] = key.split('/');
  await s.read('use_board', { project, board }, AGENT);
  return key;
}

const LONG = 'Environmental sensor node with a very long descriptive name for testing layouts';

export const SCENARIOS: Scenario[] = [
  {
    name: 'empty', about: 'A new studio: no projects at all', noPass: true,
    setup: async () => ['/'],
  },
  {
    name: 'board', about: 'The TL-SN-002 board, never checked', fixture: 'TL-SN-002', noPass: false, monkey: true,
    setup: async (s) => ['/', boardPath(await fixtureKey(s))],
  },
  {
    name: 'checked', about: 'The board after every check ran (passes and failures)', fixture: 'TL-SN-002', noPass: false,
    setup: async (s) => {
      const key = await useFixture(s);
      await s.act('run_checks', { wait: true }, AGENT);
      return ['/', boardPath(key)];
    },
  },
  {
    name: 'stale', about: 'Checks ran, then a part moved: results go stale and re-run on their own, fast ones first', fixture: 'TL-SN-002', noPass: false,
    setup: async (s) => {
      const key = await useFixture(s);
      await s.act('run_checks', { wait: true }, AGENT);
      const sum = (await s.read('board_summary', {}, AGENT)) as { parts: { ref: string; x_mm: number; y_mm: number; rot_deg: number; locked: boolean }[] };
      const p = sum.parts.find((x) => !x.locked) ?? sum.parts[0]!;
      const made = (await s.act('move_part', { ref: p.ref, x_mm: p.x_mm + 1, y_mm: p.y_mm, rot_deg: p.rot_deg, summary: `Nudge ${p.ref}` }, AGENT)) as { id: string; state: string };
      if (made.state === 'proposed') await s.call(`/api/p/${key}/do/accept`, { id: made.id });
      return ['/', boardPath(key)];
    },
  },
  {
    name: 'crowded', about: 'Many projects: long and accented names, several boards, pins', noPass: false, monkey: true,
    setup: async (s) => {
      const names = [LONG, 'Zürich Café Thermostat', 'a', 'USB-C PD Sink 20V/5A (rev B)', ...Array.from({ length: 14 }, (_, i) => `Project ${i + 1}`)];
      for (const [i, name] of names.entries()) {
        await s.act('create_project', { name, description: i === 0 ? `${LONG}. ${LONG}.` : undefined, board: 'main' }, AGENT);
      }
      const list = (await s.read('list_projects')) as { projects: { id: string }[] };
      const first = list.projects.find((p) => p.id.startsWith('environmental'))!.id;
      for (const b of ['display', 'power stage with a long name', 'io']) await s.act('create_board', { project: first, name: b }, AGENT);
      await s.act('update_project', { project: list.projects[3]!.id, pinned: true });
      return ['/', `/p/${first}/main`];
    },
  },
  {
    name: 'busy', about: 'An agent at work: proposals waiting, threads, a question, focus', fixture: 'TL-SN-002', noPass: false, monkey: true,
    setup: async (s) => {
      const key = await useFixture(s);
      const sum = (await s.read('board_summary', {}, AGENT)) as { parts: { ref: string; x_mm: number; y_mm: number; rot_deg: number }[] };
      for (const p of sum.parts.slice(0, 3)) await s.act('move_part', { ref: p.ref, x_mm: p.x_mm + 2, y_mm: p.y_mm + 1, rot_deg: p.rot_deg, summary: `Move ${p.ref} clear of the antenna keep-out` }, AGENT);
      const ref = sum.parts[0]!.ref;
      await s.act('comment', { anchor: `part:${ref}`, text: `${ref} sits 3.4 mm from the magnet path; moving it 2 mm right clears it. ${LONG}.` }, AGENT);
      await s.act('comment', { text: 'Placement pass done. Routing next unless you want the connector moved first.' }, AGENT);
      await s.act('ask', { question: 'Keep the 3 % rail limit?', choices: ['Keep 3 %', 'Use 5 %'], timeout_s: 1 }, AGENT).catch(() => undefined);
      await s.act('set_focus', { note: 'Checking the rail to U1', address: `part:${ref}` }, AGENT).catch(() => undefined);
      return [boardPath(key)];
    },
  },
  {
    name: 'gone', about: 'The studio stops while the board is open', fixture: 'TL-SN-002', noPass: false,
    setup: async (s) => [boardPath(await fixtureKey(s))],
    after: async (s) => { await s.kill(); },
    expected: [/ERR_CONNECTION_REFUSED/, /Failed to fetch/, /ERR_CONNECTION_RESET/],
  },
];
