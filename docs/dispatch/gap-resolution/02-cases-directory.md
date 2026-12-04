# R2 material subplan — Cases directory, authorized reads and coverage

Status: proposed design; no new reader permission/source activated.
Parent: [resolution plan](../gap-resolution-plan.md). Prerequisites: [R1 identity](01-store-identity.md),
[R6 reference semantics](06-semantic-identity-and-snapshots.md) for projected refs.
Owners: Service read API; Hub source registry/adapter; shared Zenith UI components.

## Chosen first experience

`/hub/cases` browses one explicitly selected store. The retained intake store is a
first-class source and the initial default, so the already-created Case can be
found. A compact source selector lists configured sources and their access/health.
There is no federated All Cases feed or cross-store pagination in the first slice.

A successful empty response means zero Cases visible under that exact authorized
scope/filter. An inaccessible, unsupported, mismatched or failed source is never
rendered as successfully empty. Store selection/Case expansion performs no
installation scan, new grant, receiving activation or lifecycle mutation.

## Records and contracts

Hub owns a `ServiceCaseSource` binding with opaque storeKey, workspace, source kind
(local_intake/configured_service), expected store_id/dataset_epoch, activation
binding, adapter/capability version, safe label and private credential/endpoint
references. Paths/proofs remain server-side. Directory registration does not grant
reads. Configured connections can appear as needs-access/unsupported until their
owner grants the narrow read scope.

The local intake source is registered from validated retained state through an
explicit idempotent application update, not invented from daemon connection
labels. Source duplication is detected by store identity plus admitted activation;
conflicting endpoints for one logical writer require reconciliation. Removal from
the UI does not delete a store or its Cases.

New closed Service v2 reads, alongside unchanged v1:

| Operation | Required result/behavior |
| --- | --- |
| store.describe | R1 identity/epoch/capabilities, never paths or authority secrets |
| case.list | Compact authorized rows, store/epoch, authorized-scope revision, filter/order, next cursor and coverage/freshness |
| case.inspect | Current canonical Case fields/version, stable source Request ref, exact selected plan refs, observation provenance and redaction metadata |
| case.activity | Bounded owner audit/decision events for this Case; distinguish unavailable history from no events |
| request.inspect | Authorized source Request summary/details when permitted; not dependent on a Hub receipt |

Each request includes expected store identity/epoch and uses a configured source;
caller-supplied paths, endpoints, actor IDs or namespace prefixes are rejected.
Define separate Case read permissions and an internal verified read context. For
intake, enforce the owner's permitted Request namespaces when joining Cases to
Requests. Use exact bound prefix comparisons, not unescaped SQL LIKE wildcards.
Configured service-wide reads require an explicit owner store-wide scope. An
intake permission must not become a store-wide grant. Lists, details, activity,
source previews and evidence follow the same visibility boundary.

Default page size 25, maximum 100. Stable order is descending creation time then
Case ID. Cursor is server-issued, expires after 15 minutes and binds store/epoch,
verified viewer and authority epoch, filters/order/limit, visibility_revision and
last key. Use an opaque visibility_revision derived only from the owner's
revision buckets visible to that verified scope, not a global store counter.
Maintain per-namespace visibility buckets transactionally, including handoff/progress fields shown in the list; legacy unclassified
records remain admin-only until their visibility is explicitly mapped. Read
constraints are issuer-owned metadata, not user-editable tags. A store-wide admin
can use the global counter; restricted readers cannot observe it.

Query the page and visible revision in one consistent owner transaction. Only a
change within an authorized visibility bucket invalidates that reader's page with
`cursor_stale`; hidden-namespace writes do not change its public revision or
cursor validity. Preserve shown rows on ordinary staleness and offer refresh.
Do not claim historical snapshot pagination while reading current mutable rows.
No global counts/revision deltas leak Cases outside the caller's scope. Ownership/
visibility reassignment is an audited owner operation that updates relevant
buckets and authority epoch; it cannot leave old caches authorized.

A read response says `coverage=authorized_scope`, observedAt and whether the
requested page is complete. Hub source status distinguishes fresh, stale,
checking, unavailable, forbidden, identity-mismatch and unsupported. Public
errors omit hidden Case existence, paths, credentials and raw authority evidence.
Operational nonce/replay accounting is permitted; reads create no business
commands, write permissions or lifecycle changes.

## UI and routing

Use `/hub/cases/[storeKey]/[caseId]`; resolve storeKey under the current workspace
before fetching. Equal Case IDs in two stores are different records. The compact
list expands Overview, Progress, Activity and Evidence; unplanned Cases say
**Open · no plan yet**, with no graph/percentage or Runtime requirement.

Matrix room/inbox links are optional. Link to `/hub/requests` only when an exact
validated local receipt exists for this store and Request. Other source Requests
use the owner-backed source panel; permission-limited source details stay labelled
rather than receiving a fabricated room or Hub receipt.

Caches are keyed before hydration by workspace, store_id, dataset_epoch, viewer
and authority epoch plus query/view parameters. Bind observations to owner version
and observedAt separately from immutable creation receipts. Scope changes abort
in-flight requests and prevent late hydration. Known revocation/forbidden or
identity mismatch clears private cached data; ordinary network failure can retain
previously authorized observations only within the admitted cache lifetime.
Retain non-sensitive selection/expansion/filter preferences for a later sign-in,
without treating them as access authority. Retain same-scope UI continuity. Initially keep sensitive read data
in memory/session scope, not shared persistent browser storage; no keys/credentials
or review authority in UI caches.

## Ordered delivery and migration

1. Freeze read/visibility/cursor/source-directory fixtures and native operation
   mappings. The existing intake bridge cannot query Cases; add a separate narrow
   read adapter rather than expanding its receipt-only command permission.
2. Implement producer queries and generated clients with equal-ID/multi-namespace
   denial tests. API capabilities must be explicit; do not scan endpoints.
3. Add source registration/discovery and per-source health/coverage in Hub through
   its existing application repository, retaining exact legacy aliases from R1.
4. Finalize shared store selector/list/inspector/source panel in Zenith UI, commit
   there, then import/pin into Hub. Keep the persistent shell, Matrix and Hermes.
5. Qualify the existing synthetic Case in a disposable saved-root rehearsal,
   then review any actual reader grant/cutover separately.

No Case/Request is copied into another Service store to make a list complete.
Directory migration is additive and idempotent. Rollback hides new navigation and
stops new reads while retaining bindings/observations and existing intake. Owner
metadata rollback follows R1; rollback does not delete Cases or reset sessions.

## Acceptance and negative tests

- R2-01: retained intake is selected by default and its confirmed Case appears;
  no-plan detail works with Runtime/Frank absent.
- R2-02: two stores with the same Case ID remain distinct; source switch cannot
  reuse another cursor, cached data, proof or detail route.
- R2-03: unavailable/forbidden/unsupported source differs from empty; old shown
  rows retain stale status after a network failure; known forbidden/revoked
  access clears private cached content.
- R2-04: swapped/tampered/expired/other-viewer cursors fail; a collection change
  within the authorized scope gives cursor_stale instead of silently dropping/
  duplicating rows; hidden-namespace changes leave restricted cursor/version unchanged.
- R2-05: cross-namespace list/detail/activity/source/evidence access is denied,
  including tooltips/errors and malformed prefix-like identifiers.
- R2-06: non-Matrix Case and source Request render without a room or local receipt.
- R2-07: dataset/authority/workspace changes cannot hydrate old content even
  briefly. Same-scope refresh retains selected Case/expansion.
- R2-08: every read/navigation action performs zero lifecycle commands or new
  grants; original creation receipts remain unchanged.

Exit: owner and consumer suites, frozen v1 compatibility, shared UI build/import
provenance and browser continuity checks pass; each source's coverage is truthful.
