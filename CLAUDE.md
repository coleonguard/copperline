# Working on Copperline

A local studio where a person and an AI agent design circuit boards together. Read
`docs/superpowers/specs/2026-12-09-copperline-design.md` before changing architecture, and
`docs/superpowers/specs/2026-12-10-projects-and-boards-design.md` before touching projects, boards or storage.

## Commands
- `pnpm install`, `pnpm test`, `pnpm typecheck`, `pnpm build`
- `python3 -m unittest discover workers/tests`
- `pnpm -F ui e2e` (Playwright; needs `pnpm build` first)
- `node packages/cli/dist/cli.js serve [<project dir>]` runs the studio locally (no folder: the dashboard).
  `COPPERLINE_HOME` and `COPPERLINE_PROJECTS` move its home and new-project folder (use them for trials).

## Rules
- Local only: the server binds 127.0.0.1 and every request needs the per-launch token.
- Missing, stale or crashed evidence shows as `unknown`, never `pass`.
- The agent never applies a change to a locked part; it becomes a proposal.
- An applied change is one git commit on the checked-out branch. Never push. Agent commits carry
  `Co-Authored-By: <agent> (via Copperline) <noreply@copperline.invalid>`.
- Refuse to apply while the project's design files have edits the engine did not make.
- KiCad and Freerouting are GPL: run them as separate programs, never link them.
- Units in names (`_mm`, `_deg`, `_ms`). KiCad coordinates are mm.
- UI theme: ground #08090A, hairlines #16181B/#1B1D20, text #ECECEC, secondary #9A9EA5, labels #7D828A,
  pass #7ACB98, fail #E5675F, top copper #C8B49C, bottom copper #56606C. Inter + JetBrains Mono.
  No purple or orange. See `docs/design/reference/`.
- Python workers stay 3.9-compatible and print one JSON object on stdout.
- `KICAD_CLI` overrides the default `~/Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli`.
- Never commit secrets. Placement/routing search never runs in CI.
- Projects: a project is a git repository; boards are discovered from its files, never stored. A board's engine
  touches only its own folder (less nested boards). The workspace directory goes through `WorkspaceStore`
  (owner-keyed, async); every driver passes `packages/workspace/test/contract.ts`. Never make the directory
  the source of design data: the files and git are.
- The UI reaches the studio only through declared capabilities in `api.ts` (a test enforces it).
