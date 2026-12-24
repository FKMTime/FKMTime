# FKMTime

## What is FKMTime?

FKMTime is a system for running speedcubing competitions without scorecards! 

Documentation is available [here](https://fkmtime.github.io/docs).

## Important information

**FKMTime is currently in the testing phase. For now, in accordance with WCA regulations, scorecards are still used in parallel with the system.**

## Upgrading panels to FKMTime team sign-in

WCA sign-in no longer grants admin access automatically. The upgrade
keeps existing WCA roles and sessions, including admin access granted by
earlier versions. Removing someone from the FKMTime team leaves their
separate WCA access intact. Review **Users** on each panel and remove
any admin roles that are no longer needed.

To enable **FKMTime team sign-in**, register each panel in the team
console under **Fleet → Venue panels**. Include the exact return address
for each panel origin, for example `https://panel.example.test/auth/team`.
Set `FKMTIME_AUTH_URL` to the cloud origin and configure that panel's
`FKMTIME_AUTH_CLIENT_ID` and `FKMTIME_AUTH_CLIENT_SECRET` on the backend.
A panel already using cloud sync reuses those credentials. Check its
registered return addresses as well.

Team members need a verified account with a passkey or two-factor sign-in.
Removing a member blocks new team sign-ins. Sessions already open can last
up to eight hours. To end them sooner on a panel, an admin can choose
**Users → End team sessions** for that member. Panel accounts work offline.
A team member importing without WCA credentials gets the public WCIF.

## Running the bundled demo (nginx reverse proxy, dummy WCA)
This stack runs the production images behind nginx, but signs in against the dummy WCA services, which let anyone sign in as any of their accounts. Use it to try FKMTime, never for a real competition.

It can be accessed remotely if `TOKEN` env var is passed to docker-compose (modify docker-compose-bundled.yml file to set your own token)
To get token use `https://panel.fkmtime.com`

```bash
docker compose -f ./docker-compose-bundled.yml pull && docker compose -f ./docker-compose-bundled.yml up
```

Signing in works at `http://localhost`. If you open the demo at another address, pass it when starting the stack, e.g. `DEMO_ORIGIN=https://demo.example.com`; separate several with commas.

## Bluetooth auto setup on macOS (development)

The micro connector uses Linux D-Bus for Bluetooth, which containers on macOS
cannot reach. Run [docker-adapter](https://github.com/filipton/docker-adapter)
natively instead; the connector finds it at `host.docker.internal:3127`.

```bash
./scripts/docker-adapter.sh
```

The script downloads the adapter on first run. Keep it running, and allow
Bluetooth for your terminal in **System Settings → Privacy & Security →
Bluetooth**.

Start the adapter **before** `docker compose up`: the connector looks for it
only at startup. If the stack is already running, restart the connector with
`docker compose restart micro_connector`.

Only one dev stack on a machine can run the micro connector. A second stack
set up with `./scripts/dev-ports.sh` (to run several worktrees at once) leaves
it out; see "Running the app" in `AGENTS.md`.

## License

Licensed under the [PolyForm Strict License 1.0.0](LICENSE): you may use the
software for noncommercial purposes, but you may not distribute it, change it,
or build new works on it.

The panel includes third-party software under its own licenses, see
[third-party-notices.txt](frontend/public/third-party-notices.txt).
