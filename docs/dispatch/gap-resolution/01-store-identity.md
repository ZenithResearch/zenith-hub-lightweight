# R1 material subplan — persistent Service dataset identity

Status: proposed design; no identity/database migration applied.
Parent: [resolution plan](../gap-resolution-plan.md). Finding: [R1 audit](../implementation-readiness-roundtable-2026-12-02.md#r1--p1-persistent-service-dataset-identity).
Owners: Service storage/launcher, equivalent Runtime identity port before
execution evidence; Hub binding/adapter; supported owner ingresses. Depends on the shared-contract workflow.

## Invariants and chosen design

A path/endpoint is an implementation location, never dataset identity. Service
issues a random persistent logical `store_id` when an empty store is initialized.
Existing stores receive identity only through a reviewed metadata migration.
A metadata row and an owner-controlled activation record outside the database
bind the logical dataset to its supported physical activation.

| Field/record | Meaning and owner |
| --- | --- |
| store_id | Owner-issued opaque UUID/IRI; stable logical dataset identity |
| dataset_epoch | Opaque UUID changed by reviewed restore/replacement lineage transitions; invalidates observations/cursors |
| collection_revision | Monotonic committed business-change counter within an epoch; used by R2 pagination |
| activation_id | Owner-issued activation identity in the private binding record; not a user/Wallet key |
| physical_binding | Private canonical location/file identity and expected store/epoch; never returned to browsers |
| legacy_aliases | Validated old path-derived store/Case prefixes mapped to their original logical dataset |

This is operational metadata, not a new normalized ontology class. Ontology-typed
Case/source objects still have exact stored JSON-LD revisions under R6. The private
binding is not a second source of Case lifecycle state. Its purpose is detecting
unreviewed replacement/copy/movement before a supported writer or reader serves it.

Service's new `store.describe` read returns store_id, dataset_epoch, public
capabilities and a visibility-scoped revision when authorized. The internal global
collection_revision is exposed only to explicit store-wide administrative readers;
restricted readers use R2's scope version.
It returns no paths, secrets or grants. Hub stores an expected identity, not
whatever identity the last successful endpoint happened to return. A mismatch
clears fresh status and blocks operations pending explicit rebinding.

## Lifecycle rules

| Event | Required identity/activation behavior |
| --- | --- |
| Fresh empty store | Generate identity once during owner initialization; persist before accepting traffic |
| Normal restart | Verify DB metadata against the owner activation; no new logical identity or epoch |
| Move same store | Quiesce affected writers, verify consistent source/target, move through owner tooling, retain store_id/epoch and legacy aliases; update physical binding and activation_id |
| Restore same logical store | Reviewed restore plan retains store_id, issues a new dataset_epoch/activation, preserves backup lineage and invalidates all old observations/cursors |
| Replace with unrelated DB at same path | Expected identity/file binding fails; no automatic adoption or fallback to pathname hash |
| Copy/clone for tests/archive | Inactive/read-only snapshot; no copied outbox, grants or business aggregate is admitted for mutation |
| New writable fork | First slice initializes a fresh empty store_id/epoch with immutable snapshot ancestry; mutable aggregate forking is a separate explicit import feature with new IDs/IRIs |
| Retire old activation | Quiesce and fence it before a moved/restored activation can serve writes |

A writable fork must never copy the original IRI-assignment/legacy-alias ownership,
command-result namespace, active outboxes or credentials into a new writer. The
first slice supports read-only clones and fresh empty writable descendants only.
Any future per-aggregate import creates new aggregate IDs/IRIs, keeps source
snapshots as immutable ancestry and cannot claim ownership of the original Case.
An offline migration rehearsal may mutate its isolated copy's metadata, but is
not admitted as a live writer or allowed network/provider effects.

All supported local processes, including ephemeral pipe invocations, must use the
same owner binding guard; this is not a single-daemon-only rule. Multiple
transactions against the one admitted database retain the existing SQLite writer
serialization. A copied DB alone cannot auto-create a second admitted activation.
This local guarantee does not claim distributed clone detection against copied
owner credentials/activation files; multi-host active replication is outside this
slice and is refused unless separately provisioned.

Restore/fork IDs are durable operation intents: retrying the same migration plan
must recover its originally allocated identity/epoch, not generate another one.

## Runtime identity dependency

R5 mappings and R3 replacement evidence also need exact Runtime dataset identity.
The inspected Runtime has no qualified persistent identity port today. Implement
the same owner identity/epoch/activation contract in Runtime before those features;
Service identity alone does not qualify Runtime observations.

Use an explicit separate closed `owner.store-query.v1` / `owner.store-info.v1`
identity channel at `/v1/store/queries` (and corresponding owner CLI adapter),
scoped to the actual service audience. It can be implemented by both owners;
Service v2 store.describe is a generated wrapper over the same identity port.
Do not append an unknown identity operation to closed Runtime v1 queries. Pin
expected Runtime store/epoch in Service's Runtime binding and exact graph/
replacement context. Apply the same move/restore/clone/alias rules. Dataset
mismatch blocks overlays, effect-settlement and replacement; it does not block
read-only unplanned Cases. The new identity read confers no run/effect authority.

## Ordered implementation work

1. Add closed metadata/binding/identity-response schemas and explicit error codes
   for missing identity, mismatch, inactive clone and migration required. Generate
   the supported client; keep existing v1 command/result bytes unchanged.
2. Add Service metadata migration and a guard at read/write transaction admission.
   Startup of an existing unidentified database reports migration-required;
   GET/navigation cannot initialize or adopt it. Fresh owner init may create it.
3. Add owner `db identity plan/apply/recover` tooling: consistent SQLite backup,
   original schema/high-water marks, pending-command/outbox inventory, target
   store/epoch/activation, temporary staging and exact expected source fingerprint.
4. Stage owner binding and DB metadata under a private journal; commit the DB
   record and publish the matching activation with explicit prepared/committed/
   activated states. Crash recovery either completes that exact activation or
   leaves serving disabled; it never silently rolls back committed identity.
5. Add Hub `ServiceStoreBinding` application records and exact identity checks in
   local intake and remote Service adapters. Retain the original receiving
   subject/key, native command IDs and original immutable admission evidence.
6. Build a validated legacy-alias manifest from retained admissions/Case receipts
   and their canonical owner readback. Conflicting aliases fail; no new IRI is
   substituted into a historical Case document or conversion operation.
7. Update client capability checks, owner docs and fixtures together. Old clients
   may read retained v1 replies, but old binaries may not open a newer DB schema.
   Never select a legacy binary as an identity-guard bypass.

Persist an IRI assignment map for historical Cases/Requests before enabling new
projections. Their original validated stable IRI remains authoritative; a new
logical store ID does not rename them. New aggregates use a persisted namespace
policy. Competing existing projection namespaces require explicit reconciliation,
not automatic owl:sameAs or a guessed preferred URI. See R6 for reference roles.

The guard covers supported activation/move/restore tooling and replacement by an
unrelated identified DB. It does not claim to detect arbitrary same-user in-place
tampering that forges metadata/bindings or bypasses supported writers. Restrict
owner files and reject old unguarded binaries; a distributed anti-cloning service
or cryptographic content attestation is not silently introduced here.

Legacy receiving proofs can retain their original alias, subject and command
bytes. The upgraded receiver resolves the alias to the verified logical store
before owner admission. New read scopes bind the canonical store/epoch. A moved
store must not be made compatible by rewriting the old path-derived receipt.

## Migration, recovery and rollback

Prepare the private manifest before touching saved data; explicitly pause only
writers for the affected Service store and capture a consistent DB backup. Keep
Hub object-store/config backups and all pending IDs; do not pause/restart Matrix
or Devgraph. Apply metadata without changing business rows or old JSON-LD bytes.

Validate counts, relationships, original command result digests, Case object
references and pending handoffs before reactivating receiving. New store metadata
may require an owner schema version increase: read-only UI does not mean
migration-free owner storage. Default rollback is feature disable/forward recovery
in the new binary. Restoring an old backup is allowed only when post-cutover
writes are proven absent; otherwise preserve newer data and block destructive
rollback.

## Acceptance and negative tests

- R1-01: restart retains store/epoch; path relocation retains logical identity and
  resolves every original Case/Request/receipt reference without rewriting bytes.
- R1-02: another DB at the same pathname is rejected before any returned Case or
  write; equal Case IDs do not make it the original dataset.
- R1-03: restore changes epoch; old cursors/observations/leases fail; authorized
  canonical data remains readable with new observations.
- R1-04: a copied DB cannot claim the original admitted activation automatically;
  fresh writable descendant has distinct identity and no copied active aggregate,
  alias, result/outbox namespace or write authority.
- R1-05: missing/mismatched/unsafe owner marker fails closed across HTTP, CLI and
  the intake pipe. No read creates metadata or migrates.
- R1-06: interrupt each migration stage and resume the same plan; exactly one
  identity/epoch is allocated, committed records survive and old traffic is fenced.
- R1-07: conflicting or forged legacy aliases fail; original completed conversion
  objects and command bytes remain identical.
- R1-08: Runtime identity/epoch substitution blocks graph/replacement evidence;
  an unplanned Case remains usable without that Runtime capability.

Exit: owner/client/Hub identity fixtures pass, source migration/recovery protocol
has independent review, and a disposable copy of the saved store rehearses
cutover/rollback. Applying to the actual saved store is a separate reviewed action.
