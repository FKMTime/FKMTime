# AGENTS.md

Guidance for AI agents (and people) working in this repository.

FKMTime runs speedcubing competitions without paper scorecards. Judges and
competitors use timing stations at the venue; the backend stores attempts and
syncs results to the WCA; the frontend is the panel for organisers and
delegates. User-facing docs: https://fkmtime.github.io/docs

## Specs

Only big features get a spec in [`docs/specs/`](docs/specs/README.md): new
functionality that spans several parts of the system, changes the database or
the messages between backend and stations, or changes how a round runs on
competition day. Bug fixes, small improvements, refactors and dependency bumps
don't need one — the PR description is enough.

- Before building a big feature, look for its spec. If you're implementing one,
  follow it, and cite its id (`SPEC-NNN`) in the PR description.
- The PR that implements a spec also sets its status to `Implemented`, in the
  spec and in the index in `docs/specs/README.md`; the last PR does it when
  the work spans several.
- If the code has to differ from the spec, update the spec in the same PR
  instead of letting them drift apart.
- If a big feature has no spec yet, write it first (copy
  `SPEC-000-template.md`) and get it agreed before writing code.
- If you're unsure whether something is big enough, it probably isn't — ask
  rather than writing a spec for a small change.

## Layout

| Path        | What it is                                                         |
|-------------|--------------------------------------------------------------------|
| `backend/`  | NestJS API + socket.io gateway, Prisma/PostgreSQL (`prisma/schema.prisma`) |
| `frontend/` | React + Vite + TypeScript panel, Tailwind + shadcn/ui               |
| `e2e/`      | Playwright tests driving the real frontend against the real backend |
| `nginx/`    | Reverse proxy config for the bundled image                         |
| `scripts/`  | Dev helpers: `docker-adapter.sh` (Bluetooth on macOS), `dev-ports.sh` (parallel stacks) |
| `docs/specs/` | Specs                                                            |

Station firmware lives in [FKMTime/firmware](https://github.com/FKMTime/firmware)
and the device bridge in
[FKMTime/micro-connector](https://github.com/FKMTime/micro-connector). The
messages between them and the backend are a contract: treat changes to them as
breaking unless proven otherwise.

## Running the app

To run the app for a person to try, use the dev stack in `docker-compose.yml`.
If the change needs a real device to try — anything stations, the connector or
Bluetooth touch — include the micro connector, and on macOS the Bluetooth
adapter. Otherwise leave both out; see "Micro connector only for device work"
below.

```bash
./scripts/docker-adapter.sh      # macOS, device work only: start first, keep it running
docker compose pull dummy_wca dummy_wca_live micro_connector
docker compose up -d --build
docker compose exec backend npx ts-node prisma/seed/seed-test.ts
```

| What | Where (default ports) |
|------|-------|
| Panel | http://localhost:5173, sign in with `admin` / `admin` |
| Backend | http://localhost:5000 (`/health`) |
| Station tester, for station messages | http://localhost:5173/station-tester |
| Dummy WCA / WCA Live | http://localhost:3005 / http://localhost:4000 |

A second worktree on the same machine gets its own ports, see "Several stacks"
below.

The seed needs the current dummy WCA image, hence the pull. Backend and frontend
source are mounted, so changes reload; rebuild after changing dependencies.
File events from the Mac don't reach the containers, so the watchers poll
instead (env vars in `docker-compose.yml`): expect a change to show up a few
seconds after saving. Native `npm run dev` keeps the event-based watchers.

- **Keep the backend in Docker.** The connector talks to it over a unix socket
  in the `sock` volume, and a unix socket can't cross into the Docker VM on
  macOS. A backend started on the Mac itself looks fine, but no device can
  reach it.
- **Micro connector only for device work.** When nothing in the change needs a
  real device (panel pages, API, results, docs), skip the adapter and the
  connector: put `FKMTIME_MICRO_CONNECTOR=0` in `.env` (`dev-ports.sh` already
  does), and leave `micro_connector` out of the pull. The station tester still
  covers station messages without one.
- **Start the adapter before the stack.** The connector looks for it only at
  startup, so otherwise run `docker compose restart micro_connector`. macOS
  grants Bluetooth per app, so run the adapter from the person's own terminal
  and have them allow it under System Settings → Privacy & Security → Bluetooth.
- **Several stacks.** Each worktree is its own compose project (named after
  its directory), with its own database. To run one next to a stack from
  another worktree, run `./scripts/dev-ports.sh` before `docker compose up`.
  It picks free ports, writes them to the gitignored `.env` and prints the
  URLs; `--clear` goes back to the defaults. Ports another worktree's `.env`
  claims, or any Docker container publishes (stopped ones too), count as
  taken, so two worktrees set up before either stack is up still get
  different ports. Without `.env` the stack uses the
  default ports above.
- **Removing a stack.** `./scripts/dev-teardown.sh` removes this worktree's
  stack for good: containers, volumes (its database too), the images built for
  it, and the ports in `.env`. Paseo runs it on its own when a workspace's
  worktree is archived (`worktree.teardown` in `paseo.json`), so archived
  workspaces don't leave stacks holding memory. Other worktrees' stacks are
  left alone.
- **One micro connector per machine.** It listens on port 8080 of the Docker
  VM's host network and registers a fixed mDNS name with the one docker-adapter,
  so a second connector clashes on that port and devices only find the first.
  `dev-ports.sh` therefore turns the connector off in the stack it sets up
  (`FKMTIME_MICRO_CONNECTOR=0` in `.env`). To move a real device to that stack,
  stop the connector in the other one (`docker compose stop micro_connector`
  there), set `FKMTIME_MICRO_CONNECTOR=1` and run `docker compose up -d` again.
- **Run the frontend with Vite's dev server, never `vite preview`.** A production
  build ignores `VITE_BACKEND_ORIGIN` and `VITE_WCA_ORIGIN`.
- **Sample data:** a real device needs the competition's Wi-Fi details set in
  Setup, and real cards assigned to people. Check that "Update devices" is what
  you want before a device connects.

## Checks

Run the checks for the part you touched — the same ones CI runs.

```bash
# backend
cd backend && npm run lint && npm run format:check && npm run build
npm run test:no-watch            # unit tests
npm run test:e2e                 # e2e; needs the test stack below

# frontend
cd frontend && npm run lint && npm run format:check && npm run build
npm run test:no-watch
```

Backend e2e tests need PostgreSQL and the dummy WCA services:

```bash
docker compose -f docker-compose-test.yml up -d
cd backend && npx prisma db push && npm run prisma:seed-test && npm run test:e2e
```

The test seed imports the competition the dummy WCA generates (invented
people, a two-day schedule starting the day the dummy WCA started), so the
schedule is "live" and WCA sign-in and sync see the same competition. Its id,
dates and accounts come from `GET $WCA_ORIGIN/dummy/generated`; tests read
them from there or from the seeded WCIF instead of hard-coding them. To pin
the dates, start the dummy WCA with `GENERATED_START_DATE=YYYY-MM-DD`;
restarting it moves the competition to the new day, so reseed afterwards.

Browser e2e tests (Playwright) start the backend and frontend themselves and
use the same test stack; `npm ci` in `backend` and `frontend` first:

```bash
cd e2e && npm ci && npx playwright install chromium
npm run typecheck && npm run format:check
npx playwright test               # or a single file: npx playwright test tests/auth.spec.ts
```

Prefer running the single test file you changed over the whole suite while
iterating; leave the full run to CI.

## Rules

- **Competition day is the priority.** Anything a judge, scrambler or delegate
  touches during a round must keep working when the network is flaky or a
  station reconnects. Think about those cases explicitly.
- **WCA regulations win.** Don't change how attempts, penalties, cutoffs or time
  limits are recorded without checking the regulations and the spec.
- **Schema changes** go in `backend/prisma/schema.prisma`, and the seed data in
  `backend/prisma/seed/` must still work afterwards. Dev and tests apply it
  with `prisma db push`. The image has no Prisma CLI: it applies SQL generated
  from the schema (`backend/scripts/schema-sql.mjs`) at boot
  (`src/db/apply-schema.ts`), and upgrades in place a database an instance
  pulled a new image onto mid-competition. A database an older image set up
  with `prisma db push` has no recorded version; it is adopted by matching its
  tables against each schema since the Prisma 7 upgrade
  (`npm run test:schema-history`, needs the git history). So keep changes additive: new
  tables, optional columns, columns with a default, new enum values. CI
  (`schema.yml`) fails a change that drops data or can fail on existing rows
  unless the PR has the `schema-data-loss` label. A rename loses the column's
  data: add the new column instead and copy across in code.
- **UI copy uses the user's task language**, not internal names — "Extra
  granted", not a status enum.
- **Name things the way people know them, never by id.** Rounds, groups and
  events read "Skewb, Round 1" or "3x3x3 Cube, Round 2, Group 3", never the
  WCA activity code (`skewb-r1`, `333-r2-g3`); people by name, never a
  database id or registration id. This covers every string a person reads:
  labels, toasts, errors, hints and the messages the backend returns. Use
  `activityName()` in the backend and `activityCodeToName()` from
  `src/lib/activities.ts` in the frontend. Don't call `activityCodeToName`
  from `@wca/helpers` directly: it throws for events it doesn't know (FTO,
  unofficial events). A code is fine only where the person has to type or
  match it, like typing the round code to confirm clearing a round.
- **The brand is "FKMTime"** — one word, exactly that capitalisation — in UI
  copy, docs, comments, test names, commits and PRs. Never "FKM", "FKM Time" or
  "Fkmtime". New code names follow it too (`CreateFKMTimeAccountForm`,
  `FKMTimeLogo`). Existing lowercase names that other things depend on stay as
  they are: `fkmToken` / `fkm_token` (devices read it), `fkmtime-*` storage
  keys, container and database names, repo names.
- **strictNullChecks is on** in the backend. Fix a possible `null` by
  deciding whether it can happen (handle it: 404, an error reply to the
  socket) or can't (throw a clear error, or use
  `findUniqueOrThrow`/`findFirstOrThrow`). Don't silence it with `!`. In
  tests, use `found()` from `src/test-utils/found` for a fixture the test
  knows is there.
- **Tests come with the change.** Bug fixes get a test that fails without the
  fix; new endpoints and socket events get e2e coverage in `backend/test/`.
- **No real data** in code, tests, fixtures, commits or PRs — no real
  competitor names, WCA IDs, emails or production dumps. Invent values.
- Match the style of the surrounding code; don't reformat files you aren't
  otherwise changing.

## Git and PRs

- Commits and PR titles use Conventional Commits:
  `type(scope): description` (`feat`, `fix`, `docs`, `refactor`, `test`,
  `chore`, …), imperative and lower-case.
- Branch names describe the change: `feat/round-result-after-last-attempt`,
  `fix/…`, `chore/…`.
- One logical change per PR. The description says why, how it was tested, and
  which spec it implements.
