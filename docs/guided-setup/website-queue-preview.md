# Protected website Queue → Matrix → Requests qualification

This opt-in preview transport avoids a hosted application database. It does not
migrate or remove the website's existing SQL records/outbox, alter production
forwarding, replace the bot, or change the Hub's local application database.

## Existing mechanism and costs

The Anima/UGC pilot already supplies a Vercel Queue publisher and local poll-mode
consumer in Service Management. This preview reuses that transport pattern and
the official SDK, not Anima's topics, member credentials or service authority.
The old `zenith-provider-intake` project is on a separate Hobby team; the website
is on the existing Zenith Pro team. Existing Anima configuration is left alone.
Configuration is evidence of wiring, not a claim that an old worker is running.

The website team's FOCUS billing API reported zero consumed Queue units and zero
billed/effective Queue charges for November 16 through December 1, 2026, checked
November 30. The old Hobby team's charges endpoint returned 404, so its historical
usage/cost is unverified. No account upgrade or subscription was created.

The website's `iad1` Queue rate is US$0.60 per million billable units. Payloads
are metered in 4 KiB chunks and idempotent sends cost double units. Queue usage
is not a promise of free hosting: function/build compute and other existing
Vercel usage are separate. Qualification uses one synthetic submission, an exact
message ID, and at most ten manually supervised receive attempts; no daemon or
scheduled poll is installed. A real operating budget must be checked before
production activation.

Sources: [Queue pricing](https://vercel.com/docs/queues/pricing),
[regional rates](https://vercel.com/docs/pricing/regional-pricing),
[poll-mode behavior](https://vercel.com/docs/queues/poll-mode).

## Producer and consumer contract

The website's explicit preview-only Queue branch validates and formats the same
deployment-map form without opening a database or sending email. Its receipt
says **queued**, not database-saved, Matrix-delivered or admitted to Work. The
production form and the existing SQL lease contract are retained.

The exact producer fixture is copied to
`tests/requests/fixtures/website-queue.v1.json`. The closed
`zenith.website-requests-queue.v1` job carries the exact preview origin, original
submission metadata and payload digest, bound Matrix destination/transaction,
and bounded `m.text` body plus its UTF-8 digest. It is a transport DTO; no new
ontology class or requester identity claim is introduced. This qualification
uses synthetic contact data. Queue transport is HTTPS; Matrix messages are E2EE.
This path does not claim Castalia-envelope or post-quantum protection for Queue
payloads.

The local consumer adapts a Queue SDK lease to the existing internal relay path.
It persists the immutable job and exact encrypted Matrix transaction before
sending. Returning from its handler permits Queue acknowledgement only after a
Matrix acceptance receipt is durable. Lost Matrix replies reuse the same device,
transaction and ciphertext. Lost Queue acknowledgements reuse the saved Matrix
receipt. Changed content/source digests fail closed instead of reinterpreting a
previous submission. Queue publishing is at least once; its idempotency key
alone does not establish global exactly-once delivery or compare changed bodies.

## Explicit local profile

Retain the existing private bot directory, credentials, native store and receipts.
Use the reviewed origin-transition operation before binding it to an HTTPS
preview. Do not clone an active Matrix device into another working store.

A private Queue profile has this shape:

```json
{
  "schema": "zenith.hub-website-requests-queue.v1",
  "teamId": "team_example",
  "projectId": "prj_example",
  "environment": "preview",
  "region": "iad1",
  "topic": "zenith-website-preview-example",
  "consumerGroup": "hub-preview-example",
  "deploymentId": "dpl_example"
}
```

The topic/group prefixes and exact deployment pin isolate this worker from
Anima, production and other previews. First use stores `queue-binding.json`;
subsequent profile changes are rejected. Any future source transition requires
explicit reconciliation rather than deleting that binding or pending files.
Private `queue-jobs/` files retain submitted synthetic jobs for recovery/audit;
keep them in the private bot directory. Pending Queue sends live in
`queue-pending/<submission-id>.json`. The worker migrates an existing
`pending.json` only after matching the retained job, source and Matrix binding.
Existing SQL relay pending sends keep their current location.

Direct Queue consumption requires an issuer-signed credential for the exact
team, project **and preview environment**, stored in a separate 0600 JSON file,
`{"vercelOidcToken":"<private token>"}`. The CLI's `vercel env pull` and project
refresh path return a development token; that token cannot read Preview messages.
The consumer rejects it before polling. Decoding claims is only a local binding
check; Vercel performs token authentication. Never export runtime OIDC tokens
through an application endpoint to work around this boundary.

For protected Preview qualification, the website supplies an expiring,
authenticated `/api/requests/queue-preview/v1` bridge. It leases one exact message
using Vercel's runtime OIDC and signs the receipt with a separate server-only key.
The local adapter validates the original deployment, topic, destination, job and
actual lease expiry. It acknowledges through the bridge only after the same
persistent bot has saved Matrix's encrypted-send receipt. Failed handlers do not
acknowledge. No Matrix credential or key store is uploaded to Vercel.

The bridge requires its own temporary bearer and expiry (maximum two hours),
plus a distinct server-only receipt-signing key. Vercel deployment protection
remains enabled. Using an existing project automation credential for the local
HTTP connection requires explicit operator authorization; do not create a bypass
entry or collect other project credentials. Keep the bridge bearer and authorized
existing access credential in a private 0600 file, never command arguments.

```sh
node scripts/requests-website-queue.mjs \
  --directory /private/existing-bot \
  --queue-profile /private/preview-queue.json \
  --token-file /private/preview-oidc.json \
  --submission <synthetic-uuid> --message <queue-message-id>
```

This launcher processes only the explicit message. No `--run` mode exists.
An SDK result such as `already_processed` is Queue state only; it cannot establish
Matrix delivery or Hub admission. Verify the actual event and the one normalized
Request through the Hub's existing Requests controller/UI independently.

The protected bridge launcher uses the same exact-message arguments, replacing
`--token-file` with `--bridge-file`:

```sh
node scripts/requests-website-queue-bridge.mjs \
  --directory /private/existing-bot \
  --queue-profile /private/preview-queue.json \
  --bridge-file /private/preview-bridge.json \
  --submission <synthetic-uuid> --message <queue-message-id>
```

Its credential file has `schema: "zenith.website-queue-bridge-credential.v1"`,
`token`, `expiresAt` and `protectionBypass`. The last field refers only to an
explicitly approved, existing Vercel automation credential; it is sent only to
the exact HTTPS `vercel.app` preview origin. No redirect is followed. This is a
manually supervised qualification path, not production worker provisioning.

An unused binding from a failed preflight can move to a replacement Preview
only through `transitionUnusedWebsiteQueueSource`. It refuses any pending send
or retained Queue job, retains both scopes in a durable transition journal and
fences consumption until the source and bot-origin transition are complete.
Existing completed receipts, Matrix credentials and key stores are retained.
This narrow operation does not migrate a source that has processed messages.

## Failed attempts

A duplicate Queue ID can be retried through the protected bridge. The worker
follows the provider's original ID once using the same submission and Preview
connection. It verifies the new lease before sending and acknowledges the
original ID after saving the Matrix receipt.

Inspect `queue-failures/*.json` in the worker's private bot directory by
submission ID and timestamp. The records contain the deployment, message ID
hash, stage and failure code. The worker reports the original failure code
alongside `website_queue_failure_record_unavailable` if it cannot write the record.

If the original message is gone and a Matrix send is pending, the launcher
returns `queue_reconciliation_required` with a nonzero exit status. The pending
file remains available for reconciliation with Matrix and Work. Other
submissions continue with their own journals. Reclaim a still-available message
using its exact identifiers to reuse the saved transaction and ciphertext.

## Qualification gates

Fixture tests cover exact producer compatibility, source/destination isolation,
wrong project/credential, changed payload, expired deliveries, lost replies and
preserved receipts. A live protected-preview test remains a separate gate:

1. Verify protected preview settings and blank database/email credentials; keep
   production forwarding disabled and existing Anima topics untouched.
2. Back up the closed dedicated bot store and verify the existing device identity.
3. Submit reserved example data through the preview's existing form and retain
   its submission and Queue message IDs.
4. Run the targeted consumer, check encrypted Matrix delivery and exactly one
   admitted Request in Work, then exercise retry and UI refresh.
5. Record the deployed source, actual tests, limitations and preservation checks.
   A successful rehearsal does not enable production forwarding.

## November 30 live qualification — passed

A synthetic submission (`ZN-WEB-20261130-C`) passed through the protected Vercel
Preview form, isolated `iad1` Queue, expiring authenticated Preview bridge,
existing encrypted Matrix bot and existing Requests room into the running Hub.
Work → Requests showed one matching Request in Service state `intake`, version 1.
The repository resolved that exact revision to a checksum-verified JSON-LD file
typed `https://zenith-research.ca/ontology/terms/Request`. Submitted contact text
remains unverified source content; no requester identity was invented.

The actual Matrix event was `m.room.encrypted`, with the existing bot as sender.
Queue acknowledgement followed the durable Matrix acceptance receipt. Retrying
the exact Queue message returned `already_processed`; the Hub retained exactly
one matching Request. Browser refresh retained the selected Inbox and Request.
No acceptance, Case, Runtime/Frank execution, email or requester reply occurred.

The earlier direct attempt (`ZN-WEB-20261130-B`) published successfully but was
not delivered through the development-scoped token. Its unused source binding
was explicitly transitioned with both scopes preserved in the recovery journal.
The original local rehearsal and its receipt remain intact. A literal Preview
bot identifier fixed the CLI's escaped leading `@`; the temporary project entry
was removed after deployment. Neither parser nor deployment protection was
weakened. The user explicitly approved use of the existing automation credential
for this test; no additional Vercel access entry was created.

Passed: 53 Hub Queue, bridge, relay and network checks; 39 focused website checks,
type checking, local production build and the protected cloud Preview build.
Exact deployment, message, event, Request, JSON-LD reference and preservation
hashes are recorded privately outside the repository.

Setup and external-connection hashes, database/definition identity, original
instance IDs and Hub Matrix device match the immediate pre-test snapshot. The
bot's original Matrix identity/public-key fingerprints, credentials and earlier
receipt remain byte-for-byte unchanged; its existing crypto store was used for
the new encryption. Native `owner.json` records a worker PID and changes normally
when a worker starts. The closed-store backup is retained.

Production still points at its original deployment and forwarding remains off.
There is no Neon connection, recurring relay, launch agent, new Matrix device or
Devgraph change. The Preview bridge expires automatically; temporary local
copies of its credentials are cleared after qualification. Production activation,
continuous worker supervision, budget and transitions from an already-used
Queue source remain separate work. Do not erase the used binding or retained
jobs to move to another deployment.

## Dependency security pins

The Queue client stays at `@vercel/queue@0.11.1`. Scoped npm overrides select
`minimatch@11.0.8` for that client and `zod@4.6.6` for its pinned
`@vercel/cli-config@0.3.1` dependency. The former is a major-version override;
the client uses its named `minimatch(sourceFile, pattern)` API, and the Hub
qualifies the actual pinned SDK receive/ack path with fixtures. Node 24 satisfies
the patched matcher’s engine requirement. No global package is replaced.

These pins address [the matcher advisories](https://github.com/advisories/GHSA-c859-jr93-m5j4)
and [the Zod resource-exhaustion advisory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5).
Recheck upstream dependency declarations before removing the overrides. Do not
use the audit suggestion that downgrades Queue to an incompatible client.
