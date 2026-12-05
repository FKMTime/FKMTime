# SPEC-019: Result detail page

- **Status:** Implemented
- **Created:** 2026-12-04
- **Related:** [mockup](mockups/result-detail-page/index.html), SPEC-002 (extras for all attempts), SPEC-005 (later rounds after a DNF ruling), SPEC-006 (WCA integrated live results), SPEC-013 (delegate access for one group)

## Problem

The result page (`/results/:id`) is where delegates and scoretakers fix a
competitor's attempts, and it takes too many steps on a phone:

- The attempts sit in a 12-column table split over four tabs (Submitted,
  Standard, Extra attempts, Reorder & extras). On a phone the actions are at
  the far right of a sideways-scrolling row, behind a ⋮ menu.
- A quick +2 or DNF exists only for the last attempt, in the "Last attempt"
  card.
- Six cards (summary, limits and warnings, last attempt, WCA live results,
  replaced attempts, DNF ruling) stack above the tabs, so the attempts are far
  down the page.
- It's hard to see which time counts after extras: the replaced attempts and
  their redos are in different tabs, and the choice between originals and
  extras is a switch in a separate card.

## Goals

- One list of every attempt, in order, with each extra nested under the
  attempt it redoes, so it's clear at a glance which time counts and why.
- +2 and DNF on every counted attempt in one tap, on a phone too.
- Judge, scrambler, station and the rest one tap away, not in columns.
- Using the original time instead of an extra for a single solve in one tap.
- Reordering attempts and moving extras between attempts by drag and drop,
  with a way that works on a phone.
- Everything the page does today stays possible.

## Non-goals

- Changing who may do what. Delegate access (SPEC-013) and the per-action
  checks (`ADD_ATTEMPT`, `EDIT_ATTEMPT`, `GIVE_EXTRA`, …) apply as they do now:
  a control the user can't use is hidden.
- Head-to-head rounds. Their attempts keep today's rules (an extra covers the
  whole point, numbering comes from the match), so their result page shows
  the same table without Reorder and Use this.
- The results list and the round pages, apart from opening a result beside
  the round's table on a wide screen (below).
- The attempt form. Adding and editing keep the current `AttemptForm`
  unchanged.

## Design

The [mockup](mockups/result-detail-page/index.html) shows the page at phone and
desktop width in every state below. Names and times in it are invented.

### Header

- The competitor's flag, name and registrant id. Under the name: the round,
  the group and the WCA ID (or "Newcomer").
- Buttons, on phones too:
  - **Resubmit to WCA Live**.
  - **+**: opens the current quick-entry modal with the next attempt
    preselected (today's "Enter attempt"). The button has no text.
  - **⋮** with the rarer actions:
    - DNF all attempts
    - Give extras for several attempts
    - Clear in WCA Live (only when WCA Live has this result)
    - Assign DNS on remaining attempts
    - Remove from this round (Regulation 9t)
    - Delete result

### Summary

One card replaces the summary, "Limits & warnings" and "WCA live results" cards:

- **Average** (Mean for Mo3/Bo3) and **Best**.
- **Time limit** and **Cutoff**. For a cumulative limit: **Used** and
  **Remaining**, with the rounds it covers in a tooltip.
- **Double checked** (the time and who checked it in a tooltip), and
  **Staffed before competing** when an attempt has a staffing warning.

The "N of M entered" line goes away: the table shows it.

### The attempts table

Titled **Submitted to WCA Live**, with the WCA Live status next to the title:
**Confirmed** (with the time), **Sending** (covering `DIRTY` and `SENT`),
**Differs** or **Not accepted**. When the result isn't accepted, the reason and
the registration hint show under the title. When WCA Live has a different time
for an attempt, that row gets a **WCA Live: 12.36** badge. There is no
comparison table.

One row per attempt, standard and extra, in this order:

1. Attempt 1, then the extras that redid it, then attempt 2 and its extras, and
   so on to the round's last attempt. An attempt not done yet shows `—`.
2. Extras that count for no attempt, at the end.

```
1    11.84                                                    +2  DNF
2    ~~14.02~~  Timer reset during the solve      [Use this]
└ E1   ~~12.95~~  Scrambled with the wrong scramble  [Use this]
  └ E2   12.51                                                +2  DNF
3    10.36+2 = 12.36                                          +2  DNF
4    ~~13.09~~  Stackmat stopped by someone walking past  [Use this]
└ E3   —
5    —
E4   ~~14.20~~  Given by mistake  [Use for ▾]
```

- **Nesting.** An extra sits one level under what it redid, joined by a line
  that goes down, then right. A second redo goes one level deeper.
- **Times.** The time that counts is bold. Times that don't count are struck
  through, with the reason (the attempt's comment) next to them. A penalty is
  written out (`10.36+2 = 12.36`, `10.36+4 = 14.36`). A DNF keeps its time
  (`DNF (9.77)`).
- **+2 / DNF** sit on every counted row and toggle as `QuickPenaltyButtons`
  does.
- **Use this** sits on the right of a time that doesn't count, where a
  counted one has +2 / DNF, and makes it count for that attempt,
  and only that one, even when a grant gave extras for several. On an extra it
  moves the extra to the end of its attempt's redos, so the others stay under
  the attempt, struck through. On the attempt itself its extras move under
  Not counted, where Use for can bring each one back.
- **The grant switch** stays, in the header's ⋮ menu: "Count the original
  attempts" and "Count the extras again" flip a whole extras grant at once.
  Use this can't do that alone: the cutoff voids the attempts a grant no
  longer needs, and only the grant brings them back.
- **Use for** on an extra that counts nowhere is a menu of the attempts, each
  with the time it would replace ("Attempt 2 instead of 12.00"). Picking one
  saves the extra as that attempt's latest redo, so it counts, without
  opening Reorder.
- **Badges**, short and without icons: Open incident, Inspection 17.20, Fast,
  DNS, Scrambled, not solved yet, WCA Live: 12.36. The table leaves out
  staffing warnings, "Counts", "Not done yet" and the +N badge (the time
  already says it).
- **Tapping a row** opens its details in place:
  - judge, scrambler, station, solved at, stackmat time, inspection, edited
    by, comment, entered manually, and the full text of each warning
  - Edit, Give extra, History, Delete

The Swap attempts dialog, the tabs and the "Last attempt" and "Replaced
attempts" cards go away.

### Reorder

A **Reorder** button next to the WCA Live status switches the table to a
reorder view. It has its own row per attempt and per extra, nested as in the
table, and the order of the rows is the meaning:

- An attempt's row starts its group. The extras under it are its redos, in
  that order, and the last one counts.
- Extras under the **Not counted** line count for no attempt.
- **Dropping an extra on an attempt's row** puts it into that attempt, as its
  latest redo, so it counts. While it's dragged the rows already take the
  order a drop would leave, with the extra nested under the attempt. Dropped
  on another extra, it takes that extra's place in the group.

Moving rows:

- **Desktop:** drag a row by its handle (⠿).
- **Phone:** ↑ and ↓ move a row one place. Dragging also works after a short
  hold.
- An attempt moves together with its extras and steps over whole groups.
- An extra moved above its attempt joins the end of the previous attempt.
  Moved below the next attempt, it becomes that attempt's first redo. Below
  the line, it counts nowhere.
- Extras can swap places inside a group, which changes which one counts.

A line above the list says what a move changes, while dragging and after the
move, for example `Attempt 2: 12.51 → 12.95`. **Cancel** undoes every move
since Reorder opened. **Done** saves them.

This replaces the Reorder & extras board, which needs dragging onto arrows
and can't be used on a phone.

### Other states

- **Removed under Regulation 9t:** the banner with the reason, who and when,
  and **Bring back**. The rows are read-only. ⋮ keeps Resubmit and Delete.
- **Ruled DNF:** the "Ruled DNF" card with the original times, **Restore
  original attempts**, and the later rounds the ruling removed.
- **Empty:** "No attempts yet." with an Enter attempt 1 button.
- **Loading:** `SectionLoading`.
- **Not covered by delegate access:** the current message.

### Beside the round's table

At 1280px and wider, a click anywhere on a competitor's row in the round's
table opens their result in a panel to the right of the table, not on its own
page. The URL gets `?result=<id>`, so a reload or a shared link shows it
again.

- The panel is not a dialog: nothing greys out and the table keeps scrolling
  and taking clicks. Picking another competitor swaps the panel's result, and
  their row is highlighted.
- The panel stays in view as the page scrolls and scrolls on its own when the
  result is longer than the screen.
- It has **Open as a page** and **Close**. The competitor's name in it links
  to their person page.
- The rows have no buttons of their own: View attempts, Delete result,
  Clear in WCA live results and Quit from round (a competitor who hasn't
  competed) are all in the panel. A row only in WCA live results
  has no panel and keeps its ⋮ with Clear.
- The result's parts follow the panel's width, not the screen's, so the panel
  shows the phone layout.
- Every change in the panel refreshes the round's table.

Narrower screens keep opening the result's page.

### Backend

Most of the page uses existing endpoints: `PUT attempt/:id`,
`give-extras-for-all`, `dnf`, `DELETE attempt/:id` and the result endpoints. The
page no longer uses `attempt/swap`, `PUT attempt/reorder`,
or `PUT attempt/:id/replacement`; they stay for now. The grant restore and
reapply stay in use behind the header's grant switch.

Reorder's Done and Use this both send the whole arrangement to one new
endpoint, `PUT attempt/arrangement`:

```json
{
  "resultId": "…",
  "attempts": [
    { "chain": ["<attempt 1>"] },
    { "chain": ["<attempt 2>", "<extra 1>", "<extra 2>"] },
    { "chain": ["<attempt 3>"], "waitsForExtra": true }
  ],
  "notCounted": ["<extra 3>"]
}
```

- Each entry is an attempt of the round, in order: its standard attempt, then
  the extras that redid it. The last one counts, unless `waitsForExtra` keeps
  an attempt that is already waiting for an extra waiting.
- Every attempt and extra of the result is listed exactly once. Otherwise the
  attempts changed since the page loaded: 409, "Reload and try again".
- Standard attempts are renumbered by position. Extras keep their numbers.
- An attempt with an open incident, no time yet or voided can move, but can't
  be redone or stop being redone: 409.
- An attempt that becomes redone keeps the status it had, e.g. Resolved, and
  gets it back once nothing redoes it.
- It is one transaction: the attempts, an edit log entry per changed attempt
  ("Moved to attempt 2. Replaced by extra 1", "Counts for no attempt"), the
  double check cleared when a different time counts, and waiting extras
  settled. WCA Live gets one submission afterwards.
- Who may call it is the same as for reorder (delegate access
  `REORDER_ATTEMPTS`).

One endpoint, rather than the reorder and replacement endpoints in a
transaction, because the arrangement is one decision. Checking it whole is
what catches a page that went stale while a station added an extra. Applying
it whole never voids a waiting extra halfway, and never sends WCA Live an
order nobody chose.

## Acceptance criteria

- [ ] At 390px wide the page has no sideways scroll, and +2 / DNF are visible on every counted attempt without opening anything.
- [ ] Every extra sits under the attempt it redid, a second redo one level deeper, joined by the line.
- [ ] Times that don't count are struck through with their reason, and the counting time is bold. Penalties read `10.36+2 = 12.36` and DNFs `DNF (9.77)`.
- [ ] Use this on a struck-through time makes it count for that solve only, and the average, best and WCA Live update.
- [ ] In Reorder, swapping two extras of one attempt changes which one counts. The change line shows it before the drop on desktop and after the tap on a phone.
- [ ] In Reorder, moving an attempt moves its extras with it. Cancel restores the order from before Reorder opened.
- [ ] Reorder works with ↑ / ↓ alone on a touch screen.
- [ ] An attempt WCA Live has differently shows `WCA Live: <time>` on its row, and nothing shows when they match.
- [ ] The + button opens the current attempt form with the next attempt preselected.
- [ ] Every action on today's page is reachable: Give extras for several, DNF all, Resubmit, Clear in WCA Live, Assign DNS, Remove (9t), Bring back, Restore after a DNF ruling, Delete result, edit / extra / history / delete per attempt.
- [ ] A user with delegate access for a group sees only the controls their access allows.
- [ ] At 1280px and wider, a click on a row in the round's table opens the result beside the table; the table still scrolls and takes clicks, and a +2 in the panel shows in the table.

## Rollout

Frontend only, apart from the arrangement endpoint above. There are no station or
firmware changes. The old page can stay behind a route until the new one is
tried at a competition.

## Decisions

- **Use this is per solve**, not per grant: it uses the selected solve for
  the attempt it's listed under.
- **Saving a reorder is one endpoint** taking the whole arrangement; see
  Backend.
- **On a wide screen a result opens beside the round's table**, not on top
  of it: on a desktop the page left the table mostly empty, and going back
  and forth between competitors took a trip back to the round each time.
