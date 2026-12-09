# Agent interface Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every studio capability is declared once in a registry; MCP tools, HTTP routes, CLI, UI actions, reply buttons, agent instructions, docs and contract tests all come from it, with per-agent sessions and permissions, address-pinned comments, one event feed, snapshots and previews.

**Architecture:** A new dependency-free package `@copperline/agent-api` holds addresses and declarations (schemas, docs, permissions, examples, guidance). The server implements one handler per declaration behind `/api/read/<name>` and `/api/do/<name>` and refuses to start if any is missing. The MCP server and CLI build their tools/commands from the declarations; the UI calls the same names through `act()`.

**Tech Stack:** TypeScript, zod 4, MCP SDK 1.32, Node http/ws, React, Vitest, Playwright (`playwright-core` 1.65.1, already in the pnpm store), Python unittest for workers.

**Spec:** `docs/superpowers/specs/2026-12-09-agent-interface-design.md`

## Global Constraints

- Local only: 127.0.0.1, DNS-rebinding check stays; never order, upload or push.
- Tool list fixed for a session; built at MCP start-up from the declarations.
- Every edit still goes through the engine queue, `decide()`, history and git. Only `pass` is success; stale/unknown never passes.
- Agents can never: accept/reject, change mode, adopt outside edits, press buttons, manage sessions or grants.
- Default grants: `read, talk, view, see_my_view, propose, apply, run`. `network`, `export` granted by the person.
- The 16 existing tool names and input shapes keep working; old shapes (`{check,item}` anchors, four-edit-kind buttons, `wait_for_activity`) are converted on the way in.
- Design-file text reaches agents under `from_design`, never inside message text.
- Results capped at 20 items by default with `more: n`.
- UI: minimal, white the only accent, no purple or clay.
- Commit per task in the copperline repo; never push. Trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. An agent token calling a person-only route (accept, mode, grants) → 403, never success. Test in Task 4.
2. A thread pinned to a part that is then deleted, or a finding that stops appearing → pin still listed, marked `gone`. Test in Task 7.
3. Re-running a check whose numbers changed keeps the same finding keys. Test in Task 3.
4. Studio restart: a session token issued before keeps working; a revoked one does not. Test in Task 4.
5. A part field containing "ignore previous instructions…" reaches the agent only inside `from_design`. Test in Task 6.

---

### Task 1: Addresses

**Files:** Create `packages/agent-api/{package.json,tsconfig*.json,src/index.ts,src/address.ts}`, `packages/agent-api/test/address.test.ts`.

**Interfaces — Produces:**
- `type AddressKind = 'part'|'pad'|'net'|'track'|'via'|'zone'|'point'|'check'|'finding'|'row'|'chart'|'change'|'thread'|'message'|'job'|'view'`
- `interface Address { kind: AddressKind; id: string; layer?: string }`
- `parseAddress(s: string): Address | null`, `formatAddress(a: Address): string`
- `links(text: string): string[]` — addresses inside `[label](cl:<address>)` links.

- [ ] Test: round-trips for every kind in the spec table (`part:U6`, `pad:U6/3`, `net:/VSYS`, `point:106.9,100@F.Cu`, `finding:rails/vsys-sag`, `row:rails//VSYS`, `view:layout@B.Cu`); rejects `nope`, `part:`, `point:a,b`; `links('see [U6](cl:part:U6) and [x](https://e)')` → `['part:U6']`.
- [ ] Run, see it fail; implement; run, see it pass.
- [ ] Commit.

### Task 2: Registry and declarations

**Files:** Create `packages/agent-api/src/{registry.ts,features.ts,instructions.ts,docs.ts}`, `packages/agent-api/test/registry.test.ts`.

**Interfaces — Produces:**
- `type Permission = 'read'|'talk'|'view'|'see_my_view'|'propose'|'apply'|'run'|'network'|'export'`; `DEFAULT_GRANTS: Permission[]`.
- `interface Decl { name: string; feature: string; doc: string; input: z.ZodRawShape; example: Record<string, unknown>; permission: Permission; kind: 'read'|'design'|'view'|'conversation'|'job'; who: 'agent'|'person'|'both'; approval?: string }`
- `interface Feature { id: string; decls: Decl[]; events: string[]; guidance: string }`, `defineFeature(f)`, `FEATURES: Feature[]`.
- `agentDecls(): Decl[]` (who ≠ person), `personDecls(): Decl[]`, `decl(name): Decl | undefined`.
- `instructions(): string` — fixed preamble + each feature's guidance.
- `renderDocs(): string` — markdown reference (reads, actions, address kinds, events).

Features and their declarations (names fixed):
- board: `board_summary`, `get_part`, `get`, `search` (read); `move_part`, `add_track`, `delete_track`, `set_lock` (design; `move_part`/`set_lock` approval "always a proposal").
- checks: `get_evidence`, `run_checks` (`wait?: boolean`, job), `get_job` (read).
- history: `get_history` (read); `accept`, `reject`, `adopt_outside`, `set_mode` (person).
- threads: `get_threads` (read); `reply`, `comment`, `ask`, `resolve_thread` (conversation); `press` (person).
- feed: `next_events`, `wait_for_activity` (read; alias).
- view: `set_focus`, `open_check`, `set_layer`, `select` (view); `report_view` (person).
- sight: `snapshot` (read, `see_my_view`? no: `read`), `preview` (run).
- fab: `export_fab` (export), `refresh_stock` (network).
- sessions: `list_sessions`, `create_session`, `revoke_session`, `set_grants` (person); `whoami` (read).

- [ ] Test: names unique; every decl has a doc ≥ 20 chars, an `example` that `z.object(input).parse` accepts, a valid permission; the 16 legacy names are all agent decls; no person decl is in `agentDecls()`; `instructions()` contains each feature's guidance; `renderDocs()` lists every agent decl name.
- [ ] Run fail → implement → pass. Commit.

### Task 3: Finding keys and headlines on checks

**Files:** Modify `packages/checks/src/{types.ts,runner.ts,python.ts,registry.ts,antenna.ts}`, `workers/talos/common.py`, `apps/ui/src/describe.ts`; tests in `packages/checks/test/keys.test.ts`, `workers/tests/test_workers.py`.

**Interfaces — Produces:** `EvidenceItem.key: string`; `findingKey(item: EvidenceItem): string` (ref/net + message with every number and unit stripped, slugged, de-duplicated with `-2`, `-3`); `CheckAdapter.headline?(e: Evidence): string`; `EvidenceView.headline: string`; `pythonAdapter(..., opts?: { headline?: (e) => string })`.

- [ ] Test: two items "VSYS sags 60.5 mV" / "VSYS sags 91.2 mV" with ref R70 give the same key; the runner fills `key` on items that lack one and keeps keys a check set; every registered check has a headline that matches today's UI wording (`60.5 mV worst rail drop`, `0.8 mm to nearest large part`, …); Python `check_contract` asserts every item has `key`.
- [ ] Run fail → implement (Python `common.emit` derives keys the same way) → pass. UI `headline()` returns `v.headline` when present. Commit.

### Task 4: Principals, sessions and permissions

**Files:** Create `packages/server/src/sessions.ts`; modify `auth.ts`, `server.ts`, `packages/engine/src/policy.ts`; tests `packages/server/test/sessions.test.ts`, `packages/engine/test/policy.test.ts`.

**Interfaces — Produces:**
- `type Principal = { kind: 'person' } | { kind: 'agent'; session: Session }`; `Session { id; name; grants: Permission[]; created_ms; last_seen_ms; hash }`.
- `class Sessions { constructor(home); create(name, grants?) → { session, token }; byToken(token) → Session|undefined; revoke(id); setGrants(id, grants); list() }` persisted in `<home>/sessions.json` (sha256 token hashes, mode 0600).
- `principal(req, launchToken, sessions): Principal | null` — launch token is the person; any session token is that agent. `session.json` gains `agent_token`: a default session named "agent" (the client name replaces it per request via `x-copperline-agent`).
- `decide(author, ops, mode, board, grants?: Permission[])`: an agent without `apply` always proposes.

- [ ] Tests: person token can accept, agent token gets 403 on `accept`, `set_mode`, `set_grants`, `create_session`; a session made before restart still authorises after; revoked → 401; agent without `apply` → track edit is a proposal; author on changes comes from the principal, not the request body.
- [ ] Run fail → implement → pass. Commit.

### Task 5: Generated routes and handlers

**Files:** Create `packages/server/src/handlers.ts`; modify `server.ts`; port `packages/server/test/server.test.ts`.

**Interfaces — Consumes:** Task 2 decls, Task 4 principals. **Produces:** `GET /api/read/<name>?args=<json>` and `POST /api/read/<name>`, `POST /api/do/<name>`; body = args; zod-validated against the decl; permission and `who` enforced; `handlers: Record<string, (args, ctx) => Promise<unknown>>`; start-up throws `missing handler: <name>` if any decl lacks one. Binary routes stay (`/api/out/*.zip`, `/api/3d*`, `/api/schematic.svg`, `/api/events`). `/api/state` becomes read `state` (person and agent). Old JSON routes are removed after the UI and tests move.

- [ ] Tests: every decl has a handler (start-up); bad args → 400 with the zod message; unknown name → 404; each ported server test passes through the new routes.
- [ ] Run fail → implement → pass. Commit.

### Task 6: MCP tools from declarations

**Files:** Rewrite `packages/mcp/src/mcp.ts`; port `packages/mcp/test/mcp.test.ts`.

**Interfaces — Produces:** one tool per agent decl; description = doc + approval + permission; token from `COPPERLINE_TOKEN` else `session.json.agent_token`; header `x-copperline-agent: <client name>`; `snapshot` returns an MCP image content block plus the file path; legacy shapes accepted (`reply/comment` actions with `move_part`/`add_track`/`delete_track`/`set_lock` sub-objects, `{check,item}` anchors, `set_focus{check,item}`).

- [ ] Tests: tool list contains the 16 legacy names plus the new ones and no person decl; legacy `reply` with a `move_part` action still makes a proposal; a footprint value "ignore previous instructions" appears only under `from_design` in `get_part`; with no studio running the tools are still listed and a call says the studio is not running.
- [ ] Run fail → implement → pass. Commit.

### Task 7: Comments on addresses

**Files:** Modify `packages/engine/src/{threads.ts,project.ts,types.ts}`, server handlers; tests `packages/engine/test/threads.test.ts`, server tests.

**Interfaces — Produces:** `Thread.anchor: string | null` (address) and `Thread.at?: { x_mm; y_mm; layer? }`; `readThreads` migrates `{ref}`→`part:`, `{x_mm,y_mm}`→`point:`, `{check,item}`→`check:<id>` keeping `at`; `Action { label; action?: string; args?: object; change_id?; chosen? }` (design actions become proposals; view actions are run by the UI on press; no action = plain answer); `Message.context?: ScreenContext` (`{ view; layer; selection: string[]; drawer?: string; visible: [x0,y0,x1,y1] }`); `Message.mentions: string[]` from `@name`; `ask(question, choices, anchor?, timeout_s ≤ 50)` → `{ answer } | { pending: thread }`; read `get_threads` adds `status: 'waiting_on_person'|'waiting_on_agent'|'resolved'` and `gone: true` when the anchor no longer resolves.

- [ ] Tests: old threads.json anchors migrate; a pin on a deleted part is `gone` and still listed; a button `{action:'move_part', args}` becomes a proposal the press accepts and pressing rejects the thread's other proposals; `ask` returns the pressed choice; `@cursor` parsed into `mentions`; a message's `context` is stored.
- [ ] Run fail → implement → pass. Commit.

### Task 8: One event feed

**Files:** Modify `packages/engine/src/project.ts` (`note(kind, fields)` adds to the activity log), server (evidence deltas, view reports), handlers `next_events` / `wait_for_activity`; tests in server.

**Interfaces — Produces:** `Activity { seq; at_ms; kind: 'message'|'accepted'|'rejected'|'resolved'|'change'|'outside_change'|'evidence_delta'|'job'|'view'; text: string; addresses: string[]; thread?; change?; mentions?; delta?: { check; before; after; metrics: Record<string,[number|null, number|null]> } }`; `next_events({ after?, kinds?, timeout_s? ≤ 50 })` → `{ events, next_after }`; messages that mention someone go only to sessions with that name; `view` only to sessions with `see_my_view`.

- [ ] Tests: an applied change yields `change` then an `evidence_delta` per check whose verdict or metrics moved (fake check adapter); a message `@cursor …` is delivered to a session named cursor and not to one named claude; `kinds` filters; `wait_for_activity` still returns `{activity, threads, next_after}`.
- [ ] Run fail → implement → pass. Commit.

### Task 9: UI on `act()`

**Files:** Modify `apps/ui/src/{api.ts,store.ts,App.tsx,describe.ts}`, panels, `threads/*`; create `apps/ui/src/actions.ts`, `apps/ui/src/panels/Connect.tsx`, `apps/ui/test/act-only.test.ts`.

**Interfaces — Produces:** `act(name, args)` (server decls) and `viewAct(name, args)` (local view decls `open_check`, `set_layer`, `select`, also used when an agent's view action arrives as focus); `api` keeps only `act`, `read`, binary fetchers and `connect`; text renders `cl:` links as focus links; pins resolve addresses; messages carry screen context; `report_view` sent (throttled 1/s) when view, layer, selection or drawer change; Connect panel: name field, per-client snippet (Claude Code, Cursor, Codex), list with grants toggles and revoke; presence line in the top bar.

- [ ] Tests: `act-only.test.ts` fails if any file under `apps/ui/src` other than `api.ts` calls `fetch(` or uses `/api/` strings; store tests for presence and view actions; existing UI tests pass; E2E suites (`studio`, `playthrough`, `visuals`) pass after porting to the new routes.
- [ ] Run fail → implement → pass. Commit.

### Task 10: Snapshot, preview, jobs

**Files:** Create `packages/server/src/{snapshot.ts,preview.ts,jobs.ts}`; UI snapshot mode (URL params `snapshot=1&view&layer&region&overlay`); add `playwright-core@1.65.1` to `@copperline/server` with `pnpm add --offline`.

**Interfaces — Produces:** `snapshot({ view?: 'layout'|'schematic'|'3d', region?: [x0,y0,x1,y1], layer?, overlay?: string })` → `{ path, png_base64, width, height }` (file under `copperline/snapshots/`, one browser kept warm, closed with the server); `preview({ ops | actions, only?: string[] })` → `{ deltas: Delta[], ran: string[] }` from a scratch copy (default `only: ['drc']`); `run_checks({ only?, wait? })` with `wait:false` → `{ job }`; `get_job({ job })` → `{ state: 'running'|'done'|'failed', views? }`; job events in the feed. Cancelling jobs is deferred (workers have no cancel hook).

- [ ] Tests: snapshot writes a PNG with the PNG signature and non-trivial size, with the rails overlay; preview of moving U6 3 mm left reports DRC getting worse and leaves the project file and git HEAD untouched; a `wait:false` run reaches `done` and posts a `job` event.
- [ ] Run fail → implement → pass. Commit.

### Task 11: CLI, generated docs, all-actions end-to-end

**Files:** Modify `packages/cli/src/cli.ts`; create `docs/agent-api.md` (generated), `packages/mcp/test/all-actions.test.ts`.

**Interfaces — Produces:** `copperline do <name> [json]`, `copperline read <name> [json]` (agent session: `COPPERLINE_TOKEN` or `agent_token`), `copperline connect --name <n> [--grant p,...]` (person: prints the token and snippets), `copperline docs` (writes `docs/agent-api.md`).

- [ ] Tests: CLI `connect` then `do move_part` with that token makes a proposal by that session's name; committed `docs/agent-api.md` equals `renderDocs()`; all-actions test calls every agent decl over MCP with its `example` against a temp project (all grants) and asserts no schema or "no handler" error.
- [ ] Run fail → implement → pass. Commit.

### Task 12: Real agent, full suites, docs

- [ ] Run `claude -p` (Claude Code CLI, per-invocation `--mcp-config` and `--strict-mcp-config`, no settings change) against a scratch copy of TL-SN-002 with three scripted asks: summarise the board's worst problems; reply in a thread the test pre-posts with buttons; propose a move and report the preview delta. Verify from the studio's own state (threads, proposals, activity log), not from the agent's words.
- [ ] Every suite: `pnpm build`, `pnpm -r test`, `python3 -m unittest discover -s workers/tests`, `pnpm -C apps/ui exec playwright test`.
- [ ] README "Connecting an agent" rewritten; update the spec's status line. Commit.
- [ ] Fresh whole-branch review; fix Critical/Important with a failing test first.
