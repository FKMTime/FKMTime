# SPEC-021: A station as the card scanner on Assign cards

- **Status:** Implemented
- **Created:** 2026-12-09
- **Related:** FKMTime/firmware#59 (card mode on the station), FKMTime/micro-connector#35
  (forwarding the packets), SPEC-012 (tutorial mode, the other mode that takes a station off
  timing)

## Problem

Assigning cards on Persons → Assign cards needs a USB card reader that types the card's number
into the Card ID field. Not every team brings one, it has to be plugged into whichever laptop is
at the desk, and a phone or tablet can't take one at all. Every team does have a box of
stations, each with a card reader and a screen.

The USB reader also stores whatever number it types. A reader configured differently from the
stations (byte order, hex or decimal) assigns every card under a number the stations never
read, and nobody notices until the first round. With secure RFID on, every card also has to be
signed on a station afterwards, in a second pass through the whole box.

## Goals

- Assign cards from any device that runs the panel, phones included, with only a station.
- One click in the panel per card (pick the person), plus the tap.
- The station shows who the card is for, so whoever holds the card can check before tapping.
- The stored number is the one stations read, by construction.
- With secure RFID on, the same tap signs the card.
- A station never stays stuck in card mode: a closed tab, lost Wi-Fi or a backend restart puts
  it back to timing on its own.

## Non-goals

- Attendance devices as scanners. Card mode is for stations only.
- Unassigning or replacing a card from a station.
- More than one station per panel tab.
- Picking the next person automatically after an assignment: people reach the desk in random
  order, so the organizer picks each one.

## Design

### Panel

A "Card scanner" select sits in the search's row, on the right above the person panel (on a
phone, above the search). Its options are "Card reader on this computer" (the default, which
works as before) and the stations grouped by room. A station that can't be picked is disabled,
with the reason in brackets: "(offline)", "(needs a firmware update)", "(a solve is in
progress)", "(used by <user> for cards)".

With a station picked and a person selected, the Card ID input gives way to "Tap Tobin's card
on Station 1". "Type the card ID instead" brings the input back for a card that won't read.
The panel doesn't copy the station's screen. After an assignment the panel shows "Card
assigned to Tobin Ashgrove. Pick the next person." A card that belongs to someone else shows
"This card is already assigned to Lena Vortmann." A station that drops off shows a warning with
the typed fallback. When everyone has a card, the session ends and the station goes back to
timing.

### Backend

- Sessions live in memory, keyed by the station's `espId`: the device, the user, their socket,
  the picked person and the last assignment. The lease makes losing them on a restart harmless.
- `GET /device/card-assign` lists the stations for the picker, each with
  `cardAssign: { available, reason?: "offline" | "firmware" | "solving" | "inUse", usedBy? }`.
  Any signed-in user can call it, like the Persons pages. `GET /device` gets the same field.
- `PUT /device/:id/card-assign` `{ personId: string | null }` starts card mode or changes the
  person. It answers 409 when another user holds the station, or when the station is offline,
  runs firmware without card mode, or has a solve in progress. `DELETE /device/:id/card-assign`
  ends it.
- The panel joins the socket.io room `card-assign-<deviceId>` (`joinCardAssign`). That
  connection is the lease: when it drops, the session ends 10 s later unless the same user
  reconnects. While a session is active, the backend sends `CardAssignMode` again every 30 s
  with a 90 s lease.
- A station is online when a `CurrentTimeInfo`, `DeviceConnected`, `StationLink` or
  `AssignCard` came from it in the last 30 s. An idle station sends a status packet every 5 s,
  which the connector turns into `CurrentTimeInfo`, and card mode keeps sending it.
- Card mode needs firmware `CARD_ASSIGN_MIN_FIRMWARE` (3.5.8) or later. A dev build counts as
  supported, and a station that never reported its version doesn't.
- `AssignCard` assigns through the same code as `PUT /person/:id`, so the rules are the same: a
  card held by someone else is refused, and a card already held by this person is a success.
  It emits `cardAssignedOnDevice { deviceId, personId, personName }` or
  `cardAssignFailed { deviceId, reason, otherPersonName? }` to the session's room.
- A phone id (64 bits with the top bit set) is refused with "Phone, not a card" and
  `cardAssignFailed` reason `phone`, whatever `signed` says: phones are found through their
  linked key, never as a person's card.
- A repeated tap is a success. The station resends its request after a reconnect, so the same
  card within 60 s of the station's last assignment, still held by that person, gets the same
  answer and no second event.
- The station's lines are translated into the competition's default locale: "Assign card to",
  "Card mode", "Pick in panel", "Card assigned", "Card taken by", "Card not signed",
  "Phone, not a card".

### Packets

Backend → connector, untagged:
`{"type":"CardAssignMode","data":{"espId":1,"enabled":true,"line1":"Assign card to","line2":"Tobin Ashgrove","leaseSeconds":90}}`.
`enabled: false` ends card mode.

Connector → backend, tagged:
`{"type":"AssignCard","tag":7,"data":{"espId":1,"cardId":"3735928559","signed":true}}`.
The answer is `AssignCardResp` with `{ line1, line2 }`, or an error. `signed: false` (secure
RFID on, signing failed) is answered with "Card not signed".

### Station

The station enters card mode only when idle, shows the two lines, and leaves on its own when
90 s pass without a refresh. A tap sends the card to the backend instead of starting a solve.
With secure RFID on, it signs the card first. It shows the answer for 2 s, then the mode's
lines again. The config menu still opens, so a station can always be recovered by hand.

## Acceptance criteria

- [x] With "Card reader on this computer" picked, Assign cards works as before.
- [x] Picking a station and a person puts the station in card mode with the person's name.
- [x] A tap assigns the card, shows it in the panel and moves on to "Pick the next person".
- [x] A card held by someone else is refused, with the other person's name on both sides.
- [x] A repeated tap after a lost reply is answered as a success, once.
- [x] Stations that are offline, on old firmware, mid-solve or held by another user are disabled
      in the picker, with the reason.
- [x] Closing the tab returns the station to timing within the lease.

## Rollout

The firmware ships card mode in 3.5.8, and the connector forwards the new packets. Until a
station runs 3.5.8, the picker shows it as "(needs a firmware update)". An older connector
only logs the unknown packets. No database migration: sessions live in memory.

## Open questions

- None.
