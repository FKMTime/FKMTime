# Specs

Specs describe a change before it is built: what problem it solves, what it
must do, and how we will know it is done. They are written for both people and
AI agents, so an agent can pick up a spec and implement it without a long
back-and-forth.

## When to write one

Only big features need a spec: new functionality that spans several parts of
the system (backend, frontend, station firmware, connectors), changes the
database or the socket.io protocol, or changes how a competition runs on the
day. Bug fixes, small improvements, refactors and dependency bumps don't — the
PR description is enough.

## Naming

```
SPEC-NNN-short-kebab-slug.md
```

- `NNN` is exactly three digits: `SPEC-007-…`, not `SPEC-7-…`.
- Take the next free number on `main` when you start the spec.
- The id is what everyone cites — in PRs, commits, code comments and other
  specs. Don't renumber a spec once it has been merged.

Two branches can pick the same number at the same time. The
[Specs workflow](../../.github/workflows/specs.yml) fails when two files share
an id; if it fails on your PR, take the next free number.

## Writing one

Copy [`SPEC-000-template.md`](SPEC-000-template.md) and fill it in. Leave out
sections that don't apply rather than writing "N/A".

Update `Status` as the spec moves:

| Status        | Meaning                                        |
|---------------|------------------------------------------------|
| `Draft`       | Being written or discussed                     |
| `Accepted`    | Agreed on, ready to build                      |
| `Implemented` | Shipped; the spec now describes how it works   |
| `Superseded`  | Replaced — link the spec that replaces it      |

The PR that implements a spec sets it to `Implemented`, in the spec and in
the index below, rather than a follow-up PR. If the work ships across several
PRs, the last one does.

## Mockups

Clickable design mockups, for trying options before building them, live in
[`mockups/`](mockups/README.md). A pull request that adds one gets a preview link.

## Index

| Id | Title | Status |
|----|-------|--------|
| [SPEC-001](SPEC-001-head-to-head.md) | Head-to-head rounds | Implemented |
| [SPEC-002](SPEC-002-extras-for-all-attempts.md) | Extras for all attempts so far | Implemented |
| [SPEC-003](SPEC-003-frontend-data-fetching.md) | Shared data fetching in the frontend | Implemented |
| [SPEC-004](SPEC-004-attendance-tags.md) | Attendance tags: left early, replaced by, no-show for the day | Implemented |
| [SPEC-005](SPEC-005-later-rounds-after-dnf-ruling.md) | Removing later-round results after a DNF ruling | Implemented |
| [SPEC-006](SPEC-006-results-destinations.md) | Sending results where the WCA says, and running rounds in WCA integrated live results | Implemented |
| [SPEC-007](SPEC-007-station-custom-round.md) | Stations running a different group from their room | Implemented |
| [SPEC-008](SPEC-008-station-wifi-signal.md) | Station Wi-Fi signal on the Devices page | Implemented |
| [SPEC-009](SPEC-009-live-device-logs.md) | Live device logs for admins | Implemented |
| [SPEC-010](SPEC-010-station-last-error.md) | A station's last error, and how to fix it, on the Devices page | Implemented |
| [SPEC-011](SPEC-011-server-logs.md) | Server logs for admins, replacing Dozzle | Implemented |
| [SPEC-012](SPEC-012-station-tutorial-mode.md) | Tutorial mode for a station | Implemented |
| [SPEC-013](SPEC-013-group-delegate-access.md) | Delegate access for one group | Implemented |
| [SPEC-015](SPEC-015-no-free-delegate-alert.md) | Warning when no delegate is free for a group | Implemented |
| [SPEC-016](SPEC-016-stage-lead-rooms.md) | Stage leads for one room | Implemented |
| [SPEC-017](SPEC-017-live-solving-forecast-and-records.md) | Live solving with avatars, a forecast, record tags and live penalties | Implemented |
| [SPEC-018](SPEC-018-router-bluetooth-status.md) | Router Bluetooth status next to auto setup | Implemented |
| [SPEC-019](SPEC-019-result-detail-page.md) | Result detail page | Implemented |
| [SPEC-020](SPEC-020-unfinished-scorecards-in-double-check.md) | Unfinished scorecards in double check | Implemented |
| [SPEC-021](SPEC-021-station-as-card-scanner.md) | A station as the card scanner on Assign cards | Implemented |
| [SPEC-022](SPEC-022-venue-screens.md) | Venue screens controlled from the panel | Implemented |
| [SPEC-023](SPEC-023-team-admin-sign-in.md) | Team admin access through FKMTime Auth | Implemented |
| [SPEC-024](SPEC-024-find-replacements.md) | Finding a replacement judge or scrambler | Implemented |
