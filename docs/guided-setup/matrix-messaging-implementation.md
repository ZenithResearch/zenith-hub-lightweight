# Hub messaging device verification implementation

Status: development candidate on `codex/matrix-device-sharing`, 2026-11-26.
The implementation prioritizes the Hub responding to another Matrix client.
The installed default runtime has not been replaced. The live development Hub
uses the explicit candidate with its existing device and stores; see the
November 27 checkpoint below. Live Element SAS and ordinary encrypted messaging
have now passed; a live requested-key transfer and Hypha interoperability remain
unqualified. See `matrix-live-qualification-2026-11-27.md`.

## Primary user flow

1. Use the existing Hub Matrix login/device. In another client signed into the
   same account, request verification with the Hub.
2. The existing floating messenger opens without changing the selected room or
   recipient. Its Devices panel identifies the requesting account/device and
   offers exact public fingerprints, **Accept** and **Decline**.
3. After acceptance, compare the SDK-provided emoji or numbers on both clients.
   **They match** submits local confirmation. The Hub waits for protocol completion
   and separately checks the peer's SDK trust. Local confirmation alone never
   produces a verified result. Cross-signing status is a separate observation.
4. The other client requests a room-session key it is missing. The Hub displays
   the exact requesting device and room. **Share room keys** requires an unchanged,
   SDK-verified own device, an unexpired request and current joined-room access.
5. The worker encrypts only the requested stored session directly to that device,
   journals the exact encrypted envelope, and transmits it. The other client can
   decrypt and cancel its satisfied request. No private room key enters the UI.

The Hub can also initiate device verification from the device list. The private
worker includes a targeted requester counterpart used in qualification; arbitrary
room/session key requests are not exposed through the browser device-action API.
The UI's primary key-sharing surface is approval of incoming requests.

Decline/cancel failures remain errors. Cancellation, expiry, disappearance and
changed trust have explicit outcomes; comparison values disappear after a flow
ends. A second request does not depend on reinstalling a one-shot listener.
Unfinished SAS is not reconstructed after a worker restart. Exact outgoing target
and flow metadata is retained before delivery, including when the SDK has no
peer device before Ready. The UI shows that request as waiting, and another
request to the same unchanged device is suppressed. A restart reports interruption
and retains the original ten-minute expiry through subsequent restarts. After
expiry a new comparison can begin. Comparison values are removed on terminal
outcomes, and changed peer fingerprints invalidate the old flow.

The request timeout is distinct from the SAS timeout. The pinned crypto SDK's
`verification/sas/sas_state.rs` uses a five-minute maximum SAS age and a
60-second inactivity timeout (`MAX_EVENT_TIMEOUT`). Both clients must confirm
the displayed comparison promptly; the ten-minute request limit does not give
the user ten minutes to compare emoji. The UI makes this short window explicit.

No historical scan, backup restore, identity reset or old-store import runs.
An explicitly approved session can cover multiple messages; this is not a promise
of a timestamp-based cryptographic history boundary. Normal new-message key
distribution retains the existing SDK policy. The verified-own-device restriction
here governs requested forwarding; it does not silently switch all ordinary
rooms and DMs to a globally verified-only distribution policy.

## Concrete ownership and contracts

| Surface | Implementation |
| --- | --- |
| Browser entry | `GlobalMatrixChat` and `useMatrixDevices`; polls account-bound views even when the floating chat is closed |
| Shared UI | `MatrixChat/MatrixDevices.tsx`, committed in `zenith-ui-deployment` and imported with source hashes |
| Controller | `createConversationController.devicePost` behind `POST /api/matrix/devices`; existing origin, operator and Matrix CSRF checks |
| Public action | Closed `zenith.hub-matrix-device-action.v1`: `schema`, `operation`, `instanceId`; mutations additionally require `binding`, `actionId`, `device`, `flowId`, `requestId` |
| Device target | Exactly `deviceId`, `ed25519`, `curve25519`; a caller cannot supply a trusted/verified Boolean or choose another account |
| Operations | `state`, `request`, `accept`, `match`, `mismatch`, `cancel`, `start`, `share`, `deny`, `retry` |
| Public result | `zenith.hub-matrix-devices.v1`, bound to instance, account, current Hub device, credential generation and observation time; bounded devices, flows and key-request views |
| Worker operations | Typed IPC for devices/actions and the internal requester counterpart; no generic native dispatch or raw key export |
| Crypto authority | Existing native OlmMachine/store; additive APIs in `native/matrix-verification/extension.rs` |
| Protocol policy | `sharing.mjs`: own-account scope, exact fingerprints, per-request user approval, expiry, cancellation, body immutability, fresh trust and room checks |
| Delivery | `to-device-journal.mjs`: native transaction ID and exact ciphertext retained before HTTP, acknowledgement after success; explicit retry rechecks current target and eligibility |
| Sync | `sync-owner.mjs`: discovery reuses the active crypto owner, with a serialized handoff from initial discovery; one native cursor advances after crypto and request evidence persist |

The parent transport rechecks the current connection and credential generation
before each worker network effect, including after a long operation.

The native build uses the same crypto/sqlite dependency versions as official
Node binding 0.7.0. It adds SDK-backed SAS and targeted room-session forwarding;
it does not reimplement cryptography. The responder's native API always resolves
the target within the machine's own account and independently checks trust,
Ed25519 and Curve25519 keys immediately before encryption.

## How the Hypha audit is applied

- Own-identity SAS does not initiate account-secret requests in this build.
  Native handling of private-secret requests and responses is disabled before
  secret processing/encryption. Automatic room-key forwarding remains disabled.
  Public cross-signing signatures may still be uploaded by a valid SAS flow;
  that is distinct from sharing private signing or backup keys.
- Native actions compare the captured SAS device keys with the current device
  keys. The UI exposes the actual sender/recipient instead of a generic label.
- Pre-accept cancellation uses the actual pending native request; a failed
  cancellation cannot be reported as idle/success.
- Verification delivery is owned for the device lifetime, with explicit flow
  generations/results and background sync. Late or vanished flows cannot retain
  a usable comparison or produce an inferred verification success.
- Native to-device transaction IDs reach HTTP unchanged. A lost response does
  not authorize fresh encryption or a different transaction on retry.
- Same-account forwarding tests capture requests, encrypted forwarding,
  cancellation and target decryption. Ordinary message exchange alone is not
  accepted as evidence of this capability.

See the [source audit](matrix-hypha-verification-audit.md) for the pinned Hypha
source and the concrete failure patterns behind these choices.

## Storage and migration

Existing credentials, endpoint/account/device binding, native SQLite files,
room sessions and send journal retain their owners. `identity.json` gains an
optional Curve25519 observation, checked against the native identity and server
when available. Older metadata remains readable; no identity is regenerated.

New private files under the existing per-device crypto directory:

- `device-sharing.json`: `zenith.hub-matrix-device-sharing.v1`, exact endpoint,
  account/device binding, bounded request evidence, public pending-flow metadata and operation results.
- `to-device-journal/`: request digests and exact pending to-device envelopes;
  completed records discard their payload and retain the result/digest.

These are private protocol bookkeeping, not new ontology objects or a second
trust database. Directories/files retain 0700/0600 ownership rules. SAS comparison
values, private keys and access tokens are not stored in these operational views,
browser storage or Hermes context. Ephemeral SAS consent remains memory-only. Pending-flow metadata becomes an
explicit interruption after restart and never reconstructs a comparison.
The Hub application database and existing directory/recipient presentation cache
need no schema migration.

Before a live upgrade, retain a consistent private snapshot while its crypto worker is
paused, then use the same device with one online owner. After online crypto use,
recover forward; never roll back old outbound counters or downgrade a migrated
store. The homeserver, broker and Devgraph do not need restarting.

## Build and qualification

`npm run matrix:build-verification` explicitly fetches pinned public source and
builds a project-local macOS candidate. It checks the crypto archive SHA256,
refuses dependency-version drift, checks free disk space and limits compiler
parallelism. It neither installs a global runtime nor reads the operator's
credential or key directories. Apache-2.0 attribution is retained alongside the
extension source and fetched SDK source.

`npm run test:matrix-verification` requires that prepared candidate and runs
isolated native/worker fixtures. The candidate loader checks binary size/hash
and current build-source hashes. `ZENITH_MATRIX_VERIFICATION_CANDIDATE` is an
explicit development-only selection; production rejects it. Normal launch keeps
the official pinned runtime selected. Do not add that flag to an existing launcher
until live-store preparation and a human-controlled client comparison are ready.

## November 27 live checkpoint

The existing development Hub was stopped through its launcher, its credential
and crypto-store files copied and hash-verified into a private backup, and its
application database backed up using SQLite's backup API. The Hub was restarted
from the same checkout and data root with the same candidate selection. Its
identity metadata remained byte-identical. The homeserver was left running and
Devgraph was not operated on. No credential reset, store restore or schema
migration was performed.

Hosted Element returned `Invalid /versions response` for private endpoints even
though unauthenticated direct requests returned valid Matrix versions and CORS
headers. An already configured Tailscale HTTPS route also returned valid Matrix
responses; no Tailscale route was added or changed. The precise browser rejection
was not exposed by Element's log, so mixed-content or private-network policy is
not claimed as a confirmed root cause.

For a separate interoperability client, the official Element Web v1.12.36 release
was downloaded and checked against its published 59,284,846-byte size and SHA256
`505a513b5d7957ddec9d6a443b683ec0bf2cf550b9297f4efffb32bde770be48`.
It is served only on loopback, from a separate private directory. With the same
local homeserver as its default provider, Element accepted the server and showed
the password sign-in form. The owner signed in, completed SAS, and both clients
reported the exact peer device verified. New encrypted messages were readable.
The bundled matrix-js-sdk 45.2.0 explicitly disables `roomKeyRequestsEnabled`,
so stock Element did not issue a missing-session request for the Hub to approve.
Its policy was not changed; a requested session-key transfer remains pending
with a compatible requester. Normal message decryption is not evidence of
requested key forwarding.

The pending-flow regression tests include no-peer waiting, duplicate suppression,
repeated restart expiry, changed targets and terminal SAS cleanup. The native
qualification command passed 17 tests, focused sharing/UI fixtures passed 11,
and TypeScript passed with incremental output disabled in the read-only sandbox.

The [qualification record](matrix-verification-qualification.json) pins the local
artifact and check results. The complete Matrix suite passed 49 tests; setup
passed 115 and Hub passed 50 with one unrelated offline-Runtime test skipped.
Both builds, typing and source-provenance checks passed.

Qualified locally on Apple silicon with Node 26:

- Peer-initiated SAS, pre-accept cancellation, automatic initiator progress,
  emoji/number agreement, no-master verification and persisted trust.
- Own-identity SAS without requesting/importing the missing backup/signing
  secrets, plus refusal to answer a verified own device's private-secret request.
- Actual requested room-key forwarding and target decryption in both directions,
  with normal distribution deliberately withheld and an unverified peer refused.
- Full Hub worker and restricted HTTP path: incoming verification → comparison →
  incoming key request → no decryption before approval → share → peer decryption.
- Official-runtime store reopening in the candidate with both identity keys and
  an existing Megolm session intact; normal room/DM exchange and worker lifecycle.
- Fixture policy rejection of cross-account requests, changed fingerprints,
  cancelled/changed/expired requests, stale credentials and missing room access;
  exact-envelope retry with fresh authorization and explicit interrupted outcomes.

Still unqualified: live requested room-key forwarding, Hypha interoperability
for this artifact, broader live-account rollout, other operating systems/architectures, QR, backup/recovery,
attachments and a browser-initiated room-key requester UI. The source manifest
remains marked unqualified for release. The earlier qualification record contains
isolated fixtures; the November 27 checkpoint separately records the narrowly
scoped live-account use.
