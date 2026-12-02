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
fields cannot be changed through a raw application batch. Reviewed move/restore
reconciliation remains a separate contract before saved-root cutover; callers
cannot silently relabel a dataset replacement as the same observation.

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
