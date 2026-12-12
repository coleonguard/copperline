# UI sweep

Copperline's UI sweep runs on [watchingeye](https://github.com/Slightly-Autonomous/watchingeye). It:
1. boots real studios in seeded states;
2. drives them every way it can;
3. checks every screen it reaches against rules nobody writes per feature;
4. writes one merged report and contact sheets for a fresh reviewer agent.

The engine, its rules and the outside tools are documented in watchingeye's README. What each tool caught on Copperline is in its `docs/EXPERIMENTS.md`.

This package holds only what is Copperline's:

| File | What it is |
|---|---|
| `src/eye.ts` | The eye config: how to start a studio, the theme from CLAUDE.md, the studio's evidence as the truth behind every pass mark, what the monkey must never press, and what Explorbot is told. |
| `src/scenarios.ts` | The seven states, each set up through the studio's own API. |
| `src/studio.ts` | Starts a real studio on a throwaway home, and reads its evidence. |
| `src/fixture.ts` | `test` for the e2e specs: inside a sweep every page they drive is observed. |
| `sweeps/eye.sweep.ts` | One line: `sweep(eye)`. |
| `review.md` | The reviewer's brief: the person's goals and Copperline's UI rules. |

```bash
pnpm ui:sweep                                # build, then everything
cd packages/ui-sweep
npx playwright test -c playwright.config.ts --project selftest --project routes   # quick: self-test + pages
WATCHINGEYE_SEEDS=1,2,3 npx playwright test -c playwright.config.ts --project monkey
```

Output goes to `.ui-sweep/` (git-ignored). Each run replaces the last one, so hand the sheets to the reviewer before running again. The report is `run/report.md` and the contact sheets are `sheets/sheet-N.png`.

## Scenarios

| Scenario | State |
|---|---|
| `empty` | No projects at all |
| `board` | The real TL-SN-002 board |
| `checked` | That board with every check run |
| `stale` | Checked, then a part moved |
| `crowded` | 18 projects with long, accented and one-letter names, several boards, a pinned project |
| `busy` | An agent at work: proposals, threads, a question, focus |
| `gone` | The studio stops while the board is open |

`board`, `crowded` and `busy` also get the monkey and the outside crawlers.

## Outside tools

- qa-agent is installed in `.ui-sweep/venv` and Explorbot in `.ui-sweep/explorbot`. To install them again, run `WATCHINGEYE_OUT=$PWD/.ui-sweep node_modules/watchingeye/bin/setup-tools.sh qa-agent` (or `explorbot`) from this package.
- Explorbot is skipped until `EXPLORBOT_AI_PROVIDER` and its key are set.
- The Playwright test agents live in `.claude/agents/`, with the `playwright-test` MCP server in `.mcp.json`. `apps/ui/e2e/seed.spec.ts` puts the studio in a scenario for them (`UI_SWEEP_SEED_SCENARIO`).

## Updating watchingeye

The dependency is pinned to a commit. After a change there:
1. bump the hash in `package.json`;
2. run `pnpm install`;
3. run the self-test and route sweep.
