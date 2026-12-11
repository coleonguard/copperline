# UI sweep: agentic UI testing for Copperline

## Why

Copperline's UI was checked by tests its author wrote and screenshots its author looked at. That checks
what was expected and misses what wasn't: overlap, clipping, off-theme colour, odd states, things that
only look wrong. The owner wants the agent to catch those before they do.

## What it does

`pnpm ui:sweep` (in `packages/ui-sweep`) boots real studios in many seeded states, drives them, checks every
screen it reaches with rules nobody writes per feature, and leaves one report plus a contact sheet that a
fresh reviewer agent judges.

Layers, each borrowed from an open source project where one does the job:

| Layer | Source | Job |
|---|---|---|
| States | ours (agent API) | Seed scenarios: empty, real board, many projects, long names, failing and stale checks, proposals, threads, server gone |
| Observer | ours (Playwright) | Injected into every page of every run: when the DOM settles, record a new state, screenshot it and run the invariants |
| Invariants | ours + **axe-core** | Covered controls, clipped text, page overflow, off-palette colour (DOM and canvas pixels), pass shown without evidence, console and request errors, axe violations |
| Monkey | ours | Seeded random clicks and keys under the observer: crashes and dead ends |
| Flows | our e2e specs, **Playwright test agents** (planner/generator/healer), **Explorbot** | Purposeful journeys; every step of each is observed |
| Crawl suites | **qa-agent** | Keyboard, mouse, forms, accessibility and runtime-error suites per URL |
| Visual diff | ours (pixelmatch) | Compare each state to the local baseline; diff images |
| Review | Claude Code subagent | Fresh context, given the contact sheet, the UI rules and user goals, not the code |

Open-QA was evaluated and left out: its visual-regression agent never compares images (random numbers
without a key, constants with one) and its accessibility scan asks an LLM to read HTML instead of running
axe. Bug0 is source-available with a non-compete, not open source.

Explorbot is Elastic License 2.0: fine for testing our own app, so it is run as a separate dev tool and
never shipped inside Copperline or offered as part of a hosted service.

## Rules

- Findings are data: `{source, kind, severity, scenario, state, selector?, message, shot?}`, merged and
  deduplicated by `kind + scenario + selector`.
- LLM-backed tools (Explorbot, qa-agent instructions) run only when the owner has put a provider key in the
  environment; otherwise they are skipped with that reason in the report. No keys in the repo.
- Baselines, screenshots and reports live in `.ui-sweep/` (git-ignored): a local loop, like routing.
- Before calling UI work done: run the sweep, fix or rule on every finding, send the owner the sheet.
