# Fresh implementation-readiness roundtable — 2 December 2026

Verdict: **material gaps remain; surface these before implementation**. This
supersedes the earlier plan-coherence pass for the purpose of starting code.
The user authorized implementation only if this new roundtable found no gaps.
No implementation, migration, grant or live service operation was performed in
this review.

Resolution follow-up: the [master plan](gap-resolution-plan.md) now supplies
six material subplans for R1–R6. This audit retains the original findings; a
proposal is not implementation closure. The [independent resolution recheck](gap-resolution-review-2026-12-02.md)
closed R1–R6 in design; implementation/qualification remains open.

Reviewed plans:

- [Request/Case/procedure consolidation](dispatcher-case-dag-plan.md)
- [Cases collection and inspection](../guided-setup/cases-view-plan.md)

## Review method and scope

Three fresh independent reviewers examined the actual proposed contracts against
Hub/UI, Service Management, Runtime/Frank and normalized ontology source. Their
perspectives were domain/storage/ontology; orchestration/authority/recovery; and
product/navigation/graph/collection behavior. They exchanged findings and checked
contradictions. The root reviewer independently read the cited owner code and
schemas. No reviewer treated ordinary schema-writing, numeric bounds or tests
already listed in the plan as a new reason to stop.

These are missing proposed-contract guarantees and decisions, not evidence that
current production data has been lost or duplicate execution has occurred.
Cached owner main refs were inspected where relevant; no remote freshness or live
qualification is claimed. The related SOP planning chat was idle, avoiding a
competing implementation.

## Findings and recommended resolutions

### R1 — P1: persistent Service dataset identity

The plan requires exact store-qualified Case references, routes and caches.
Today's intake storeId is SHA-256 of a database pathname; the Service database
schema has no owner-issued store identity. Replacing a database at the same path
can therefore retain its routing/cache identity while serving another dataset.
Moving the same database also changes the derived identity. Existing immutable
Case IRIs already contain that legacy path-derived prefix.

Evidence: Hub [service.mjs](../../src/lib/requests/service.mjs) lines 26–35 and
[bridge.py](../../profiles/request-intake/bridge.py) lines 109–123;
Service `src/service_management/sqlite_store.py` lines 15–61; Hub
[case-conversion.mjs](../../src/lib/requests/case-conversion.mjs) lines 57–59, 78.

Recommended decision: Service owns a persistent logical store ID. Specify dataset
and cache epoch rules for move, restore, clone and replacement, and bind the
configured endpoint/reader to the expected identity. Preserve old Case/object
IRIs with explicitly validated aliases; never silently re-key history. This may
require an owner metadata migration even though the UI itself is read-only.

Acceptance: replacement at the same path is rejected until rebound; relocation
of the same logical store preserves historical references; a clone cannot silently
become a second active writer; restoration invalidates obsolete observations;
legacy Case references continue resolving only to their validated original store.

### R2 — P1: Cases source coverage and partial failure

The plans name an exact store and a Cases collection but do not define source
registration/discovery, default selection, pagination across stores or collection
coverage. The already-created live Case resides in the private intake store,
which is distinct from the configured Service daemon database. A UI that lists
only daemon connections could omit that Case; an unavailable store could also
look like an empty collection.

Evidence: Cases plan Navigation/Ownership sections; Hub service.mjs lines 26–35,
bridge.py line 158; `scripts/setup/instance.py` lines 267–284.

Recommended initial scope: register the retained intake store as a first-class
source, select it by default, and provide a store selector for explicitly
configured/authorized stores. Each store owns its pagination and reports coverage,
health and observation freshness. Defer a merged cross-store All Cases feed.
An unavailable source is unavailable/stale, never successfully empty. Saved
connection metadata does not itself confer read permission. Originating Matrix
inbox/room links are optional for Cases created through other channels. The source
Request is a canonical Service record even when it has no local Hub receipt; its
inspection must not depend on fabricating one.

Acceptance: the existing synthetic Case is discoverable; equal Case IDs in two
stores stay distinct; a failed store remains visible with coverage/error state;
changing the selected store cannot reuse another store's cursor/cache or grants;
a non-Matrix Case remains inspectable without an invented room or local receipt.

### R3 — P1: plan replacement and unresolved handoffs

The proposed v2 approve-and-release allows open/planned Cases and a fresh Case
version, but does not bind the previous selected plan or its handoff disposition.
If the first delivery is pending or uncertain, another valid approval can create
a second outbox. Both deliveries could later create runs. Case version CAS alone
does not settle that prior release.

Evidence: consolidation plan Service approval section; Service
`src/service_management/planning.py` lines 44–59 and 119–138. Existing v1 rejects
replacement until the previous handoff has a known started run and requires its
exact superseded_run_id. ADR 0002 lines 74–93 also preserves carry-forward proof
and says revision does not implicitly cancel the old run. Cached main retains
these guards.

Recommended first v2 slice: initial release only, with no existing approved
selection or retained release/handoff. Pending or uncertain delivery permits
original reconciliation only. Specify a separate revision/supersession command
before supporting replacement: exact prior selection/run, cancellation versus
explicit overlap, trusted carry-forward and their failure/recovery states.

Acceptance: a second distinct release is rejected while the first is unresolved;
exact original retry returns its original result; no old run is silently cancelled
or repinned; later revision cannot invent successful output evidence.

### R4 — P1: mixed-version business-policy enforcement

Keeping v1 endpoints/results and scopes readable is valuable, but a v2 business
approval gate cannot be enforced by client negotiation alone. Existing v1 plan
approval accepts authorized pin/input intent without the new complete proposal,
matched/generated classification and operator-decision evidence. An automation
subject retaining that permission could send a fresh v1 approval instead.

Evidence: consolidation compatibility section; Service planning.py lines 44–60,
119–138; `application.py` lines 49–74 and 113–125.

Recommended decision: transactionally enforce an explicit policy lane for
v2-managed Cases/workspaces. Reject fresh legacy release commands that would
bypass that policy; new dispatcher credentials receive no legacy bypass. Preserve
valid exact committed v1 result recovery, old read representations and retained
outbox reconciliation. Define migration/legacy allowlisting explicitly, without
silently revoking historical recovery or accepting revoked credentials.

Acceptance: fresh legacy approval/revision cannot evade a v2-governed generated
plan's operator gate; an authorized exact old retry recovers the unchanged original
result without a new handoff; all supported ingress paths enforce the same rule.

### R5 — P2: complete Case plan versus Runtime execution graph

The Cases plan currently derives graph edges from Runtime version.get. That is
the executable DAG; a complete CasePlan can also describe human handling,
instructions, review gates and other obligations outside that graph. Treating
one as the whole other would omit meaningful Case progress or imply that Runtime
completion establishes the complete handling plan's completion.

Evidence: Cases plan lines 45, 67–72 and 109–112; Runtime
`docs/api-and-executor-v1.md` line 23; normalized
`schemas/case-plan.schema.json` lines 46–57.

Recommended representation: distinguish Case plan and Runtime execution, with an
explicit versioned node mapping where one exists. Render handling nodes/edges
only when declared by the retained content schema. An execution-only graph must
say that it is an execution subgraph; absent handling structure stays readable
as content, not inferred edges. Preserve the no-plan Case behavior.

Acceptance: an unplanned Case has no fabricated graph; a human milestone absent
from Runtime remains visible in the Case plan; a version-mismatched overlay is
rejected; completed Runtime work does not imply completed review/closure/reply.

### R6 — P2: stable ontology identity versus snapshot evidence

The consolidation plan's blanket requirement for revision-specific semantic links
includes CasePlan→Case. The normalized CasePlan.case property explicitly means
the stable Case identity. Replacing that relation with a snapshot identity would
change the shared schema's semantics.

Evidence: consolidation plan lines 234–240; normalized
`schemas/case-plan.schema.json` lines 77–79.

Recommended correction: retain stable identity relationships where the ontology
requires them. Separately record exact canonical Request/Case versions and stored
object revisions in approval/provenance context. The RDF mapping profile must
expose both kinds of relationship and distinguish them explicitly.

Acceptance: RDF traversal from a plan reaches its stable Case while approval
validation still rejects a substituted/stale snapshot. New Case revisions do not
silently change an already-approved plan's evidence.

## Cross-review consensus and implementation gate

All three perspectives agree that the store/collection and release-policy gaps
are material, rather than normal missing schema implementation. Domain and product
review also agree on the graph and stable-identity distinction. The proposed
ProcedureRepository boundary, Service-owned business decisions, source retention,
consumed manifests and separate quality/pre-execution gates remain sound.

The recommended defaults above are proposals, not silently adopted decisions.
Once the identity, collection and compatibility choices are settled and written
into the contracts, the smallest next slice remains:

1. Authorized bounded Service Cases collection/detail reads and narrow Hub adapter.
2. Shared Zenith UI compact list and no-plan Case inspector, committed library-first.
3. Hub integration with exact store scoping, freshness and refresh continuity.
4. Broader source/plan release and explicit graph mappings in later slices.

Finalizing closed schemas, operation descriptors, RDF compiler fixtures, the file/
DB recovery protocol, skill-adapter coverage and regression tests remains planned
implementation work. Optional SOP confidence and dynamic hierarchy do not need to
block the read-only Cases slice. Routine policy-driven Request-to-Case automation
is a future product follow-up; the manually reviewed synthetic milestone does not
establish a permanent human-only workflow.

## Verification and preservation

This roundtable ran source and contract inspection, not implementation tests or
live mutation probes. The earlier nine conversion regressions and live synthetic
Case walkthrough remain separate evidence; they do not cover these new contracts.
Only this review record, links/status in the two plans and changelog rationale were
updated. Application code, owner repositories, installs, sessions, key stores,
wallet, rooms, Requests/Cases, forwarding settings and Devgraph were untouched.
