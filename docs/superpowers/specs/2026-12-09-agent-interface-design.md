# The agent interface: one definition per feature, shared by the UI and every agent

Status: approved 2026-12-09 and built (agent-api, server handlers, MCP, UI, CLI); see the plan for what was deferred. Builds on `2026-12-09-copperline-design.md` (7.3
Working together, 7.6 Architecture) and `2026-12-08-collaborate-and-ship-design.md` (threads, buttons).

## 1. Intent

Copperline's agent is not built in: it is Claude Code, Cursor, Codex or a script, connected over MCP. The
studio is the room the person and the agent share. For that to work the agent needs to see what the person
sees, hear what the person does, do what the person can do (within limits the person sets), and talk to the
person where the work is: pinned to a part, a finding, a proposal.

The owner will keep changing the interface: new checks, overlays, views, editing tools. **Every change must
reach agents without anyone remembering to wire it up.** Today it does for checks only (adding Rails and
Antenna gave agents both through `get_evidence` with no connector change); everything else is written twice
and drifts.

## 2. Goals, non-goals, anti-goals

Goals
- One definition per feature. The UI, the MCP tools, the HTTP API, the CLI, the agent's instructions, the
  docs and the contract tests are all derived from it.
- The UI acts only through named actions that agents can also call, so a new button is a new agent
  capability and an agent's use of it is visible to the person.
- Every object has one stable address, used for comment pins, focus, selection, links and deep links.
- The agent gets context three ways: it reads (summary first, detail on request, images), it is told
  (one event feed), and each message from the person carries what the person had on screen.
- Comments pin to any address and survive moves and re-runs; buttons can carry any registered action.
- Each connected agent is its own session with a name, its own token and permissions the person grants.

Non-goals (for this design)
- Several agents editing at once with claims, tasks and candidate worktrees. The addresses, sessions and
  events here are what that will need; the coordination itself is a later design.
- MCP over HTTP served by the studio. Stdio stays; the registry makes adding it later a transport change.
- Hosted or remote agents. The studio stays on 127.0.0.1 with per-launch tokens.

Anti-goals (would make this a failure even if it works)
- A feature that ships in the UI without an agent path, or the reverse.
- An agent that can do something the person cannot see, or that can approve its own proposals.
- Tool output so large it floods the agent's context (whole boards, whole tables by default).
- Text from the design files (part fields, descriptions, comments in KiCad) reaching the agent as if it
  were the person's instructions.
- Showing missing or stale evidence as a pass, to the person or to the agent.

## 3. Constraints

- The tool list is fixed for a session (owner, 2026-12-09): it is built from the registry when the MCP
  server starts and never changes while it runs. No runtime discovery is needed.
- Every edit still goes through the engine queue, policy (`decide()`), history and git, as today.
- Locks, Take over and "only `pass` is success" (Copperline design 7.3, 7.8) hold for every new action.
- The studio never orders, uploads or pushes. Those are not actions at all.
- Client differences: plain tools with JSON results work in every MCP client. Images in tool results work
  in Claude Code; other clients must be checked before relying on them (fall back to a file path).

## 4. Approaches considered

A. **Keep hand-written tools, add a checklist.** Every feature author updates `mcp.ts`, routes, CLI and
   docs. Cheapest now; drifts the first time someone forgets, which is the problem the owner raised.

B. **A few generic tools (`get`, `query`, `do(action, args)`) over a runtime catalogue.** Nothing to
   regenerate; new features need no tool change. But agents pick tools much better when each has a name,
   a description and a schema, and with a fixed per-session tool list there is no runtime catalogue to
   discover anyway.

C. **A feature registry that generates named tools at start-up (chosen).** Each feature declares its
   objects, reads, actions, events, text forms and guidance once. At start-up the MCP server builds one
   named tool per action and read; the HTTP router, CLI, UI dispatcher, instructions and tests come from
   the same list. Agents get specific, well-described tools; nothing can drift because nothing is written
   twice. Costs a one-time refactor of the existing routes and tools.

## 5. The design

### 5.1 Addresses

Every object the person or the agent can point at has a string address: `kind:id`, plus an optional
`@layer` or `/sub` part.

| Kind | Example | Notes |
|---|---|---|
| part | `part:U6` | by reference designator |
| pad | `pad:U6/3` | |
| net | `net:/VSYS` | |
| track, via, zone | `track:5f1c…` | KiCad uuid |
| point | `point:106.9,100@F.Cu` | board mm, layer optional |
| check | `check:rails` | |
| finding | `finding:rails/vsys-sag` | **stable key from the check**, not list position |
| row | `row:rails//VSYS` | table row by its first column |
| chart point | `chart:magnet/0/closes` | chart, panel, mark label |
| change | `change:c7` | a proposal or applied change |
| thread, message | `thread:t12`, `message:t12/m3` | |
| job | `job:j3` | a running check or simulation |
| view | `view:3d`, `view:layout@B.Cu` | what the person is looking at |

- One module (`packages/engine/src/address.ts`) parses, formats and resolves addresses against the current
  board and evidence. Resolving returns the object or `gone` (a part deleted, a finding no longer reported).
- Links in any text, the person's or the agent's, use `[label](cl:part:U6)`. The UI renders them as links
  that focus the object; agents get them as plain text they can pass back.
- Findings get stable keys. Every check, the Python ones included, gives each item a `key` built from what
  the finding is about, never from measured numbers (`vsys-sag`, `H1-near-antenna`). A test fails for any
  check that emits an item without one. (My call: a hash of the message would change whenever a value
  moved, and pins would not survive re-runs.)

### 5.2 The feature registry

The registry has two halves (my call):
- **Declarations** in a new package `@copperline/agent-api`: addresses, schemas, descriptions, permissions,
  text forms and guidance. It depends on nothing but zod, so the MCP server, the UI and the CLI import it
  without pulling in the engine.
- **Handlers** (`run`, `resolve`) in the server, which imports the declarations and fails to start if any
  declared read or action has no handler.

The MCP server builds its tools from the declarations, so it has its tools even when the studio is not
running yet (each call then says the studio is not running). Checks are not separate tools: they are
reached through `get_evidence` and `run_checks` with a check id, so a project with extra checks still
matches the tool list.

A feature is a plain object registered at start-up. Sketch (names final at build time):

```ts
defineFeature({
  id: 'threads',
  objects: { thread: { resolve, text: { short, full } } },
  reads: { get_threads: { input, run, text } },
  actions: {
    reply: { input, permission: 'talk', kind: 'conversation', run, describe },
    resolve_thread: { input, permission: 'talk', kind: 'conversation', run, describe },
  },
  events: ['thread'],
  guidance: 'Answer in the thread the person wrote in. Offer at most three buttons…',
});
```

Each part:
- **objects**: kinds of address this feature owns, how to resolve them, and their text forms: `short`
  (one line, used in lists and events) and `full` (used by `get`). Optionally `image` (see 5.4).
- **reads**: named queries with an input schema, a result, and a text form that keeps results small
  (top N, `more: n` counts, addresses instead of nested objects).
- **actions**: named operations with an input schema, a `kind` and a `permission`:
  - `kind: 'design'` changes the project. It becomes engine ops and goes through queue, policy, history.
  - `kind: 'view'` changes what the person sees (open a check, focus, set layer, select). Never changes
    files. An agent's view action is shown as the agent's focus; it only moves the person's view if the
    person turned on "follow the agent".
  - `kind: 'conversation'` posts or resolves threads.
  - `kind: 'job'` starts, cancels or reads a long-running run.
  - `describe(args)` gives the plain sentence for history and activity ("Move U6 by −3 mm").
- **events**: what it adds to the event feed, each with a `short` text form.
- **guidance**: a paragraph the agent's instructions include.

Checks join the registry through one generic `checks` feature: each `CheckAdapter` gains optional
`headline(evidence)`, `findingKey(item)` and `guidance`. The UI's hard-coded `headline()` cases in
`apps/ui/src/describe.ts` move onto the checks themselves, so the results strip and the agent read the same
words.

### 5.3 What is generated from the registry

At build time (TypeScript types) and at start-up (runtime lists):
- **MCP tools**: one per read and per action, named as declared, with the schema and a description built
  from the action's doc line plus its permission and approval behaviour ("Always a proposal the person
  accepts").
- **HTTP routes**: `GET /api/read/<name>`, `POST /api/do/<name>`. The UI and the MCP server both use them;
  `mcp.ts` stops hand-copying routes.
- **CLI**: `copperline do <action> --json '{…}'` and `copperline read <name>`.
- **UI dispatcher**: `act(name, args)` is the only way UI code changes anything. Buttons name their action.
- **Agent instructions**: the fixed preamble plus each feature's guidance, in registry order.
- **Reply buttons**: an action button holds `{action, args}` for any `design` or `view` action, replacing
  today's four hard-coded edit kinds.
- **Docs**: a generated reference page listing every read, action, address kind and event.
- **Contract tests**: one generated test per action (schema round-trip, permission refusal, `describe`
  output) and one end-to-end test that calls every action through a real MCP client.

Guard rails that keep it from drifting:
- A lint rule fails the build when UI code calls the API or mutates the store for an effect outside
  `act()` / registered view state.
- A test fails when an action lacks `describe`, a read lacks a text form, or a check lacks `findingKey`
  and its items have no `ref`.

### 5.4 Getting information to the agent

Read (pull)
- `get(address, depth)` resolves any address: `depth: 'short' | 'full'`.
- `search(text)` over parts, nets, findings, threads and changes, returning addresses with short forms.
- Each feature's named reads (`board_summary`, `get_evidence`, `get_history`, …) stay, generated.
- `snapshot({view, region, layer, overlay})` returns a PNG drawn by the same scene code as the UI,
  rendered headless by the studio. New overlays appear in snapshots with no extra work. Where a client
  cannot show images, the result also carries the file path under `copperline/snapshots/`.

Told (push)
- One event feed for the UI and agents: `next_events({after, kinds?, timeout_s})` replaces
  `wait_for_activity`, long-polling as today. Event kinds:
  - `message`, `accepted`, `rejected`, `resolved` (as today);
  - `outside_change` (files edited outside the studio);
  - `evidence_delta`: per check, verdict before and after and the metrics that moved
    ("rails pass→fail, worst_drop_mv 60.5→91.2");
  - `job` progress and completion;
  - `view` (what the person is looking at), only if the person allows it (5.6).
- Every event has `short` text and the addresses involved, so the agent can `get` what it needs.

"This" (context with each message)
- When the person sends a message or presses a button, the studio attaches their screen context: view,
  layer, selection, open check and finding, the visible board rectangle, and the thread's pin. The agent
  reads "why is this hot?" with the answer to "this" already there. A snapshot of the visible area is
  attached on request (`next_events({with_snapshot: true})`), not always, to keep context small.

Edits report their effect
- Every `design` action returns the change (`proposed` / `applied` / `refused` with the reason) and, once
  checks re-run, an `evidence_delta` event for it. `preview(actions)` runs the same ops on a scratch copy
  and returns the predicted delta without touching the project.

Size
- Results are capped (default 20 items, with `more`), use addresses for anything nested, and never include
  whole boards or tables unless asked with `depth: 'full'` and a filter.

### 5.5 Comments

- A thread is pinned to an address, or to nothing for the general conversation. It also stores where the
  pin was (board point and layer) when it was made, so a pin on a deleted part or a finding that stopped
  appearing stays visible, marked "gone", instead of vanishing.
- A pin shows wherever its address appears: a part pin shows in layout, schematic and 3D; a finding pin
  shows on the board at the finding's location and in the drawer next to the finding; a change pin is the
  review discussion of that proposal.
- A message has text (with `cl:` links), up to three buttons, and attachments: a snapshot, a preview
  result, or a change.
- A button is `{label, action, args}` for any `design` or `view` action. A design button becomes a
  proposal the press accepts (as today); pressing one rejects the thread's other proposals.
- `ask(question, choices, anchor?)` posts a thread whose buttons are plain answers and returns when the
  person picks one or replies (with a timeout), for decisions the agent must not guess.
- Routing: `@name` sends a thread to that agent session. Threads with no mention go to every listening
  session; the first to reply takes it.
- Status, derived not stored: waiting on the person, waiting on an agent, resolved.
- Text from design files is wrapped as data when sent to agents: part values, descriptions and KiCad text
  appear in a `"from_design": {...}` field, never in message text, and the instructions say so.

### 5.6 Sessions and permissions

- **Connect agent** in the top bar opens a short panel with a ready-to-paste line per client (Claude Code
  `claude mcp add`, Cursor `.cursor/mcp.json`, Codex config), each with a fresh session token. The MCP
  server reads its token from the environment instead of the shared `session.json`.
- Sessions last across restarts (my call; pasted configs must not break). The studio keeps them in
  `~/.copperline/sessions.json` as token hashes with name, permissions and last-seen; revoking deletes
  the entry. The studio's URL keeps coming from `~/.copperline/session.json`, which the MCP server reads
  on each call as today; only the token moves to the client's config (`COPPERLINE_TOKEN`). Until sessions
  exist (step 7), calls keep using the launch token and the client's name, as today.
- A session has a name (chosen in the panel; the MCP client name is the default), permissions, and a
  last-seen time. The person can rename, change permissions or revoke it in the same panel.
- Permissions:
  - `read` (always);
  - `talk`: threads and `ask`;
  - `view`: view actions and focus;
  - `see_my_view`: receive the person's `view` events and screen context;
  - `propose`: design actions as proposals;
  - `apply`: design actions that `decide()` would let apply (today's Watch behaviour);
  - `run`: checks and simulations, with a per-session time budget;
  - `network`: stock refresh, model download;
  - `export`.
- New sessions get `read, talk, view, see_my_view, propose, apply, run`, which keeps today's Watch
  behaviour (the agent's track edits apply; part moves and locks are proposals). `network` and `export`
  are granted by the person, who can also take `apply` away. `decide()` gains the session's permissions as an input.
- Never actions: accept or reject a proposal, change permissions, order, upload, push. They exist only in
  the person's UI and are not in the registry's agent-facing list.
- Presence: the top bar lists connected sessions and what each last focused on, in plain text.
- Every call is recorded in Activity under its session name, so the person can see who did what.
- The CLI's `do` and `read` act as a session like any agent (`copperline connect --name ci` mints one),
  never as the person (my call: otherwise any script would skip proposals).

### 5.7 Every part of the interface, mapped

| Area | Addresses | Reads | Actions | Events |
|---|---|---|---|---|
| Layout, schematic, 3D | part, pad, net, track, via, zone, point, view | `board_summary`, `get`, `search`, `snapshot` | move_part, add_track, delete_track (design); focus, set_view, set_layer (view) | change, outside_change |
| Inspector, selection | any | `get` | select (view) | view |
| Results strip, drawer | check, finding, row, chart | `get_evidence` | run_checks (job); open_check (view) | evidence_delta, job |
| History, proposals, diff | change | `get_history` | (accept/reject: person only) | change |
| Mode, locks | part | in `board_summary` | set_lock (design, always a proposal); take over: person only | mode |
| Threads, activity | thread, message | `get_threads` | reply, comment, ask, resolve_thread | message, resolved |
| Jobs | job | `get_job` | cancel_job | job |
| Export, stock, models | — | — | export_fab, refresh_stock, fetch_models | job |

Changing other files (`checks.json`, waivers) as design actions needs the engine to commit files other
than the board. That is a later step, not part of this work (my call); until then agents propose settings
changes in a thread.

New areas (an editing tool, a new overlay, a new view) are added by registering a feature; this table is
the generated docs page, not a hand-kept list.

### 5.8 Moving today's code onto the registry

1. `address.ts` and stable finding keys (checks gain `key`; threads migrate `{check, item}` anchors to
   `finding:` addresses on read).
2. Registry, generated routes and MCP tools; port the existing 16 tools one by one with their current
   names and input shapes, so connected agents see no break. Old shapes that later steps replace
   (`{check, item}` anchors, the four edit kinds on buttons, `wait_for_activity`) are still accepted,
   converted on the way in, until the next release; anchors that no longer match a finding show as gone.
3. UI `act()` dispatcher; move UI calls onto it; the lint rule.
4. Checks feature with `headline`, `findingKey`, `guidance`; delete the UI's per-check `headline()` cases.
5. Generic reply buttons; `ask`; pins that survive.
6. Event feed with `evidence_delta`, screen context and `next_events` (keep `wait_for_activity` as an
   alias for one release).
7. Sessions, tokens, permissions, Connect panel, presence.
8. `snapshot` and `preview`.
9. Generated docs and the all-actions MCP end-to-end test.

Each step ships with its tests and leaves the studio working.

## 6. Left to the builder

The registry's exact TypeScript shape, file layout, how schemas are written (zod as today), how snapshots
are rendered headless (the UI's Pixi scene in a headless browser, or a server-side canvas), the lint rule's
mechanism, and the event feed's storage.

## 7. Open

- Residual risk (review, 2026-12-09): permissions bind agents that act through the studio. An agent with a
  shell of its own runs as the person's OS user and can read the launch token in `~/.copperline/session.json`
  or edit files directly; that is outside what a local studio can enforce. Documented in the README.
- "Follow the agent" is on by default (a toggle in the top bar, remembered per browser).

- Whether "follow the agent" (the person's view moving with the agent's focus) should be on by default in
  Watch mode.
- Whether `see_my_view` should be on by default (it is in this draft: the agent works much better with it,
  and the studio is local).
