# Website requests → encrypted Matrix → Hub

This opt-in integration connects the existing Zenith deployment-map form to a
room-backed Requests inbox. The website remains authoritative for its submitted
form record. Matrix is transport; the Hub's existing receiver admits the
normalized `zn:Request`. The bot is the transport sender, not proof of the
customer's identity. No new ontology class, tag, Case, acceptance or execution
authority is introduced.

## Ownership and networking

1. The website commits its original form record and a bound delivery outbox row
   atomically. Existing duplicate-submission, abuse controls and email behavior
   remain owned by the website.
2. A persistent local relay claims that outbox over authenticated HTTPS, encrypts
   the bounded, website-formatted text and sends it as the dedicated bot.
3. The existing Hub receiver decrypts it and admits one Request to the configured
   Inbox. Work → Requests unifies these room-backed inboxes.
4. The relay acknowledges only **Matrix acceptance**. A website receipt does not
   prove Hub admission, execution, Case closure or a response to the customer.

The local relay polls outbound. Vercel needs no direct connection to a private
Tailscale homeserver and holds neither the Matrix access token nor crypto keys.
Do not expose an existing Tailscale listener or reuse another application's
gateway. A persistent worker elsewhere can use the same contract if it has its
own explicitly provisioned Matrix identity and approved network access.

## Cross-repository contract

Producer: `zenith-landing/src/lib/website-requests-contract.ts` and
`src/server/website-requests-outbox.ts`. Endpoint:
`POST /api/requests/relay/v1`, dedicated bearer token, no browser credential.
The exact synthetic producer fixture is copied to
`tests/requests/fixtures/website-relay.v1.json`; changing the contract requires
review and tests on both sides.

- `claim` optionally targets a submission UUID; a lease pins source form,
  submission UUID, original time, destination, transaction ID, formatted text and
  UTF-8 SHA256. Empty/not-yet-eligible queues return 204.
- `ack` includes the exact lease, submission, destination and returned event ID.
  A successful receipt says `matrix_accepted`.
- A targeted claim can recover an already acknowledged receipt. An expired lease
  must be reclaimed for the same pending submission; it must not advance to a
  different customer request after an ambiguous outcome.
- Matrix transaction IDs are deterministic from the submission UUID. The local
  journal pins endpoint, room, sender, device and access-token digest and saves
  the exact encrypted content before sending. Lost replies replay the same
  ciphertext and transaction; they do not re-encrypt or log in again.
- Token/device/destination changes fail closed for an existing relay directory.
  Do not work around this by deleting its journal, crypto store or pending file.
  Reconcile any uncertain send first.

The new contract is additive and disabled by default. Existing Hub setup,
connections, database records, Matrix sessions and stores need no migration.
The website adds an outbox table through its own reviewed database migration;
existing submissions are not automatically backfilled.

## Explicit local launcher

Provision a dedicated non-admin Matrix user and one persistent device, invite it
only to the approved encrypted Requests room, and retain its session and native
crypto store outside the repository. Do not reuse an operator's session. Confirm
the existing bot/account before creating another.

Create an owner-only directory (0700) containing two owner-only files (0600).
These examples contain no live credentials or machine-specific paths.

`config.json`:

```json
{
  "schema": "zenith.hub-website-requests-relay.v1",
  "websiteOrigin": "https://zenith-research.ca",
  "matrixOrigin": "https://matrix-relay.example.com",
  "roomId": "!syntheticRequests:matrix.example.com",
  "senderUserId": "@website-requests:matrix.example.com",
  "deviceId": "WEBSITEBOTDEVICE",
  "allowPrivateMatrixHost": false
}
```

Set `allowPrivateMatrixHost` only for an explicitly approved private homeserver
origin such as a tailnet HTTPS origin. Credentials remain in `credentials.json`:

```json
{
  "relayToken": "<dedicated 32-byte base64url website relay secret>",
  "matrixAccessToken": "<dedicated bot device access token>"
}
```

Do not put credentials in command arguments, logs, browser storage or source.
Use the Node version required by the Hub. From this repository:

```sh
node scripts/requests-website-relay.mjs --directory /private/relay --once --submission <synthetic-submission-uuid>
node scripts/requests-website-relay.mjs --directory /private/relay --run
```

The first command qualifies one specific synthetic submission. The second
explicitly enables polling for newly queued submissions; it is not installed as
a launch service automatically. `--allow-loopback-website` permits a local
website preview on `http://127.0.0.1:<port>` only. Matrix remains HTTPS and
encrypted. Use separate preview credentials/configuration.

The directory contains a persistent native Matrix store, a stable kernel-backed
operation lock, an identity binding, an optional unresolved `pending.json`, and
receipts keyed by submission UUID. Preserve the entire directory on upgrade.
The same kernel-backed lock prevents concurrent relay processes. The native
store has its own single-owner protection. Output includes delivery state and
public IDs only; errors do not print submitted content or secrets.

## Qualification and activation

Run `node --test tests/requests/website-relay.test.mjs` for contract and retry
fixtures. The existing `tests/matrix/peer-crypto.test.mjs` additionally exercises
real persisted native encryption between distinct fixture users.

Before production activation:

1. Review the website outbox migration and deploy with forwarding disabled.
2. Confirm the approved bot, device, encrypted room and exact destination on both
   sides; retain separate credentials and back up key stores through their owner.
3. Submit only synthetic company/contact data through a preview form with email
   delivery disabled. Target its UUID with `--once --submission`.
4. Verify the event in Matrix, its successful decryption/admission in Work →
   Requests, original source attribution and exactly one stored Request.
5. Repeat the same submission idempotency key, retry a lost acknowledgement and
   refresh the Hub; verify that no second Matrix event or Request is created.
6. Only then explicitly activate production outbox capture and a supervised
   persistent relay. The one-shot test does not authorize forwarding real
   customer records or sending replies.

If the local relay or Hub is offline, retain queued submissions. Do not report
those as delivered or compensate by sending another copy manually.

## Reviewed source-origin changes

The internal `transitionWebsiteRelayOrigin` operation explicitly changes only
the website origin and its relay credential. It rejects unresolved sends, holds
the existing kernel lease, records a recoverable transition and retains all
completed receipts and native crypto files. Incomplete transitions block sending.
The target must be HTTPS; the bot, Matrix token, room and device stay pinned.
This operation has fixture qualification but has not changed the live bot origin.

Provider correction: a new Neon database is not authorized for the preview.
The website’s existing SQL implementation is retained pending the separately
reviewed queue path; no production submission or data is removed.

The [protected Queue preview](website-queue-preview.md) adds a separate database-free transport. It preserves the SQL lease wire and stored outbox records; no production migration or forwarding activation is implied.
