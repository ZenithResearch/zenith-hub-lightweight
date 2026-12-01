# Matrix device verification and key sharing plan

Status: responder-first development candidate implemented, 2026-11-26.
See [the specific implementation](matrix-messaging-implementation.md) for completed
work and qualification. The installed default and live device remain unchanged;
real-client and live-store rollout gates still apply.

Enable the Hub to verify another device belonging to the same Matrix account and
exchange room-session keys in either direction. Preserve the current login,
device identity, healthy crypto store, existing room/DM sending and connection
bindings. Recovering old messages and repairing/importing legacy stores are out
of scope. The dismissed historical entries need no further work.

## Current implementation and gaps

The Hub uses `@vector-im/matrix-bot-sdk` 0.11.0-element.0 with pinned native
`@matrix-org/matrix-sdk-crypto-nodejs` 0.7.0. Its private worker owns persistent
SQLite keys. The parent owns authenticated, restricted HTTP transport. The
floating messenger receives bounded public views through Hub APIs.

`src/lib/matrix/sdk-engine.mjs` exposes sync, encryption and decryption;
`engine.mjs` and `worker.mjs` carry those operations across the process boundary.
The installed native declarations expose device trust observations, but no SAS
verification workflow or explicit request/forward controls for this feature.
The [upstream Node binding manifest](https://github.com/matrix-org/matrix-rust-sdk-crypto-nodejs/blob/main/package.json)
inspected on this date also identifies itself as 0.7.0;
there is no established drop-in upgrade for this plan. The underlying
[Rust SDK supports interactive verification](https://matrix-org.github.io/matrix-rust-sdk/matrix_sdk/encryption/verification/index.html),
which is a feasibility lead, not proof of Node binding or store compatibility.

Crypto synchronization currently happens during conversation operations.
Separately, `src/lib/setup/matrix-client.mjs` calls `/sync` for invitations.
Those paths need one device-scoped delivery owner before adding interactive
verification. A second consumer must not discard or acknowledge to-device events
outside the crypto machine.

Current native tests prove encrypted exchange between two different users and
key continuity across reopen. They do not prove same-account device verification,
verified forwarding, cross-signing or real-client interoperability.

## Hypha audit requirements

The [Astra 6.2 Hypha audit](matrix-hypha-verification-audit.md) found reusable SAS
experience and regressions, but no qualified two-way requested-forwarding path or
compatible Hub backend. Keep the native/store gate. Add these requirements:

- Separate SAS completion, exact peer trust and server cross-signing status.
- Enforce policy before native encryption: own-identity verification can request
  missing cross-signing/backup secrets, and automatic forwarding can serve more
  than verified own devices. Do not enable either behavior as a shortcut.
- Display and bind the actual incoming sender/device/fingerprints. Binding a
  request for cancellation must not imply consent to verify it.
- Keep one device-lifetime event owner, rearm sequential flows, surface remote
  cancellation/expiry and ignore late callbacks from terminal generations.
- Carry native to-device transaction IDs unchanged to HTTP. The current bot
  adapter regenerates them; test lost-response retries separately from chat sends.
- Test actual A↔B requested forwarding and refusal of both device C and a
  previously served cross-account peer. Callback mocks and normal encryption
  alone do not qualify this feature.

## Boundaries and preservation

| Owner | Authoritative state |
| --- | --- |
| Existing private credential store | Matrix access token and session binding |
| Native crypto worker and its store | Device identity, private keys, Olm/Megolm sessions, verified trust and active cryptographic verification state |
| Device-scoped sync coordinator | One delivery cursor and SDK outgoing-request processing, committed in the correct order |
| Hub controller | Origin/CSRF checks, current account/device/credential binding, bounded actions and operational results |
| Hub application database | Only necessary workflow metadata: operation ID, public target references/fingerprint, state, timestamps and outcome; no second trust authority |
| Shared UI | Public device views and transient comparison UI; cached presentation never grants trust or key access |

Keep existing connection and conversation contracts readable. Add separate,
versioned device/verification contracts and typed worker operations. Do not
expose generic native-method execution, arbitrary to-device sending or raw key
export through an API. Expand the parent transport allowlist only for required,
validated SDK requests. Recheck the exact endpoint, account, device, public key
binding and credential generation before each effect.

Private keys, access tokens, cross-signing secrets and SAS protocol secrets stay
out of application objects, browser storage, logs and Hermes page context. Only
the human comparison values reach the verification UI, transiently. Exclude the
whole verification surface from page-context injection. No ontology changes are
needed for these operational controls.

## 1. Qualify the native capability and store path

First deliver a disposable same-account, multi-device fixture and a capability
report. Prefer extending the existing native Rust binding so cryptography and
storage keep their current owner. Delegate SAS and trust decisions to upstream
SDK implementations; do not implement the cryptographic protocol in Hub code.

The candidate must demonstrate:

- Device inventory, exact public fingerprints and SDK-derived trust states.
- SAS initiation and response, comparison, confirmation, cancellation and expiry.
- Verification when no cross-signing master exists, or an explicit explanation
  that this cannot be supported without a separate identity-setup feature.
- Controlled room-key requests and forwarding in both directions, including
  the SDK's automatic behavior during sync and encryption.
- Durable trust, identity and room-session continuity after restart.
- A policy that can enforce verified own-device forwarding before a key leaves
  the worker; a UI check after SDK auto-sharing is insufficient.

Prove store compatibility on consistent offline fixture copies before touching
live storage. Select and pin immutable native source/build revisions, platform
binaries, sizes and hashes only after this proof. Install project-local runtime
assets through the existing explicit preparation mechanism; change no global
software. If the binding cannot support these requirements compatibly, stop at
this gate and revise the bridge design. Do not obtain support by resetting the
store, logging in again or allocating a replacement Matrix device.

## 2. Establish one background sync coordinator

Move invitation discovery and crypto delivery behind one account/device-scoped
coordinator using the existing worker ownership lock. Keep room-state and
account-data projections available to their current consumers. Existing imported
sessions must not be cloned into a new crypto owner.

Process to-device events, device-list changes and key counts through the native
SDK; persist their resulting crypto state before advancing the cursor. Process
SDK outgoing requests with stable transaction IDs, explicit acknowledgement and
bounded retries. Replayed deliveries must be harmless. Interrupted processing
must resume without dropping keys or repeating user actions.

Run bounded background synchronization while this Hub connection is enabled,
including when no conversation is open. Use one loop with backoff, cancellation
on binding change and no worker that survives its Hub owner. Keep crypto state
operations serialized, but do not hold the conversation lock while waiting for a
person to compare codes or for a long poll to return.

Expose pending verification and sharing status to the UI through a small,
account-bound event or polling view. Preserve the current encrypted-send journal,
transaction IDs, directory cache, recipient selection and floating window state.

## 3. Add device verification in Settings and the floating messenger

Add **Settings → Matrix → Devices**, reachable from the messenger settings
control. Show this device, other own devices, fingerprint, SDK trust, and a
public display name/last-seen hint where available. Names and successful login
are not evidence of trust.

The first method is Matrix SAS with emoji or numbers. Start verification in Hub
or accept an incoming request from another own device without opening a room.
Show the comparison inside the existing floating UI or its relevant Settings
section. The user compares both devices and chooses **Match**, **Do not match**
or **Cancel**. This follows the
[Matrix verification framework](https://spec.matrix.org/latest/client-server-api/#device-verification).

Use explicit states: requested, accepted, comparing, awaiting peer, verified,
cancelled, expired and failed. Show **Verified** only when the SDK reports
protocol completion for the unchanged target keys, not after the local Match
click. Declining, mismatching or timing out never grants trust. Bind every action
to its flow ID, target identity, fingerprint and current session generation.

A changed/deleted device or changed account binding invalidates the corresponding
view and any pending action. Completed trust survives restart in the crypto
store. Interrupted SAS flows restart unless the selected SDK explicitly supports
safe resumption; saved operation metadata cannot recreate ephemeral protocol
state. Incoming requests never accept themselves.

Preserve any existing cross-signing identity. Do not bootstrap, replace or reset
one silently. Pairwise verification is the first target; broader cross-signing,
QR verification and recovery-key onboarding are separate scope if needed.
Password-recovery administration is not part of this trust flow.

## 4. Enable two-way room-key sharing between verified own devices

The Hub must both request a missing current room-session key from a verified
own device and answer that device's eligible requests. The Matrix mechanism uses
`m.room_key_request` and encrypted `m.forwarded_room_key`, with cancellation of
satisfied requests; forwarding is restricted to verified devices of the same
user. See [Matrix key requests](https://spec.matrix.org/latest/client-server-api/#key-requests).

Start with visible, user-approved requests and responses. Optional automatic
responses to verified own devices can follow as an explicit setting. Revalidate
SDK trust and exact public-key binding immediately before dispatch. Validate the
room, session, algorithm, requesting device, key provenance and applicable room
membership/history-visibility rules. Handle duplicate, cancelled, expired,
unavailable and withheld requests without bulk exports or wildcard requests.
Only room-session keys travel over the SDK's encrypted to-device channel; never
copy another device's database or share its private identity keys or login token.

Audit normal distribution separately from requested forwarding. The current bot
adapter leaves `EncryptionSettings.sharingStrategy` at its native default, which
is `AllDevices` (unblacklisted devices); it does not establish a verified-only
policy. Inspect automatic request/forward handling too. Do not claim that adding
SAS restricts all existing distribution. Do not globally flip to
`OnlyTrustedDevices` and silently break other-user rooms and DMs. The qualified
adapter must express the intended own-device policy while preserving ordinary
participant messaging, or identify that policy gap before release.

Limit this feature's workflow to current/new sessions. Do not scan dismissed
history, import the old store, restore backups or request the three old messages.
A timestamp filter is not a cryptographic history boundary: a Megolm key may
cover several messages. If a future-only key boundary is required, qualify SDK
outbound-session rotation before distributing a new session, retaining previous
keys and login sessions. Do not promise that a peer can never supply an older
key merely because the Hub does not initiate historical recovery.

## 5. Qualification and controlled rollout

| Area | Required evidence |
| --- | --- |
| Same-account verification | Hub initiates and responds; both sides finish; mismatch, cancellation, expiry, replay and changed fingerprints do not grant trust |
| Sharing in both directions | Device A and Hub verify; capture actual request, encrypted forward and cancellation in each direction, then decrypt the target messages; unverified device C and cross-account forwarding requests are rejected |
| Policy and eligibility | Removed/revoked devices, cancelled requests and ineligible rooms fail; normal other-user encrypted rooms and DMs still work |
| Delivery and restart | Offline peer, duplicate requests, crash between crypto commit and cursor save, persisted completed trust, interrupted SAS and same-device reopen |
| Store compatibility | Same device ID and public/private identity continuity, retained Olm/Megolm sessions and send journal; missing/wrong stores fail closed |
| Boundary isolation | No keys, tokens or SAS values in logs, application objects, browser cache or Hermes context; old API consumers and UI state still load |
| Real interoperability | Disposable account/room with Hub and a maintained Matrix client, both initiation directions and both key-sharing directions; no live account reset |

New-message decryption alone is insufficient evidence of requested forwarding: normal
proactive room-key distribution could make that test pass without exercising the
feature. Deliberately arrange a missing current-session key in disposable fixtures
and assert the request/forward path and target binding.

Before any live store migration, pause only its owning crypto worker and make a
consistent private snapshot of the store and associated metadata/cursor/journal.
Stage and validate the candidate offline. Keep the same endpoint/user/device
binding and permit only one online owner of that identity. No homeserver,
Devgraph, broker or unrelated service restart is part of this work.

A snapshot rollback is safe before the candidate has performed network crypto
activity. After online use advances ratchets, key publication or sync state,
recover forward from the latest state; do not restore older outbound counters or
run the old binary against a migrated database. Prove the recovery procedure in
fixtures before enabling the upgrade on the existing account.

Finalize and commit any shared UI components in `zenith-ui-deployment` before
the Hub commit depending on them. Qualify producer, worker, persisted state and
consumer together. The first live verification is user-controlled on both devices;
no automatic live test message is sent. Existing rooms, sessions, keys, history,
connections and Devgraph remain intact.

## First implementation milestone

Deliver the native capability/store-compatibility fixture and report, then the
single sync owner and a read-only Devices view. Proceed to interactive SAS only
when that gate passes; proceed to sharing only after verification and policy
checks pass. No old-history recovery is required for completion.
