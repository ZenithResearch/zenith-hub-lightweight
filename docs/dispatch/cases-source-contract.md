# Hub Case source and read composition foundation

This operational contract implements part of R2. It is not a grant, a migrated
owner store or a completed Cases UI. Owner v2 queries and explicit cutover are
separate dependencies in the [implementation ledger](implementation-status.md).

`zenith.hub-case-source.v1` is an application binding stored through the validated
Hub application repository. It has no new ontology class: its identity, adapter
handles and registration metadata are operational bookkeeping. Case/Request/plan
objects continue to require their typed JSON-LD and exact object references.

The binding contains `sourceKey`, repository `workspaceId`, `kind`, `label`, exact
`storeId`/`datasetEpoch`, `activationId`, admitted `adapter`, opaque `bindingRef`,
optional opaque `readerRef`, `registeredAt` and `retired`. The private adapter
resolves handles; public directory responses omit activation and private handles.
Labels do not establish identity. A second source for one logical store is
rejected, even with another endpoint. Retirement retains historical bindings.

Registration is an explicit server operation. GET/navigation does not register,
migrate, scan software, acquire permission or modify a Case. Immutable identity
fields cannot be changed through a raw application batch. The explicit
[move/restore reconciliation](../guided-setup/case-source-reconciliation.md)
retains the same source key and adds a validated immutable transition in the same
commit as the new binding. It requires an installed-owner inspection of the exact
already-activated transition and an immutable private verification receipt.
Callers cannot silently relabel a dataset replacement as the same observation.

The separate closed `zenith.hub-case-source-transition.v1` record contains exactly
`schema`, `id`, `workspaceId`, `sourceKey`, `sourceRevision`, `operation`, `before`,
`after`, `owner`, `evidenceSha256` and `preparedAt`. `before`/`after` retain the
complete v1 source snapshots; `sourceRevision` names the exact predecessor.
`owner` contains only `planId`, `planSha256` and `inspectionSha256`. The installed
owner's closed `owner.identity-transition-inspection.v1` read supplies the
validated before/after metadata and plan/journal/lineage/activation digests.
`evidenceSha256` binds the full immutable private receipt, including exact
publication byte hashes and captured file identities. Review self-hashes bind
content but do not establish provenance; trusted installed-owner readback and the
private receipt boundary are required. This is local verification, not a signed
remote attestation. No path, policy, key or new ontology type is added to the
public Case-source directory. Earlier snapshots without transitions are unchanged.

Read composition accepts only `case.list`, `case.inspect`, `case.activity` and
`request.inspect`, bounded payloads and a configured source key. It accepts no
path, endpoint, namespace, actor or authority claims. The private permission
resolver supplies the verified viewer, authority epoch, expiry and binding digest.
Adapters must support the requested operation and validate the exact owner result.
After an asynchronous owner response, composition re-reads the source and private
permission before returning content. Revocation, replacement or a changed dataset
prevents hydration of that response. A successful empty page can come only from
the authorized owner, never from missing access, a missing adapter or local
receipt-index fallback.

Display cache scope is fixed before hydration by workspace, source, logical store,
dataset epoch, verified viewer and authority epoch. Known forbidden/identity errors
invalidate observations and in-flight tickets. Ordinary network failures may keep
bounded stale observations. Cache entries contain neither authority nor commands;
the aggregate byte and entry limits apply across the whole in-memory cache.

The explicit `owner.store-query.v1` / `owner.store-info.v1` side-channel is separate
from the existing Service and Runtime v1 query envelopes. Its closed decoder
requires the expected service, request ID, UUID store/epoch/activation and admitted
capabilities; it accepts no raw database path. Legacy aliases remain separate from
the newly issued logical store ID. Initial discovery can omit the expected tuple;
all bound reads must compare it and the activation. Scope hydration also checks
the live owner identity, then rechecks the private permission after that read.

Navigation preferences retain only source key, selected native Case ID, state
filter and inspector section under a workspace-specific session key. They contain
no Case content, credentials, authority epoch or read result. Changing source
clears selection even when another store has an equal native Case ID.

The dependency-injected reader is a composition boundary, not the native Service
authorization verifier. Producer authorization and the private adapter remain
mandatory even when this boundary has validated the selected source.

The Cases server composition can receive a provisioned Runtime access resolver.
It binds each graph or correlated run observation to the admitted Case and plan,
the retained Runtime dataset and process pin, and the provisioned current
activation. After Runtime returns, the server rechecks the Cases read scope
before returning any graph. With no provisioned authority, the retained Service
graph remains readable. The optional `runtimeObservation` status distinguishes
`stale` and `wrong-store` as well as `forbidden` and `unavailable`. A stale
result includes its observation time when known and contributes no live state.

The local Hub looks for the fixed owner-private file
`case-readers/runtime-observation-bindings.json` in its activated setup root.
Only an explicitly provisioned `zenith.hub-runtime-observation-bindings.v1`
record for the full admitted Cases scope can connect the port. A record pins the
current Runtime identity, loopback endpoint, Hub bridge and native Wallet query
executable/configuration digests. The SDK comes from the Cases permission's
already verified local package, with no package scan during navigation. Native issuer and Runtime receiver
permission must already admit the exact owner read operations. A missing file or
scope leaves Runtime unavailable. Replacing or removing the file while a query
is in flight discards the late result. Browser routes supply no deployment paths,
credentials or issuer inputs beyond the bounded, owner-bound query.
