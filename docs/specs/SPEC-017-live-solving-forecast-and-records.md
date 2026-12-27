# SPEC-017: Live solving with avatars, a forecast, record tags and live penalties

- **Status:** Implemented
- **Created:** 2026-12-01
- **Related:** [mockup](mockups/live-solving-forecast/index.html) (preview link on
  the PR that adds it), SPEC-006 (WCA live results), SPEC-007 (stations on
  another round)

## Problem

The live solving board (staff page, public page and the TV view all use
`LiveSolvingBoard`) shows a station's running time, its competitor's name and
the last entered solve. That is enough for staff to see which stations are
busy, but not for anyone following a competitor:

- Spectators and commentators can't tell how a round is going. They don't see
  the competitor's earlier solves, so they can't tell whether this solve
  matters, and they have no idea what average is still possible.
- Nothing marks a record. A national record set on a station goes by unseen
  until someone checks WCA Live.
- People are shown as initials, even though most competitors have a WCA
  avatar.
- The cumulative time limit (e.g. 4x4x4 Blindfolded) shows the time left
  before the solve started. It doesn't count down while the competitor solves,
  so nobody sees the limit run out until the attempt is entered.
- A +2 or DNF the judge sets on the station only appears after the attempt is
  submitted, under "Last solve". The big time on the card stays the
  un-penalised one.
- An incident flashes the card red for 1.8 seconds, and the red border goes
  away with the station's next packet, which arrives within a second. A
  delegate who looks away during the flash never sees it on the board.

## Goals

- Show each competitor's WCA avatar, falling back to initials, from a copy
  the backend keeps, so it shows at a venue without internet.
- Show the solves of the competitor's current round on the card, and a
  forecast: the projected average after the 3rd solve and the best and worst
  possible average (BPA/WPA) after the 4th, like WCA Live's forecast.
- Tag solves and averages that would set a world, continental or national
  record (WR, ER/AsR/NAR/SAR/AfR/OcR, NR), using records fetched from the WCA
  and kept in the database so the board works without internet at the venue,
  and personal records (PR), from the personal bests in the WCIF.
- Count the cumulative time limit down while the solve runs.
- Show a +2 or DNF on the board as soon as the judge sets it on the station,
  before the attempt is submitted.
- Keep an incident's red border pulsing until a delegate resolves it.

## Non-goals

- Head-to-head rounds: they have their own scoreboard (SPEC-001).
- Sending records anywhere or marking them official. A tag here is a hint for
  spectators; the WCA decides what is a record.
- Ranking competitors on the board or "time needed to win". The board stays
  grouped by room and station.

## Design

**Decided:** the staff and public pages use layout **A** (today's card with
the solves under it), and the TV uses layout **D** (the station number in the
card's top-left corner, the avatar beside the name, the time centred with the
forecast under it, then the solves). The mockup keeps B (one row per
station) and C (the TV with the avatar on top) as the options that were
weighed. C came out noticeably smaller than D at 16 stations, because its
tall cards don't fit a 16:9 screen as well.

Status words appear only where the time doesn't already say it. A running
green time is solving, a stopped one is finished, and no time means the
competitor is between solves, so those get no label. "Inspection", "Offline"
and "Waiting for competitor" stay. Inspection counts with centiseconds, like
the solve time ("12.50", not "12"), in the inspection colour.

A name longer than 20 characters is shown with the first name as an initial:
"Wilhelmina Castellanos-Brightwater" becomes "W. Castellanos-Brightwater". If
that still doesn't fit, the card cuts it with an ellipsis, and the full name
is in the tooltip on the staff and public pages.

### The staff and public pages (A)

- Cards are grouped by room, as today; every card in a room is as tall as
  the tallest, so rows line up.
- A competitor between solves recedes to a tinted card. A station with no
  competitor, or offline, keeps its card with a dashed outline, its name and
  "No competitor".
- No middle-dot strings: counts read "2 solving, 1 in inspection, 1
  offline", and an incident reads "Waiting for a delegate, 2 min ago".
- The card names the competitor with their avatar; the station packet
  carries no WCA ID, so the card shows none.
- Once the competitor has left the station, "Last solve" says who solved
  there last; while they're there, their solves show it already.

### The TV fits the screen

The TV's live solving slide never scrolls. Today it zooms a 1280×720 stage to
the screen (`getTvZoom`) but lets the board grow past it, so a venue with more
than about six stations scrolls off the bottom, where nobody can scroll.

- The slide is the fixed 1280×720 stage. In D the station grid fills all of
  it: no competition name, title, rooms or clock, which leaves the cards about
  a fifth larger. (C keeps today's header above the grid.) `getTvZoom` scales
  the stage both up and down, so a smaller screen also shows all of it.
- Without the header, the "Reconnecting · updated …" warning floats in the
  bottom-left corner (the fullscreen button has the right), and only while
  the socket is down. The slide dots
  aren't needed there: on the live-only TV there is one slide, and on the
  rotating TV the results slides keep their header.
- The grid picks its columns and rows from the station count: it tries every
  column count and keeps the one that gives the largest cards for the card's
  designed aspect ratio. With D's wide cards, 16 stations come out 4×4 and 8
  come out 3×3. Cards stop growing at 1.6× their designed size, so two
  stations don't fill the screen.
- Each card is a CSS size container, and everything inside it (avatar, name,
  time, solves, forecast) is sized in container units (`cqh`/`cqw`). One card
  design reads the same at 4 or 16 stations, only smaller.
- The time's type gets smaller as the time gets longer ("12.34", then
  "1:12.34", then "10:00.00"), so a long solve stays inside the card.
- Stations of every room share one grid, ordered by room and then by
  station number. In D each card shows only its station number; the room and
  round aren't shown on the live slide.
- Up to 16 stations must stay readable from the back of a venue on a 1080p
  screen, which is the target D is designed for, so a slide shows at most
  16. With more, live solving takes a slide per 16 stations, and the TV
  pages through them on the slide timer (15 s each), like the other slides.
  The stations are split evenly, in the same order, and every page uses the
  grid of the fullest one, so cards keep their size from page to page: 17
  stations go 9 and 8, not 16 and 1. Dots in the stage's bottom padding say
  which page is up. The arrow keys step through the pages too.
- Stations that are solving, in inspection or stopped with a time keep a
  white card. A competitor between solves recedes: a tinted card and a dimmed
  name, so the eye goes to what is happening.
- A station without a competitor, or offline, is a dashed outline with only
  its number, large and faint, and "Offline" or "Free" under it.
- The TV opens in light mode. Today it follows the panel's theme, which
  starts dark and is stored per browser, so a laptop used for the panel puts
  the TV in dark too. The `/public/tv` routes ignore the stored choice and use
  light; `?theme=dark` in the TV's URL is the way to ask for dark, since
  nobody can reach a toggle on a projector. The panel's own default stays
  dark.
- Incidents never show on the TV, as today.

### Avatars

`Person` gets `avatarUrl String? @map("avatar_url")`. The WCIF already carries
each person's avatar (`person.avatar.thumbUrl`), so the import and the WCIF
sync fill it in, with no extra WCA calls. WCA's default "missing avatar" image
counts as no avatar. People created on site have none.

The station packet (`StationInfo`, `currentTimeInfo`) gets `avatarUrl` and the
competitor's `countryIso2` (for the record tags), resolved with the person
like `personName` is today (cached per card id). The
card shows it with `@/Components/ui/avatar`, falling back to initials when it's
null or the image doesn't load. Avatars show on the public pages too: they are
public on the WCA website.

The boards don't load the avatar from the WCA but from the backend, at
`GET /avatars/:registrantId` (public), so it shows at a venue without
internet:

- The backend keeps a copy of each avatar thumbnail in a `person_avatar`
  table: the bytes, their content type and the URL they came from. The packet
  still carries the WCA's `avatarUrl`; the board turns it into the backend's
  address for the competitor's registrant id.
- A refresh downloads the avatars it has no copy of, or whose URL changed, a
  few at a time, and deletes copies of avatars that are gone. It runs after
  the import and after each WCIF sync, not awaited, and hourly, so avatars
  missed while the venue had no internet come in once it has. A failed
  download is retried on the next run.
- Only JPEG, PNG, GIF and WebP up to 1 MB are kept. The backend serves them
  from its own origin, so an SVG or an HTML page must never be stored. The
  response has `X-Content-Type-Options: nosniff`.
- Without a current copy (just imported, the download failed, the avatar
  changed since), the endpoint redirects to the WCA's avatar with
  `Cache-Control: no-store`, so the browser asks again once the copy is in.
  A person without an avatar is a 404, and the card shows initials.
- In the database rather than on disk: an instance that pulls a new image
  mid-competition keeps its copies without a new volume in its compose file.

### Records

A new table holds the current records, fetched from the WCA records API
(`GET /api/v0/records`):

```prisma
model WcaRecord {
  id        String   @id @default(uuid())
  eventId   String   @map("event_id")
  type      String   // "single" | "average"
  scope     String   // "world" | "continent" | "country"
  /// "world", a continent id ("_Europe") or a country's ISO2 ("PL")
  regionId  String   @map("region_id")
  value     Int      // centiseconds, or the event's own unit
  fetchedAt DateTime @map("fetched_at")

  @@unique([eventId, type, scope, regionId])
  @@map("wca_record")
}
```

- `regionId` is "world" rather than null for world records: PostgreSQL treats
  nulls as distinct, so a nullable column couldn't keep world records unique.
- Fetched when a competition is imported (not awaited: a slow WCA doesn't
  hold up the import) and every day at 05:00 server time, while the server
  has internet. The competition's Setup page gets a "WCA records" card that
  shows when they were last fetched and a "Refresh records" button. A failed
  fetch keeps the previous records and tells the person who asked.
- `POST /records/refresh` and `GET /records/status` are for organisers and
  delegates. `GET /records/public` needs no sign-in, as the public page and
  the TV tag records too. It returns only the competition's events and the
  world, the competitors' countries and their continents, with records
  beaten at this competition applied, plus `continents`, each competitor
  country's continent. It is cached for 30 seconds.
- Countries map to continents through a static table in the backend, built
  from the WCA's public countries list. `Person` only has `countryIso2`.
- A value earns a tag when it is **equal to or better than** the record. The
  card shows only the highest: WR over a continental record over NR. Colours
  follow WCA Live: WR red, continental yellow, NR green.
- Records set earlier at the same competition count: a value is compared with
  the stored record and with the best result already entered for that event,
  type and region in this competition. A second competitor beating the old NR
  but not the first one's new NR gets no tag. FMC and multi-blind are left
  out of this comparison, as their encoded values aren't plain times; their
  stored records still apply.
- Results here only lower records the WCA already has. Before any records
  were fetched (an offline venue at import), nothing is tagged, so a first
  result is never taken for a world record. A country with no record in an
  event gets one from its first result here: that is a national record.
- Entered singles and final averages get a solid tag. A projected average,
  BPA or WPA gets only the tag's coloured letters, with no box, because
  nothing is set yet.
- While the judge has stopped the timer but not yet submitted, the big time
  gets a solid tag if it would set a single record. It goes if the judge sets
  a DNF.

### Personal records

A solve or average that beats the competitor's own best gets a **PR** tag,
in the panel's blue. It needs no new table and no WCA call: the WCIF the
import and sync already store has each person's `personalBests`.

- The backend sends, with the round, what the competitor had before it:
  their WCIF personal bests for the event, lowered by their singles and
  averages in the event's earlier rounds here, which the WCA doesn't count
  until the competition's results are posted. Null where they have none.
  It's cached per person and round like the attempts.
- A single gets PR when it is **strictly better** than that best and every
  solve before it in the round: equalling your best isn't a new one. Two
  solves that each improve on the last both get it. The time on a stopped
  station is compared with every solve entered.
- An average (and a projected average, BPA or WPA, as coloured letters) gets
  PR when strictly better than the average before the round.
- A record outranks a PR: the card shows only the highest tag.
- A competitor with no earlier result in the event (a newcomer, or their
  first round of it) gets no PR tags: their first result has nothing to beat.
- People created on site have no WCIF entry; only their earlier rounds here
  count.

### Solves and forecast

`StationInfo` gets the competitor's round so far:

```ts
round: {
  eventId: string;
  format: "a" | "m" | "1" | "2" | "3"; // the WCIF round format
  attempts: number[]; // entered results in order, penalties applied; -1 DNF, -2 DNS
  personalBest: { single: number | null; average: number | null }; // before this round, for PR tags
} | null;
```

The backend keeps it with the cumulative limit lookup it already does per
packet (`SocketService.handleCurrentTimeInfo`), cached per person and round
for 5 seconds. Entering an attempt from a station drops the entry, so the
next packet counts it; an edit or a resolution in the panel shows within the
5 seconds.
Replaced attempts and extras follow the same rules as the result itself:
the strip shows what counts.

The forecast is computed in the frontend from `attempts` (`lib/liveSolving.ts`,
unit tested):

| Format | Solves entered | Shown |
|---|---|---|
| Ao5 | 0–2 | nothing; the line appears with the third solve |
| Ao5 | 3 | **Projected avg**: median of the three, as on WCA Live; one DNF counts as the slowest, two or more give DNF |
| Ao5 | 4 | **BPA**: mean of the best three; **WPA**: mean of the worst three (DNF counts as worst) |
| Ao5 | 5 | **Average**, best and worst in brackets on the strip |
| Mo3 | 0–1 | nothing |
| Mo3 | 2 | **Projected mean**: mean of the two; a DNF gives DNF, as a mean drops nothing |
| Mo3 | 3 | **Mean** |
| Bo1–Bo3 | any | the best single, no forecast |

On the TV (layout D) the forecast is one value centred under the time, read
from a distance as "what average is still possible": **Avg 6.40–6.82** after four
solves (BPA–WPA), **Avg ~12.33** after three, **Avg 10.64** once final. A
record tag after it follows the best end of the range. The staff and public
pages keep BPA and WPA spelled out.

The solves are plain figures in five columns (three for Mo3) under a thin
line, with a "–" for each solve not made yet: the running time above already
is the "now", so no box says it. A record solve's badge sits on that line,
centred over its solve. Offline stations and stations with no competitor
show no solves. This holds on every page and on the TV.

### Cumulative limit, counting down

The backend keeps sending `cumulativeRemainingCentiseconds` as now (the limit
minus entered attempts). The frontend subtracts the station's displayed time
while the phase is `solving` or `finished` (stopped, not yet entered), so the
number counts down with the timer. Once the attempt is entered the backend's
next packet already counts it and the station's time resets, so nothing is
counted twice.

The bar shrinks by `transform: scaleX`, never by animating its width. It
turns amber under a quarter of the limit and red at zero, where the number
reads "Over limit". The station still decides what happens to the
attempt; the board only shows it.

### +2 and DNF before submitting

The station packet gets an optional `penalty` field carrying what the judge
has picked on the station's screen before submitting: seconds added, in the
steps the station's penalty button cycles through (0, +2, +4, … up to the
event's maximum, +16 by default), or -1 for DNF. The backend passes it through
as `pendingPenalty`, and drops anything else (an odd number, below -1, above
126) rather than show a wrong penalty. The card:

- shows the time with the penalty added and one mark beside it ("+2",
  "+4"…), or "DNF" in red in place of the time, with no separate label,
- animates the change once (scale-in; nothing for reduced motion).

Firmware without the field keeps today's behaviour: the penalty shows once
the attempt is entered. The station sends it in its live header, with a flag
bit and the value at byte 87 (FKMTime/firmware#57). The connector forwards it
only when the flag is set, as older firmware zero-fills that byte
(FKMTime/micro-connector#34).

### Incidents stay until resolved

Today `LiveSolving.tsx` keeps incident devices in local state, adds one on
`newIncident` and removes it on the device's next `currentTimeInfo`. Instead:

- The backend sends a `stationIncidents` event to the `incidents` room, which
  only staff can join: a list of `{ espId, deviceName, attemptId, createdAt }`
  with each station's newest attempt with status `UNRESOLVED`. It is not on
  `StationInfo`, because anyone can join live solving without signing in.
  Joining the incidents room sends the current list, so a page opened later
  shows it too.
- The list is read again whenever the gateway hears attempts may have changed
  (a new incident, the panel's `attemptUpdated`, a tutorial incident cleared),
  and every 5 seconds for any other path that resolves one. It is sent only
  when it changes, so resolving an attempt takes the station off the list.
- The card keeps a 2 px red border and pulses (`incident-pulse`, infinite)
  until then. With reduced motion it gets a steady red tint instead. The alert
  sound plays once, on `newIncident`, as today.
- The card stays where it is in its room and shows how long the attempt has
  waited ("Waiting for a delegate, 2 min ago"; the list carries no reason)
  and a "Resolve" button that opens the incident's page. The header counts
  "2 unresolved" in red before "2 solving, 1 offline".
- The panel joins the incidents room on sign-in, before the live solving
  page opens, so the page joins it again on opening: that is harmless and
  sends the current list.
- Staff only, as today: the public page and the TV never see incidents.

## Acceptance criteria

- [ ] An imported competitor with a WCA avatar shows it on the staff, public
      and TV boards; a newcomer and a failed image load show initials.
- [ ] After the import or a sync the avatars are copied to the backend, and
      the boards keep showing them with the venue offline; an SVG or an
      oversized file is never stored.
- [ ] Records are fetched on import, daily, and from Settings; with the
      server offline the board still tags records from the stored ones.
- [ ] A single equal to the stored NR is tagged NR; one beating the WR is
      tagged WR only.
- [ ] A competitor beating an NR set earlier at the same competition gets the
      tag; one between the old and the new NR doesn't.
- [ ] After three Ao5 solves the card shows the projected average; after four,
      BPA and WPA; after five, the average with best and worst bracketed. Unit
      tests cover DNFs in each.
- [ ] Projected, BPA and WPA values under a record show the tag as coloured
      letters, without the solid box.
- [ ] A solve below the competitor's WCIF personal best, or their best in
      an earlier round here, is tagged PR; one equal to it isn't, and a
      newcomer's solves aren't.
- [ ] During a cumulative-limit solve the remaining time counts down with the
      timer and isn't counted twice after the attempt is entered.
- [ ] With new firmware, a +2 or DNF picked on the station shows on the board
      within a second, before submitting; with old firmware nothing changes.
- [ ] An incident's card pulses until the attempt is resolved, through any
      number of station packets and a page reload, and stops as soon as the
      panel resolves it (within 5 seconds for any other path).
- [ ] Reduced motion: no pulsing, a steady tint.
- [ ] `/public/tv` and `/public/tv/live` open in light mode on a browser whose
      stored panel theme is dark, and in dark with `?theme=dark`; the panel
      keeps its stored theme afterwards.
- [ ] The TV's live solving slide never scrolls, at 1280×720, 1920×1080 and
      a smaller window, with 1, 8, 16 and 24 stations; `fitGrid` is unit
      tested for those counts.
- [ ] With 16 stations on a 1080p screen, each card's time is at least 40 px
      tall and the solves at least 18 px.

## Rollout

- One migration: `person.avatar_url` and the `wca_record` table. Avatars fill
  in on the next WCIF sync; records on the next import or daily fetch.
- The avatar copies add the `person_avatar` table. An instance that upgrades
  mid-competition fills it on the hourly run or the next sync; until then the
  boards are redirected to the WCA's avatars, as before.
- The new `StationInfo` fields are additive. An old frontend ignores them; the
  new frontend treats a missing field as null.
- The `penalty` packet field needs a firmware release. Until then penalties
  show after submitting, as today.
- Reverting: the frontend falls back to today's card when the fields are
  missing; the table and column can stay.

## Open questions

- None open.
