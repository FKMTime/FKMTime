# SPEC-018: Router Bluetooth status next to auto setup

- **Status:** Implemented
- **Created:** 2026-12-01
- **Related:** FKMTime/fkm-monorepo#20 (router Bluetooth runbook),
  SPEC-008 (in-memory device state pushed to the Devices page),
  FKMTime/micro-connector (`src/bluetooth.rs`, `src/socket/`, `unix-utils`)

## Summary

Auto setup writes the venue Wi-Fi details to stations over Bluetooth. On the
router (a Raspberry Pi 4 on OpenWrt) the Bluetooth chip sometimes dies, for
example after a warm reboot, and only a power cycle brings it back. Auto setup
then silently does nothing, and the panel still shows it running.

The connector already asks BlueZ for an adapter on every pass. It will tell
the backend what it found, in a new fire-and-forget unix-socket message
`ConnectorStatus { bluetooth }`. The backend keeps the latest value in memory
and adds it to the `autoSetupStatus` event the Devices page already gets. When
auto setup is on and Bluetooth isn't responding, the page shows a banner next
to the Auto setup button that tells the organiser what to do:

> Auto setup can't reach new stations: Bluetooth on the computer running
> FKMTime isn't responding. On the FKMTime router, unplug it for 10 seconds
> between groups. Anywhere else, check its Bluetooth adapter.

The check works on any Linux host with BlueZ, not only the OpenWrt router,
so the text doesn't assume the router.

No database change, and no firmware change. Every mix of old and new
connector, backend and frontend keeps working. Without the new message the
panel behaves as it does today.

## Problem

When the router's Bluetooth chip stops answering:

- `hciconfig hci0` shows the adapter `DOWN` with an all-zero BD address.
- BlueZ lists no adapter.
- The kernel log shows `BCM: failed to write update baudrate (-110)` and
  `Reset failed (-110)`.

The connector logs `No adapters found` every 5 s, but that goes to the
router's logs, which organisers never read. In the panel, auto setup counts
down as usual, stations in setup mode never get the Wi-Fi details, and the
organiser can't tell a dead chip from a station that's out of range. They
usually find out after adding every station by hand. The fix takes ten
seconds once someone knows about it: a power cycle. The runbook has the
details.

The connector has a second blind spot. If `adapters()` fails while it starts,
for example because BlueZ isn't up yet at boot, `start_bluetooth_task` logs
`No bluetooth adapter found!` and returns. The Bluetooth task never starts
and never retries, so auto setup does nothing until the connector restarts.

## Goals

- While auto setup is on, the Devices page says when the router's Bluetooth
  isn't working, and what to do about it.
- No false alarm: nothing shows when the state is unknown (older connector,
  connector disconnected, no report yet) or when Bluetooth is turned off on
  purpose.
- The parts ship in any order.

## Non-goals

- Recovering the chip automatically (resetting the UART, reloading the
  driver). Only a power cycle has been seen to work, and it takes the venue
  Wi-Fi and the backend down with it. The organiser has to pick the moment.
- Showing which stations auto setup reached, or why one write failed.
- A general connector health page. `ConnectorStatus` can carry more fields
  later. This spec only adds `bluetooth`.
- A warning on Home or anywhere but the Devices page. Auto setup is only
  started from there.
- A software reset before reporting `no_adapter` (`hciconfig hci0 reset`,
  or rebinding the UART driver). Only a power cycle has been seen to bring
  the chip back.
- A `powered_off` state. An adapter BlueZ lists but that is powered off
  (rfkill, or `Powered: false`) counts as `ok` and its scans fail. That
  hasn't been seen on the router.
- A warning while auto setup is off. Organisers spend most of setup on the
  Devices page, and a warning about a feature they aren't using is noise.

## Design

### Connector (FKMTime/micro-connector)

**States** (`BluetoothState`, serialised in snake_case):

| State | When |
|---|---|
| `ok` | BlueZ lists at least one adapter (or, on macOS, the docker-adapter API answers) |
| `no_adapter` | `Manager::new()` or `adapters()` fails, or returns no adapter |
| `disabled` | `NO_BT` is set, so the Bluetooth task never runs |

**Checking.** The state is checked every 5 s, whether auto setup is on or
not, so it's already known when the organiser switches auto setup on. Each
check is one `adapters()` D-Bus call with no scan, so it's cheap.

- `bluetooth_task` looks the adapter up again on every 5 s tick instead of
  once before the loop. A dead chip mid-run then shows up as `no_adapter`
  even while auto setup is off. Today a failed `start_scan` returns from the
  task, and the outer loop finds no adapter on the next pass.
- `start_bluetooth_task` no longer gives up when `adapters()` fails at
  startup. It reports `no_adapter` and runs the same retry loop as when the
  adapter disappears later. This fixes the boot-order blind spot above.
- A failed scan or write with an adapter present stays `ok`. That's a
  station problem, not a router problem.
- docker-adapter mode (macOS dev) reports `ok` once the adapter API answers.
  It only exists for development, so it gets no finer state.

**Sending.** New `UnixRequestData::ConnectorStatus { bluetooth }` in
`unix-utils` (`request.rs`), camelCase JSON like the other requests:

```json
{ "type": "ConnectorStatus", "data": { "bluetooth": "no_adapter" } }
```

- It has no tag and no reply is awaited, like `StationLink`. It's written
  straight to the socket instead of going through the request queue, so a
  backend that was away gets only the current state, not older ones queued
  meanwhile.
- It's sent when the state changes, and again on every new unix-socket
  connection. The last state lives in `SharedAppState`, and
  `inner_socket_task` writes it right after `UnixStream::connect` succeeds.
  The state then survives a backend restart without a timer.
- It's never sent before the first check, so a connector that just started
  doesn't report `ok` before it knows.
- `is_quiet` doesn't include it. It's rare, and the change is worth a line in
  the connector log.

### Backend

- `parsePacket` handles `ConnectorStatus`. It replies `Empty` without
  logging the reply, like `StationLink`, and passes the data to
  `SocketService.handleConnectorStatus`.
- A small in-memory `ConnectorStatusService` keeps `bluetooth` and the
  socket it came from. A value it doesn't know (a newer connector's state)
  is stored as `null`, so the panel never shows something it can't explain.
- When that socket closes or errors, the state goes back to `null`
  (unknown). A dead connector doesn't leave behind a stale `no_adapter`, or
  a stale `ok`.
- `ConnectorStatusDto` is a plain interface like the other socket DTOs, which
  have no validation of their own. The service checks the value: a missing or
  malformed `bluetooth` is stored as `null` too.

### Socket.io

`autoSetupStatus`, which the Devices page gets on `joinDevices` and on every
auto setup change, gains a field:

```ts
{ remainingMs: number | null, durationMs: number, bluetooth: 'ok' | 'no_adapter' | 'disabled' | null }
```

The backend sends `autoSetupStatus` to the `device` room again whenever
`bluetooth` changes. That's the event the page already listens to, so it
needs no new event. An older frontend ignores the extra field.

### Frontend (Devices page)

- `Devices.tsx` keeps `bluetooth` from `autoSetupStatus` next to `endsAt`.
- When auto setup is on and `bluetooth === 'no_adapter'`, an inline warning
  `Alert` (the existing shadcn component, amber like the weak-signal icon)
  shows next to the Auto setup button, above the device list:
  - Title: "Auto setup can't reach new stations"
  - Text: "Bluetooth on the computer running FKMTime isn't responding."
  - Hints, as a short list under it:
    - "On the FKMTime router: unplug it for 10 seconds, then plug it back
      in. Wi-Fi and FKMTime restart with it, so do it between groups.
      Stations reconnect by themselves."
    - "On another computer: check that its Bluetooth adapter is plugged in
      and turned on."
  - The panel doesn't know which machine it's on, so it shows both hints.
    The connector could tell later if one turns out to be noise.
- Nothing shows for `ok`, `disabled` or `null`. `disabled` is a deliberate
  setup (`NO_BT`, or a deployment without Bluetooth), not a fault.
- In that same case only (auto setup on and `no_adapter`), the Auto setup
  button gets a still amber dot instead of the pulsing one, so the problem
  is visible even when the banner is scrolled off on mobile. While auto setup
  is on in any other state, the dot pulses as it does today.
- The banner goes away by itself when the state turns `ok` (after the fix
  the connector reconnects and reports it) or auto setup ends.

### Compatibility

| Connector | Backend | What happens |
|---|---|---|
| old | new | No `ConnectorStatus` arrives, so `bluetooth` stays `null` and there's no banner: today's behaviour. |
| new | old | `parsePacket` falls through to `else`, logs `Unknown request type` and sends **no reply**. The connector doesn't wait for one (`send_async_request`), so nothing blocks. The cost is one error line per state change or reconnect, not per tick. |
| new | new | As designed. |
| any | any, old frontend | The extra `bluetooth` field is ignored. |

Old connectors keep their startup blind spot until they're updated. That's
a connector fix and doesn't depend on the backend.

## Acceptance criteria

- [x] Connector: `ConnectorStatus { bluetooth: "no_adapter" }` serialises to
      the JSON above, and each state to its snake_case string (unit test).
- [x] Connector: the state goes from `ok` to `no_adapter` when the adapter
      lookup fails or returns nothing, and back to `ok` when it succeeds again
      (unit test over the state function, adapter lookup faked).
- [x] Connector: the status is sent once per change and again after every
      reconnect to the backend, and never before the first check (unit test on
      the socket task with a fake socket).
- [x] Connector: with `adapters()` failing at startup, the Bluetooth task keeps
      retrying, and once it succeeds auto setup runs (unit test, or manual check
      on the router with `bluetoothd` started after the connector).
- [x] Connector: with `NO_BT` set it sends `disabled`.
- [x] Backend: `ConnectorStatus` updates the stored state and replies `Empty`.
      An unknown `bluetooth` value is stored as `null`. Closing the sending
      socket resets the state to `null` (unit tests in `socket.server.spec.ts`).
- [x] Backend: `autoSetupStatus` carries `bluetooth` on `joinDevices`, and goes
      out again to the `device` room when it changes (unit test).
- [x] Frontend: the banner and amber dot show only for auto setup on +
      `no_adapter`, and hide for `ok`, `disabled`, `null` and auto setup off
      (component test).
- [x] e2e: a fake connector on the unix socket sends `no_adapter`, auto setup
      is switched on, and the banner appears. The socket closes and the banner
      goes away (Playwright, station socket helper).
- [ ] Manual, on a router: with the chip in its dead state (see the runbook),
      the banner appears within ~10 s of switching auto setup on. After a power
      cycle it's gone.

## Rollout

No migration, no firmware change.

1. **Backend and frontend** first. They're testable with the e2e socket
   helper sending `ConnectorStatus`. With today's connector nothing changes.
2. **Connector.** Older backends log `Unknown request type` once per change
   and carry on.

To revert, roll back either part on its own: the panel goes back to showing
nothing.
