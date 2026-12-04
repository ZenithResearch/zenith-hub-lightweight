# Cases view: follow-up to reviewed Request conversion

Status: proposed scope, 2 December 2026. The
[R1–R6 resolution plan](../dispatch/gap-resolution-plan.md) now defines material
identity, directory, graph and semantic subplans. Those proposed contracts take
precedence and passed the [design recheck](../dispatch/gap-resolution-review-2026-12-02.md).
Implementation and qualification evidence remain required.
This document does not implement routes,
change Service contracts or authorize execution. The immediate milestone remains
[reviewed Request → open Case](request-to-case.md).

## Delivery order

1. Verify receipt, explicit qualification/acceptance and conversion into one open
   Case, without an SOP, Runtime, Frank or Hermes. Preserve exact command IDs and
   recover an uncertain result before offering another conversion.
2. Add a Cases collection and expandable details so an operator can find and
   inspect the resulting obligation independently of its original inbox row.
3. Add a read-only plan graph and, where authorized Runtime evidence exists,
   execution overlays. An unplanned Case is fully usable at step 2.

No company-authored SOP is assumed. The bundled uppercase process remains an
isolated development example and is never selected for an incoming Request.

## Navigation and layout

Provide Requests and Cases as distinct destinations within Work. Cases initially
browses one selected store: the retained local intake source is registered and
default, with a selector for other explicitly configured/authorized sources.
Pagination/coverage/freshness belong to each store; no merged All Cases feed.
Unavailable sources remain visible as unavailable, never successfully empty. The current
`/hub/requests` link remains valid; proposed additive routes are `/hub/cases` and
`/hub/cases/[storeKey]/[caseId]`. The server-issued storeKey resolves one configured Service-store identity; reject
missing/moved/mismatched bindings rather than guessing a default. Equal Case IDs
in two stores remain distinct. Each Request with a confirmed conversion links to its Case,
and each Case exposes its canonical source Request. Matrix inbox/room links are
optional; Cases from other channels use owner-backed source inspection without
fabricating a room or local receipt.
Preserve the persistent shell and existing Hermes/Matrix widgets across these
routes. Navigation and refresh perform reads only.

Use compact rows that expand in place, with an Open Case link for a shareable
full detail route. A row shows the obligation/title, Service lifecycle state,
source Request, latest observation time and a concise next-action summary.
Keep selection, expansion, filters and view mode across navigation/refresh in
UI state keyed before hydration by workspace, exact Service store and viewer
authority epoch. Discard late responses when any scope changes. Do not cache credentials or execution authority there.
Previously authorized observations may stay visible for ordinary network
staleness within the admitted cache lifetime. Known forbidden/revoked access or
identity mismatch clears private data under R2; UI preferences confer no access.

Case details have these sections:

| Section | Contents |
| --- | --- |
| Overview | Obligation, source Request, canonical Service state/version and what needs attention |
| Progress | Plan availability, release/handoff state and current authorized execution observations |
| Plan / graph | Separate complete handling-plan content/declared graph and Runtime execution subgraph, joined only by exact versioned mappings |
| Activity | Available owner-returned decisions and events in order, with actor/time/provenance |
| Evidence | Exact output/artifact/receipt references, verification status and source revisions |

Render only evidence returned by the authorized owner contracts. If full activity
or a field is not exposed yet, label that limit; do not invent an audit history
from local timestamps or equate a creation receipt with current Case state.

## State and graph behavior

Assignments target zn:Entity recipients, covering both Person and Agent. SOP and
knowledge-base routing can dispatch through Matrix; local subagents are another
adapter. Show dispatch, delivery, response and review evidence separately without
hard-coded human milestones. See the [dispatch clarification](../dispatch/recipient-dispatch-clarification.md).

Keep these independent in both data and display:

- Service lifecycle: `open`, `planned`, `closed` as returned by Service.
- Plan availability and exact immutable revision/published process pin.
- Handoff disposition, including pending, started, failed and uncertain outcome.
- Runtime run/step/Attempt state and evidence freshness, when authorized.
- Quality review, closure and requester delivery, only when separately recorded.

An open Case without a plan shows **Open · no plan yet**, its obligation and
available history. It has no process steps or fabricated percentage/graph. A
text-only legacy plan remains readable; it does not establish a complete DAG.

For an actual plan, render handling nodes/edges only when declared by its exact
retained content schema. Display Runtime's executable graph as a separately
labelled subgraph. Use the [R5 mapping](../dispatch/gap-resolution/05-plan-and-execution-graphs.md)
for any overlay; do not substitute the execution DAG for all Case obligations. Node inspection shows supported inputs, outputs,
worker/capability mappings and evidence. Overlay observed step states without
altering the saved plan. Show every concurrently active step; a DAG can have more
than one current step. Distinguish unknown, blocked and failed using the owner's
reason rather than guessing from an absent worker or stale connection.

Graph rendering is read-only. Loading, expanding, panning, selecting or refreshing
never creates a plan, approves it, releases execution, retries work or closes a
Case. A completed Runtime run does not by itself close the Case. Keep a textual
step/dependency view available for keyboard and assistive-technology access.

## Ownership and contract work

Service Management remains the canonical Request/Case owner. Runtime owns
published executable versions, runs, steps, Attempts and execution receipts.
Hub composes authorized views and retains exact stored-object references; it
does not create a second Case lifecycle or read another service's SQLite tables.

The inspected Service v1 API has `request.execution`, `case.summary` and
`case.plan-history` queries. It does not yet expose a complete authorized Cases
collection. `case.summary` provides canonical Service state plus a redacted,
explicitly derived Runtime projection; it is not the full DAG or canonical
Runtime step inspection API. Current Hub conversion rows retain creation receipts. The current private intake
bridge cannot invoke the Case queries: it is restricted to ServiceRequest receipt
operations and exact reviewed conversion commands. A new narrow Case-read adapter
and permission contract is required; do not broaden receipt-only receiving grants.

Intake's request-intake/service.sqlite and a managed daemon's data/service.db are
distinct stores even when they reuse one software installation. Qualify every Case
reference by persistent owner-issued store identity and dataset epoch under R1;
the current path-derived ID is a preserved legacy alias, not dataset proof. Completed conversion receipts remain frozen; retain
new observations in separate records with exact owner versions and timestamps.

Before a complete Cases view ships:

1. Define a bounded, authorized Service collection/detail read contract, including
   pagination, namespace/store identity, authorized visibility, stable ordering,
   obligation/source Request, versions and freshness. A local linked-Case index
   may aid navigation but must not be labelled the complete Service collection.
2. Reuse existing summary and plan-history reads where they are sufficient;
   extend missing read fields additively with producer/consumer fixtures. Loading
   a collection must not request write permission or broaden receiver grants.
3. Resolve exact plan/process/run references through supported owner APIs. Runtime
   `version.get` and `run.get` are separate reads for execution edges/state.
   Handling edges come from retained CasePlan content; exact R5 mappings join
   them without inferred human state. Never substitute the
   current published version for a Case's older approved pin.
4. Reuse the existing normalized Request, Case and CasePlan definitions. Distinguish
   application read models from ontology objects. Preserve each typed object's
   exact JSON-LD revision and trusted definition pin; UI expansion adds no class.
5. Finalize shared list, inspector, activity and graph components in
   `zenith-ui-deployment`, commit them there first, then import them into Hub with
   verified provenance. Use Zenith design tokens, restrained spacing and the
   existing theme. Schema-driven content uses validated data; approval controls
   remain explicit application components.

## Compatibility and acceptance gates

Keep existing Requests routes, receiving policies, command envelopes/idempotency
IDs, stored Case receipts, historical plan revisions and old UI snapshots readable.
Read-only views do not migrate accounts, devices, rooms, key stores or
installations. R1 owner identity metadata and R2 source-directory registration
may require explicit reviewed migrations; do not describe the whole delivery as
migration-free. Any later owner schema change needs its own explicit
migration/rollback review; do not rewrite historical objects to populate the UI.

The immediate conversion gate checks explicit review before mutation, one Case per
exact conversion, no Runtime/Frank dependency, restart recovery, lost-ack retry,
stale-version rejection, scoped authority and unchanged intake permissions.

Cases-view acceptance must additionally prove:

- A confirmed new Case is reachable from both its Request and Cases collection.
- Opening it shows current authorized Service state, separately from its original
  receipt; a failed refresh retains the last observation with a stale indicator.
- An unplanned Case works with execution services absent and says no plan yet.
- An actual pinned plan renders all nodes/edges, parallel active work and available
  evidence; a missing plan/run/permission produces an honest bounded empty state.
- Historical Case plans continue using their original versions after publication
  of a newer process version. Uncertain observations never appear completed.
- Unauthorized Cases and sensitive inputs never leak via list/detail, caches,
  graph tooltips, errors or activity. Workspace changes clear scoped UI state.
- Refresh/navigation preserve UI continuity and trigger no install scan or writes.
- Closure and requester-response state are displayed only from their own evidence.

## Source baseline and validation limits

Reviewed against Hub branch `codex/request-case-conversion` at `d6cf485`,
`src/lib/requests/case-actions.mjs`, shared `Requests/RequestCaseAction.tsx`,
Service Management `docs/command-api.md` and its closed query-result schema,
and Runtime `docs/api-and-executor-v1.md` in the existing local checkouts.
These establish source capabilities, not live acceptance or current remote state.
No existing qualified React Case/DAG visualizer is assumed. The consolidated
[Request/Case/procedure plan](../dispatch/dispatcher-case-dag-plan.md) records the
owner read-contract dependencies and independent roundtable corrections.
