# Matrix Requests inboxes

A company can receive Requests without Hermes, Process Runtime or Frank.
Receiving does not accept a Request, create a Case, execute work, or send a reply.

## Set up from a fresh clone

1. Run the normal Hub launcher using the repository's Node/Python prerequisites
   (see README). It initializes the application database and catalog.
2. Connect the Matrix homeserver in Settings and sign into an operating account.
   A Hub-owned Matrix device is required to receive encrypted messages; importing
   another client's access token does not give the Hub that client's key store.
3. Open **Settings & configuration → Request intake**. The initial choice is
   **Create a Requests room**, with a private, invite-only encrypted room named
   Requests. Change its name for another inbox, or choose **Use an existing room**.
4. Review and apply the room action. This creates/registers an Inbox with
   receiving **off**. It does not install Service software or grant intake.
5. Review receiving for that Inbox. The review names the exact room, operating
   account/device, software source/reuse, download size, destination, free-space
   requirement and receiving scope. Apply only after reviewing that scope.
6. Invite requesters using the existing Matrix room controls. For encrypted
   receipt, verify the Hub device and share the necessary room keys.
7. Open **Work → Requests** for the unified view, or filter to a room-backed Inbox.

Normally only other senders create Requests. **Include messages sent by this
operating account** also admits this account's messages, for shared-account use
or testing. There are no automatic replies, tags or category assignments.

## Rooms, operators and ontology

Each configured room backs one logical `zn:Inbox`, a `zn:Collection`.
Each admitted item is `zn:Request`, a `zn:Artifact`. Membership uses the existing
`zn:HAS_ARTIFACT` relation with an exact Request object-version selector.
The normalized ontology's terms and definition-set pin are unchanged. The Hub
owns the consuming schemas and operational bindings, rather than new ontology
classes for accounts, room categories or receiver implementations.

The room is the source inbox; the Matrix operating account is a separate
implementation binding. Matrix still requires an authenticated, joined account
to read room events. Homeserver reachability or administration does not itself
authorize reading/decrypting a room. Changing operator/device requires pause
and a fresh receiving review; it does not change the Inbox identity or move
its Requests.

## Pause, resume and failures

Pause revokes the private create permission before recording a disabled receiver.
A reviewed resume on the same binding retains its cursor, including the paused
interval. A changed operator/device requires a new-message boundary; the review
excludes the earlier gap. Pending commands must first be reconciled with their
original operator/admission context.

Each inbox has its own worker and private revocable policy. A connection failure
holds that inbox's cursor; other enabled inboxes continue. A missing encryption
key is different: v2 saves a bounded opaque envelope before advancing the page,
so later valid requests in the same inbox can arrive. Up to ten waiting envelopes
are retried per poll with a rotating offset, using only their original account
and device. Rebinding an inbox leaves old-device envelopes visible and pending;
it never reinterprets them under the replacement device. No keys are shared or
trust changed automatically. Malformed or oversized envelopes retain only a
source/hash rejection, never a Request or rejected body.
Startup resumes only completed activations with matching retained policy.
Incomplete enablement stays blocked and can be paused/reviewed again. Policy
files and SQLite are separate commits; a cross-process interleaving can cause
a policy mismatch that requires this explicit reconciliation, not an automatic
permission repair.

Room creation is journalled before the remote effect. A lost response is never
a reason to repeat createRoom automatically. An exact completed Matrix journal
can be reconciled without a second POST. Otherwise select a known joined room
under the explicit recovery operation; neither names nor aliases are treated as
proof of room identity.

## Storage and admission

The application database owns Inbox projections, room bindings, expiring reviews,
provisioning journals, receiver activations, source claims and receipt indexes.
Every ontology-typed object has an immutable JSON-LD representation and trusted
definition references in the existing object repository.

Canonical source identity is `[homeserverId, roomId, eventId]`, independent of
the operating account. The Hub commits the source claim and exact command bytes
before calling Service. Service's existing request.create idempotency contract
handles retries after a lost acknowledgement. Receipt publication atomically
adds Request revision 1, its receipt, Inbox membership and exact version links.
A source edit/redaction flags the original receipt; it cannot rewrite the
already admitted Request.

Service Management remains the canonical owner of its Request state, normal
validation, audit, command and query contracts. Existing verified software is
reused. A fresh managed install uses the existing pinned Service closure in a
private environment, without installing/starting Runtime or Frank or changing
global packages. Managed installation outside macOS Apple silicon remains
unqualified.

The local receiver uses the existing private Service SQLite store and receiver
key. New inboxes have separate `policies/<namespace>.json` files; migration can
retain the original policy filename. Proofs bind the exact action, namespace,
activation, credential and store identity, expire within 60 seconds, and are
checked again against current policy inside Service admission. Public callers
cannot supply these proofs or arbitrary Service authority.

This is an OS-owner local receiver boundary, not general organization membership
or provider-authority qualification. Existing Service/example databases are not
merged into this receiver store.

## Explicit legacy migration

A retained v1 single-room receiver continues to be readable. It must be paused
before a migration review. Apply first creates a private rollback backup of the
application ledger and its immutable representation files, receiver bindings/key,
software receipt and consistent Service database. Migration then associates all
original pending and received records with one Inbox. Original command bytes,
receipts, cursor, software binding, sessions and keys remain unchanged.

Migration does not create a room or enable receiving. The resulting Inbox needs
its own receiving review. A database/policy mismatch fails closed; the v1 writer
cannot continue after cutover, and the legacy endpoint cannot configure another
receiver alongside v2 inboxes.

## Verification boundary

Routine tests use isolated temporary repositories, mock Matrix servers and
fixture Service stores. They cover room review/apply separation, unknown outcomes,
canonical deduplication, per-inbox isolation, exact replay, migration, revocation
and reference integrity. Creating a real room, enabling receipt and admitting a
live requester message remain explicit operator actions. See the implementation
plan and roundtable report for the contract and audit evidence.

## Live setup evidence

The [2026-11-30 local walkthrough](requests-live-qualification-2026-11-30.md) verified room creation, approved receiver activation, refresh persistence and preservation of existing configuration. Requester delivery remains a separate acceptance check.

## Website submissions

For the optional website outbox and persistent encrypted bot transport, see
[Website request intake](website-request-intake.md). This path stays disabled
until its separate destination, credentials and live qualification are reviewed.

## Explicit Case conversion

Receiving stays receipt-only. Operators can separately [review and create a Case](request-to-case.md) from Work → Requests without an SOP, Runtime or Frank.
