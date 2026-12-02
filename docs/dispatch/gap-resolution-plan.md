# R1–R6 resolution and delivery plan

Status: design resolution baseline passed independent R1–R6 cross-review;
implementation authorized and tracked in the [implementation ledger](implementation-status.md).
Date: 2 December 2026. See the
[final review record](gap-resolution-review-2026-12-02.md).
This is the resolution layer for the [fresh readiness audit](implementation-readiness-roundtable-2026-12-02.md),
[consolidation plan](dispatcher-case-dag-plan.md) and [Cases scope](../guided-setup/cases-view-plan.md).
For R1–R6, the contracts and defaults below supersede conflicting earlier proposed
wording. They do not claim that any gap is implemented or qualified.

## Outcome and preserved boundaries

Implementation also follows the subsequent [recipient/Matrix clarification](recipient-dispatch-clarification.md):
SOP-owned routing targets zn:Entity recipients (people or agents), with Matrix as
a first-class dispatch transport and local subagents as another adapter.

Deliver an authorized, store-qualified Cases collection and expandable inspector
that works with no SOP/Runtime/Frank, then exact handling-plan/execution inspection,
then guarded plan release and broader procedure consolidation. Runtime receives
an equivalent R1 identity port before execution overlays/replacement evidence. Preserve the
already-created Case and its original Request, JSON-LD/receipts, commands and
idempotency identities. Keep setup/connections, sessions, keys, rooms/devices,
wallet/data, Devgraph and disabled production forwarding unchanged during planning.

Anima's existing brand-book/branding workflow remains the first later execution
reference/test: retain all actual seats/subskills, brief/reference contracts and
source-to-adapter coverage. No new example SOP, bundled procedure collection,
automatic import/publication/activation or fallback-to-Hermes is introduced.

## Six material subplans

| ID | Subplan | Primary owner | Concrete decision |
| --- | --- | --- | --- |
| R1 | [Persistent dataset identity](gap-resolution/01-store-identity.md) | Service + Hub binding | Owner-issued logical ID, restore epoch and validated immutable legacy aliases |
| R2 | [Cases directory and reads](gap-resolution/02-cases-directory.md) | Service + UI + Hub | Intake source included/default; one explicitly selected authorized store, bounded reads/coverage |
| R3 | [Initial release and replacement](gap-resolution/03-release-and-supersession.md) | Service + Runtime | First release cannot replace an existing release; explicit non-overlapping replacement protocol |
| R4 | [Mixed-version policy lanes](gap-resolution/04-policy-lanes.md) | Service receiver | Fresh legacy release cannot evade guarded policy; valid old result/outbox recovery retained |
| R5 | [Handling and execution graphs](gap-resolution/05-plan-and-execution-graphs.md) | Service + Runtime + UI | Separate retained handling graph and executable subgraph, with explicit exact mappings |
| R6 | [Stable identities and snapshots](gap-resolution/06-semantic-identity-and-snapshots.md) | Normalized profile + owners | Stable Case relationship, separately retained revision-specific approval evidence |

Each subplan defines state/contracts, ordered changes, migration/rollback,
positive/negative tests, acceptance and an implementation handoff. Proposed names
and limits are explicit defaults to review, not live settings. An implementation
may refine syntax/bounds through producer/consumer review; it must not weaken the
behavioral guarantees without reopening the relevant decision.

## Source baseline

Use current Hub/UI conversion draft heads (`d6cf485`, `fc0f1d6`) as preserved work.
Owner primary checkouts are older process-execution branches; inspect canonical
main before implementation and preserve dirty Frank/Runtime documents. Sources
include Service queries/application/planning/sqlite_store/authority and ADR 0002;
Hub service/bridge/case-conversion/application repository; Runtime version/run/
effect contracts; normalized CasePlan schema; shared UI provenance. Cached refs
are orientation only. Do not wholesale merge old owner branches or resurrect the
Anima resources removed on cached Runtime main.

## Dependency and delivery sequence

```mermaid
flowchart LR
  R1[Store identity] --> R2[Cases reads and directory]
  R6[Identity and snapshot profile] --> R2
  R2 --> UI[Shared no-plan inspector then Hub]
  R6 --> R5[Handling and execution mapping]
  R2 --> R5
  R4[Mixed-version policy lanes] --> R3[Guarded release]
  R6 --> R3
  R1 --> R4
  R5 --> A[Selected synthetic Anima qualification]
  R3 --> A
```

1. **D0 — Contract/spec freeze:** disposition R1–R6 in independent cross-review;
   choose exact closed schemas, operation descriptors and offline RDF profile.
   No code or live migration is part of this planning request.
2. **D1 — Identity foundation:** Service identity/metadata/backup CLI and test
   fixtures; generated identity client; Hub alias/binding validation. Qualify in
   disposable roots. Prepare, but do not apply, any saved-data migration.
3. **D2 — Cases reads:** Service scoped collection/inspect/activity and recovery
   reads; narrow Hub Case-read adapter and source directory. Producer/consumer,
   authorization, cursor and dataset-change tests pass first.
4. **D3 — First useful UI:** commit finalized store selector, compact Cases list,
   no-plan inspector and source panel in Zenith UI; import/pin into Hub afterward.
   Runtime absence must not block Cases. Qualify refresh/navigation continuity.
5. **D4 — Exact plan interpretation:** implement the equivalent Runtime identity
   port, R6 profile/objects and R5 graph schemas/mappings and evidence reads; finalize shared graph/inspector then Hub.
6. **D5 — Release safety:** implement R4 lanes before exposing R3 initial-release
   commands. First release plus durable exact recovery ships before replacement.
   Ship explicit replacement only after its cancellation/effect-settlement gates.
7. **D6 — Anima:** reconcile the real eight-seat source and adapters, explicitly
   author/publish the selected synthetic version, then test guarded release,
   substantive review and evidence with production forwarding still disabled.
8. **D7 — Later capabilities:** qualified SOP confidence and optional dynamic
   hierarchy follow the parent consolidation milestones. Routine automated
   Request-to-Case policy remains separate from read-only Cases delivery.

R2 query-shape/UI prototypes and R4 policy design can proceed after their contract
inputs are fixed; production cutovers remain dependency-ordered. R3/R4 do not
block a read-only Cases UI when no execution release controls are exposed.

## Repository/PR sequence

| Proposed branch/PR | Required predecessor and merge gate |
| --- | --- |
| Service `codex/store-identity` | R1 metadata/guard/migration/recovery fixtures; v1 wire/result compatibility |
| Hub `codex/service-store-bindings` | Identity client + alias verification; existing Requests/receipts preserved |
| Service `codex/cases-read-v2` | R1; bounded owner reads and scoped visibility/cursor tests |
| UI `codex/cases-inspection` | Frozen read-model fixtures; component tests/build/provenance commit |
| Hub `codex/cases-inspection` | Owner client + committed UI source; no direct DB reads and no grant broadening |
| Normalized/owner profile `codex/case-evidence-profile` | R6 semantic mapping review; additive optional profile/release only if needed |
| Runtime `codex/runtime-store-identity` | R1 equivalent identity/activation/epoch contract before overlays/replacement evidence |
| Service/Runtime `codex/case-graph-mappings` | Runtime identity + exact profile + producer/consumer graph fixtures |
| UI then Hub `codex/case-graphs` | R5 producer contract, shared component first, pinned import afterward |
| Service `codex/guarded-policy-lanes` | R1/R4; old recovery and every ingress admission test |
| Service `codex/guarded-initial-release` | R3+R4 complete retained plan/decision/outbox fixtures |
| Service/Runtime/Frank `codex/case-plan-replacement` | Explicit R3 replacement/effect-settlement protocol and crash/replay tests |

Exact branch names are proposals, not branches created here. Add a what-and-why
Unreleased entry for every non-exempt commit. Preserve current drafts until their
contents are deliberately integrated. A worktree used by the Hub server, dirty,
unmerged or of uncertain ownership stays retained. No cleanup or scheduler is
part of this plan.

## Migration and operational cutover

Separate source/CI acceptance from live installation and activation. Before any
saved-data change, produce one private manifest covering Service DB identity and
consistent backup, Hub repository/configuration, immutable object references,
receiver policy digests, pending commands/outboxes and the exact old binaries.
Quiesce affected writers only through supported controls. Do not restart or
reconfigure Devgraph or the Matrix homeserver for these migrations.

Apply in phases: owner-compatible binary → reviewed identity migration/binding →
read adapter/UI → optional RDF/graph additions → explicit guarded-policy activation
→ guarded execution. A feature rollback in the new binary preserves new storage
and v1 wire compatibility. Old-binary rollback after new writes is blocked unless
an explicit lossless replay/forward-recovery plan has been qualified; never
restore an old backup over newer data to make a check pass.

No broad Wallet/secS/Transfer change is presumed. If an exact new native operation
mapping or scope is needed, prepare that narrow compatibility change and test it
before activation. Credentials authorize operations; they do not replace business
approval. Live grants/activation are reviewed separately from code/spec commits.

## Evidence and closure ledger

| Finding | Design deliverable | Implementation closure evidence |
| --- | --- | --- |
| R1 | Identity/state/alias protocol and migration manifest | Replacement/move/restore/clone/legacy-reference tests + saved-root rehearsal |
| R2 | Directory/read/visibility/cursor/coverage schemas | Local intake and non-Matrix fixtures; equal IDs, denial and failed-store UI |
| R3 | Release/replacement state table and immutable intents | Concurrent release, uncertain ACK, cancellation and external-effect tests |
| R4 | Lane matrix and result-recovery ordering | Fresh legacy bypass denied; exact retained retries and revocation behave correctly |
| R5 | Handling/execution schemas and mapping profile | Human-only nodes, parallel work, stale/mismatched graph and accessible UI |
| R6 | Field/RDF mapping and reference-kind matrix | RDF round trip/traversal, stable identity and wrong snapshot/type negatives |

Documentation coverage closes planning findings only after independent review.
A finding is implemented only when owner tests, consumer tests, migration fixtures
and its relevant live qualification have passed. Record exact source/package
versions and test commands; distinguish skipped/unavailable checks. The original
nine conversion tests and synthetic open Case remain baseline evidence, not proof
of these new contracts.
