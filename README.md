# Copperline

A local studio where a person and an AI agent design circuit boards together.

The agent (Claude Code, Cursor or anything else that speaks MCP) reads the board, proposes moves and
edits tracks. You watch the board change live, review each change with its check results, accept or
reject it, and take over whenever you like. Every applied change is one git commit in your project,
so history is ordinary git.

![Main view](docs/design/milestone-1/main.png)

## What milestone 1 does

- Opens a KiCad 10 project (`.kicad_pcb` + `.kicad_sch`) that lives in a git repository.
- Draws the board with PixiJS: copper per layer, pads, vias, zones, part outlines and reference labels (silkscreen is not drawn yet). `[` and `]`
  step through copper layers, `0` shows all. Changes animate in: parts glide, new tracks draw in.
- Shows the schematic (exported by `kicad-cli`, recoloured to the theme) on its own or split with the
  layout. Clicking a part in either view selects it in both.
- Runs checks and keeps their evidence: KiCad ERC and DRC, SPICE benches, a sleep-power model and a
  JLCPCB stock check. Evidence is keyed by a hash of its inputs, so a changed board shows every
  affected result as **unknown** until it re-runs. Unknown is never shown as pass.
- Review rules:
  - Your own edits apply at once.
  - The agent's part moves and lock changes are always **proposals** you accept or reject, with a
    dashed ghost on the board and the check table in the diff panel.
  - The agent's track edits apply directly in Watch mode, unless you took over or they touch a part
    you locked.
  - Edits made to the files outside the studio (in KiCad, say) pause the studio until you adopt them.
- An MCP server with these tools: `board_summary`, `get_part`, `get_evidence`, `get_history`,
  `move_part`, `delete_track`, `add_track`, `run_checks`, `set_focus`.

## Run it

Needs Node 20, pnpm 10, Python 3.9+ and KiCad 10 (`KICAD_CLI` overrides the kicad-cli path).

```bash
pnpm install
```

```bash
pnpm build
```

```bash
node packages/cli/dist/cli.js serve path/to/your/kicad-project --open
```

The server listens on 127.0.0.1 only and prints a link with a per-launch token. It writes the URL and
token to `~/.copperline/session.json` (mode 0600), which is how the MCP server finds it.

To connect an agent, add the MCP server to it, for example in Claude Code:

```bash
claude mcp add copperline -- node /absolute/path/to/copperline/packages/cli/dist/cli.js mcp
```

Run every check once, without the UI (exit code 0 only if everything passes):

```bash
node packages/cli/dist/cli.js check path/to/your/kicad-project
```

## Tests

```bash
pnpm test && pnpm typecheck && python3 -m unittest discover workers/tests && pnpm -F ui e2e
```

The end-to-end test serves a temporary copy of `fixtures/TL-SN-002` (a real two-layer board from
Talos), has an agent propose moving U6, accepts it in the UI, and checks the git commit and the DRC
result that follows.

## What is simulated or not yet real

- SPICE, power and stock results come from the models vendored from Talos in `workers/talos/`. They
  are simulations with stated assumptions, not bench measurements; a check that needs the bench says
  `needs bench`.
- The stock check reads a saved JLCPCB stock snapshot (`sourcing/jlc-stock.json`); it does not query
  JLCPCB live.
- No autorouter, placement search or ratsnest yet. No 3D view (the tab is a placeholder for
  milestone 2). Phases other than Layout are labels only.
- macOS is the only platform tried so far.

## Licence

Apache-2.0. KiCad is GPL and runs as a separate program; Copperline never links it.
