# Milestone 1.5: talk on the board, open the results, ship to JLCPCB

Owner request (2026-12-08): comments on parts that the agent answers, with short action buttons,
Figma-style; an easy way to chat with the agent; results at the bottom that expand elegantly and that
the agent can use too; JLCPCB handoff (BOM, placement, gerbers, zip, live stock). Principle: keep it
minimal, no pile of tabs, build the functions into the main view. The owner asked for my calls and
said to overrule theirs where I disagree. These are those calls.

## 1. One conversation, pinned where it is about

- **A thread** is a list of messages. It is anchored to a part (`ref`), a point on the board
  (`x_mm, y_mm`), a check finding (`check` + finding index), or nothing (general chat).
- **On the board:** press `C` (or the comment button by the layer rail) and click. Clicking a part
  anchors to that part, otherwise to the point. A small round pin marks each open thread and follows
  its part when the part moves. Clicking a pin opens the thread as a card floating beside it, as in
  Figma. Resolved threads hide their pins.
- **General chat:** I'm not adding a separate chat panel. The left column becomes **Activity**: the
  history and the threads in one timeline, with a single composer at the bottom ("Message the
  agent"). A message typed there starts or continues the unanchored thread. One place to read, one
  place to type.
- **Agent replies carry actions:** at most three short buttons per message (labels of up to 24
  characters, for example "Move 2 mm left", "Keep as is"). An action is one of:
  - a **proposal**: the agent attaches ops, the server stores them as a normal proposal, and the
    button accepts it. Pressing one action rejects the other proposals in the same message, so a
    choice stays a choice. The proposal also shows in history, marked as coming from the thread.
  - a **reply**: pressing it posts the label as the person's answer, for questions like "Keep U6 on
    top?"
- **How the agent hears you:** MCP is pull-based, so the server offers `wait_for_activity`, a long
  poll of up to 50 s that returns new person messages, accepts and rejects. You tell your agent once,
  "work with me in Copperline", and it loops on that tool. The status in the top bar says when the
  agent is listening.
- **Storage:** `copperline/threads.json` in the project, written atomically. It is not committed on
  every message (that would bury the design history); the next design commit picks it up. Threads
  are not design files, so editing them never counts as an outside edit.

## 2. Results open in place

- Clicking a result cell grows the strip upward into a drawer covering about 45% of the centre (the
  board stays visible above it). The other cells shrink into a row of small tabs inside the drawer.
  `Esc`, the cell again, or dragging the edge down closes it.
- What each one shows:
  - **ERC/DRC:** the findings, grouped by type. Clicking one selects its part and centres the board
    on its location. Each finding has "Ask agent", which starts a thread anchored to that finding.
  - **SPICE:** the cases with their measured values against limits.
  - **Power:** the sleep-current budget, line by line.
  - **Stock:** becomes **Parts**, the BOM: one row per LCSC part with refs, value, footprint,
    stock, needed quantity and the library (basic or extended), plus the snapshot age and "Refresh
    stock", which queries JLCPCB live. **Export for JLCPCB** lives here.
- **The agent uses them too:** `set_focus` can name a check (and a finding), which opens the drawer
  there for the person; a thread can be anchored to a finding; `get_evidence` already returns the
  findings.

## 3. Handoff to JLCPCB

- **Export for JLCPCB** writes `copperline/out/<board>-<commit7>.zip` containing:
  - gerbers and drill files (from kicad-cli);
  - `bom.csv` (Comment, Designator, Footprint, LCSC Part #);
  - `cpl.csv` (Designator, Mid X, Mid Y, Layer, Rotation);
  - `not-assembled.csv`;
  - `manifest.json` with the commit, the time and every check verdict.
- It refuses while there are uncommitted outside edits. With any check not passing, the button reads
  "Export with N failing" and asks once.
- It never uploads or orders. Ordering stays a person's act on jlcpcb.com.
- Rotations are KiCad's. The manifest and the UI say to check JLCPCB's placement preview, as Talos
  does.
- **Refresh stock** uses the same public JLCPCB endpoint Talos uses, politely (0.8 s between parts),
  and rewrites `sourcing/jlc-stock.json`. That changes the stock check's inputs, so it re-runs.

## 4. Taking things away

- The phase labels (Intent, Circuit, Layout, Verify, Build) go from the top bar. They were labels
  with no function.
- The 3D placeholder tab and the Top/Bottom legend go. The layer rail already shows the colours.
- Layout / Schematic / Split stays as one quiet segmented control.

## Not now

- Mentions, multiple people, notifications outside the app.
- Markdown in messages: plain text only.
- Automatic CPL rotation fixes.
- Uploading to JLCPCB.
