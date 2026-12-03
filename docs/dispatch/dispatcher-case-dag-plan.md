# Request, Case and procedure consolidation plan

Status: proposed plan with an explicit [R1–R6 resolution layer](gap-resolution-plan.md).
The six material subplans supersede conflicting earlier proposed wording and
passed the [independent design recheck](gap-resolution-review-2026-12-02.md).
Implementation, schemas, migrations and live qualification remain outstanding. The original
[readiness findings](implementation-readiness-roundtable-2026-12-02.md) and earlier
coherence review remain historical evidence, not implementation qualification.
Planning date: 2 December 2026. This is the single cross-repository plan for
Frank/Service/Runtime SOP consolidation. It incorporates the separate
[Cases-view scope](../guided-setup/cases-view-plan.md), not a competing execution
implementation. No SOP refactor, publication, deployment or live authority change
is authorized by this document.

## 1. Immediate delivery and established decisions

The subsequent [recipient dispatch clarification](recipient-dispatch-clarification.md)
governs graph assignments: use zn:Entity recipients and SOP-owned Matrix routing,
not hard-coded human review. Specific release policies still govern their own
operator decisions and do not derive authority from Matrix delivery.

The immediate delivery is **received Request → explicit review/acceptance → one
open Case**, with no company-authored SOP and no Runtime, Frank or Hermes
requirement. Case conversion approves the obligation only. It does not approve a
DAG or release execution. Preserve the existing conversion drafts and finish this
milestone independently of the consolidation work.

Next, provide Cases as a Work destination with compact rows, expandable details,
activity and evidence. A Case with no plan shows **Open · no plan yet**. Later,
show its actual plan graph and independently observed execution. A Case itself is
not a DAG; multiple steps can be active concurrently.

Established user decisions for later delivery:

- Frank is the dispatcher/planner, with a distinct executor role. Frank or a
  designated agent can oversee a worker group; the dispatcher need not do every
  leaf task or quality review.
- Reuse the Case only for the exact same Request/recovery. A distinct Request
  creates a distinct Case even if its wording or selected SOP matches.
- Matched-SOP approval may depend on qualified confidence and company policy.
  A model assessment is advisory. HNN/System 1 is a possible provider, not an
  established SOP-selection authority or qualified matcher.
- A generated plan always needs operator approval. **Plan approval releases its
  exact execution scope**; no ordinary second Start button is required. Runtime
  admission, worker readiness and actual effect authority remain independently
  enforced.
- Parent/overseer dispatches bounded parallel children, aggregates their results,
  substantively reviews them and then continues. Mechanical success is not a
  quality decision.
- The first later reference/test procedure is Anima's existing brand-book/branding
  skill workflow. Do not invent another test SOP, package an SOP collection, seed
  a catalog or automatically publish/activate procedures.
- Preserve setup, connections, Requests/Cases, sessions, rooms/device identities,
  key stores, wallet/keys and data. Keep Devgraph untouched and production website
  forwarding disabled.

Later founder-authored intake fixture (planning handoff, 3 December): community
signup is a Request to join Zenith through website intake, tracked in
[Hub #25](https://github.com/ZenithResearch/zenith-hub-lightweight/issues/25).
The team will write its test SOP; the planned Frank authoring role will produce
and save its reviewed DAG through the Hub. No such SOP or qualified planner is
assumed today. The earlier waitlist database/Resources API direction is withdrawn.
This handoff authorizes no activation, applicant-data transfer or automatic
execution and does not interrupt the current Cases implementation.

## 2. Current source and ownership boundaries

Inspected local sources are a mixed-age stack. Cached upstream refs are not a
claim about the latest remote or the installed artifacts.

| Repository / source | Observed baseline | Meaning |
| --- | --- | --- |
| Hub | `codex/request-case-conversion`, `d6cf485`; cached main `1395592` | Reviewed conversion and immutable creation receipt; no complete Cases collection |
| Zenith UI | `codex/request-case-conversion`, `fc0f1d6`; cached main `f27b323` | Shared React Requests/review components; library-first import rule |
| Service Management | `codex/process-execution`, `dece20d`; cached main `bc084f2` | Request/Case owner; newer main adds explicit normalized projections |
| Process Runtime | `codex/process-execution`, `fbbe560`; cached main `2efdf96` | Static typed DAGs; authoring/publication; old branch has removed Anima resources |
| Frank | `codex/process-execution`, `58e3036`; cached main `331833d` | Old checkout executor; newer main also has authoring workspace/approval CLI |
| Normalized ontology | `4a5e54d`, release profile v0.1.0 | Request, Case, CasePlan and reusable SOPContent semantic building blocks |
| Anima | canonical native HTML/TypeScript/CSS/WASM client | Reviewed brief and original-reference intake; no React migration |
| Legacy Hub / Claude Hub / Juice | reference-only existing source and WIP | Prior skills, process prose and brand intake evidence; not deployment authority |

Frank and Runtime checkouts have unrelated changes; preserve them. Do not base
implementation branches on an old checkout simply because it contains useful
files. Reconcile candidates against the authoritative current main first. Hub/UI
conversion draft PRs remain separate from this plan.

| Data / decision | Owner | Consumers and constraints |
| --- | --- | --- |
| Requests, obligations, Cases and closure | Service Management | Hub/Frank use owner API; no direct SQLite or alternate Hub lifecycle |
| Complete per-Case plan proposals, assessments, decisions and release outbox | Service Management, proposed additive feature | Same API for Frank/human, distinct verified subjects and scopes |
| Full reusable procedure source | Proposed ProcedureRepository module at Runtime's generic authoring boundary | Immutable source/artifact revisions; broader than executable draft JSON |
| Executable definitions and published snapshots | Runtime | Existing ProcessDefinition/ProcessVersion; bind exact procedure source version |
| Company applicability, reuse eligibility and selection policy | Service Management | Index/publication/model confidence grants no approval |
| Search/discovery index | Rebuildable projection of authoritative source and version records | Never a second editable definition store or authority source |
| Runs, steps, Attempts, leases, effects, outputs and receipts | Runtime | Frank executors/overseers operate through bounded owner interfaces |
| Planning/assessment/overseer/worker behavior | Separate Frank ports/modules | Provider implementations and journals are not canonical Case state |
| Settings, connections and operator presentation | Hub and shared Zenith UI | App DB stores bindings and exact references, not duplicate SOP/run authority |
| Reviewed brief and selected original references | Anima client/source contracts | Retain exact reviewed bytes/digests and identity during Service ingestion |

### Storage decision and alternatives

Recommend a distinct **ProcedureRepository** module at Runtime's existing generic
authoring boundary initially. It stores the complete reusable source separately
from executable records, using owner-managed immutable object storage and indexed
metadata initialized by that service. It is a new storage capability, not an
assertion that today's executable schema already stores an entire SOP library.

Alternative A, a generic document service, separates knowledge storage cleanly but
adds another deployable service and cross-service recovery boundary now.
Alternative B, making Service own every procedure document, narrows procedures to
request handling even though Runtime already supports independent personal-review
and development procedures. Defer A until its operational need is demonstrated;
keep Service's company-specific approval/applicability policy separate either way.

Use one authoritative structured normative source, validated against SOPContent
plus a versioned application envelope. Retain original imported prose/files as
immutable evidence. Imported prose must be explicitly reconciled into declared
rules/actions; a hash alone does not preserve meaning or establish implementation.
Generate the editable/readable presentation from structured content. An
unreconciled import is discoverable as such but ineligible for automatic reuse.

Each ontology-typed source/plan version has its JSON-LD file in owner object
storage and an application row referencing that exact revision, byte digest,
trusted content schema and definition-set pin. Hub retains exact owner references;
any local mirror is an immutable validated projection, never another editable
source. Runtime must implement/test this object-repository adapter; do not import
Hub's JS database internals into Python or claim interoperability from equal IDs.

## 3. Actual gaps and Anima reconciliation

1. Runtime authoring currently retains extracted `source_draft` and provenance,
   not necessarily the complete original Markdown/SOP bytes. A prose-only change
   may leave compilation_hash unchanged. Retain and bind both source revision
   and executable pin before claiming complete procedure/approval fidelity.
2. Frank workspace on cached main supports validate/draft-put/publish/get/catalog
   with durable command recovery. It is not a natural-language planner or a
   calibrated generic SOP matcher. Legacy keyword overlap is retrieval evidence.
3. Service `case.plan` is text scope; existing plan approval/pin records alone are
   not complete normalized CasePlan content. Newer projection code explicitly
   requires that full content to be supplied.
4. Service v1 has request.execution, case.summary and case.plan-history, but no
   complete Cases collection/detail/audit API. Summary omits obligation, source
   Request and sensitive step payloads. Hub's private intake bridge cannot invoke
   even the Case queries today: it admits receipt operations and exact reviewed
   conversion commands against ServiceRequest only.
5. Intake's Service store at setupRoot/request-intake/service.sqlite differs from
   the managed daemon's data/service.db, even when both reuse the same installed
   software. Bind every Case reference/list/cache to exact store identity.
6. Runtime supports static DAG parallelism/joins; readiness currently means all
   dependencies succeeded. Its closed Step shape has no generic conditional
   predicate, child-run expansion, skill instruction or tool-authority fields.
   A boolean `approved:false` output does not block a successor by itself.
7. Exact execution evidence also needs a qualified Runtime dataset identity. The
   inspected Runtime has no persisted logical identity port; R1 adds it before
   overlays/replacement, without blocking read-only unplanned Cases.

The old Runtime branch's `resources/processes/zenith.anima.brand-package.*` and
its structural test were removed on cached main. Preserve them as source evidence;
do not silently resurrect bundled procedures. Inspect their authoring lineage and
reconcile an explicitly selected candidate through operational publication later.
The candidate's presence, compilation hash and historical catalog mention prove
neither approval, installed actors nor qualified execution.

Its eight generalized steps cover qualification, parallel market/visual research,
strategy, system development, roundtable, human brand-direction review and package
assembly. The actual legacy `.claude/skills/brand-package/SKILL.md` instead names
account manager, research, strategy, narrative, visual research, visual systems,
creative director and QA seats, with research subskills including icp-derivation,
maslow-hierarchy-mapping and emotional-resonance-synthesis. These are not yet a
checked executable mapping. Narrative and QA coverage must not disappear in
consolidation.

Before using a synthetic Anima procedure, produce a coverage matrix for every
seat/subskill: authoritative source/version/digest, inputs/preconditions, output
schema, tool/resource/effect scope, implementing adapter, reviewer and evidence.
Unresolved mappings are explicit blockers; no implicit Hermes fallback. Anima
brief v2 permits missing references while an older skill requires references or
an explicit waiver: resolve this as an input-precondition/clarification policy.

Retain service.intake.v1, service.reviewed-brief.v1, original reviewed-brief hash,
selected-reference manifests and separate submission/idempotency IDs. Preserve
anima.brand-brief.v1/v2 compatibility. The current canonical native client's
review model and Juice's portable delivery source need a field-by-field mapping;
flattening them to a summary or organization name is insufficient. Historical
Matrix-first intake does not waive Service/Runtime effect authority.

## 4. Proposed contracts for implementation review

Names below are proposals, not implemented/public promises. Keep v1 commands,
results and replay bytes unchanged. Introduce negotiated Service v2 command/query
and result schemas alongside v1 for new aggregate/read operations; do not append
new fields to existing closed v1 schemas in place. Bind native operation mappings,
SDK decoders, fixtures and version selection together before enabling v2 clients.

### Procedure source and executable binding

`procedure.source.v1` application envelope:

| Fields | Required validation / owner |
| --- | --- |
| procedure_id, source_version, previous_source_ref | Stable source identity, immutable version lineage; ProcedureRepository |
| semantic_content | Validated SOPContent: applicability, inputs, rules, actions and outcomes |
| source_mode, imported_document_refs, rendered_document_ref | Imported/native provenance; retain actual originals when present and a deterministic rendition; never fabricate an imported original |
| content_schema_ref, definition_set_ref | Immutable trusted schema closure and ontology release pin |
| skill_bindings, instruction_refs | Exact source revisions/digests, roles, per-step mappings and allowed resource requirements |
| provenance | Authenticated submitter separately from asserted original author, source/creation lineage and reconciliation status |

Compose SOPContent rather than modifying its closed definition. Generic
ArtifactRef currently permits an omitted revisionId; this application profile
requires exact immutable revisions and verifies semantics/bytes/type/pin together.
Until a shared-domain class is justified, use zn:Artifact with explicit content
schema, not an invented normalized SOP class.

A publication binding records the exact source-version reference, extracted draft
revision, compiled process pin/hash and execution-manifest reference. Store raw
source/blob files plus metadata/JSON-LD revisions with staged immutable writes and
a single owner commit pointer. Recovery removes only uncommitted staging; a
committed source or published version is never rewritten. Specify fsync,
interruption recovery, blob retention and orphan collection before migration.

`frank.execution-manifest.v1` is a proposed separately versioned, retained artifact
mapping declared step IDs to exact instruction/skill schemas/revisions, worker
roles/capabilities, provider/tool bindings, permitted resources and review gates.
Bind it as supported typed input/artifact content and in the CasePlan approval.
Do not inject unknown instruction fields into today's Runtime Step JSON. The
manifest must be declared in the exact process inputs and bound into every
relevant claimed step. At dispatch, compare actual instruction/skill/provider/tool
configuration and resource scope to the approved manifest digest. Deployment drift
must deny or require a new review; an unconsumed side artifact is insufficient.
Artifact resolvers verify bytes and scoped access; no arbitrary schema/URL fetching.

Use a separate explicit Procedure API on the Runtime deployment, alongside
unchanged Runtime v1: proposed `/v1/procedures/commands` and
`/v1/procedures/queries` with closed `procedure.command.v1`,
`procedure.query.v1`, results and transport schemas. Clients explicitly select
this API only after capability/version discovery; no in-place Runtime v1 extension
or fallback publication is allowed. Proposed operations are:

| Operation | Permission and concurrency boundary |
| --- | --- |
| procedure.source.create / import | Scoped authenticated author/importer, owner-derived store/namespace, null initial version and durable command ID; import remains unreconciled |
| procedure.source.revise | Expected current source revision CAS; append immutable source version, never overwrite old version |
| procedure.source.reconcile | Explicit reconciler authority for exact imported and structured versions plus coverage evidence; submitter identity does not establish original authorship |
| procedure.publish | Separate publisher authority, expected source/draft revisions and exact source/manifest binding; commit Runtime version plus publication binding and command result in one owner transaction after blobs are durably staged |
| procedure.source.get / history / catalog | Bounded namespace/viewer-authorized reads and cursor-bound discovery; snippets obey the same source visibility rules |

Command idempotency is scoped to owner store, verified subject and request ID;
exact retries recover retained results and changed intent conflicts. Competing
source writers cannot overwrite one another. Read/catalog permission cannot import,
reconcile, publish or approve company reuse. Publish authority is not company
eligibility authority. Existing Runtime v1 publications remain supported but
unqualified for automatic SOP reuse until an explicit validated source binding
exists. No API grants broader access merely because a source is discoverable.

Before schema implementation, pin a field-to-JSON-LD/RDF mapping profile covering
source-version identity/lineage, original and rendered artifacts, publication to
source/manifest, and CasePlan to Case/source/manifest/predecessor. Stable identity links retain the target required by the shared schema;
revision-specific evidence links resolve exact retained versions. Both are
RDF-queryable under the [R6 profile](gap-resolution/06-semantic-identity-and-snapshots.md); embedding an
opaque content blob or merely storing JSON-LD is insufficient. Specify trusted
predicates/context definitions, authoritative fields versus projections, and
wrong-type/revision rejection fixtures. Reuse existing predicates when sufficient;
otherwise review the owning domain's extension and consumers before adding terms.
No new ontology class is presumed. SOPContent rules are strings: schema validation
does not prove their implementation; unresolved source-to-execution constraints
block publication/reuse qualification.

### Service proposals, assessments and release

Planning starts from an existing canonical open Case in this delivery sequence.
No Case+plan distributed transaction is assumed.

| Proposed operation / record | Semantics and essential bindings |
| --- | --- |
| case.plan.propose | Retain immutable complete content for exact store, Case/version, source Request/revision and obligation; no release |
| case.plan.proposal.get/history | Bounded authorized inspection of retained proposals, refs and separately stored assessments |
| case.plan.assess | Append immutable advisory candidate assessment; authenticated assessor provenance, no approval/write-scope escalation |
| case.plan.approve-and-release | Initial release only: no prior approved selection or retained release/handoff; verify Request/Case/proposal/policy and atomically commit scope/open→planned, immutable plan, decision and one outbox under R3/R4 |
| case.list / case.inspect / case.activity | Bounded authorized collection/details/history; no mutation, installation scan or new write permission |
| explicit continuation / takeover | Owner-authorized readback and new recorded intent when subject changes; no impersonation or silently rebased retry |

Illustrative v2 approval payload (all referenced schemas/records are validated):

```json
{
  "schema": "service.command.v2",
  "request_id": "durable-approval-command-id",
  "resource": {"kind": "Case", "id": "case-id"},
  "expected_version": 1,
  "operation": "case.plan.approve-and-release",
  "payload": {
    "expected_store_id": "trusted-owner-store-id",
    "proposal_ref": {"id": "proposal-id", "revision": 1, "sha256": "exact-digest"},
    "policy_ref": {"id": "company-policy", "revision": 1, "sha256": "exact-digest"},
    "requested_decision_kind": "operator",
    "reason": "Reviewed the exact retained plan",
    "release_scope_ref": {"id": "scope-id", "revision": 1, "sha256": "exact-digest"}
  }
}
```

The complete v2 schema also requires the canonical Service Request version and
exact source object revision (separate version spaces), via the retained proposal
and an explicit release-time comparison. Expected Case version alone cannot
protect against a relevant Request edit. Approve-and-release accepts only allowed
open/planned Cases only when no earlier approved selection/release/handoff exists,
and rejects closed/stale state. It performs open→planned, approved scope, plan
selection, decision and outbox in one transaction. Exact original recovery is
separate; failed or uncertain delivery cannot allocate a second release. Explicit
replacement, old-run disposition and retirement barriers follow [R3](gap-resolution/03-release-and-supersession.md).
Do not call a separate v1 case.plan between review and release.

The receiver derives the actor and permissions from verification; the payload
cannot claim operator identity, policy authority or its own trust. Exact
cross-store references are checked against receiver configuration, not accepted
as routing authorization. Schema details, bounds and operation descriptors are
an implementation gate; the example is not executable today.

Complete retained CasePlan content binds exact Request/source revision,
Case/obligation, procedure source revision, typed inputs and selected original
references, full instructions/invariants, content schema/definition pins, DAG and
published process pin, execution manifest/skill/worker/resource/tool mappings,
quality-review gates, effect/budget constraints and release scope. Every immutable
plan version is zn:CasePlan; selection/approval is separate. Do not introduce a
CasePlanRevision ontology class or treat scope+pin as full content.

Service derives a receiver-validated proposal classification; Frank cannot
self-assert that a proposal is a matched SOP. Retain a derivation record binding
an exact company-eligible source, published version, manifest, current eligibility
policy and allowlisted typed parameterization/expansion rules. Compare all normative
content, graph, instructions, review gates and resource/tool mappings to those
rules. An allowed typed-input instantiation can qualify as matched. Any change
outside the approved transformations, unresolved lineage or unsupported derivation
is generated/unqualified and operator-only. Caller labels, model confidence and
requested_decision_kind cannot establish eligibility. Include forged-matched
bypass tests alongside valid bounded-instantiation tests.

Assessment binds exact Request/proposal/candidate/source versions, evidence and
input hashes, provider/model/weights/protocol/calibration identities, score
meaning, uncertainty/OOD/abstention, observation and expiry. Service evaluates it
under a versioned company/SOP/risk policy with explicit thresholds. Missing,
stale, unsupported, unqualified or uncertain evidence routes to clarification or
operator review. Do not invent a universal threshold. Generated provenance always
requires an operator decision, even at high confidence. A scoped Wallet session
permits calls; it does not itself satisfy that business approval.

Existing v1 subject+request_id idempotency remains authoritative. Before dispatch,
retain exact envelope bytes, actor namespace and IDs. Same subject exact retry
recovers the original result before current-version checks. A human submitting
Frank's ID under different credentials is not that retry. Provide authorized
readback and an explicit takeover/continuation rather than sharing broad keys.
Unknown acknowledgement never means failed/uncommitted. Under [R4](gap-resolution/04-policy-lanes.md),
the receiver enforces legacy_v1/guarded_v2 policy lanes across every ingress.
Fresh legacy release/text-plan/closure calls cannot bypass guarded business
policy. Current-authority exact old result recovery and retained outbox
reconciliation remain supported; caller transport/version cannot downgrade a Case.

### Cases read model and presentation

Use the Cases-view document for layout and [R1/R2](gap-resolution-plan.md) for
identity and collection behavior. Service issues persistent dataset identity;
path hashes are legacy aliases, not dataset proof. Register the intake store as
a first-class default and browse one explicitly selected authorized store with
per-store pagination/coverage. No federated All Cases feed is promised. Bind
`(Service store ID, Case ID)` in
routes/references; a bare Case ID/display label cannot select a store. A
server-issued list cursor is bound to store, namespace, viewer authority epoch,
filter, stable ordering and authorized-scope visibility revision; swapping any binding rejects it.
Choose bounded defaults/maxima in the schema. New Case read authority uses a
separate narrow adapter; do not expand receipt-only receiver policy as a shortcut.

The immutable creation receipt stays unchanged. Later observations live separately
with exact owner version/time and explicit freshness/gap status. Read the pinned
handling graph from complete retained CasePlan content, when explicitly declared.
Fetch the separate Runtime executable subgraph through version.get and execution
through matching run.get; exact versioned [R5 mappings](gap-resolution/05-plan-and-execution-graphs.md)
connect the views without inventing human milestones. Sensitive outputs/receipts
use separately authorized/redacted APIs. Service
summary's derived counts are not a complete Runtime graph or guessed denominator.

Hub already uses React/Next and imports shared Zenith UI. Finalize shared list,
graph, inspector and form components there first. Swift ZenithOS graph/list/detail
and inspectors are design references requiring contract reconciliation, not
importable React views. Anima remains its native TypeScript client. Dynamic content
is validated data, not remote executable UI or remote approval logic. Bound graph
size/layout, offer accessible list/dependencies and progressive inspection.

## 5. State, authority and durability diagrams

```mermaid
flowchart LR
  M[New Matrix event] --> R[Retained Request]
  R --> V[Review obligation]
  V --> C[Service commits open Case]
  C --> I[Cases list and inspection]
  X[Exact original retry] --> Q[Same subject and command readback]
  Q --> C
  D[Different Request with same wording] --> N[Distinct Case]
```

```mermaid
flowchart LR
  C[Existing open Case] --> P[Frank proposes exact complete plan]
  P --> K{Proposal origin}
  K -->|Matched SOP| A[Immutable confidence assessment]
  A --> S{Qualified company policy permits release}
  S -->|No or uncertain| H[Operator review or clarification]
  S -->|Yes| B[Service policy decision]
  K -->|Generated| H
  H -->|Approve| B
  H -->|Decline| U[Retain unapproved proposal]
  B --> O[Atomic selection and exact outbox]
  O --> T[Runtime admission and one run]
```

```mermaid
flowchart LR
  P[Approved bounded parent assignment] --> A[Child A]
  P --> B[Child B]
  P --> C[Child C]
  A --> J[Join and aggregation]
  B --> J
  C --> J
  J --> R[Substantive overseer review]
  R -->|Accepted evidence| N[Continue approved work]
  R -->|Declined or uncertain| Q[Block or propose revised plan]
```

The third diagram is a target semantic gate, not a claim that Runtime already
implements value-based branching. Initially materialize a bounded static graph
before approval. An overseer/review handler may succeed only for accepted evidence;
reject/block on a declined review, with downstream handlers independently refusing
invalid approval evidence. Test this across every supported adapter. Add explicit
Runtime predicate/rework/child-run contracts only if a genuine use case requires
them. Never hide a second scheduler inside Frank or mark a rejected task succeeded
with an ignored boolean output.

Anima's later human brand-direction review is distinct from pre-execution
approval of a generated Case/DAG. It cannot retroactively authorize earlier work.
Define a retained `frank.review-result.v1` application artifact before using the
substantive review gate. It binds exact plan/source/run/pin, reviewed input/output
artifact refs and digests, permitted reviewer role and verified identity
provenance, Runtime Attempt/fence, schema/policy version, decision, findings and
blockers. Commit its typed result through supported owner APIs. A successor checks
the committed output/receipt, expected reviewed inputs and allowed reviewer under
the exact plan; arbitrary caller-supplied approved:true content cannot qualify.
Declined/revision-needed output cannot be a successful gate result. This contract
governs substantive quality review and does not replace the separate Service
pre-execution release decision.

Material changes to children, instructions, resource/effect scope or budget need a
new proposal/approval. Bounded expansion already specified by the approved plan
can proceed within its stated limits; initially resolve it before release.

Service atomically commits its decision, immutable selection and outbox; Runtime
publication and run admission remain separate recoverable boundaries. A failed
or lost delivery retains the exact original handoff, not another plan/run. Late
cleanup/error updates compare the exact operation/attempt state so they cannot
overwrite a competing successful activation/selection. Runtime leases, fences and
idempotency guard execution. Quality acceptance, Case closure and requester
response are separate recorded decisions/policies.

## 6. Migration, compatibility and rollout

- Implement from refreshed canonical main in suitable codex/ branches after
  preserving the current conversion drafts and unrelated dirty owner checkouts.
- Retain v1 endpoints/results, original subjects/command bytes/receipts and old
  representations for supported reads and authorized exact recovery. R4 policy
  lanes govern fresh mutations; keeping historical scope/protocol compatibility
  is not permission for a fresh legacy release to bypass guarded_v2. Explicitly
  negotiate v2; frozen old readers still parse old replies.
- Add owner tables/object pointers through versioned migrations with consistent
  DB/object-store backup, manifest and interruption recovery. Review plans before
  applying to a saved installation. No migration publishes or activates SOPs.
- Initially import only the deliberately selected Anima source as an inert
  unreconciled version, with original bytes, provenance and source identity. Do
  not automatically scan/import legacy collections or seed a discovery catalog. Do not rewrite history, recompute request IDs,
  manufacture missing skill implementations or promote old pins to complete plans.
- Owner launchers provision their own storage: Runtime's managed data/runtime.db,
  Service's data/service.db and new source/object directories. Explicitly retain
  the existing intake store identity; moving data to a daemon is a separate
  reviewed reconciliation, never an implicit same-software migration.
- If filesystem content is staged before a DB commit, recovery reconciles only
  that exact staged transaction. Retain committed old versions and unresolved
  outbox/Attempt operations through restart and rollback. Feature rollback in an owner-compatible binary disables new writers while
  retaining enforcement and data. An old binary cannot reopen guarded/new-schema
  storage to bypass policy. Old-backup rollback after newer writes is blocked
  without a qualified lossless recovery plan.
- Keep read caches separate from authority and effect caches. Key before hydration
  by workspace, owner store and viewer authority epoch; reject late cross-scope
  responses and clear on session changes. Never briefly hydrate another workspace.
- Use synthetic selected Anima data with no customer effects first. Live
  publication, credentials, activation and external actions require their own
  concrete review; no automatic production forwarding.

## 7. Milestones and branch/merge dependencies

| Milestone / proposed branch | Deliverable and gate | Dependencies |
| --- | --- | --- |
| M0 Hub/UI conversion drafts | Request → open Case, zero SOPs, exact retry/restart and preservation | Existing scoped Service convert path; independent of SOP consolidation |
| M1 Service `codex/cases-read-v2` | Authorized per-store collection/detail/history + narrow adapter; intake source coverage and failure states | R1 identity and R2/R6 contracts; no broad receiver grant |
| M1 UI `codex/cases-inspection` then Hub same scope | Cases collection, expansion and no-plan detail; read-only continuity | Owner reads + generated clients; UI commit precedes dependent Hub commit |
| M2 Runtime `codex/procedure-source` | Full source/JSON-LD/artifact repository and exact publication binding | Storage decision, normalized profile/schema and migration review |
| M2 Service `codex/case-plan-proposals` | Complete proposals, assessments and initial-only approve-and-release/outbox | R3 initial-release and R4 policy-lane gates plus source/content contracts |
| M3 Frank `codex/case-dispatcher` | Planner/authoring ports, exact manifest, recovery and explicit operator-reviewed generated plan | M2, concrete Anima skill coverage and supported adapters |
| M3 UI `codex/case-plan-inspector` then Hub composition | Separate handling-plan and execution graph, exact mapping, inspector and approval | R5/R6 plus complete proposal/read contract; shared UI first |
| M3 isolated qualification | One selected synthetic Anima brand-book Request → Case → proposal → approval → real supported bounded execution → quality review | No external effects unless explicitly reviewed; no new example SOP |
| M4 Frank/Service confidence policy | Calibrated matched-SOP automation, abstention and policy-decision evidence | Task-specific corpus/evaluation and operator-approved thresholds |
| M5 Runtime/Frank hierarchy | Bounded static children/join/overseer first; dynamic expansion only if versioned contract justified | M3 review semantics and recovery; no hidden scheduler |

M1 Cases work and M2 source-contract design can progress independently after M0.
Anima native intake mapping and skill inventory can be reviewed in parallel with
owner contract design. Implementation merges follow **definition/profile (only if
needed) → producer owner schemas/storage/API → generated clients/fixtures → Frank
adapters → shared UI → dependent Hub composition → Anima native consumer changes
where necessary → isolated qualification → separately approved activation**.
Split producer PRs by read vs planning/source capabilities so Cases inspection is
not blocked by optional confidence/dynamic orchestration work. Do not merge all
old process-execution branches wholesale.

Wallet/secS/Transfer need changes only if an exact missing operation descriptor,
scope or reviewer/session interface is demonstrated. Existing credentials do not
substitute for business approval. No security-stack rewrite is presumed. Every
non-exempt commit, including documentation, gets an Unreleased changelog entry
with what and why. Retain
provenance pins and test fixtures across repositories. Keep worktrees while dirty,
unmerged or used by a server; retire only after authoritative merge/clean/inactive
checks. A weekly audit-only worktree report is recommended; no deletion scheduler
or other automation is installed by this plan.

## 8. Measurable acceptance and review gates

| Area | Required positive and negative evidence |
| --- | --- |
| Case identity | Exact same subject/Request/command retry yields one Case; distinct Requests with equal text yield distinct Cases; cross-subject retry is explicit takeover |
| Immediate flow | Convert without any SOP or execution service; review/navigation/refresh create zero commands until Apply; receiving permission remains receipt-only |
| Source fidelity | Round trip original bytes, semantic content, JSON-LD revision, schema closure and source refs after restart; reject hash/type/revision/pin substitution |
| Normative change | Change instructions while leaving DAG hash unchanged: new source version and fresh relevant approval; old Case still resolves original source |
| Publication | v2 publication/catalog rebuild does not reinterpret v1 Cases; startup/fresh clone publishes and activates zero procedures |
| Anima contract | Retain reviewed brief/reference bytes and IDs; every seat/subskill maps to exact supported implementation/evidence; missing refs follow explicit clarification/waiver policy |
| Proposal/release | Propose/publish/score/render create zero runs; one approved exact selection yields one outbox/run; decline releases nothing |
| Confidence | Allowed typed instantiation can qualify; forged matched labels with changed instructions/graph/gates/manifest/resources cannot; missing/stale/unqualified/OOD assessment cannot auto-release; high score never bypasses generated-plan operator approval |
| Approval drift | Changed selected bindings, relevant Request/Case versions or explicit revocation/eligibility change rejects stale approval; merely publishing a newer source/policy does not rewrite a pinned historic Case |
| Concurrency | Competing version decisions produce one selection; late failure/cleanup cannot overwrite success; revoked authority at admission rejects effect |
| Recovery | Crash/lost ACK after approval, handoff, terminal step or artifact commit recovers exact IDs; no new Case/run or duplicate external effect |
| Hierarchy | Parallel children join; only accepted substantive review enables continuation; false/rejected/forged/stale approval cannot release packaging |
| Execution safety | Expired lease/stale fence, unavailable mapping, interrupted parent and ambiguous provider result block/reconcile; mechanical success never implies quality/closure/reply |
| Read isolation | Both Cases and procedure source/catalog/snippets enforce store/namespace/viewer isolation; swapped cursors, unauthorized evidence/tooltips/errors/exports and cross-authority cache hydration fail closed |
| Cases UX | No-plan Case usable without Runtime; pinned graph has all declared edges/parallel active steps and accessible list; stale/gapped observations never look complete |
| Compatibility | Frozen v1 commands/results/readers and historical incomplete plans remain readable; unsupported schemas fail visibly; no invented sequential fallback for invalid DAG |
| Preservation | Compare saved setup/connections/Requests/Cases/device IDs/key-store identity and disabled forwarding before/after qualification; Devgraph remains unchanged |

Reproduce/fix Frank cached main approval CLI's suspected lost-terminal-ACK problem
before reuse: it checks the original step_version before retrying a terminal
command, although a committed result has already advanced that version. An exact
retry must reach Runtime's idempotency path under valid current authority; it is
not a fresh permission to repeat an effect. Existing four CLI tests do not cover
this trigger.

## 9. Roundtable and evidence register

Three independent reviewers cover four perspectives: domain/ontology ownership;
Frank/Runtime orchestration; and frontend reuse plus migration/concurrency/security.
They inspected owner contracts, cross-reviewed the concrete proposal and rechecked
its corrections. All three final verdicts are **ready for user review, with no
remaining P1 planning blocker in their scopes**. This is not an implementation or
live-qualification pass.

| Review perspective | Initial material finding | Correction / final disposition |
| --- | --- | --- |
| Domain and ontology | Full source bytes absent; JSON-LD alone insufficient; generated origin could be caller-asserted; source visibility undefined | Separate immutable ProcedureRepository, explicit RDF profile gate, receiver-derived eligibility and scoped source APIs; final user-review pass |
| Frank/Runtime orchestration | Static boolean does not gate; open→planned transition unclear; manifest/evidence could be unconsumed/untrusted | Atomic Service release transition, consumed manifest, committed reviewer-bound artifact, static gate tests and lost-ACK regression; final user-review pass |
| Frontend, migration, concurrency and security | Missing Cases APIs and bridge permission, separate stores, cache/cursor isolation, source API version boundary | Store-qualified route/read adapter, immutable receipts/separate observations, prehydration authority scope, explicit Procedure API and v1 preservation; final user-review pass |

The main cross-review contradiction was the confidence path: a caller referencing
an SOP is not sufficient to classify modified instructions as a match. Service's
validated derivation/allowed-transformation record is now required. Domain and
orchestration reviewers also reconciled the discovered eight-seat branding skill
source with the removed Runtime candidate; implementation binding remains a gate.

Remaining preimplementation decisions/specification work: finalize closed schemas
and bounds, operation/authority descriptors and field-to-RDF mappings; detail
owner file/DB commit/recovery protocol and rollback; pin the Anima skill coverage
and supported provider adapters; select measured confidence thresholds only after
qualification. The ownership and staged delivery recommendation is ready for user
review; this document authorizes no SOP implementation or activation.

Source inventory (repository-relative paths, not machine-specific deployment paths):

- Hub: docs/guided-setup/request-to-case.md; src/lib/requests/case-actions.mjs;
  case-conversion.mjs; service.mjs; profiles/request-intake/bridge.py;
  scripts/setup/instance.py; src/components/hub/{HubAppShell,RequestsPage}.tsx;
  src/vendor/zenith-ui/Requests/RequestCaseAction.tsx; profiles/source-provenance.json.
- Service: docs/command-api.md; docs/adr/0002-runtime-handoff-and-plan-revisions.md;
  contracts/service.query-result.v1.schema.json; src/service_management/queries.py;
  cached main docs/normalized-zenith-projections.md and zenith_projection.py.
- Runtime: docs/process-publication-v1.md; docs/process-resources-and-shadow-v1.md;
  docs/api-and-executor-v1.md; src/process_runtime/{authoring,contracts,application}.py;
  resources/processes/zenith.anima.brand-package.* on the old branch only.
- Frank: docs/architecture.md; cached main docs/workspace.md and
  src/frank_executor/brand_approval_cli.py with its current tests.
- Normalized: modules/request-management.jsonld; schemas/request.schema.json
  (SOPContent/ArtifactRef); schemas/case-plan.schema.json (full retained content).
- Anima: src/service-review-model.ts; docs/readiness.md. Juice reference:
  tools/naming-lab/brands/packages/anima/production/workspace/brief-delivery.mjs,
  provider-contract/intake-request.fixture.json and BRIEF-HANDOFF.txt.
- Legacy Claude Hub: .claude/skills/brand-package/SKILL.md (eight-seat source).
  Legacy Hub: base/ops/processes and rolodex/agents/frank/skills; read-only context.
- UI: MainHub/HubSidebar.tsx, Requests/* and ProcessExample/* in the pinned library;
  ZenithOS README process-inspector/list/graph inventory as a Swift reference.

Verified during this planning session: nine Hub conversion regressions passed with
Node 24; installed Service qualification in disposable storage returned one open
unplanned Case, exact retries and grant revocation, with zero Matrix traffic or
live-store changes. Shared UI imported-source check passed in independent review.
The existing Hub launcher was restarted with its saved database, without migration.
The approved synthetic website Request ZN-WEB-20261130-C was subsequently converted
through the UI to one open Case and its stored JSON-LD reference survived refresh.
The original expired review was never applied; a fresh same-scope review allocated
the final unused Case ID before its single application. No plan, execution, reply
or Matrix write was included. No live Anima/SOP execution has been qualified.
