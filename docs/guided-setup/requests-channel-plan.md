# Requests channels: agreed direction and implementation contract

Status: room-backed inbox implementation with explicit review/apply gates; not a
published ontology extension. See [request-intake.md](request-intake.md) for the
current operator flow. No live migration, room provisioning, identity change or
receipt activation is implied by loading the application.

The exact repository contract is specified in [the audited addendum](requests-inbox-contract.md).
See the [final roundtable result](requests-roundtable-2026-11-30.md).

## Product decisions

- **Requests** is the unified view over the configured room-backed inboxes.
  Each configured intake room provides a separate inbox, selectable in that
  view. Every received item remains a normalized `zn:Request`; the existing
  Service command's `ServiceRequest` name is a wire compatibility detail.
- A default **Requests** room/inbox is offered during setup. Creating or reusing
  that room is an explicit reviewed effect, separate from enabling receipt.
  Do not create rooms merely by opening Settings or starting the Hub.
- Additional rooms provide additional inboxes, for example General Requests and
  Facilities Requests. The room supplies separation; it does not automatically
  assign a category, tag or new ontology type to the requests it receives.
- Tags and category classification are out of scope. The pinned normalized
  ontology has no general tag model; do not introduce one for this slice.
- The unified Requests view queries the retained requests across inboxes. It
  does not forward, move or copy Matrix messages, duplicate Request objects,
  or require another stored unified-inbox object.
- A channel belongs to a logical organization/homeserver setup. An explicitly
  selected Matrix account/device operates it; that account does not define the
  channel's identity, organization ownership or requester's identity.
- Prefer a dedicated operator account for continuity, while allowing a personal
  account chosen explicitly. Do not create credentials, elevate permissions or
  replace a saved session as a side effect of channel setup.
- Receipt does not accept work, assign work, create a Case, reply, notify,
  classify with a model or execute a plan. Runtime, Frank and Hermes are optional.

## Verified existing contracts and remaining semantic work

The installed ontology pin is Zenith Normalized v0.1.0, as recorded in
`profiles/object-store/registry.json`. Its files must remain immutable. These
findings refer to that pin, not a claim about a future release.

| Concern | Existing definition | Implementation consequence |
| --- | --- | --- |
| Requested outcome | `modules/request-management.jsonld`: `Request` subclasses `Artifact` | Keep every received item a Request; no subclass per room or business label. |
| Request projection | `schemas/request.schema.json#/$defs/RequestCore` | Validate id, type, label and requestedOutcome. Requester/recipient are optional; do not invent them from a Matrix account or sender string. |
| Room-backed inbox | `modules/messaging.jsonld`: `Inbox` subclasses `Collection`; `schemas/collection.schema.json` | Represent each configured room-backed inbox with a stable Inbox identity. Retain its canonical Matrix room binding separately; no new class or owl:sameAs assertion is required. |
| Membership | `profiles.json` proposes optional `HAS_ARTIFACT` from Inbox to held Artifact | Assert membership only for an actually retained Request; validate exact object references and collection revision. A transport link alone is insufficient. |
| Case handling | Request Management defines optional Case/CasePlan; HandlingRecord requires handling evidence | Do not manufacture a Case, plan or incomplete HandlingRecord for receipt. |
| Tags and categories | The pinned ontology has no general Tag class or Request category contract | Out of scope. Room separation requires neither; no tag/category fields or classes are proposed. |
| Matrix operation | `src/lib/setup/matrix-contract.mjs`, `matrix-controller.mjs`, `matrix-client.mjs` | Reuse the existing reviewed creation/authentication and unknown-outcome machinery. Transport settings are Hub-owned application contracts. |

No new ontology classes, predicates or inheritance changes are proposed for
this slice. Reuse Request, Inbox, Collection and HAS_ARTIFACT. Qualify the scoped
Request-in-Inbox profile, its membership validation and the RDF/application
projection without changing those terms' existing meanings. See the concrete
[ontology and schema review](requests-ontology-review.md).

Keep the published v0.1.0 files immutable. Any necessary shared profile/schema
change must be made in its canonical repository with examples, manifests and
verifiers, then selected through an immutable pin and an explicit definition-set
migration. Hub-only transport bindings and UI aggregation remain application
contracts. Do not rename Service wire fields for a product wording change.

## Proposed application records

These are application schema structures, not additional ontology classes. Use a
versioned v2 document alongside the v1 reader; do not reinterpret old documents
under a changed schema. Names below are the proposed application contract.

| Record | Fields and ownership |
| --- | --- |
| RequestsConfiguration v2 | schema, revision, optional organizationRef, homeserverId, defaultChannelId, channelIds. Configuration is Hub-owned. organizationRef, if present, resolves to an actual committed Organization revision; absence does not create a placeholder. |
| Homeserver binding | id, revision, saved connection reference, reviewed endpoint, verified server-identity evidence. The logical id survives operator rotation; endpoint/name matching alone cannot prove equivalent identity. |
| IntakeChannel | id, revision, label, inboxRef, homeserverId, admissionNamespace, legacyIdentityMapping. Allocate identity independently of the operating account; retain exact object versions for semantic references. |
| MatrixRoomBinding | channelId, revision, canonical roomId, homeserverId, observed room state, provisioning operation reference. Name is a label; alias is discovery, not identity or ownership proof. |
| OperatorBinding | channelId, revision, saved connection/session reference, userId, deviceId, reviewed scope and binding digest. Secrets and encryption keys stay in their current private stores. |
| ReceiverState | channelId, room/operator binding revisions, enabled state, cursor plus its account/device provenance, software binding, policy reference, activation/review observations. Each channel can pause or fail independently. |
| Provisioning journal | channelId, operationId, exact intent and binding revisions, state, timestamps, checkpointed roomId, outcome evidence. Unknown outcomes must remain actionable rather than appear absent. |
| Source observation | canonical room/event identity, original sender string, operator observation, observation time and retained content identity. It is evidence, not a verified Person/Organization. |
| Receipt index | exact create command/idempotency identity, source, admission namespace, immutable Service receipt and Request object-version reference, inbox membership reference. Existing receipt bytes and object revisions remain readable. |

Every ontology-typed object has its JSON-LD representation in object storage and
an application reference to that exact committed revision. Repeated semantic
columns are validated projections. Operational cursors, policies, private paths,
review state and credentials are not fabricated ontology objects.

New source identity must not depend on the operator. Uniqueness is enforced over
the logical homeserver, canonical room and event across overlapping operators.
The same source cannot create another Request merely because a user/device or
channel binding changes. Reject an unintended second active binding for the
same source room. The operator is not part of event identity.

Retain the v1 admission namespace separately from channel identity: the existing
Service verifier authorizes `matrix-<receiverId>-...` resources and its exact
`hub-matrix-<receiverId>` subject. A new logical id must not invalidate pending
commands, rewrite resource IDs or broaden that scope implicitly.

## Inbox selection and graph view

For this slice, routing means choosing the **source intake room/inbox**. A new
message is retained as a Request in that room's Inbox, and the unified Requests
view includes it. Selecting another inbox changes the view, not the request's
source or Matrix destination. Do not infer categories or tags from room names.

Graph queries traverse the existing Request and Inbox types and actual
HAS_ARTIFACT membership. App projections resolve members to exact committed
object versions. The unified page is a query/view, not a new ontology class or a
second copy of each request. JSON text inside rdf:value is not independently
RDF-queryable; membership needs actual triples and complete projection checks.
Matrix bindings, cursors and credential material remain application/private data.

## Setup and room provisioning

1. Open Settings → Requests. Show the logical homeserver setup and operator as
   separate choices, with saved-session reuse available. Explain why encrypted
   intake still needs an authorized Matrix device and room keys.
2. Offer the default Requests channel. A user can review reuse of a verified
   room ID or review creating a dedicated room; do not require searching for an
   existing intake room as the only fresh-clone path.
3. Review exact name, optional alias, access/join policy, encryption, invitations
   if any, operator and scope. Distinguish Hub operator approval, room power
   levels and homeserver-admin authority. Room creation does not universally
   require homeserver-admin access.
4. Serialize by channel and persist intent before calling createRoom. Checkpoint
   the returned room ID before later effects. Retain canonical room mapping and
   revalidate it on reuse; a display-name match or alias collision is not enough.
5. A lost createRoom response is an unknown outcome. Do not blindly repeat that
   POST, create an alternate room or auto-adopt an alias collision. Reconcile
   against authoritative evidence, or stop for a concrete resolution.
6. Once the room is known, separately review receipt enablement, Service reuse
   or installation and new-message boundary. Creation does not enable receipt.
7. Offer Add intake inbox using the same flow. Show each inbox's room/operator,
   health and Pause/Resume controls. Work → Requests shows all received items,
   with an inbox selector for viewing an individual room-backed collection.

Keep UI wording minimal: **Requests**, **Inboxes**, **Operating account**. If retained, the self-message toggle should say **Include
messages sent by this operating account**, default off, with its use explained
for shared accounts/testing. It must not imply company ownership or a requester.
Final reusable UI must be committed in zenith-ui before dependent Hub commits.

## Explicit migration and recovery

- Read v1 unchanged. Inventory configuration, pending/received records, private
  policy files, Service DB, object revisions and operator/key-store bindings.
  Back up the normal application/object representations and private adapter data
  together before applying a reviewed migration.
- Introduce a channel and Inbox mapping for a retained v1 receiver without
  changing its Request IDs, JSON-LD revisions, source attribution, exact command
  bytes, idempotency keys or admission namespace. Associate original requests
  with their retained source inbox without rewriting their provenance.
- Preserve the existing receiver policy/key and reconcile it explicitly with
  the new per-channel representation. A mismatched or incomplete transition
  blocks admission. Startup must not infer authority or auto-enable intake.
- A new operator/device requires a fresh review and fresh proofs. Do not carry
  an opaque pagination cursor across accounts as if it were universally valid;
  verify visibility, membership, keys and a reviewed recovery boundary.
- Dedupe across old/new operator overlap before admission. Pending v1 commands
  either replay under their exact still-permitted namespace or remain visibly
  blocked; never regenerate them under another identity.
- Per-channel policy publication retains the current fail-closed ordering:
  persist configuration before granting creation; revoke policy before recording
  a pause. Crashes must lead to explicit reconciliation, not silent resumption.
- No live migration, room creation, activation, credential changes or messages
  are authorized by merely adding the catalog, schema or implementation code.
  Preserve all other setup/connections, sessions, key stores, rooms and data;
  leave the existing homeserver and Devgraph running and untouched.

## Implementation order and acceptance gates

1. **Existing semantics and consumer contracts.** Qualify Inbox membership and
   Request JSON-LD mappings, test old Request readers and closed schemas, and
   determine whether a new shared profile is actually needed. Any definition-set
   change gets immutable pins and an explicit migration plan. No new tag or
   category terms are required.
2. **Stable channel repository and migration.** Add v2 readers/writers and exact
   semantic projections; retain v1 reads and namespaces. Test identity stability,
   exact object-version resolution, invalid reference targets, pending retries,
   Inbox membership and JSON-LD/application round trips.
3. **Per-channel receiving.** Isolate policy, cursor and health; share existing
   Service software and Matrix crypto owners. Prove pause/failure in one channel
   does not stop another, overlapping operators dedupe, missing keys hold cursor,
   and no Runtime/Frank or second crypto device is created.
4. **Reviewed provision/reuse and UI.** Reuse Matrix action/review contracts;
   exercise fresh setup, multiple inboxes, concurrency, lost acknowledgements,
   alias conflicts and crashes. Prove no GET/startup provisioning, migration, grants or new activation;
   completed authorized receivers may resume after retained-policy checks. Finalize UI in
   the component library, then import it into Hub.
5. **Qualification.** Fixtures first, including isolated migration with legacy
   pending and received records. Then separately review a live test scope:
   create/reuse room, activate receipt, send one explicitly approved message,
   observe one Request in the correct Inbox with its exact JSON-LD revision, restart
   and verify no duplicate. Do not claim fixture tests qualify live provisioning,
   organization authority, sustained intake or execution.

Required regression checks include forged/stale reviews, expired authority,
policy mismatch, operator rebind, Inbox/member revision mismatch, source edit
and redaction, schema rejection, disk/memory preflight where relevant, and
preservation of existing model choices, setup and connection data. Receipt-only
setup must work when Runtime, Frank and Hermes are absent.

## Implementation checkpoint

The final roundtable passed the corrected contract. The pinned consuming
profile, strict legacy decoder, transactional Inbox views/member references,
durable source claims and repository-only legacy migration are implemented and
fixture-tested. See requests-inbox-contract.md and the final roundtable report
for evidence and the distinction between broad and final focused test runs.

The migration review/apply facade, per-inbox receiving/policy/cursor state,
Matrix provisioning and UI are still to be built/qualified before live use.
No existing receiver was migrated or enabled by adding these foundations.
