# Case graph read composition

`src/lib/cases/handling-graph.mjs` is a server-only consuming adapter over the
existing Case reader. Supply `createCaseReader().read`, which checks the private
read binding, owner schema and semantic result association. A raw fetch/JSON
parser is not an admissible port. The module adds cross-read Case, immutable plan,
stable subject, current scope and owner activation checks; it does not create a
second authority or semantic repository validator.

```js
const graphs = createCaseHandlingGraphReader({read: action => reader.read(action)});
const options = {scope, caseId, casePlanId};
const observation = await graphs.read(options);
const node = await graphs.readNode({...options, nodeId: 'declared-node-id'});
const content = await graphs.readContent(options);
```

An omitted `casePlanId` selects the current immutable plan. An explicit plan ID
inspects that exact retained version. Explicit `null` is valid only while no plan
is selected. The owner still checks authorization for every constituent read.
There is no shared cache, polling mutation, schema fetch, message send, local
runner, or current-process substitution.

The `read` result contains the shared UI model plus complete, unchanged owner
refs under `retained`. Its available UI schema/context/profile pins are a
presentation subset; `retained.planRef.definition_set_digest` and all other owner
pins remain available unchanged. A current observation epoch and an admitted
historical ref epoch are different facts after restoration. Only the owner may
admit those retained historical refs.

Graph pages have at most 500 nodes and 2,000 edges. Every edge's endpoints are in
the same page. Pages visit declared nodes first, then all remaining edges, repeating
endpoint nodes when needed. Counts refer to the entire retained graph, and
`complete` is true only when the whole graph is present in that page. A final
partial page has `complete: false` and `nextCursor: null`. It must remain visibly
limited. Continuations bind the current view scope, exact full plan ref, mode and
limits. They never enter owner query/authority payloads.

Graph labels, node instructions and evidence requirements are bounded summaries.
`readNode` provides the full typed node, Entity/role and exact SOP/knowledge-base
directory and route refs, declared review requirements, and bounded incident
edges. It does not resolve or dispatch a current destination. `readContent`
provides bounded JSON text chunks of the complete retained typed content,
including inputs, constraints, graph and exact refs. The chunks preserve every
typed field; they are explicitly a typed-content projection, not the original
JSON-LD document bytes. Render all content as inert text.

No-plan Cases have no invented nodes. Legacy native execution pins are labelled
unsupported as complete handling plans. Valid typed plans without a declared
graph remain readable as text. The execution pin is retained independently;
successful Runtime steps or even a genuine pre-release plan review do not
establish that a dispatched node fulfilled its contract.

## Verification and remaining R5 work

`tests/cases/fixtures/handling-graph-owner.v1.json` was generated through the
selected Service candidate's guarded command APIs, semantic repository and
`ReadClient` in a disposable store. It includes a Person task, Agent review,
pinned Matrix directory, genuine plan-release review and immutable full plan.
The optional `tests/cases/generate-handling-graph-fixture.py` reproduces this
qualification against an explicitly selected owner checkout and its environment.
The fixture performs no Matrix or Runtime dispatch. It is generic synthetic
contract evidence. Substantive Procedure instruction and adapter qualification is separate.

The focused Node tests cover cross-read associations, legacy/text-only/no-plan
states, current scope versus admitted historical refs after restore, bounded
self-contained pagination, cursor scoping, complete content and typed node
inspection, plus independent review evidence. Large-graph and restore variants
are synthetic read-port variations of the owner fixture; they do not claim live
restore or execution acceptance.

The handling-only composer emits no execution overlay or accepted node review.
The additive [execution overlay consumer](case-execution-overlay.md) now consumes
the source-qualified retained map and Runtime graph/run ports independently.
Authenticated correlated node dispatch/delivery/response/review-result evidence,
instance Procedure reconciliation, shared UI/browser accessibility and
continuity checks, production native admission and live acceptance remain
separate gates.
