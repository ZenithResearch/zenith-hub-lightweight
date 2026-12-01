# Request inbox repository contract

Status: exact implementation contract for the final roundtable. These are
required producer/consumer behaviors, not claims that runtime paths already
exist. This addendum resolves the projection, reference, identity and migration
choices in requests-ontology-review.md and requests-channel-plan.md.
No new ontology terms or authoring-ownership transfers are proposed.

## Closed consuming profile and authority

Hub owns consuming profile
`urn:zenith:hub:request-inboxes:v2#/$defs/InboxProjection` and mapping
`urn:zenith:hub:request-inboxes:field-ownership:v2`. Pin schema, mapping and
manifest bytes as trusted resources; register the exact fragment and require its
mapping on Inbox versions. Integrate reconstruction into the version verifier.
Schema registration alone does not compare RDF with an application projection.
Definition-set changes require explicit reviewed migration before activation.

InboxProjection is closed: required `id` (absolute IRI), required `types`
(exactly [zn:Inbox]), optional nonempty `label`, and optional nonempty, sorted,
unique `memberRefs` array of absolute Request IRIs. No other fields.
Map id to @id, types to RDF type, label to rdfs:label and memberRefs to
zn:HAS_ARTIFACT with iri-set semantics. Omit memberRefs for an empty Inbox;
explicit [] is rejected, avoiding absent-predicate projection drift.

Channel.label is a validated projection of that exact Inbox revision's label.
A rename changes the authoritative Inbox object and channel reference in one
batch; a database-only label edit fails. The separately observed Matrix room
name is operational metadata and need not equal the Inbox label.

Keep the Inbox in its own RDF atomic unit with only the Inbox named subject.
Member Request IRIs are referenced-only targets, never embedded full nodes.
Unit subject membership is immutable; Inbox membership changes increment its
object/unit revision. Semantic membership is append-only in this slice.

Normalized v0.1.0 is the selected baseline, not exclusive future authoring
authority. Any proposed shared change follows its defining domain's recorded
authoring/release process. Do not edit the issued bundle in place.

## Exact selectors and legacy content

Each member requires exactly one existing ReferenceBinding, for example:

```json
{
  "ownerKind": "object",
  "ownerRef": "urn:example:inbox:general",
  "ownerRevision": 2,
  "field": "/memberRefs",
  "targetRef": "urn:example:request:1",
  "mode": "object-version",
  "objectRevision": 1
}
```

Extend versions.mjs with scoped Inbox member traversal consuming every selector.
Resolve actual committed Request type and exact revision. Reject missing,
duplicate, unused, current/external member selectors and wrong target types.
Historical revisions never traverse today's selection. Preserve prior members'
exact selectors when publishing another Inbox revision. No global domain/range
restriction is added to HAS_ARTIFACT.

The Requests repository additionally decodes every member's supported content.
Legacy Request revision 1 has empty profile bindings and rdf:value containing
{requestCore,receipt}. Validate its complete retained command/Service receipt,
RDF id/type/label/source, and exact normalized RequestCore fragment. Do not
require a new Request projection on legacy objects or rewrite them.
RequestCore requires only id/type and does not constrain type to Request;
the Matrix adapter separately requires exact zn:Request and its stricter
content mapping. A root $defs container is not record validation.

New Inbox references use existing ObjectVersionBinding:
{objectId,objectRevision,profileId}, selecting the exact InboxProjection fragment.
A receipt's immutable membershipRef selects the admitting Inbox revision.
The channel.inboxRef selects its current exact revision. Later additions/renames
advance only the latter, not old receipts or member revision selections.

Legacy receipt objectVersion remains exactly {objectId,objectRevision:1}.
It is a distinct v1 contract: do not add profileId or change original bytes.

Configurations and receipts are generic documentWrites, not application rows.
Existing ReferenceBinding ownerKind=application cannot name these documents.
Use a Requests document-reference validator on EVERY proposed Requests commit
and EVERY read, over the same captured/proposed state. Resolve inline exact
references, expected profiles/types and full projection equality. Do not imply
that existing row foreign keys or ReferenceBindings validate generic documents.
Semantic Inbox outgoing references remain ownerKind=object.

## Source identity, admission and transaction order

Canonical source is stable JSON [homeserverId,canonicalRoomId,eventId],
hashed with SHA-256. Never concatenate unescaped delimiters or include operator,
device, label or channel in source identity. Logical homeserver aliases require
reviewed equivalence/reconciliation; a renamed endpoint cannot create a second
source binding for the same canonical room/event.

1. Atomically create requests:source:<sourceSha256> plus the pending receipt
   BEFORE a Service call. Claim retains canonical tuple, source-content digest,
   winner record ID and immutable admission binding. Require generation CAS and
   missing-claim revision 0; process-local serialization is insufficient.
2. On contention reload the committed winner. Replay only its exact command,
   request/idempotency identity and namespace. Changed content records a conflict
   or source observation, never a second admission.
3. Admission binding retains original Service store identity/path, verifier
   subject, namespace and Request-IRI derivation. Legacy retries reuse the
   existing Service DB/idempotency ledger and policy/key. A new channel ID
   does not authorize replacing any of them.
4. Execute the retained Service command using fresh permitted evidence.
5. One batch publishes Request revision 1, next Inbox revision, all exact member
   selectors, channel.inboxRef, received receipt/membershipRef and finalized
   source claim. Carry previous member selectors forward unchanged. A crash
   before publication retries the same durable Service intent.
6. Advance only that channel's cursor afterwards, guarded by channel/operator/
   room-binding revisions AND expected previous cursor. Failed CAS retains
   cursor and cannot update another channel's health or state.

Reviewed migration seeds claims from BOTH pending and received v1 rows before
starting v2 readers. Preserve identifiers, original provenance and command bytes.
Conflicting old duplicates block reconciliation; do not discard/renumber them.
Back up object/application representations and private Service/Matrix data
together before live migration.

## Restart, permissions and operator rotation

Completed enabled receivers may resume on restart only after matching retained
policy, bindings and Service store are verified. GET/startup never provisions
rooms, changes definition sets, publishes new grants or activates new receivers.
Incomplete migration/policy publication blocks the affected channel.

Use an explicit per-channel transition journal: reviewed intent, configuration
checkpoint, policy publication, complete. Pause revokes creation before recording
disabled state. Do not silently broaden a v1 policy/key to multiple namespaces
or move it to a Service DB without its idempotency history.

Operator rotation pauses intake and drains pending intents under their original
admission context, or remains blocked. Review the new session/device and a fresh
head or explicit overlap-recovery boundary, then issue fresh proofs. Do not
transfer opaque cursor tokens across accounts. Independently validate
membership/history visibility/keys. Source claims dedupe reviewed overlap;
no automatic history import is implied.

## Provisioning and crypto constraints

Reuse Matrix reviews/journals, but acknowledge-outcome does not prove a room
creation result or permit another createRoom attempt. Validate and durably capture
the returned canonical room ID before later effects. Unknown results remain
blocked until authoritative reconciliation or explicitly reviewed reuse of a
known room; never auto-adopt a name/alias collision or blindly repeat creation.

Alias support is not assumed by the current create-room contract. Offer creation
without alias initially unless its deliberate contract extension and collision/
recovery fixtures are qualified. Recheck account/device and room permissions at
Apply. Hub operator approval, room administration and homeserver administration
are separate authority boundaries.

Imported external-token sessions cannot currently own Hub crypto. Report
unsupported encrypted receipt separately from missing room keys. Do not
create/reset devices, weaken encryption or suggest key sharing repairs an
unsupported session. Native sessions retain the existing single sync/crypto
owner. v2 durably defers missing-key ciphertext before checkpointing a page;
missing keys do not pin later traffic in that room. v1 compatibility retains its
original hold-cursor behavior. The bounded per-poll retry budget rotates across
waiting events and consumes only the original operator's envelopes.

## Acceptance counterexamples

Reject missing/empty/duplicate/unsorted members, extra selectors, wrong target
type/profile, missing versions, current/external historical drift, altered
labels/projections and unpinned definitions. Reopen an empty Inbox and accept
strictly decoded legacy binding-less Request rev1; reject an unrelated Artifact.

Race overlapping receivers for one source and prove exactly one command wins.
Exercise lost ACK and crashes at each admission/policy transition. Check cursor
CAS after reconfiguration, per-inbox failure isolation, preserved legacy Service
idempotency and membershipRef history, and blocked forged generic-document refs.

No category/tag inference, new Request subclass, second crypto device, Runtime,
Frank or Hermes dependency is introduced. Keep existing setup, sessions, keys,
rooms and data; leave the homeserver and Devgraph running and untouched.

## Final cross-review clarifications

MembershipRef is added only to a new v2 receipt/index or separate v2 association;
closed legacy v1 receipt documents and their bytes stay unchanged. Channel.label
is optional and mirrors the authoritative Inbox label including its absence.
The legacy decoder compares complete predicate/type/value cardinalities and the
entire canonical representation, rejecting contradictory extra values rather
than looking only at the first array element.

Membership removal is unsupported in this slice. Each new Inbox owner revision's
outgoing selectors must exactly equal its member set; historical selectors stay
under their historical owner revisions. Existing compiler reference copying must
not retain a stale selector if future removal support is ever introduced.

Pending admissions pin policy/key/store identities, not immutable permissions:
the current revocable policy authorizes EVERY replay. Cursor CAS additionally
requires the enabled ReceiverState and same activation to still match; old
binding IDs alone do not authorize progress after a pause or reactivation.

## Implemented foundation qualification

The candidate schema/map/manifest lives in profiles/request-intake/inboxes.* and
is hash-pinned by src/lib/requests/inbox-pin.mjs. Application definitions register
it as an optional consuming profile, with exact per-object extension pins using
the existing catalog extension pattern. The base definition-set ID, published
normalized bundle and SQLite schema stay unchanged. This is not a shared-schema
ownership transfer or permission to migrate/activate a receiver.

Repository validation now reconstructs the mapped Inbox view and checks exact
outgoing member selectors on commit and read. Generic Requests documents are
validated against the same proposed/captured state. The Inbox-only RDF unit uses
default-graph triples and referenced-only Request targets.

InboxRepository implements empty collection creation/rename, source-claim CAS,
pending replay identity and atomic Request/Inbox/view/association publication.
Source claims retain exact commandJson bytes and immutable original attribution,
admission identities and receipt references. Every scoped Inbox member must
have one matching source claim; raw writes cannot add it to another inbox.
The actual selected normalized manifest is checked against the consuming pin.

The strict legacy decoder accepts the original binding-less revision 1 only,
with one subject/node, four default-graph triples, exact value cardinalities and
the original stable JSON payload. It does not rewrite existing objects.

Focused fixtures passed 18 checks at the foundation boundary: shape/graph
counterexamples, actual repository reopen/rename and unchanged base pins/setup,
independent-owner claim contention, lost-ack-style pending recovery, atomic
membership history and raw generic-write rejections.

Repository-only legacy cutover is implemented and fixture-qualified below. A
review/apply facade, per-inbox policy/cursor receiving, provisioning UI and live
qualification remain later implementation gates. The candidate profile's
availability does not enable intake or create a Matrix room.

## Explicit legacy cutover qualification

InboxRepository.migrateLegacy requires an already paused v1 receiver and a
matching original admission namespace/subject/Request-IRI base. It adds Inbox
membership, claims and an immutable migration marker in one repository batch.
It preserves every existing v1 record and received object, exact command bytes,
source attribution, software/store metadata and cursor. No Service invocation,
private-policy edit, key rotation or receiver activation is performed.

Validation derives the EXACT inventory from committed history BEFORE the first
marker, requires unchanged preexisting configuration/record provenance, and
checks every original receiver binding. A generic batch cannot manufacture or
omit that inventory. After cutover all Request records require a registered
source claim. Serialized legacy pending/publication guards stop an in-flight old
poll from appending an orphan. Empty migrations reserve the original room before
any new message. Repeated application and recovery after a lost acknowledgement
retain one Inbox/marker and all original data.

The pure repository method receives admission identities from trusted caller
code. A future reviewed migration facade must inspect/resolve the actual private
Service store/key/policy and current Matrix binding before calling it; metadata
shape validation alone does not qualify those live bindings or grant authority.

Final checks on the implemented boundary:
- 25 Node tests passed across contracts, repository/migration, preserved v1 intake
  and the existing Matrix intake paging fixture.
- 8 Python adapter/installer fixture checks passed.
- TypeScript noEmit and diff whitespace checks passed.
- The earlier broader object/application/catalog/request suite passed 207 tests;
  the final narrow migration corrections were then covered by the focused suite.
- Independent static cross-review passed both the foundation and corrected
  migration paths. Live multi-inbox receipt and provisioning remain unqualified.

The running Hub was not migrated or activated. A read-only historical comparison
of its saved preservation record found only setup revision and Matrix observation
timestamp changes. Configuration/device identities, resource registry and base
definition set were preserved; original Matrix and Devgraph listeners remained.


## Reviewed multi-inbox integration

The v2 API at /api/requests/inboxes implements room create/reuse, separate
receiving enablement, per-inbox pause/check and explicit legacy migration.
operations.schema.json closes the operational RoomBinding, Receiver and
ProvisionOperation shapes. These are application bindings, not ontology classes.
They are independently pinned and retained with the consuming-profile resources.

Room bindings resolve an exact typed Inbox revision. A durable operation is
reserved before a Matrix write. Recovery checks the exact generic Matrix journal
ID, argument bytes and operator binding; it never automatically repeats create.
Explicit adoption records a new reviewed operation while preserving the
original unknown outcome. Current room ownership rejects aliases that would bind
the same canonical room to another logical Inbox.

Receiver activations freeze operator, admission and software bindings. Rebinding
requires pause and a fresh activation; retained pending admissions require the
original operator. Each worker rechecks current Matrix identity before Service
calls. Source-claim CAS checks the enabled activation; cursor CAS includes its
expected prior cursor and binding. Private policy is checked again inside final
Service admission. A crash before activation completion cannot resume a worker.

Legacy migration additionally pins the reviewed inventory through backup and
final repository CAS. Apply backs up consistent application and Service SQLite
snapshots, all historical representations/definitions and private bindings.
These are independent SQLite snapshots, not a cross-database atomic transaction.
The paused configuration, exact inventory and private binding hashes are checked
before backup completion; the final CAS rejects any later configuration or
inventory change. Neither
migration nor startup creates permission or enables the receiver.

Routine tests exercise these paths using temporary roots and fake Matrix
transports. Live room creation, encrypted receipt and an actual requester
admission are separate acceptance steps. The preexisting foundation audit and
its historical test counts above describe that earlier boundary only.

### Encrypted delivery evidence and control-event boundary

The application-owned urn:zenith:hub:encrypted-intake:v2 schema stores only a
projected opaque envelope (128 KiB UTF-8 maximum, nesting depth 64), canonical
source/hash, exact Inbox revision, original operator pins, observation time and
a one-way waiting-to-handled outcome. It is not a new ontology type. A matching
SourceClaim/rejection can coexist transiently for crash reconciliation; the
same-state validator rejects contradictory source/operator/outcome histories.

Persist all deferred envelopes or hash-only rejections before checkpointing the
page. New traffic precedes a rotating retry budget of ten. A missing key is not
classified as a permanent rejection. A new operator cannot consume old-device
envelopes even if it observes a decryptable duplicate. A server-authorized
transport redaction may withdraw an unadmitted envelope; encrypted clear content
cannot acquire redaction or state-event authority. Message replacements only
mark the same original sender's source as changed; admitted commands remain
immutable.

Megolm sender_key and device_id are optional opaque legacy fields, not required
session lookup inputs. See the [Matrix encrypted-event contract](https://spec.matrix.org/latest/client-server-api/#mroomencrypted).
The UI shows waiting original-device metadata without exposing ciphertext,
credentials, session keys or trust-changing controls. General storage quotas and
high-volume capacity remain separate qualification work.
