# SPEC-024: Finding a replacement judge or scrambler

- **Status:** Implemented
- **Created:** 2026-12-26
- **Related:** [mockup](mockups/find-replacements/index.html), SPEC-004
  (attendance tags, "Replaced…"), SPEC-016 (stage leads for one room), SPEC-022
  (missing volunteers slide)

## Problem

A scrambler doesn't turn up and the group is about to start. The stage lead
can record who covered for them ("Replaced…", SPEC-004), but nothing helps
them find that person. The dialog is a search box over everyone at the
competition, so the lead has to already have a name in mind.

To pick someone, the lead has to know who isn't competing or working right
now, who is in the venue at all, and who can scramble this event. Those
answers are in the panel, but spread over the schedule, each person's page and
the results. In practice the lead asks whoever stands closest, or the same
three people every time, and sometimes takes someone who still has to compete
in the group, which Regulation 1h1 doesn't allow.

## Goals

- From a group's attendance, one click lists the people free to judge or
  scramble in it, in three sections: recommended, experienced, others.
- Nobody on the list breaks Regulation 1h1 by helping: a competitor of the
  same group shows up only after finishing all their attempts.
- The list is short to read. The rules do the weighing, and a row shows only what
  the lead can't do without.
- Picking someone records the replacement the way SPEC-004 does.
- It works ahead of time too, for a group later in the day whose scrambler is
  known not to be coming.

## Non-goals

- Picking or assigning anyone automatically. The lead asks the person first;
  the list only says who is worth asking.
- Messaging the candidate. FKMTime has no way to reach a competitor's phone.
- Writing the replacement to the WCIF. It stays in FKMTime's attendance, like
  every replacement today.
- Runners. Anyone free can run, so level and experience don't help choose;
  "Add unassigned person" is enough.
- Showing why someone is where they are on the list: counts of scrambles, earlier
  competitions, jobs that day. The section says enough.
- Suggesting people who are busy, such as moving a judge of the group to
  scrambling. "Add unassigned person" still allows it.
- Planning staff before the competition.

## Design

### Who is free

Everyone FKMTime knows at the competition is considered, people added on site
included, except:

- people already in this group in this role, whatever their attendance,
- people marked as not coming that day: a staff row with `noShow` in any group
  on the same venue day. A competitor row with it doesn't count, because it is
  about one group only (SPEC-004),
- the group's own competitors who haven't finished all their attempts
  (Regulation 1h1). "Finished" is `getResultState` returning `done`, the rule
  the automatic group change uses. In a head-to-head round a competitor
  counts as finished only when the round is over,
- people with a different job in this group,
- people in another group that clashes with this one, as competitors or staff.

Two groups clash when:

- both are running now (`Room.currentGroupIds`), whatever the schedule says, or
- at least one hasn't started, neither is over, and their scheduled times
  overlap.

A group that a room has started and is no longer running is over and clashes
with nothing, even if the schedule says it should still be on. A competitor
who has finished all their attempts in a running group is free, and so is a
staff member who was replaced or covered there. When the group in question is
running past its scheduled end, it also clashes with the group another room is
about to start: that room's next one, if it was due by now. Groups later in the
queue don't count, and neither do the ones waiting for this room: they are as
late as this group, and counting them would leave nobody free on a late day.

### The three sections

| Section | Who |
|---|---|
| **Recommended** | At most three people who have done the job before, have been seen today, and don't compete within 15 minutes of the group's scheduled end. Scramblers also need a result in the event. WCA delegates and organizers are never here, since they may be needed elsewhere. |
| **Experienced competitors**, "Have scrambled before" or "Have judged before" | Everyone else who has done the job before |
| **Others** | Everyone else who is free |

Someone has done the job before when they did it at this competition, are
assigned to it in any group here, or did it at an earlier FKMTime competition.

Every section is sorted the same way, and Recommended takes the first three who
qualify:

1. People competing within 15 minutes of the group's end come after the rest,
   since they may want to warm up, and people not seen today come last.
2. Scramblers: personal best in the event, fastest first, and those without one
   last. It is the average, or the single when the round's format ranks by
   single. Judges: newcomers after people who have a WCA ID.
3. Fewer jobs that day.
4. Name.

Experience goes before level because a first-time scrambler needs someone to
show them how, and the group is about to start. There is no minimum level, not
even for big cubes, Megaminx or Square-1. Speed isn't used for judges: a fast
solver isn't a better judge.

"Seen today" means that on the group's venue day the person was marked present,
late or replaced after turning up in any group, had an attempt, judged or
scrambled one, or was checked in. For a group on a later day it is ignored.

### Where the facts come from

Nothing new is collected, and the database schema doesn't change.

| Fact | Source |
|---|---|
| Personal best | `personalBests` in the stored WCIF, lowered by results here (`personalBestBefore`, SPEC-017); unofficial events have only results here |
| Scrambled or judged here | `Attempt.scramblerId` and `Attempt.judgeId`, `StaffActivity` rows marked present or late |
| Assigned here | `StaffActivity` rows with `isAssigned` |
| Earlier competitions | `FKMTimeHistory` (`scrambled`, `judged`) |
| Jobs that day, next group to compete in | `StaffActivity` rows placed on the schedule |
| Running and past groups | `Room.currentGroupIds`, `Room.startedGroupIds` |

`FKMTimeHistory` is missing when the instance isn't connected to the FKMTime
cloud, or the cloud doesn't know the person. Experience then comes from this
competition only.

Competitions that don't record scramblers on stations have none in their
attempts. Attendance, assignments and earlier competitions still work.

### API

`GET attendance/group/:groupId/replacements?role=SCRAMBLER|JUDGE`, under
`StageLeaderGuard`. A stage lead gets it only for groups in their rooms
(`assertGroup`, SPEC-016). The candidates come from the whole competition: that
is reading only, which SPEC-016 allows. Another role is 400; a
group that isn't in the schedule and isn't running is 404.

```json
{
  "recommended": [
    {
      "person": { "id": "…", "name": "Invented One", "avatarUrl": null, "registrantId": 12 },
      "personalBest": { "type": "average", "value": 3821 },
      "competesAt": null,
      "seenToday": true
    }
  ],
  "experienced": [],
  "others": []
}
```

`personalBest` is null for judges and for people without a result. `competesAt` is
set only when it is within 15 minutes of the group's scheduled end. `seenToday`
is null for a group on a later day. The order is the server's; the panel doesn't
sort.

The rules are pure functions in `backend/src/attendance/replacements.ts`, next
to `attendanceStatistics.ts`, with a thin service method that loads the rows.
The person is selected field by field, so card ids and gender don't leave the
server. The registrant id is there for the avatar: `avatars/:registrantId`
works at a venue without internet.

### Recording the replacement

Two existing endpoints do it, with one addition:

- covering for someone: `POST attendance/replaced/:id`
  `{ wasPresent: false, replacedById }`,
- when nobody needs cover: `POST attendance/unassigned/:groupId`.

Both add the person as **present**. That is right for a group that is running
and wrong for one at 14:00 arranged at 9:00. Both therefore take an optional
`expected: boolean` (default false). With `expected: true` the person's new row
is `ABSENT` and unassigned, so they are expected like assigned staff, and their
scan marks them present. An existing row keeps its status.

What follows from an expected row:

- The attendance view tags it "Covering for Bob" among the absent, so the lead
  sees who to look for.
- The missing volunteers slide calls assigned people only. It also calls
  someone expected as a replacement, once the group runs.
- Its menu has "Remove from group", which uses `POST attendance/absent/:id`:
  it already deletes unassigned rows. Deleting a row now also clears
  `replacedById` on rows in that group and role that point to the person, so
  Bob goes back to needing cover.

### Panel

**The button.** The Scramblers and Judges cards show **Find replacements** under
the absent people when someone is absent and nobody covers for them, and when
the card is empty. Before a group starts everyone is absent, so there it shows
only when someone is marked as not coming. An absent person's menu has **Find a
replacement…** after "Replaced…". Neither shows for a group that is over.

**The dialog**, "Find a scrambler" or "Find a judge", with the group's name:

- It doesn't ask who the person covers for. Opened from someone's menu, it is
  that person. Opened from the card, it is the first absent person without
  cover, those marked as not coming before the rest. The toast and the
  "Covering for" tag say who it was; "Replaced…" corrects it. When nobody needs
  cover (an empty card), the person is added as unassigned.
- The three sections, leaving out empty ones. "Others" shows five people at first,
  with "Show more".
- A row has the avatar, the name and at most one line: a scrambler's personal
  best ("38.21 average"), and "Competes at 11:00" or "Not seen today" when that
  applies.
- When nobody is free it says so and links to "Add unassigned person", which
  stays open to anyone.
- Each row's button reads **Add**, and "Add Invented One as scrambler" to screen
  readers. For a group that is running it adds them as present; for a later
  one, as expected, and the toast says so: "Invented One will cover for
  Invented Three".

"Replaced…" stays as it is, for recording a replacement that already happened.

### Edge cases

- **Two leads pick the same person.** The list loads when the dialog opens and
  again every 30 seconds while it is open. If both pick within that time, both
  replacements are recorded, as they can be today. After that the person isn't
  listed for a clashing group.
- **No connection.** The dialog shows the usual request error with a retry. An
  older list stays visible after a failed refresh. Judging and scrambling on
  stations don't depend on any of it.
- **The schedule is late.** Running groups come from the rooms. For groups that
  haven't started, planned times are compared with planned times, so a delay
  shared by all rooms changes nothing.
- **A group without a schedule entry**, started by hand: only the running groups
  clash with it.
- **3x3x3 Fewest Moves** has no scramblers (Regulation 1f), so its Scramblers
  card never shows the button when it is empty. Regulations 1h1a and 1h1b let
  competitors judge their own group earlier in Fewest Moves and Multi-Blind;
  the list doesn't offer them, and "Add unassigned person" still allows it.
- **Someone competing in a later group of the same round** can scramble this one
  and is listed.

## Acceptance criteria

- [ ] A stage lead opens the list from the Scramblers card and from an absent
      scrambler's menu. From the menu, the person picked covers for that
      scrambler; from the card, for someone marked as not coming before anyone
      else absent.
- [ ] A competitor of the group with attempts left isn't listed. After their
      last attempt they are.
- [ ] Someone competing in or staffing a group running in another room isn't
      listed, also when the schedule says that group should be over. Neither is
      someone with a different job in this group.
- [ ] Someone whose staffing is marked as not coming that day isn't listed; a
      competitor who only skips one group is.
- [ ] For a scrambler, a fast person who has never scrambled is under "Others";
      people who have are ordered by personal best in the event.
- [ ] For a judge, personal bests don't change the order, and newcomers come
      after people with a WCA ID.
- [ ] "Recommended" has at most three people, and nobody who hasn't been seen
      today, competes within 15 minutes of the group's end, or is a delegate or
      organizer. For a group on a later day "seen today" doesn't matter.
- [ ] Without FKMTime history the list still loads, with experience from this
      competition only.
- [ ] Picking someone for a running group marks them present and shows
      "Covered by" on the absent person's row.
- [ ] Picking someone for a later group leaves them absent with "Covering for";
      their scan marks them present; removing them clears "Covered by".
- [ ] A stage lead gets 403 for a group outside their rooms.
- [ ] The response has no card ids.
- [ ] Unit tests cover who is left out, the sections and their order; backend
      e2e tests cover the endpoint, `expected` and removal; a Playwright test
      covers picking a replacement from the card.

## Rollout

No schema change and no change to stations, firmware or the micro-connector.
`expected` is optional, so an older panel tab left open keeps working.

It fits in two PRs: the endpoint, `expected` and their tests, then the panel.
The second sets this spec to `Implemented`. Reverting either is safe: expected
rows left behind are ordinary absent, unassigned rows.
