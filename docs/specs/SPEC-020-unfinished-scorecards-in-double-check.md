# SPEC-020: Unfinished scorecards in double check

- **Status:** Implemented
- **Created:** 2026-12-05
- **Related:** [mockup](mockups/unfinished-scorecards-dns/index.html), SPEC-002 (extras for all attempts), SPEC-006 (WCA integrated live results), SPEC-007 (stations running a different group), #874 (send the result after assigning DNS), #882 (quit list and "Who's left" in double check)

## Problem

In a round with a cumulative time limit (3x3x3 Blindfolded best of 3 with
10:00.00 cumulative, 4BLD, 5BLD, FMC-style limits shared between rounds),
many scorecards end early. A competitor who used 9:12 of a 10:00 limit on
attempt 1 almost never starts attempt 2. The same happens in any round when
a competitor walks away after one or two attempts.

FKMTime fills the remaining attempts with DNS by itself only when the limit
runs out on a station (`dnsOther`). Anyone who stops with time left keeps a
scorecard with fewer attempts than the round has, and:

- Double check skips it: only finished results can be checked, so it shows
  up as "· 5 not finished" with no names and no way to act on it.
- The delegate has to find each competitor in the round's results, open the
  result page and use "Assign DNS on the remaining attempts", one by one.
- Until that's done the round can't be fully double-checked, and with WCA
  integrated live results the competitor's result there is incomplete.

At a big BLD round this is ten or more trips to separate result pages, at the
end of the round, when the delegate is usually already busy with the next one.

## Goals

- Double check shows which scorecards are unfinished, who they belong to and
  why, without leaving the page.
- The remaining attempts of an unfinished scorecard become DNS from double
  check, after a confirmation, in as few taps as confirming a finished one.
- All the unfinished scorecards of groups that are over can be filled at
  once, after a confirmation that lists them.
- Nothing is filled while the competitor may still be solving: a scorecard
  whose group is still on is marked as such.

## Non-goals

- Filling DNS automatically when a group or round ends. A competitor with
  time left may still be waiting at a station, or the scorecard may be in the
  wrong pile; a person decides, every time.
- Changing how the station handles the cumulative limit (`dnsOther` when it
  runs out stays as it is). A "won't continue" button for the judge on the
  station would remove most of this work, but needs firmware, a new screen
  and an undo; it is left for a separate spec, if double check still leaves
  too much to do.
- Head-to-head rounds: they have no fixed number of attempts and keep
  refusing DNS on the remaining attempts.
- "DNS the rest" in the round's results table. The result page's button
  stays the way to do it outside double check, and every round goes through
  double check anyway.
- Competitors with no attempts at all. They are no-shows and leave the round
  through the quit list (#882), not with an all-DNS result.

## Design

### Which scorecards are unfinished

`getResultsToDoubleCheckByRoundId` already splits the round's results into
finished (checkable) and not finished, and only returns a count of the
latter. It returns them too, each with the reason it isn't checkable:

| Reason          | When                                                                   | Action in double check        |
|-----------------|------------------------------------------------------------------------|-------------------------------|
| `missing`       | fewer counting attempts than the round expects (format or cutoff)      | DNS the rest                  |
| `groupRunning`  | as `missing`, and the result's group is in a room's `currentGroupIds`, or a station runs it (SPEC-007) | DNS the rest, with a warning |
| `extraWaiting`  | an attempt has an extra given and not done yet (SPEC-002)              | none: open the result         |
| `unresolved`    | an attempt is still unresolved (an incident)                           | none: open the incident       |

Each entry carries the person, the attempts so far, the attempt numbers that
would become DNS and, for a cumulative limit, the used and remaining time
(`getRemainingAndUsedCumulativeLimit`, computed per person). A result whose
cutoff was missed is finished, as today, and never listed. A result with no
counting attempt isn't listed either, and no longer counts as "not finished":
the count beside the progress is the length of this list.

The competitor's group is their competitor assignment in the round. With no
assignment, any running group of the round counts. An attempt scrambled and
never solved doesn't hold its number: filling turns it into the DNS.

### Filling DNS

The existing `POST /result/:id/assign-dns` does the work for one result:
creates the DNS attempts, logs `DNS auto-assigned`, sends the result to WCA
Live (#874), and notifies the round. Two additions:

- `POST /result/:id/assign-dns` takes an optional `doubleCheck: true`. With
  it, the same transaction marks the result double-checked by the current
  user, as `doubleCheckResult` does, and the result is sent once, not twice.
- `POST /result/round/:roundId/assign-dns` with `{ resultIds: string[] }`
  fills several. It validates all of them first (same round, not head-to-head,
  at least one non-DNS attempt, attempts left) and fills none if any is
  refused, naming who and why. Results are sent one by one after the
  transaction, like the quit list.

Both need the same permission as the result page's button today.

The attempts filled are the ones that finish the result: up to the cutoff's
attempts while the competitor hasn't made it (a DNS never does), otherwise up
to the format. The result page's button follows the same rule; before, it
filled up to the format even when that left DNS after a missed cutoff.
A fill waits for any other fill of the same result, and from the ID flow it is
refused if an attempt came in since the scorecard was opened.

### Double check

The mockup shows two variants. **B is chosen**: it fits what the delegate is
already doing, going through the paper scorecards by ID. A is described for
the record.

**A (not chosen): a "Not finished" list.** Below the progress, a card lists every
unfinished scorecard: name and ID, attempts so far, and for a cumulative limit
the time left ("1/3 · 0:47.60 left"). `missing` rows have "DNS the rest";
the others show their reason. "DNS the rest…" above the list opens one
confirmation with a checkbox per fillable scorecard, ticked for every group
that is over and unticked, with a warning, for a group still solving. Filled
scorecards move into the normal double-check queue.

**B (chosen): in the ID flow.** Typing the ID of an unfinished scorecard opens it like
any other, with the missing attempts shown as dashed "Not done → DNS?" rows
and the cumulative time used and left. The main button becomes "DNS the rest
and confirm"; it opens a confirmation, and confirming fills and double-checks
in one go (`doubleCheck: true`). A group still solving turns the button to
outline and adds a warning; an extra waiting replaces it with "Open the
result". The progress card gets a "Not finished" button listing who is left,
with the bulk action below.

The ID field already opens a scorecard as the ID is typed, and Enter
confirms it. Unfinished scorecards join the list it searches (today it only
has finished and already-checked ones), and the keyboard works the same way:
typing the ID opens the scorecard, Enter opens the confirmation, and Enter
there fills and confirms, so a delegate going through a pile with the
keyboard never reaches for the mouse. When the group is still solving, Enter
in the confirmation cancels instead, so the second Enter can't fill it by
accident.

The confirmation keeps the focus on itself, not on a button: in a browser the
Enter that opens it is still going, and its keypress would click whichever
button had the focus. Only a new Enter, pressed once the dialog is open,
confirms or cancels.

Interactions per action (budget: frequent 2, important 4). Typing an ID
counts as one:

| Action                                         | A          | B                          |
|------------------------------------------------|------------|----------------------------|
| Confirm a finished scorecard (today)           | 2 (ID, Enter) | 2 (ID, Enter)           |
| DNS the rest of one scorecard and double-check it | 2 + 2 = 4 | 3 (ID, Enter, Enter)     |
| DNS the rest of every scorecard of finished groups (4) | 2  | 12 by ID, 2 with the bulk action |

B costs one step more than a normal confirm, the confirmation, and it is what the delegate is
already doing: going through the paper scorecards by ID. A is cheaper for the
end-of-round sweep, when nobody holds the scorecards.

So B keeps A's bulk action, without A's card: **"DNS the rest…" sits under
the "Not finished" list** that the progress card's button opens. It is the
one place for scorecards that have attempts but aren't done, with or without
WCA integrated live results. "Missing competitors" stays the list of
competitors with no attempts at all (no-shows), and "Who's left" stays the
WCA's roster; neither lists unfinished scorecards. (An earlier draft put the
bulk action in those two lists; in use, two lists showing different kinds of
"missing" read as one and confused.) It opens one confirmation
with a checkbox per fillable scorecard, ticked for every group that is over and
unticked, with a warning, for a group still solving. It uses the round
endpoint, fills all or none, and filled scorecards join the normal
double-check queue (they are not double-checked by the bulk action: nobody
has compared them with the paper).

### Confirmation

Every fill goes through a dialog, for one scorecard or many. It names each
competitor, which attempts become DNS ("Attempts 2 and 3 → DNS") and the time
they had left, and says it is only for a competitor who won't start another
attempt. A group still solving is called out in the dialog. The confirm
button is destructive-styled.

### Home

Home warns about a round whose groups are all over (every group in a room's
`startedGroupIds` and none in `currentGroupIds` or run by a station) and that
still has `missing` scorecards, the same way it warns about no-shows: a
warning alert per round, "3 scorecards in 3x3x3 Blindfolded, round 1 aren't
finished", with "Open double check" (`GET /result/unfinished-rounds`, for
delegates). Home refetches it when a room's groups change, and every minute,
since it doesn't join a finished round's results room. It shows with or without WCA integrated
live results, uses the same list as double check, and disappears once the
last one is filled or finished. Head-to-head rounds never show it.

### Live updates

Unfinished scorecards come from the same query as the rest of double check,
which refetches on `resultEntered`. A competitor who does attempt 2 while the
page is open drops out of the list on the next event; a fill for a result
that got an attempt in the meantime fills only what is still missing, or is
refused with "No attempts left".

## Acceptance criteria

- [x] Double check lists every unfinished scorecard with its reason, attempts
      so far and, for a cumulative limit, the time left.
- [x] A scorecard with attempts missing can be filled with DNS from double
      check after a confirmation that names the attempts.
- [x] Filling from the ID flow also double-checks the result, and the
      result is sent to WCA Live once.
- [x] Enter on an unfinished scorecard opens the confirmation and Enter
      there confirms; with the group still solving, Enter there cancels.
- [x] "DNS the rest…" in the Not finished list fills several at
      once, all or none, starting with only the groups that are over ticked,
      and leaves them to be double-checked.
- [x] A scorecard whose group is still on is marked, on the card and in the
      confirmation.
- [x] A scorecard with an extra waiting or an unresolved attempt can't be
      filled from double check.
- [x] Head-to-head rounds and results with no attempts never appear in the
      list.
- [x] Home warns about a round whose groups are all over and that still has
      scorecards with attempts missing, links to its double check, and stops
      once none is left.
- [x] `DNS auto-assigned` is logged on each new attempt, by the user who
      confirmed it.

## Rollout

No migration. The double-check response gains a field; older frontends ignore
it. Stations are not involved. Reverting the frontend leaves the endpoints
unused; the result page's button keeps working throughout.
