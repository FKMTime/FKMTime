# SPEC-022: Venue screens controlled from the panel

- **Status:** Implemented
- **Author:** maxidragon
- **Created:** 2026-12-13
- **Related:** [SPEC-017](SPEC-017-live-solving-forecast-and-records.md) (live solving on the TV),
  [SPEC-001](SPEC-001-head-to-head.md) (head-to-head scoreboard),
  [SPEC-016](SPEC-016-stage-lead-rooms.md) (stage leads)

## Summary

Every TV and projector at a venue becomes a **screen** that the panel knows by name. Today
a TV is just a browser on `/public/tv`, and each one shows the same rotation of every room.
Nobody can change a TV without walking up to it.

The proposal has three parts:

1. **Screens are added like stations.** A TV opens `/screen` and shows a short code. It
   then appears in the panel under *Screens → Waiting to be added*. Someone names it
   ("Main hall, left") and picks its room.
2. **The panel decides what each screen shows**, one screen at a time or all of them at once
   with a scene ("Lunch break", "Awards"). The options are a rotation (live solving,
   results, what's on now and next), one pinned slide, or a message. Changes reach the
   screen within a second. The panel shows a live thumbnail of what every screen is showing
   now.
3. **Group announcements.** When a room starts a group, its screens show a full-screen card
   for about 20 seconds ("Now in Main hall: 3x3x3 round 1, group 3", with the competitors'
   names), and a two-tone airport chime plays. Staff can send their own announcement from
   the panel the same way ("Lunch until 13:30", "Awards in 10 minutes").

```
TV, during an announcement                 Panel, Screens (phone)
┌──────────────────────────────────────┐   ┌──────────────────────────┐
│ 🔔 Now in Main hall          14:02   │   │ Screens        [Announce]│
│                                      │   │ ● Main hall, left        │
│   3x3x3 Cube · Round 1 · Group 3     │   │   [thumb] Rotation  ▾    │
│                                      │   │ ● Main hall, right       │
│ Ida Ferncastle    Oskar Pelletin  …  │   │   [thumb] Live only ▾    │
│ Jarek Brimwell    Selma Ostrander …  │   │ ○ Side room   offline 3m │
│                                      │   │ Waiting to be added (1)  │
│ Next: group 4 at about 14:20         │   │   Code K7M2   [Add]      │
└──────────────────────────────────────┘   └──────────────────────────┘
```

**Decided 2026-12-13: both levels of control.** Every screen has its own program, which can
be changed on its own. On top of that, **scenes** set every screen at once with one click
("Lunch break", "Finals", "Awards"). Per screen only was the option weighed against it.

## Problem

From the current code (`frontend/src/Pages/Public/Tv/PublicTv.tsx`, `lib/publicTv.ts`,
`rooms.service.ts`):

- **Every TV shows everything.** `/public/tv` rotates every room's stations and every live
  round's results. A venue with two rooms can't have a TV per room. Past 16 stations the
  live slide pages, so a big room is never on screen all at once.
- **Nobody can change a TV remotely.** The only option is `?theme=dark` in the URL and the
  `/public/tv/live` route. Pinning the final's results, blanking a screen for the awards,
  or showing "lunch break" all mean walking to the laptop behind the TV.
- **The panel doesn't know the TVs exist.** A TV is an anonymous socket. Nobody can see
  which ones are on, frozen or showing the wrong thing.
- **Group changes are silent.** Public screens learn about a new group from a 60-second
  rooms poll. No screen and no sound tells competitors their group has started. Today a
  person with a microphone does that, and it is the most repeated job of the day.
- **The rotation is fixed.** It is 15 seconds per slide, always in the same order.

## Goals

- A screen is added from the panel in under a minute, with nobody typing a URL on the TV
  beyond `/screen`.
- Each screen has its own content: room, which slides, how long each one stays up, theme.
- One click in the panel changes what a screen shows, and the change appears on it in
  under a second.
- The panel shows what each screen is showing at that moment, reported by the screen, not
  just what it was told to show.
- When a group starts, its room's screens announce it on their own, with a chime, and with
  no staff action.
- Staff can send a message to one screen, a room's screens or every screen, and clear it.
- Everything works at a venue with no internet, like the rest of the venue instance.

## Non-goals

- Running the venue's PA system or a separate audio device. Sound comes from the screen's
  own speakers or whatever is plugged into it.
- Text-to-speech in v1. See the open questions.
- Uploading images or video (sponsor slides). This could be a later slide type.
- Casting (Chromecast, AirPlay). A screen is any browser that can open the panel's URL.
- Changing groups. That stays on the Home page and in automatic group changes. Screens
  only react to it.
- Showing incidents on screens. As today, they never appear there.

## Proposal

### 1. Adding a screen

This works the same way stations appear under *Devices → Waiting to be added*.

1. Someone opens `<panel>/screen` on the TV's browser. No sign-in is needed.
2. The screen asks the backend for a pairing code and shows it large: `K7M2`, with
   "Open Screens in the panel and add this screen". The code expires after 10 minutes, and
   a new one appears.
3. In the panel, *Screens* lists the screen under **Waiting to be added**, with its code.
   An admin clicks **Add**, names it, picks a room (or "All rooms") and an initial program.
   Screens can be added once the competition is imported, like users. So can announcements,
   saved messages and scenes.
4. The backend issues the screen a token. The screen keeps it in `localStorage` and reopens
   as that screen after a reload, a reboot or a lost connection. Removing the screen in the
   panel revokes the token, and the screen goes back to showing a code.

The token only lets the screen read public data and its own program, so a leaked token
can't do anything the public pages can't already do.

`/public/tv` and `/public/tv/live` keep working as they do today, as unmanaged screens. They
also get group announcements (section 4), so a venue that never opens *Screens* still gets
the most useful part.

### 2. What a screen shows: its program

Each screen has one **program**:

| Program | What it shows | Typical use |
|---|---|---|
| **Rotation** | The screen's slides in turn, each for its own duration | Most of the day |
| **Pinned** | One slide, until changed | The final's results, a bracket, the schedule |
| **Message** | A full-screen text with an optional subtitle | "Lunch until 13:30", "Awards ceremony" |
| **Blank** | A large clock, nothing else | Between sessions, during a speech |

**No competition name on the TV.** Everyone in the room knows where they are. Today's header
line with the competition's name is dropped from every slide, the message and the pairing
screen, and the space goes to the content. The competition name stays in the browser tab's
title, where it helps whoever set the TV up.

The slide types are today's slides, a redesigned results slide, and three new ones:

- **Live solving.** The screen's room only (or all rooms), using the existing `TvLiveSlide`.
  With a room filter, a 16-station room fits on one page.
- **Results** (redesigned, see below).
- **Head-to-head.** The bracket or the match, as today.
- **Now and next** (new). For each room: the group running, the next group, and its
  estimated start from the schedule plus the room's current delay (how far the group
  running is past its scheduled end). Example: "Main hall: 3x3x3
  R1 group 3 now, group 4 at about 14:20".
- **Missing volunteers** (new). The volunteers assigned to the group running in the
  screen's room who haven't shown up yet, in one column per assignment: judges (with their station),
  scramblers, runners. Each column says how many of how many are missing, and a line at
  the bottom asks anyone who sees their name to come to the room. The data is already there:
  a `StaffActivity` row with `isAssigned` and status `ABSENT` for the group, without
  `noShow` (someone who isn't coming today isn't called) and without `replacedById`. A judge
  drops off when they judge their first solve, which marks them `PRESENT` as today
  (`result.service.ts`), and anyone drops off when they are marked present on the
  Attendance page. That needs one new socket event, `attendanceUpdated`, so the slide
  refetches. With nobody missing, a rotation skips the slide and a pinned screen shows
  "All volunteers are here". A paired screen asks for the list itself, at
  `GET /screen/missing-volunteers` with its token in the `X-Screen-Token` header, so the
  names aren't public; a screen showing all rooms gets every room's list, and the public TV,
  which has no token, doesn't offer the slide.
- **Schedule** (new). The rest of today's schedule, with what is running highlighted.
- **Next group starting soon** (new). The "starting soon" card from §4, kept up for the
  next group in the screen's room, for a TV by the waiting area. It moves on by itself when
  that group starts. A paired screen reads the competition's own waiting-area line from
  `GET /screen/waiting-area` with its token, like the group cards carry it; the public
  TV shows the default line.

A new screen's rotation starts with today's three slides (live solving, results,
head-to-head); the new ones are switched on per screen. Missing volunteers and starting
soon are skipped while there's nothing to show.

The rotation keeps today's 15 seconds as its default. Each slide in a screen's rotation can
be switched off and given its own duration.

#### The results slide, like a live results page

Today's slide (`TvResultsSlide.tsx`) shows the top 10 of a round with the solves and one
average column, and refreshes when a result is entered. It becomes a full live results table,
close to what WCA Live shows on a laptop, but sized for a TV:

```
3x3x3 Cube, round 1                                                   14:02
#    Name               1        2        3        4        5      Average      Best
[1]  Oskar Pelletin   (8.99)   10.66  (11.42)   10.12     9.75      10.18ᴾᴿ    8.99
[2]  Mira Quellbrook  (9.84)   11.07   10.31   (12.90)   10.66      10.68      9.84
…
[7]  Hugo Varenne     10.40    11.88   12.31    11.76            11.35–11.98   10.40
[8]  Nadia Holmquist  11.75    13.40   14.02                       ~13.06     11.75
 9   Tobin Ashgrove   12.07    13.86   14.15    13.77            13.23–13.93   12.07
```

- **Every attempt, as it is entered.** All the attempts of the round, with the best and worst
  of a complete average in parentheses. A new attempt lights up its cell for about 4 seconds,
  and its row slides to its new place in the ranking. Both are switched off under
  `prefers-reduced-motion`.
- **The forecast in the Average column**, from `getForecast` in `lib/liveForecast.ts`, the
  same rules as the live solving cards (SPEC-017): a projected `~13.06` after 3
  solves of an Ao5 (2 of a Mo3), and the best and worst average still possible,
  `11.35–11.98`, after 4. They are in a lighter weight than a final average, so nobody reads
  them as results. A legend line at the bottom explains `~` and the range.
- **Ranking as today**, with `rankResults` in `lib/ranking.ts`: complete averages first, then
  everyone else by their best single. The position of everyone within the advancement cut sits
  in a green square (`[1]` above), while the row itself stays plain, as on WCA Live. The cut
  comes from the round's advancement condition in the WCIF. The green squares already show
  it, so the header doesn't repeat it as text. A final has
  no cut, and its top 3 get the green square instead. The cut is capped at three quarters of
  the competitors so far (regulation 9p1). A round whose cut is shared with linked rounds gets
  no squares, since its own ranking can't tell who is through.
- **Records.** The record and PR tags from SPEC-017 are small solid badges set
  as a superscript to the right of the average or the single they belong to. They sit outside
  the text flow, so the times still line up on the right.
  A PR badge uses the primary colour, and the record tags (NR, CR, WR) keep their usual colours.
  The round's results carry no personal bests yet, so the slide shows record tags only; PR
  tags follow once the results endpoint includes them.
- **No pictures.** The rows have no avatars. At TV distance a 32 px photo adds little, and
  it takes room from the names and times.
- **Many competitors.** 13 rows fit on the 1280×720 stage. A longer round pages through the
  ranking on the slide timer, 13 rows a page, with dots for the page. A screen can instead be
  set to **Top only** (the first page, always), which is the better choice for a rotation
  with other slides. Top only is an optional `topOnly: true` on the results slide of a rotation
  or on a pinned results slide; the server drops it anywhere else. A paging slide stays up for
  its duration once per page.
- **Which round.** In a rotation, one results slide for each round live in the screen's room.
  Pinned, the panel asks which round, so the final's results can stay up during the awards.
  A pinned round that has finished stays pinned. It doesn't fall back to another round.
- **Live updates.** The slide already joins the `Results` socket room and refetches on
  `resultEntered`, which carries nothing today (`app.gateway.ts:198`). To light up the new
  cell and animate the row, it gains `{ resultId, attemptNumber }`. Older clients ignore the
  payload.

### 3. The panel: Screens

There is a new page, *Screens*, next to *Devices*, for the roles that can change groups.

- **The list.** Each screen has its name, room, online status ("Offline for 3 min"), its
  program, and a **live thumbnail** of what the screen reports it shows. A message and the
  clock are drawn as on the TV; a slide is a tile with its title ("Results: 3x3x3 Cube,
  Round 1"), as a slide drawn small is unreadable at that size. It costs no video.
- **Per-screen actions.** Change the program, pin a slide, send a message, **Identify**,
  **Reload**, **Test sound**, Edit (name, room, theme, sound on or off, volume) and Remove.
  Identify shows the screen's name, full screen, on the TV for 10 seconds; pressing it again
  while the name is up takes it off.
- **Announce.** One button at the top of the page. It opens a dialog: text, subtitle,
  which screens (every screen, a room's, or chosen ones), chime on or off, and how long it
  stays up ("20 s", "10 min", "until cleared"). The saved messages fill the text, and
  **Save it to put up again in one click** adds the one being sent to them. The messages
  up now are listed under the buttons, each with **Clear**. The same button on the Home
  page's room card can come later.
- **Saved messages.** A row under the buttons, one button per saved message ("Lunch
  break", "Awards ceremony"). One click puts it on every screen with the chime until it's
  cleared, so the lunch break is 1 tap instead of the Announce dialog. **Edit saved
  messages** lists them, each with Remove, and saves a new one (text and an optional
  subtitle). They're stored per competition; a competition starts with three (lunch
  break, awards ceremony, "please return your scorecards"), added once, so removed ones
  stay gone.
- **Call next group.** A button next to Announce that shows the "starting soon" card from
  §4 right away, with its beep, for when the automatic one is off or a group needs a second
  call. With more than one room running, it asks which room.
- **Waiting to be added.** The screens showing a code.

#### Control per screen, for all screens, and with scenes

**Per screen.** Each screen card has its own program menu, and every action above works on
one screen. This is the fine control: pin the final's results on the stage TV, leave the
others alone.

**All screens.** A row above the screen cards (with two screens or more) puts every screen
on the same thing at once, with the same choices as a screen's own: slides in turn, one
slide, or a message. It says what they all show, or that they show different things. Nothing
has to be saved first; it is the quick way for a one-off ("Back in 5 minutes" on every TV).
Each screen gets the program as if it was changed on its own card, so with a scene on, each
shows "Changed from the scene" and can be reset to it.

**Scenes.** A **Scenes** button in the page's toolbar, next to Announce, names the scene
applied last and opens the scenes. They are an extra, not the first thing on the page: most
changes are one screen or all of them. A scene is a saved program for every screen, and one
click in the scenes applies it. The venue's big transitions take two clicks each: start of
day, lunch, finals, awards, end of day. Putting six screens on the lunch break takes 2 taps
with a scene and 6 without.

- **Which scene is on.** The Scenes button names the scene that was applied last, and the
  scenes mark it. A screen changed by hand after that shows "Changed from the scene" with
  **Reset to scene**. The scene itself isn't changed.
- **Making a scene.** **Save as scene** takes what every screen is showing now and saves it
  under a name. A scene can also be edited in a sheet: one row per screen, with its program
  in the scene, and one row for **every other screen**. A screen with no program of its own
  gets the "every other screen" one; that can be "Keep as is", so a "Finals" scene doesn't
  have to touch the entrance TV. **Save as scene** gives every screen its own program and
  keeps every other screen as is.
- **Defaults.** Every competition starts with one scene, **Competition**: each screen on its
  rotation (every other screen on the rotation, so new screens get it too). It's created
  the first time the Screens page loads, and the last scene can't be deleted. **Lunch
  break** (a message on every screen; the schedule at the entrance comes with the
  schedule slide) and **Awards** (results everywhere) are offered as templates, not
  created on their own.
- **New screens.** A screen added after a scene was saved gets the scene's "every other
  screen" program, which is "Keep as is" for a saved scene, until someone edits the scene.
- **Scheduled scenes (optional).** A scene can be tied to a schedule activity from the WCIF
  (for example, "Lunch break" at the *Lunch* activity). When that activity's scheduled start
  has passed and its room isn't still running a group (a round running late holds the
  question back), the panel asks first and switches nothing on its
  own: "Lunch starts: apply Lunch break?", with **Apply** and **Not now**. The question
  stays on the Screens page and the Home page until someone answers it. A late-running
  round makes a switch at the wrong moment easy, and a wrong scene on every TV is worse
  than a few seconds' wait. Applying the scene or **Not now** answers it for everyone; it
  stops asking an hour after the activity's scheduled end. This is off until someone ties a
  scene to an activity.
  *Decided 2026-12-13: ask first.*
- **Announcements still win.** An announcement shows over whatever a scene put on the
  screen. A scene never clears an announcement.

### 4. Group announcements

**Trigger.** `RoomsService.afterGroupsChanged` already runs after every group change, both
manual (`PUT competition/rooms`) and automatic (`CompetitionService.changeGroup`). For each
group newly in a room's `currentGroupIds`, it creates an announcement of kind `groupStarted`.
A group that was already started (in `startedGroupIds`) and is reopened doesn't announce
again. An **Announce again** button on the room card can come later; until then, Call next
group (§3) covers a second call.

**What the screen shows.** A full-screen card over the current program, for 20 seconds by
default (a competition setting):

- the room, with its colour, and "Now"
- the event icon, the event, the round and the group
- the competitors in the group, sorted by last name, in as many columns as fit. Past about
  40 names, the card shows "Competitors in group 3: see the list at the door" rather than
  shrinking the type.
- one line at the bottom: the next group in this room and its estimated start

After that, the screen goes back to its program where it left off.

**Who sees it.** The screens whose room is that room, and the screens set to "All rooms".
Unmanaged `/public/tv` screens see every room's announcements. A screen can switch
announcements off, for example a screen that only shows a bracket.

**The chime.** Two falling tones, like an airport public-address ding-dong, made with Web
Audio, the way the incident alert on the live solving page is made today. That needs no
audio file and no internet. It plays once, at the start of the card. Only screens with
**Sound on** play it. Sound is off by default, because a venue usually wants one screen
near the speakers to chime, not five.

**Autoplay.** Browsers block sound until someone interacts with the page. When a screen has
sound on but the browser hasn't allowed it yet, the screen shows a small "Click once to
allow sound" pill, and the panel shows "Sound blocked" on that screen's card. For kiosk
setups, the runbook gives Chrome's `--autoplay-policy=no-user-gesture-required` flag.

**Starting soon: the next group.** When a group starts, the next group in the same room
gets its own airport-style card, so its competitors head to the waiting area while the
current group solves. It comes up a few seconds after the "Now" card goes away, so the two
never overlap. It has one sentence and nothing else to read:

```
[Main hall]                                                   14:02
  3x3x3 Cube, Round 1
  Group 4
  is starting soon
  ─────────────────────────────────────────────────────────────────
  Please come to the waiting area by the stage.
```

- the room's colour bar with the room name and the clock
- the event and round, then the group in very large type, then "is starting soon" in the
  room's colour
- one line at the bottom with an instruction the organizers can edit, "Please come to the
  waiting area by the stage." by default

It has no list of names: competitors know their group from their card or the printed lists,
and a single sentence reads from the back of the hall. It plays a single soft tone rather
than the two-tone chime, on the same screens. It is a competition setting, on by default. A
competition without a waiting area can switch it off, and the Screens page has **Call next
group** to show it by hand (§3).

### 5. Backend

New models in `schema.prisma`:

```prisma
model Screen {
  id            String    @id @default(uuid())
  name          String
  roomId        String?   // null: all rooms
  room          Room?     @relation(fields: [roomId], references: [id])
  tokenHash     String?   @unique
  program       Json      // { kind: "rotation" | "pinned" | "message" | "blank", ... }
  theme         String    @default("light")
  soundEnabled  Boolean   @default(false)
  volume        Int       @default(70)
  announcements Boolean   @default(true)
  lastSeenAt    DateTime?
  createdAt     DateTime  @default(now())
}

// Only organisers' messages are stored: group cards last seconds and are
// rebuilt from the rooms, so they go over the socket alone
model Announcement {
  id        String    @id @default(uuid())
  kind      String    @default("manual")
  roomId    String?   // null: every room
  title     String
  subtitle  String?
  chime     Boolean   @default(true)
  screenIds String[]  // empty: every screen that matches roomId
  showUntil DateTime? // null: until cleared
  clearedAt DateTime?
  createdAt DateTime  @default(now())
}

// Texts put up in one click; the defaults are added once, on the first read
model AnnouncementPreset {
  id        String   @id @default(uuid())
  title     String
  subtitle  String?
  sortOrder Int      @default(0)
  createdAt DateTime @default(now())
}

model Scene {
  id               String    @id @default(uuid())
  name             String
  programs         Json      // { [screenId]: Program }; a screen left out gets otherScreens
  otherScreens     Json?     // every other screen; null: "Keep as is"
  activityId       Int?      // WCIF schedule activity that asks to apply it, if scheduled
  promptAnsweredAt DateTime? // Apply or Not now, so the question isn't asked again
  sortOrder        Int       @default(0)
  createdAt        DateTime  @default(now())
}
```

`Competition` gets the group card settings, `announcementSeconds` (20),
`announceNextGroup` (on) and `waitingAreaText` (null: the default sentence), set in a
"Group announcements" dialog on the Screens page. Group cards carry their length
(`durationMs`) and the waiting-area line (`instruction`), so a public TV needs no settings
of its own. `Competition` also gets `activeSceneId`, and `announcementPresetsAdded` (false), set once
the default saved messages are added. `Screen` gets `sceneOverride Boolean`, set when the
screen is changed by hand after a scene, and cleared by Reset to scene or the next scene
applied.

Socket protocol, in `app.gateway.ts`:

| Event | Direction | Payload |
|---|---|---|
| `joinScreen` | screen → server | `{ token }`, or `{}` to get a pairing code |
| `screenPairing` | server → screen | `{ code, expiresAt }` |
| `screenPaired` | server → screen | `{ token, screen }` |
| `screenProgram` | server → screen | the screen's settings and program, sent on join and on every change |
| `screenCommand` | server → screen | `{ kind: "identify" \| "hideName" \| "reload" \| "testSound" }` |
| `announcement` | server → screens | an `Announcement`. Also sent to the public `LiveSolving` room for unmanaged TVs |
| `announcementCleared` | server → screens | `{ id }` |
| `announcementsUpdated`, `announcementSettingsUpdated` | server → panel `screens` room | no payload: the panel refetches the messages up now, or the settings |
| `screenStatus` | screen → server, on change and after every reconnect | `{ showing: slide, soundAllowed, size }` |
| `announcementPresetsUpdated` | server → panel `screens` room | no payload: the panel refetches the saved messages |
| `scenesUpdated` | server → panel `screens` room | no payload: the panel refetches `GET /scenes` (the scenes and which one is on) |
| `screensUpdated` | server → panel `screens` room (`joinScreens`, organisers and delegates) | no payload: the panel refetches `GET /screens`, which has every screen's last status |
| `attendanceUpdated` | server → screens | a volunteer's attendance changed, so the missing volunteers slide refetches |

A screen that starts or reconnects while a message is still up shows it too, so a TV that
reboots during "Lunch until 13:30" shows it again: it fetches the public
`GET /announcements` (the messages not cleared and not run out) on load and on every
reconnect. Only a message that arrives while the screen is on chimes. A group card shows
over a message, and the message comes back after it.

The rooms poll stays as a fallback, but `afterGroupsChanged` also emits `roomsUpdated` to the
public room, so screens move to the new group's slides immediately, not up to 60 s later.

REST, for the panel: `GET/POST/PATCH/DELETE /screens`, `POST /screens/:id/command`,
`GET /announcements` (public), `POST /announcements`, `POST /announcements/:id/clear`,
`POST /announcements/next-group` (Call next group), `GET/PUT /announcements/settings`,
`GET/POST /announcements/presets` and `DELETE /announcements/presets/:id` (saved messages), `GET/POST/PATCH/DELETE /scenes`,
`POST /scenes/:id/apply`, `POST /scenes/:id/not-now` (the scheduled question),
`POST /scenes/from-current` (Save as scene),
`POST /screens/:id/reset-to-scene` and `GET /screens/:id/missing-volunteers` (the missing
volunteers slide for a screen's live view in the panel, with the organiser's sign-in; the
screen itself fetches `GET /screen/missing-volunteers` with its token). Applying a scene writes every screen's program in one
transaction and sends one `screenProgram` per changed screen.

### 6. Frontend

- `/screen` is a new route. It uses the same 1280×720 stage and zoom as `PublicTv`, and the
  slide components move into a shared `Components/screen/` folder, with a `ScreenStage`
  that both `/screen` and `PublicTv` render.
- `programSlides` builds the slide list from the program, from what `getTvSlides` gives
  for the rooms. `PublicTv` becomes a screen with a fixed "Rotation, all rooms" program.
- `AnnouncementOverlay` sits above the slide and plays the chime.

## Alternatives considered

- **Options in the TV's URL** (`/public/tv?room=main&slides=live,results`). This takes a day
  and gives per-room TVs. But every change still means walking to the TV, the panel still
  can't see the screens, and there's no way to push a message. It's a reasonable first step
  (see Rollout), not the end state.
- **One central "director" page that sends a video stream to the TVs.** It needs capture
  and streaming hardware, and it fails all at once when the laptop doing it sleeps.
- **Chromecast or AirPlay.** It needs the TVs to support it and usually internet, and it
  doesn't work through the venue router's isolated network.
- **Dedicated screen hardware (a Pi per TV running a kiosk).** This is a way to host a
  screen, not a way to control it, and it works with this spec as it stands. It could become
  part of the kit later.

## Rollout

Each step ships on its own and is useful without the next one.

1. **Group announcements on the existing TV.** `afterGroupsChanged` emits `announcement`
   to the public room, and `/public/tv` shows the card and plays the chime when the URL has
   `?sound=on`. It also adds `?room=<id>` to filter the live and results slides. This needs
   no new models.
2. **Screens and programs.** The `Screen` model, pairing, `/screen`, the *Screens* page with
   thumbnails, and the per-screen program.
3. **Manual announcements.** The `Announcement` model, the Announce dialog, and presets.
4. **Scenes.** The `Scene` model, the scene row, Save as scene, the scene editor and Reset to
   scene. After that, scheduled scenes.
5. **New slides** (now and next, missing volunteers, schedule), as they are needed.

Old instances are not affected: screens live on the venue instance only. Stations, firmware
and the cloud don't change.

## Decisions on the open questions

*Decided 2026-12-13:*

- **Text-to-speech** is left out. `speechSynthesis` works offline, but its voices depend on
  the TV's operating system, and Polish and other languages may be missing or sound bad.
  The chime is enough to make people look up.
- **Who controls screens and announces:** the roles that can change groups. Stage leads
  (SPEC-016) for the screens in their room can come later.
- **The names on the group card** are shown, with no setting to hide them. They are already
  public in the WCA's groups.
- **The announcement's language** is English, like the rest of the TV today.
