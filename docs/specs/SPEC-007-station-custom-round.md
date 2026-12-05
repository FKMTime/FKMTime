# SPEC-007: Stations running a different group from their room

- **Status:** Implemented
- **Created:** 2026-11-13
- **Revised:** 2026-12-02: stations are pointed at a group, not a round (see
  *Decisions* 2 and 6)
- **Related:** #513, [SPEC-002](SPEC-002-extras-for-all-attempts.md) (extras
  for all attempts so far, whose warning this answers),
  [SPEC-005](SPEC-005-later-rounds-after-dnf-ruling.md) (removed results),
  [SPEC-001](SPEC-001-head-to-head.md) (head-to-head rounds)

## Problem

A station takes attempts only for the groups running in its room
(`room.currentGroupIds`). Once the room has moved on, no station can take an
attempt for an earlier round, even if one competitor still needs one.

The usual case is an extra given late. The delegate grants it after the room
has started the next group of another event, or after the round's last group
finished (SPEC-002 warns about exactly this: "Stations can't take these
attempts"). Today the delegate has two ways out, both bad:

- Set the room back to the earlier round. Every other station in the room stops
  taking attempts for the group that is actually running.
- Time the redo by hand, on a stopwatch or a station that isn't connected, and
  type it into the panel. The attempt has no station, no judge signature on the
  device, no inspection time, and the cutoff and cumulative-limit checks a
  station would apply are left to the delegate.

The scrambling device has the same limit: it only offers "Scramble" for a round
running in its room.

## Goals

- A delegate can point one or more stations at a chosen group. Those stations
  behave exactly as if their room were running that group: they take attempts
  only for its round, with the usual station flow (scan, inspect, solve, judge
  signs), and attendance goes to that group. The rest of the room carries on
  with its own groups.
- The station goes back to its room when the delegate says so, and never on its
  own.
- A station left on another round is hard to miss in the panel.
- The scrambling device in the same room can scramble for that group's round.
- An attempt entered this way is the same as any other: same result, same
  checks (cutoff, time limit, cumulative limit, extras, removed results), same
  sending to WCA Live.
- No change to station firmware or the micro-connector. The backend already
  tells a station which round a competitor is in; it decides the round here too.

## Non-goals

- A station taking both its room's groups and another group at once. See
  *Decisions*.
- Attendance devices (`ATTENDANCE_SCRAMBLER`, `ATTENDANCE_RUNNER`). They record
  staff for the room's current group and keep doing so.
- Head-to-head rounds (format `h`, SPEC-001). Once SPEC-001 is built, the
  setting is refused for them, since their stations pair competitors by stage.
- Clearing the setting automatically, for example when the round has nothing
  left to enter. See *Decisions*.
- Changing who advanced. As in SPEC-002, a late redo doesn't move anyone into or
  out of the next round by itself.

## Design

### Words

The panel calls it **"Run a different group"** on a station, and **"Back to the
room's group"** to clear it. In this spec, a station with the setting is
*pointed at* a group; a station without it *follows its room*.

### Schema

`Device` has these nullable columns:

```prisma
model Device {
  // …
  /// The group this station takes attempts for instead of its room's groups,
  /// e.g. "333-r1-g2". Null while it follows its room.
  customGroupId      String?   @map("custom_group_id")
  /// Before the revision: the round it was pointed at. Read only at boot
  customRoundId      String?   @map("custom_round_id")
  /// When and by whom customGroupId was set
  customRoundSetAt   DateTime? @map("custom_round_set_at")
  customRoundSetById String?   @map("custom_round_set_by_id")
}
```

The set-at and set-by columns keep their first names, because a rename would
lose their data (see AGENTS.md). At boot, a station still pointed at a round
moves to that round's last group in the schedule, and `customRoundId` is
cleared.

Only `STATION` devices can have it. The attempt itself doesn't record that it
came from a pointed station: its device, round and time already say everything,
and a pointed station is no different from any other for the result.

### API

```
PUT /device/custom-group        (DelegateGuard)
{
  "deviceIds": ["…", "…"],
  "groupId": "333-r1-g2"         // null: back to the room's groups
}
→ 200 { "updated": 2 }
```

- `groupId` must be a group in the WCIF schedule. `400` otherwise, and for a
  group of a head-to-head round.
- Every id must be a station that isn't retired. `400` otherwise; nothing is
  changed.
- Pointing a station at the group its room is already running is allowed. It
  keeps that group when the room moves on, which is a reasonable way to keep one
  station back for redos.
- After the update: clear those stations from the `stationsByEspId` cache, and
  call `appGateway.handleDeviceUpdated()` so open panels refetch.

`GET /device` returns the columns; the panel names the group from the WCIF it
already has.

### What a pointed station accepts

The rule lives in one helper, `getStationGroupIds(device)`, used by both
station messages below:

- **Pointed station:** exactly one group, `customGroupId`.
- **Station following its room:** `room.currentGroupIds`, as before.

The station's rounds are the rounds of those groups.

#### `PersonInfo` (competitor card scanned)

`PersonForDeviceService` builds `possibleGroups` from `getStationGroupIds`
instead of `room.currentGroupIds`. For a pointed station that is one entry, so
the station goes straight to that group, as it does in a room running one
group. The checks stay the same:

- the competitor must have an assignment in the round or be registered for the
  event, otherwise `competitorIsNotSignedInForEvent`;
- a competitor with no attempts left in the round, and nothing waiting for an
  extra, gets `noAttemptsLeft`;
- a removed result gets `competitorRemovedFromRound` (SPEC-005).

`computeSecondaryText` already shows the round ("3x3 R1") and the next attempt
("Attempt E2", or "Attempt 2" in a fresh-set redo), so the judge sees which
round they are timing without any firmware change.

#### `EnterAttempt` (solve sent)

The firmware always sends the `group_id` it was given at the card scan. Today
the backend ignores it when the room runs one group, and takes the room's group.
That would file a solve started before the delegate changed the setting in the
wrong round. So `enterAttempt` changes to:

1. Take the round from `data.groupId` when it is sent.
2. If that round is one of the station's rounds, use it.
3. Otherwise refuse with a new translation, `stationRoundChanged` ("Round
   changed, call the delegate"), `status: 409`, `shouldResetTime: false`. The
   station keeps the time; the delegate either points the station back or
   enters the time from the panel.
4. When `groupId` isn't sent (an older connector), fall back to today's rule for
   a station following its room, and to its group's round for a pointed
   station.

The comparison is by round, not group, so a room that moves from group 2 to
group 3 of the same round mid-solve still files the attempt as before. For a
station following its room, step 3 changes one thing: a solve started in a round
the room has since left is refused instead of being filed in the room's new
round. That was wrong before, and is rare, since the room changes group only
when every result is in.

Everything after the round is chosen is unchanged: result lookup, extras,
cutoff, limits, sending.

#### Which group is reported

A pointed station reports its group everywhere a group is needed: the
station's `group_id`, `CurrentTimeInfo` for live solving, and attendance. As in
a room, a competitor from another group of the same round can still compete
there; the group is the station's, not the competitor's.

### Attendance and staffing

A pointed station records attendance as a station in a room running its group
would:

- **Competitor:** marked present in the station's group.
- **Judge:** marked present as judging in the station's group.
- **Scrambler:** the scrambling device doesn't record attendance, and doesn't
  start to.

The delegate picks the group, so they decide where these land. For a late
extra, the panel suggests the competitor's own group of that round (see
*Frontend*), so the competitor isn't counted in a group they weren't in.

### Automatic group change

The automatic group change checks each room's own round: whether its group is
over by the schedule or quiet for five minutes, and whether every result of that
round is in. Attempts at a pointed station count only for its own round, so
they don't finish the room's group, and nothing changes here.

The rule from SPEC-002 stays: in the last group of a round, an attempt waiting
for an extra still blocks the automatic change. Pointing a station is the way to
clear it without moving the room back.

### Scrambling device

The scrambling device belongs to a room, like stations, and offers "Scramble"
only for a round running in that room. It gets the stations of its room that are
pointed elsewhere:

- `GET /scrambling/room` (the existing `getDeviceRoom`) also returns
  `stationRounds: [{ roundId: "333-r1", stationNames: ["Station 3"] }]` for
  pointed stations in the room.
- On the home screen, a round in `stationRounds` counts as running: it gets the
  live dot, "Scramble" is enabled, and the line under the round reads
  "Running at Station 3" instead of "Not in progress in this room".
- On the scramble set screen, the "This round isn't running in this room"
  warning isn't shown for that round, and no group number is shown.
- `createScrambledAttempt` doesn't check the round today and doesn't start to.

Scrambling for the redo then works as in SPEC-002: extra scrambles, or the
normal scrambles of a fresh set in fresh-set mode.

### Frontend

Plain task language; the delegate never sees `customRoundId`.

**Devices page.** Each station row shows a badge when it is pointed:
"Running 3x3 R1 G2 · since 14:05". For a delegate, the row's ⋮ menu has "Run a
different group…" and, when pointed, "Back to the room's group".

**"Run a different group" modal.** The group picker from Attendance (event,
round, then group), and every station in use as a checkbox, grouped by room,
with the one it was opened from ticked, so several can be pointed at once. A
station already pointed says which group it is on. A line says what happens:
"Station 3 will only take attempts for 3x3x3 Cube, Round 1, Group 2. Other
stations carry on with their room's groups." The group starts empty unless the
opener passes one (the extras modal does, and so does a station already
pointed).

**Home, room card.** Below the room's current group, a line per pointed station
in the room: "Station 3 is running 3x3x3 Cube · Round 1 · Group 2", with
"Back to the room's group" next to it. This is where a station left behind is spotted, since the
home page is open all day. A pointed station in a room with no group running is
still listed.

**Live solving board.** A tile whose station is timing a round its room isn't
running shows that round, as tiles already do in a room running several rounds,
so a time on 3x3 R1 in a room on Pyraminx isn't mistaken for a Pyraminx solve.
The round comes from the station's packets, so an idle pointed station shows it
once a card is scanned. `groupStationsByRoom` still groups it under its room.

**Extras modals (SPEC-002).** The warning "The next round has started. Stations
can't take these attempts…" becomes "The next round has started. Run this round
on a station to take these attempts, and make any change to who advanced in WCA
Live.", with "Run this round on a station" opening the modal above on the
competitor's own group of that round, or the round's last group when they have
none. The hint about generating a set in the last group is about
scrambles and stays as it is.

**Station tester.** "Fill with results" points its filler station at the group
it fills; for a whole round, at the round's first group, since a station takes
solves from any group of its round. Its fast mode skips the station: it saves
each competitor's attempts as one scorecard, so no station is pointed anywhere.

### Station reconnects and a flaky network

The setting lives in the backend, not on the station, so a station that reboots
or reconnects picks it up at the next card scan. A station mid-solve when the
setting changes is covered by `stationRoundChanged` above. The micro-connector
doesn't cache rounds, so nothing there goes stale.

## Acceptance criteria

- [ ] `PUT /device/custom-group` sets and clears the group on several stations
      in one call, requires a delegate, and returns `400` for an unknown group,
      a round id without a group, a retired device or a device that isn't a
      station, changing nothing.
- [ ] A station pointed at 333-r1-g2 in a room running pyram-r1-g2 offers only
      333-r1-g2 at the card scan, and the attempt is stored in the competitor's
      333-r1 result, as the next attempt or the next extra.
- [ ] The other stations in that room keep taking attempts for pyram-r1-g2.
- [ ] A pointed station gives `noAttemptsLeft` to a competitor with nothing left
      in the round, `competitorIsNotSignedInForEvent` to one not in it, and
      `competitorRemovedFromRound` for a removed result.
- [ ] Cutoff, time limit and cumulative limit apply on a pointed station as on a
      normal one.
- [ ] A solve started before the station was pointed (or pointed back) at
      another round is refused with `stationRoundChanged` and the station keeps
      the time.
- [ ] A station following its room still files an attempt sent with a group id
      of the room's previous group in the same round.
- [ ] A solve without `groupId` is filed in the station's round, pointed or not.
- [ ] An attempt at a pointed station marks the competitor and the judge
      present in the station's group.
- [ ] Attempts at a pointed station don't affect the automatic group change of
      its room, which only looks at the room's own round.
- [ ] The scrambling device in the station's room enables "Scramble" for the
      pointed group's round and shows "Running at Station 3"; in another room
      it doesn't.
- [ ] The Devices page shows the badge and both actions, and the modal points
      several stations of a room at once.
- [ ] The home room card lists each pointed station with "Back to the room's
      group", including in a room with no group running.
- [ ] The live solving board shows the pointed station's round on its tile.
- [ ] The SPEC-002 "next round has started" warning offers "Run this round on a
      station" on the competitor's own group.
- [ ] A station pointed at a round before the revision moves to that round's
      last group at boot.
- [ ] A station that reconnects keeps its setting.
- [ ] Rooms with no pointed stations behave as before.

## Rollout

- Three nullable columns on `Device`, applied by `prisma db push` on start. Only
  adds to the schema; the seed data needs no change. The revision to groups
  adds `custom_group_id` and keeps the old columns (see *Schema*).
- Backend and frontend ship together. Station firmware and the micro-connector
  don't change, and an older connector that doesn't pass `groupId` falls back
  as described in *`EnterAttempt`*.
- `stationRoundChanged` is a new reply message and needs every locale the
  station texts have. The backend sends stations only the texts the firmware
  shows itself (`STATION_TEXT_KEYS`), not reply messages it fills in: every
  locale travels in one websocket frame, and the firmware drops a frame over
  8192 bytes. Sending all texts, this message pushed that frame to 8210 bytes,
  and stations then never learned whether they were added.
- Revert: clear `customGroupId` on every station first, so no station is left
  pointed by code that no longer reads it, then remove the columns. The change
  to refuse solves from a round the room has left can be reverted on its own.
- Update the user docs at fkmtime.github.io: a short "Late extras" section
  pointing to "Run a different group".

## Decisions

1. **Point a whole station, in the backend.** Stations already get
   their round from the backend at each card scan, so pointing one is a backend
   setting and the protocol doesn't change. Rejected: a round picker on the
   station (firmware change, and judges shouldn't be choosing rounds) and
   setting it per competitor ("this competitor's next attempt goes to R1 at any
   station"), which is invisible on the floor and makes every station
   ambiguous.
2. **A group, not a round** (revised 2026-12-02). A pointed station behaves
   exactly like a room running that group, so there is one rule for which
   group a station reports, and attendance lands where the delegate chose.
   The round still decides the attempt. The delegate rarely has to know a late
   competitor's group: the extras modal opens on it. Previously: a round, with
   the group worked out from the competitor's assignment, or the round's last
   group. That put a pointed station on rules of its own and hid from the
   delegate which group it recorded.
3. **Delegates set it.** Like extras, it follows a delegate's ruling. Admins can
   too, as with every `DelegateGuard`. Organizers, who manage devices, can't
   change which group a station times.
4. **A pointed station replaces its room's groups.** It takes only the chosen
   group. Rejected: adding the group to the room's groups (a station in a room
   running one group would offer two groups at every card scan, and the
   firmware asks the competitor to pick, which invites the wrong round).
5. **A station goes back to its room only when a delegate says so.** The home
   room card makes a station left behind hard to miss. Rejected: going back
   once the round has nothing waiting and every result is in (a station could
   switch mid-redo if an incident is resolved and reopened) and going back at
   the end of the competition day.
6. **The judge is marked present in the pointed station's group** (revised
   2026-12-02), as in a room running it. Previously the judge wasn't marked,
   to keep noise off a group that had already happened. With the group chosen
   by the delegate, the station is running that group, and its judge is part
   of it.
7. **Refuse a solve from a round the station no longer takes, for every
   station.** Pointed stations need it, so changing the setting mid-solve is
   safe, and the same check stops a solve started before a room changed round
   from being filed in the new one. It compares rounds, so group changes within
   a round are unaffected. Rejected: checking only pointed stations (leaves the
   misfiling in rooms as it is).
