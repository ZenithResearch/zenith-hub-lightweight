# R5 material subplan — handling plan and execution subgraph

Status: proposed representation/consumer contracts; no graph UI implemented.
Parent: [resolution plan](../gap-resolution-plan.md). Owners: Service retained
CasePlan/content, Runtime executable observations, shared Zenith UI/Hub composition.
Depends on [R2](02-cases-directory.md), [R6](06-semantic-identity-and-snapshots.md)
and R1's equivalent Runtime identity port before executable observations/mapping.

## Chosen meaning and UI

Apply the [recipient dispatch clarification](../recipient-dispatch-clarification.md):
assignments and reviews target zn:Entity, the common parent of Person and Agent.
SOP/knowledge-base references select recipients and Matrix routes; a local
subagent runner is another transport adapter. Review nodes are not human-specific.

Use one Case detail with two clearly labelled modes: **Case plan** and
**Runtime execution**. Case plan includes the complete retained handling content;
Runtime execution is an executable dependency subgraph, not the whole obligation.
An explicit mapping can connect them. The UI never infers recipient milestones,
dependency edges, quality approval, closure or requester delivery from prose or
Runtime completion.

| Available evidence | Presentation |
| --- | --- |
| No plan | Open · no plan yet; overview/activity/evidence still work |
| Text-only or other validated content without graph | Readable complete content; graph unavailable, no invented DAG |
| Explicit handling graph | Case-plan graph plus the full content/constraints inspector |
| Runtime pin only | Labelled execution subgraph; do not claim a complete CasePlan was recovered |
| Valid exact mapping and matching run | Optional execution overlays on mapped nodes; independent recipient/review evidence remains distinct |
| Runtime unavailable but retained graph present | Saved graph stays readable with execution unavailable/stale |
| Mapping/version/permission mismatch | No overlay; retain readable permitted content and explain the bounded missing evidence |

## Content and mapping contracts

Retain an immutable `case-handling-plan.v1` application content schema inside the
existing normalized CasePlan envelope; do not append unknown fields to that closed
envelope. It describes source/obligation, instructions, inputs, constraints,
explicit review gates and optional handlingGraph. The graph is a representation
of declared content, not a completeness claim about every paragraph.

Handling node IDs are stable within one exact plan version. Node kinds are task,
review, milestone and external-event; include safe label, instruction/content refs,
responsible Entity/role, SOP-owned route reference and evidence requirements.
Matrix rooms can deliver the same contract to people or agents. A role or route
is not a credential grant; credentials remain private adapter bindings.
Edges distinguish depends_on, references and revision/rework links. Validate
acyclicity for depends_on edges in the first schema. Reference links can be
cyclic; rework that changes the plan points to an explicit version/revision
protocol, not a hidden execution loop. No invalid DAG becomes a successful
sequential fallback.

A separate retained `case-execution-map.v1` artifact binds:

- Exact stable Case and immutable CasePlan/content revision/hash/schema.
- Exact Runtime store identity/epoch from the R1 owner identity port, process/
  version/compilation pin and optional run. No current identity port is assumed.
- Declared handling-node to Runtime step IDs, with explicit one-to-many mappings.
- Aggregation semantics: all succeeded can describe mechanical task completion;
  a review additionally requires its committed allowed-reviewer result/evidence.
- Exact review-result/source/manifest refs and observation/adapter schema versions.

A single Runtime step may support multiple handling nodes only when the mapping
explicitly declares that relationship and evidence semantics; consumers do not
infer equivalence from labels. A Matrix-dispatched or otherwise unmapped node remains visible and has
unknown/not-observed state until its declared owner evidence resolves it.

Node inspection separates planned requirements, observed Runtime state and
accepted review evidence. A worker's boolean or successful Attempt is not itself
an authenticated recipient/quality decision. Use the consolidated plan's retained
review-result contract and R3 barriers; the graph cannot invent those guarantees.

## Producer and read-model work

1. Define complete-content, graph and mapping schemas with exact-reference
   validators and explicit schema dialect/limits. Retain actual source bytes.
2. Service exposes the retained handling plan and mapping through bounded,
   authorized plan/detail reads. Existing text plans remain legacy content.
3. Runtime version.get supplies the exact compiled executable graph; run.get
   supplies matching run/step observations. Evidence/output/effect reads have
   separate narrow scopes and redaction, not a generic unfiltered payload proxy.
4. The composition validates CasePlan, process pin, run pin, step IDs, source/
   manifest refs and mapping hash together. Never resolve an old Case against
   today's active process version.
5. Materialize safe presentation data: node/edge IDs, declared kinds, safe labels,
   owner versions, evidence refs and freshness. Untrusted labels/content are data;
   no remote code, arbitrary schema fetching, HTML execution or path resolution.
6. Distinguish absent data, denied access, invalid mapping, stale/gapped progress
   and failed execution. Source observations have their own times/versions;
   immutable graph/receipt content is never rewritten by a status poll.

## Shared UI and performance

Finalize/commit schema-driven graph/inspector components in Zenith UI before Hub
imports. Keep the theme, restrained spacing, keyboard selection and expandable
compact rows. Provide an accessible paged node/dependency list with equivalent
information. The Matrix/Hermes floating widgets remain mounted across routes.

Initial display limit: 500 nodes/2,000 edges with progressive selection/expansion;
larger retained plans stay accessible through bounded lists and an explicit
limited-graph state, never silently truncated as complete. Bound layout time and
cancel work when plan/scope changes. Keep the exact selected plan/view/node across
same-scope refresh; workspace/store/authority/epoch changes use R2 cache rules.
These are proposed bounds to verify against fixtures, not an unmeasured claim of
performance. Do not force large graph data into every Cases list poll.

## Migration, rollout and rollback

No old prose plan is automatically promoted into graph nodes or a complete typed
CasePlan. New schemas and mappings are additive, versioned artifacts with JSON-LD
and application refs under R6. Explicitly author/review any desired historical
mapping; preserve the old plan bytes and immutable execution pins.

Roll out content reads/accessible inspector first, executable subgraph second,
then validated overlays. Feature rollback disables new graph/overlay presentation
while retaining complete content, mappings and evidence. It does not change
execution, cancel work, drop history or replace an approved plan.

The first substantive workflow fixture uses the real Anima brand-book seats and
subskills. Retain SOP-defined brand-direction review, narrative and QA coverage even
when the old Runtime candidate's generalized steps do not represent them. A
fixture has no live approval/activation authority.

## Acceptance and negative tests

- R5-01: no-plan and legacy-text Cases work without Runtime and have no fabricated
  nodes, percentage or inferred ordering.
- R5-02: a declared recipient milestone absent from Runtime remains visible; Runtime
  success cannot complete that review, close the Case or send a reply.
- R5-03: every mapping resolves exact CasePlan/process/run/step/source versions;
  new process publication leaves historical graphs unchanged.
- R5-04: wrong pin/hash/run, unknown step, stale review or unsupported mapping
  blocks an overlay; duplicate labels cannot establish identity.
- R5-05: concurrent active steps display concurrently. Failed/unknown/stale/gapped
  observations remain distinct and do not imply a completed denominator.
- R5-06: deny/redact unauthorized inputs/outputs/tooltips/exports; labels and schema
  refs cannot execute code or fetch untrusted resources.
- R5-07: accessible list/keyboard flow matches graph data; large fixtures produce
  a labelled bounded display and preserve navigation/input responsiveness.
- R5-08: graph load/pan/select/refresh produces no business command, permission,
  plan approval, effect, installation scan or Case lifecycle change.
- R5-09/R5-10: use the recipient/Matrix dispatch acceptance cases in the linked
  clarification, including Entity-compatible recipients and exact reply correlation.

Exit: schema round trips, exact mapping negatives, producer/consumer compatibility,
shared UI build/provenance, accessibility and browser continuity checks pass.
