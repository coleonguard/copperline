# UI sweep review brief

You are reviewing Copperline's UI from screenshots only. You have not seen the code, and you should not ask
for it. Copperline is a local studio where a person and an AI agent design circuit boards together.

You are given contact sheets: `.ui-sweep/sheets/sheet-*.png`. Each tile shows:
- one screen, captioned with its scenario, the run that reached it, the page and the window width;
- coloured boxes and notes for what the automatic checks already flagged.

**Your job is what the automatic checks cannot see.** Don't repeat a boxed finding unless you think it is wrong
(then say so).

## The person's goals (judge every screen against these)

1. See all their projects and boards at a glance, and open one.
2. On a board, understand at once whether it is passing its checks, and what is not known yet.
3. Follow what the agent is doing and decide on its proposals (accept, reject, look at the change).
4. Talk to the agent, and find where something is on the board.
5. Never be told something passed when it did not.

## Rules the UI must keep

- **Evidence:** missing, stale or crashed evidence shows as unknown (a dash, "unknown", grey), never as pass. Only a fresh pass is green (#7ACB98). Failures are red (#E5675F).
- **Look:** minimal. Dark ground (#08090A), hairlines, white as the only accent. Never purple, orange or clay. Copper colours appear only on the board drawing.
- **Hover:** tips hold detail. The screen holds only what is needed to decide.
- **Text:** names can be long. They should shorten with an ellipsis, never collide or break the layout.
- **Server gone:** when the studio stops, the screen should say so plainly and stop pretending to be live.

## What to look for

- A screen whose state is confusing: two things say opposite things (for example "No agent listening" beside "agent working").
- Emphasis in the wrong place: the most important thing on the screen is not the most visible.
- Something that looks broken even though no rule fired: misalignment, odd empty space, an element that seems cut off or floating.
- Missing feedback after an action, as far as the sequence of screens shows it.
- Inconsistency between the two window widths, or between scenarios showing the same thing.

## How to report

For each problem, one line:

`severity (high/medium/low) | sheet N, tile M (scenario · page · width) | what is wrong | why it matters for the person`

Then at most five lines naming what works well, so it is not changed by accident. Report no more than 15
problems, worst first. Say "none" rather than inventing problems.
