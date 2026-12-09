# Copperline: a local studio where a person and an AI agent design circuit boards together

Status: draft for the owner's approval, 2026-12-09. "Copperline" is a placeholder name.
Moved from the Talos repo into this repository on 2026-12-09.

## 1. Intent

Talos's hardware was designed by an AI agent (Claude Code) driving about 7,400 lines of Python in
`hardware/scripts/`: a netlist written as code, generated KiCad schematics, rule-based and annealing
placement, Freerouting plus an A* repair router, ERC/DRC and netlist checks, SPICE, magnetics, thermal,
power-budget and signal checks, JLCPCB stock checks and fab export, all re-checked in CI. The owner wants
that pipeline spun out into its own open project, with a UI in which the person and the agent work on a
board together.

What makes it different from current tools (owner's framing, my wording):

- Flux puts an assistant inside its own browser editor. Quilter and DeepPCB lay boards out automatically
  and show little of how. atopile, tscircuit and JITX describe hardware as code with little AI loop.
- Copperline joins the three: the agent writes the design as reviewable text; every change carries the
  evidence of checks and simulations run on that exact version; the person reviews changes like a pull
  request, and can grab any part, trace or via and edit it by hand while watching the agent work.
- The agent is not built in. It is whatever the person already uses (Claude Code, Cursor, others),
  connected over MCP. The studio is the shared workspace both of them see.

## 2. Who it is for, and success (my assumption; the owner has not stated it)

- First user: the owner, designing Talos boards with Claude Code. Later: other hardware makers who use an
  AI coding agent.
- Success at the first milestone: TL-SN-002 opens in the studio with its real evidence, the agent can make
  a change through the connector, the person sees it animate in, reviews it with its evidence, and
  accepts or rejects it; the resulting files are identical in kind to what `hardware/scripts` produces.
- Success later: the next Talos board is designed start to finish in the studio, and Talos's
  `hardware/scripts` are retired in favour of it.

## 3. Goals, non-goals, anti-goals

Goals
- Local app: runs on the person's computer. No accounts, servers or cloud compute (owner, 2026-12-09).
- One engine owns the design. The UI, the MCP connector, a command-line tool and CI all change it through
  the same operations, so every change lands on one history.
- Evidence first: a result is tied to the design version it ran on, goes stale when its inputs change,
  and stale or missing evidence shows as unknown, never as a pass (the Talos rule).
- The person is always able to take over, lock things, and review. The agent never orders anything.
- Elegant, calm, dark UI with motion that shows what changed.

Non-goals (for now)
- Hosting, accounts, collaboration between people, payments.
- A built-in AI model or chat; the agent lives in the person's own tool.
- Replacing KiCad's file format. KiCad files stay the source of truth for schematic and board.
- Autorouting research: we wrap Freerouting and our repair router; we do not write a new router.
- RF/antenna simulation, enclosure fit, multi-board systems. Possible later.

Anti-goals (failure even if it works)
- Showing a pass the evidence does not support, including stale evidence shown as current.
- The agent silently changing something the person locked, or applying changes the person did not allow.
- A UI that is busy, colourful or chat-centred; the board is the hero.
- Locking users in: projects must stay plain files in git that KiCad opens.
- The AI placing orders or spending money.

## 4. Constraints

- KiCad 10 (CI uses `kicad/kicad:10.0.8-full`). Editing boards programmatically needs KiCad's bundled
  Python (`pcbnew`); reading and writing the text format can be done without it.
- Freerouting 2.5.0 (Java). ngspice through KiCad's `libngspice`. magpylib/numpy/scipy in a venv. KiCad
  Thermal Sim. kisi (Node 20). See the Talos memory/tooling notes for local install paths.
- Talos is Apache-2.0; Copperline should be too. KiCad and Freerouting are GPL: we run them as separate
  programs and never link them into Copperline's code.
- Talos rules carried over: routing and placement search never run in CI (CI checks committed results);
  hardware facts stay provisional; never commit secrets.
- Mac first (the owner's machine); nothing that prevents Linux.

## 5. Approaches considered

Layout (owner picked A, with D as a companion)
- A. Studio: history left, board centre, inspector right, results strip below. Picked.
- B. Acrobat-style: actions left, document centre, review right. Rejected: the agent becomes buttons and
  you never see it work.
- C. One full workspace per phase. Kept only as panel presets inside A.
- D. Companion: a small window beside Claude Code or Cursor. Kept, as the second surface.

Stack (owner left this to me; I picked A for the long term)
- A. TypeScript app (UI, engine, live updates, MCP connector) on Node, with the Python tools kept as
  workers behind adapters. Picked: one language for everything the person sees and the agent talks to;
  fits Talos's existing pnpm/TypeScript setup; Python stays where KiCad requires it.
- B. TypeScript UI, Python engine. Rejected: splits the core across two languages; live events and the
  connector are less natural in Python.
- C. Desktop wrapper (Electron or Tauri) around A. Later, not at the start.

Hosting: local now (owner); hosted later is possible because the engine is a server already.

## 6. Decisions the owner made

- Visual language of layout A, second version: near-black ground (#08090A), hairline dividers, white as
  the only accent, red/green only for check results, no purple or orange; Inter and JetBrains Mono; calm
  motion. Reference: canvas https://claude.ai/artifact/1WHUUkxd4s1ZBwi8FFz4Xj (artboard A, and D).
- Layout A as the main screen, D as the companion window.
- Local only for now.
- Node/TypeScript app ("whatever is best long term": stack A).
- Simulations that get worse but still pass are flagged quietly (a small marker on the number and a note
  on the change), not as alerts.
- AI arrives through connectors (MCP) from Claude Code, Cursor and similar.

## 7. The design

### 7.1 Core objects

- Project: one git repository folder. Holds the KiCad project files plus a `copperline/` folder.
- Intent: requirements in words, each with how it is checked (which simulation or check, threshold,
  scenario). Stored as `copperline/intent.yaml`.
- Design: the KiCad schematic and board files, plus the declarative netlist they were generated from when
  the project uses generation (as Talos does today).
- Change: one edit by the agent or the person: a list of operations, its author, its state (proposed,
  applied, rejected), a summary, and the evidence delta. An applied change is one git commit.
- Run: a long job (placement search, routing attempt, simulation sweep). Produces results or candidates.
- Evidence: a check or simulation result, keyed by a hash of exactly the inputs it read. It records its
  assumptions and model sources, a verdict (pass, fail, needs bench, unknown), the numbers and plots.
- Locks and rules: parts, nets or regions the agent may only propose changes to; design rules such as
  keep-outs; and an auto-apply policy per kind of change.

### 7.2 Flow

Five phases, the spine of the top bar. Any phase can be revisited; anything downstream goes stale until
re-checked.
1. Intent: describe the board or import a KiCad project. The agent asks questions and writes requirements.
2. Circuit: the agent picks parts (live stock), writes the netlist; the schematic appears; early checks
   (power budget, rails) run.
3. Layout: outline, placement candidates to pick from, routing, hand edits; DRC live.
4. Verify: every requirement next to its evidence; each must pass or carry the person's signed waiver.
5. Build: fab files, BOM, order checklist. The person places the order.

### 7.3 Working together

- Modes: Watch (agent drives, view follows it), Steer (person comments or asks; agent continues),
  Take over (agent's writes become proposals; person edits), Review (go through proposals).
- Locks: the agent can read locked things and propose changes to them, never apply them.
- Auto-apply policy per kind of change (for example small trace edits apply; moving parts needs approval).
- Regressions that still pass get a quiet marker (owner decision).

### 7.4 Screens and parts

- Main (layout A): top bar (project, phase nav, agent status, Take over); left History (proposals waiting,
  timeline, Ask/⌘K); centre board (Layout, Schematic, 3D, Split; cross-probing: selecting in one view
  highlights in all; layers; follow agent); right Inspector (selection, its evidence, actions); bottom
  results strip that expands into a drawer (plots, DRC list, runs, logs).
- Overlays: command palette, diff (before/after on the board plus evidence delta), candidate compare.
- Other screens: projects home, parts and sourcing, rules and requirements, connectors and settings.
- Companion window (D): what the agent is doing now, permission asks, key numbers, Take over.
- Motion: changes animate in (parts glide, traces draw, proposals fade in dashed); nothing moves without
  a change behind it.

### 7.5 Simulations and checks

- Each check or simulation is an adapter: inputs (design version, scenario), outputs (numbers, plots,
  verdict against a requirement), assumptions and model sources, and declared dependencies (SPICE on the
  circuit and part models; thermal on placement and copper; DRC on the board).
- When a change lands, only adapters whose inputs changed go stale. Fast ones rerun at once; slow ones are
  queued as runs.
- Shown on the board as layers (thermal heat map, magnetic field, current density), in the Inspector for
  the selection, in the results strip with the previous version's curve shown faintly behind, and in
  Verify against requirements. "What if" scenarios and sweeps can be started by the person or the agent.
- Initial adapters, from Talos: KiCad ERC/DRC and netlist parity, ngspice, power budget, magpylib,
  thermal, kisi, placement/routing scores, JLCPCB stock.

### 7.6 Architecture

- Packages (pnpm workspace, TypeScript unless noted):
  - `engine`: owns the open project; validates and applies operations; one writer at a time (all edits go
    through a queue, so the agent and the person never race); history; evidence cache; staleness; run
    scheduling; event stream.
  - `kicad-format`: reads and writes KiCad's text (s-expression) files without KiCad, preserving
    formatting so diffs stay small.
  - `server`: local HTTP + WebSocket API over the engine, bound to 127.0.0.1 with a per-launch token.
  - `mcp`: the MCP server for Claude Code, Cursor and others, a thin layer over the same API.
  - `cli`: the same operations from the terminal and in CI.
  - `ui`: React, Vite, Motion; board drawn with WebGL; 3D with three.js; schematic as SVG.
  - `workers` (Python): the existing Talos scripts, reworked into tools with a JSON-in/JSON-out
    interface, run as separate processes (KiCad's Python where `pcbnew` is needed).
- Storage: the project folder is the database. Applied changes are git commits; proposals are kept as
  patches until accepted or rejected; the evidence cache lives under `copperline/` (ignored by git, with
  the evidence for the committed version optionally exported for CI).

### 7.7 Talos after the spinout

- Talos's `hardware/scripts` move into Copperline as its first workers; Talos keeps its boards and
  results, and uses Copperline to change them.
- Talos CI keeps checking committed results only, as today.

### 7.8a Multi-layer boards and 3D (owner request at approval, 2026-12-09)

- Any copper layer count KiCad supports (TL-SN-002 is 2 layers; future boards may be 4 or more), plus
  mask, silkscreen, paste, courtyard and edge layers.
- 2D layer stepping: in the Layout view, step through the stack one layer at a time (keys or a slim layer
  rail), with the current layer bright and the others dimmed behind it; vias and through-hole pads show
  where they cross. "All" shows the usual combined view.
- 3D exploded view: the stack pulls apart along Z with a smooth animation, so each copper layer, the
  substrate, mask and silkscreen float as separate sheets with vias as threads between them; pull it
  back together to see the finished board. Hovering a sheet names it; selecting a net lights it up on
  every sheet at once.
- 3D components: parts come from KiCad's own 3D models through `kicad-cli pcb export glb` (KiCad 10 has
  it); our layer sheets are built from the board's copper geometry in three.js, so they line up.
- Milestone 1 includes 2D layer stepping; the 3D view with exploded layers and components is the headline
  of milestone 2.

### 7.8 Calls made after the builder review (mine; the owner can overrule any)

1. Source of truth. Once a board exists, the KiCad files are the source. Edits from the studio (agent
   or person) change the `.kicad_pcb` / `.kicad_sch` directly through `kicad-format`. Generation from a
   declarative netlist (the Talos way) is one explicit operation, "Regenerate", which first captures the
   current placement and hand-routed tracks (as `layout_tweaks.py capture` does today) so nothing is
   lost, and lands as one reviewable change. Milestone 1 never regenerates.
2. Moving a connected part keeps its tracks attached to the old positions; the broken connections show
   as ratsnest lines and DRC goes red. A proposal may carry a reroute (a repair-router run) with it. Accept
   is allowed when checks fail: the evidence shows the failure, and Verify blocks Build until it is fixed
   or waived.
3. Talos scripts are copied into Copperline and generalised there (no hard-coded Talos paths; project
   folder passed in). Talos keeps its own copies and CI unchanged until Copperline reproduces TL-SN-002's
   results; then Talos switches and deletes its copies. Milestone 1 may assume a Talos-like project.
4. Files changed outside the studio (KiCad, a script, `git pull`, a branch switch) are detected by
   watching the project. They appear on the timeline as an outside change by "You"; evidence that read
   them goes stale; pending proposals made against the old version are marked out of date and must be
   remade. No file locking.
5. Git. Applied changes are commits on the branch that is checked out. The studio will not apply while
   the project's own design files have uncommitted edits it did not make (it shows them as an outside
   change to adopt first); other files are ignored. Commits by the agent name the person as author and the
   agent in a `Co-Authored-By` trailer. The studio never pushes; pushing stays with the person or their
   agent, under their own rules.
6. Milestone 1 evidence: KiCad ERC, DRC and netlist parity (`kicad-cli`), ngspice, power budget and
   JLCPCB stock: all headless today. Magnetics, thermal and kisi come in a later milestone. Old results
   are not imported; everything is re-run under the new adapters.
7. Visual reference: the chosen screens are checked in
   under `docs/design/reference/` (`Main.png`, `Companion.png`, their HTML and `shared.css`).

## 8. First milestone (proposed scope)

1. Open TL-SN-002: board and schematic views, layers, cross-probing.
2. Evidence from the existing checks, shown with staleness.
3. Engine with history; MCP connector exposing read, move-part, route-edit (as proposals) and run-checks.
4. Live updates: the agent's changes animate in; Take over; accept/reject with diff.
5. Inspector and results strip.
Later milestones: hand editing tools, runs and candidate compare, simulation overlays, 3D, Intent and
Circuit phases, companion window, desktop wrapper.

## 9. Left to the builder

Library choices within the stack (state management, WebGL helper, chart drawing), API naming, test
framework (follow Talos: Vitest for TypeScript, unittest for Python), exact folder names, how proposals
are stored as patches, and the internal shape of the event stream.

## 10. Open

- The repository's final name and owner on GitHub.
- Who the first outside users are, if any, before the first milestone.
