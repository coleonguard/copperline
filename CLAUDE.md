# Working on Copperline

A local studio where a person and an AI agent design circuit boards together. Read
`docs/superpowers/specs/2026-12-09-copperline-design.md` before changing architecture, and
`docs/superpowers/specs/2026-12-10-projects-and-boards-design.md` before touching projects, boards or storage.

## Commands
- `pnpm install`, `pnpm test`, `pnpm typecheck`, `pnpm build`
- `python3 -m unittest discover workers/tests`
- `pnpm -F ui e2e` (Playwright; needs `pnpm build` first)
- `pnpm ui:sweep`: the UI sweep, run by [watchingeye](https://github.com/Slightly-Autonomous/watchingeye) (`packages/ui-sweep/README.md`). It boots studios in seeded states and checks every screen. Copperline's part is `packages/ui-sweep/src/eye.ts`; fix engine problems in watchingeye, then bump its pinned commit. Output: `.ui-sweep/run/report.md`, plus contact sheets in `.ui-sweep/sheets/`. For a quick run: `cd packages/ui-sweep && npx playwright test -c playwright.config.ts --project selftest --project routes`.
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
- UI style: `apps/ui/style.yaml` is the one place it is written down (colours, type, spacing, radii,
  principles); the UI sweep checks every screen against it. Read it before writing CSS; to change the style,
  change it first. In short: ground #08090A, text #ECECEC, pass #7ACB98, fail #E5675F, Inter + JetBrains
  Mono, white the only accent, no purple or orange. See `docs/design/reference/`.
- Python workers stay 3.9-compatible and print one JSON object on stdout.
- `KICAD_CLI` overrides the default `~/Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli`.
- Never commit secrets. Placement/routing search never runs in CI.
- Projects: a project is a git repository; boards are discovered from its files, never stored. A board's engine
  touches only its own folder (less nested boards). The workspace directory goes through `WorkspaceStore`
  (owner-keyed, async); every driver passes `packages/workspace/test/contract.ts`. Never make the directory
  the source of design data: the files and git are.
- Before calling UI work done:
  - run the UI sweep and fix every high and medium finding, or say why it stands;
  - have a fresh agent review the contact sheets against `packages/ui-sweep/review.md` (`.ui-sweep/sheets/`);
  - when a sweep finds a real bug, add a unit or e2e test for it. When it reports a false alarm, fix the checker in watchingeye and add a self-test case there.
- The UI reaches the studio only through declared capabilities in `api.ts` (a test enforces it).
- **Docs:** if you change something a doc in `docs.yaml` describes, update that doc in the same change, and keep it no longer than its limit (delete what is gone; link instead of repeating). Never hand-edit a `<!-- generated:… -->` block. If no doc update is needed, say `docs: n/a` in the PR or commit. Rules: Slightly-Autonomous/.github `standards/DOCUMENTATION.md`.
