# SPEC-023: Team admin access through FKMTime Auth

- **Status:** Implemented
- **Created:** 2026-12-20

## Problem

Earlier versions gave a fixed list of WCA accounts admin access and let
them import any competition. Changing the team required a release and
could leave former members with the admin role saved on a panel.

## Goals

- Let the FKMTime team administer every registered panel, including one
  awaiting its first import. Team members need no WCA link or local setup
  of their own.
- Let the team console decide who gets that access. Keep the existing
  WCA and password sign-ins available independently of the cloud.

## Non-goals

Moving all staff sign-in to the cloud, changing WCA sync, and providing
remote network access to a panel are separate changes.

## Design

### Sign-in

Show **FKMTime team sign-in** alongside **Sign in with WCA** and the
**Panel account** password form when the panel has its cloud credentials.
Reuse `FKMTIME_AUTH_URL`, `FKMTIME_AUTH_CLIENT_ID` and
`FKMTIME_AUTH_CLIENT_SECRET`. The existing `venue` token identifies the
panel itself and cannot sign a person in.

1. The backend starts an [OpenID Connect code flow](https://openid.net/specs/openid-connect-core-1_0.html#CodeFlowAuth)
   with the configured provider, scopes `openid profile email` and
   [PKCE with S256](https://www.rfc-editor.org/rfc/rfc9700.html#section-2.1.1).
   The browser calls `POST /auth/team/start` and keeps the returned proof
   in session storage. The provider redirects to the registered panel
   origin plus `/auth/team`. The tab sends the code, state and proof to
   `POST /auth/team/login`. The backend keeps the state, proof, nonce,
   callback and verifier in memory for ten minutes or one use. Restarting
   during sign-in requires another attempt.
2. The backend checks the return against that request and exchanges the
   code at `/api/auth/oauth2/token` with the verifier and client secret.
   Verify the ID token with an OIDC library using the configured issuer's
   `/api/auth/jwks` keys. Require EdDSA, the expected issuer, this panel's
   audience, a valid lifetime, matching nonce and a nonempty subject.
3. Require both `email_verified` and `fkm_team` to be boolean true.
   FKMTime Auth sets the latter for a team member with a passkey or
   two-factor sign-in enabled. On refusal, explain who can use team
   sign-in and leave the other choices available. A timeout or invalid
   response grants no access and changes no user.
4. Return the usual panel session. Keep secrets and cloud tokens out of
   the browser and logs. Discard the cloud tokens after verification.
   Do not request a WCA token or a refresh token.

### Who gets admin access

Use a separate user record keyed by the verified issuer and subject, with
an additive unique constraint. Keep the person's display name for logs and
label the account as a team account on Users. Even if the email or linked
WCA account matches an existing user, leave that user and their sessions
untouched. Only team sign-in can use this record. Block local changes to
its credentials and roles, including direct API calls.

Give this identity the existing `ADMIN` permissions. Use the same user and
token version checks for HTTP, sockets and actions that read roles from
the database. The panel session lasts at most eight hours, as today.
Removing a member blocks the next sign-in. An existing session can run
until expiry, including during an outage. A panel admin can end that
person's sessions immediately on the panel by bumping their token version.
Keep the user for attribution. Reconnecting with a revoked token fails.

### Competition access

Remove `ADMIN_WCA_USER_IDS` and both checks. Apply the usual organizer,
delegate and locally assigned role rules to WCA sign-in. A WCA import
requires the competition's organizer or delegate check. A team admin can
search and import through the existing public WCIF path for admins without
a WCA token. Private WCA operations still require WCA authorization.

## Rollout

Register each panel's callback in the team console and verify a local
admin can sign in before upgrading. An unconfigured panel keeps local and
WCA sign-in and has no global admin exception.

The old data does not distinguish an automatic WCA admin grant from a
manual one. On upgrade, once per database before serving requests, remove
only `ADMIN` from existing WCA-linked users and increment their token
versions atomically. Preserve other roles, local admins and history.
An account left with no role must qualify again or be refused. A panel
admin can explicitly restore a local grant through Users. Repeating startup
must preserve restored grants. See the [upgrade notes](../../README.md#upgrading-panels-to-fkmtime-team-sign-in).

## Acceptance criteria

- [ ] A team member without a WCA link can sign in to two separately
      registered panels, import on an empty one and use admin actions on
      an existing one. Each panel accepts only its own sign-in.
- [ ] Backend e2e tests reject an invalid signature, issuer, audience,
      expiry, state, nonce, verifier, replay, unverified email, missing or
      false team claim and a panel service token. No account is elevated.
- [ ] A WCA session for the same person gains no extra rights. A WCA user
      outside the competition cannot import it. Organizers, delegates,
      assigned staff and local admins retain their ordinary access.
- [ ] An upgrade test covers old sessions, mixed roles, a manually
      restored grant and a second startup.
- [ ] Removal from the team prevents a new session. Expiry and local
      revocation end HTTP access and disconnect sockets on the next sweep.
- [ ] Browser tests cover success, refusal, cancellation, an unavailable
      cloud and an unconfigured panel. Password sign-in and valid existing
      sessions work offline.
