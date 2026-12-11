# UI sweep

Agentic UI testing for Copperline. It boots real studios in seeded states, drives them, and checks every
screen it reaches against rules nobody writes per feature. It writes one merged report and a contact sheet
for a fresh reviewer agent. The design is in `docs/superpowers/specs/2026-12-10-ui-sweep-design.md`.

```bash
pnpm build                                   # the sweep runs the built studio
cd packages/ui-sweep
npx playwright test -c playwright.config.ts  # everything
npx playwright test -c playwright.config.ts --project routes --project selftest   # quick: pages + self test
```

Output goes to `.ui-sweep/` (git-ignored). Each run replaces the last one, so hand the sheets to the reviewer before running again:

- `run/report.md`: every problem, worst first;
- `run/findings.json`: the same as data;
- `run/shots/`: one screenshot per state;
- `sheets/sheet-N.png`: contact sheets, screens with problems first, boxes drawn on them;
- `baselines/`: the last accepted look of each state.

## Projects

| Project | What it does |
|---|---|
| `selftest` | A page with one planted bug per rule. Every rule must catch its bug, or a quiet sweep means nothing. |
| `routes` | Every scenario × every page it names × 1440 and 1024 px wide. Each page also gets a keyboard walk and a comparison with its baseline. |
| `monkey` | Seeded random clicks, typing and keys, on the `board`, `crowded` and `busy` scenarios. |
| `flows` | The `apps/ui/e2e` specs. They import `test` from `@copperline/ui-sweep/fixture`, so every page they drive is observed. |
| `crawl` | Two outside tools: qa-agent, and Explorbot once a key is set (see below). |

## What every screen is checked for

The observer (`src/observe.ts` + `src/inpage.ts`) runs whenever a page goes quiet in a state it has not seen.
It checks for:

- **Controls you can't reach:** a control under something else; a tip over an open menu.
- **Text problems:** cut off with no ellipsis; cut with an ellipsis and no hover tip; drawn over other text.
- **Layout:** controls outside the window; the page scrolling sideways.
- **Colour:** anything off the theme, in the DOM and in canvas pixels. Purple, orange and pink count as forbidden.
- **Pass marks the studio can't back:** each pass mark is checked against the studio's own API, read just before and just after the screenshot.
- **Errors:** broken images, console errors, page errors, failed requests, HTTP errors.
- **Accessibility:** axe-core at WCAG A/AA through 2.2, plus one top-level heading per page.

The keyboard walk (`src/drive.ts`) catches:
- Tab stops that are off screen;
- Tab stops with no visible focus mark. It compares each element with and without focus, with transitions turned off.

## Scenarios (`src/scenarios.ts`)

Every scenario is set up through the studio's own API:

| Scenario | State |
|---|---|
| `empty` | No projects at all |
| `board` | The real TL-SN-002 board |
| `checked` | That board with every check run |
| `stale` | Checked, then a part moved |
| `crowded` | 18 projects with long, accented and one-letter names, several boards, a pinned project |
| `busy` | An agent at work: proposals, threads, a question, focus |
| `gone` | The studio stops while the board is open |

## Outside tools

- **axe-core** runs in every state.
- **qa-agent** (MIT, Python) runs keyboard, mouse, form, accessibility and runtime-error suites per page. Install it into the sweep's own folder. Pinning Playwright to 1.65 reuses the browser already downloaded:

  ```bash
  uv venv --python 3.12 .ui-sweep/venv
  uv pip install --python .ui-sweep/venv/bin/python qa-agent==0.3.1 "playwright==1.65.*"
  ```

  Its findings that the other tools showed to be wrong are dropped in `sweeps/qa-agent.sweep.ts`: WebGL driver messages, and `meter` called an invalid role. Its 44 px target rule is WCAG AAA, so it reports as low.
- **Playwright test agents** (planner, generator, healer) live in `.claude/agents/`, with the `playwright-test` MCP server in `.mcp.json`. `apps/ui/e2e/seed.spec.ts` puts the studio in a scenario for them. Tests they write import the sweep fixture, so `flows` observes those too.
- **Explorbot** (Elastic License 2.0, a dev tool only) explores on its own. It needs Node 24 and an AI provider key in the environment. Without one, the `crawl` project skips it and says why.
- **Open-QA** was tried and left out: its visual-regression agent never compares images.

## Review

After a sweep, a fresh agent reviews the contact sheets against `review.md`. That file holds the UI rules and the person's goals; the reviewer is not given the code. The reviewer reports what the rules can't see: confusing states, wrong emphasis, things that look broken.
