# R5 retained execution graph consumer

`src/lib/cases/execution-overlay.mjs` adds an inert server composition over the
existing authorized Case reader and an optional separately authorized Runtime
observation adapter. Inject the validated owner ports; do not pass raw fetch/JSON
parsers. The owner repositories remain responsible for canonical byte/schema/
profile/reference validation, private binding and current native authority.

```js
const graphs = createCaseExecutionOverlayReader({
  read: action => reader.read(action),
  // Optional private server adapter; never supplied by browser configuration.
  readRuntime: (operation, payload, binding) => runtimeReader.read(operation, payload, binding),
});
const result = await graphs.read({scope, caseId, casePlanId});
```

The result retains the existing handling model and full-content/node readers.
`mapSelection` exposes exact map refs, selection state and bounded discovery
coverage. Discovery calls `case.execution-map.list` for the exact full plan ref.
A sole map in a complete initial collection can be selected; multiple maps or a
partial/later collection require an explicit `mapRef`. An unsupported, denied,
failed or invalid read is never represented as an empty successful collection.
`mapCursor` is passed only to the owner's map-list port. `executionCursor` is a
separate view continuation; it never becomes an owner query/authority argument.

Selection calls `case.execution-map.inspect`, then exact `case.object.read`
operations for the proposal, manifest and saved Runtime-graph Source Artifact.
The composer checks full Case/plan/content/source/manifest refs, complete retained
content equality, compiled topology, exact Runtime store+epoch/pin/source revision,
graph hash, explicit handling-node/step IDs, aggregation and unmapped IDs together.
Every retained handling node remains present, including Entity recipients absent
from Runtime. Names and labels never establish node identity.

The executable subgraph's saved reference remains the **Service-owned Artifact**
that retained it. It uses `referenceRole: 'retained-runtime-graph'`, with the exact
Service ref, a separately identified Runtime pin, and `runtimeObservation`
provenance. It never relabels that ref as Runtime-owned. This graph remains readable
when Runtime is offline, unsupported or forbidden. Saved graph provenance and
current Runtime availability remain distinct.

The optional `readRuntime(operation, payload, binding)` returns an already
owner-SDK/schema-validated `owner.runtime-query-result.v1` for `version.graph` or
`run.observation`. The binding includes exact Runtime store/epoch and historical
activation observation, process pin, Case/plan and current view scope. The private
adapter must additionally verify its independently configured current activation
and current native operation authority. A configured same-dataset move may have a
new activation; neither this module nor a retained map auto-adopts a new private
binding. Wrong logical store/epoch or pin never overlays the retained graph.

A verified `version.graph` may be displayed without a map. This graph uses
`referenceRole: 'runtime-graph-observation'`, carries Runtime observation provenance,
and has **no fabricated Artifact reference**. It does not overlay handling nodes.

Run observation requires an independent `case.release.inspect` read. The release
must bind the exact plan ref, Case, release/event/delivery and admitted `run_id`.
The current selected release is used for the current plan; historical inspection
can supply an explicit `releaseId`. Caller-provided `runId` must match that owner
association. The consumer checks every pinned step, expected run version and one
coherent current Runtime activation before applying mechanical states.

`all-success` and `any-success` aggregate only their declared steps; `observe-only`
never claims completion. Unmapped nodes remain unobserved. Status observations
older than the configured age bound or dated in the future are labelled stale.
Missing/foreign steps, invalid topology and wrong run/pin/activation suppress the
overlay. They never reduce a completed denominator. The graph and overlay perform
no dispatch, response correlation, review acceptance, Case closure or requester
delivery; those remain independent owner contracts.

The shared UI must support both explicit reference roles and Runtime provenance.
Full node/content readers still return retained declarations independently from
the optional status overlay. Browser configuration receives no endpoint,
credential, private adapter or executable resource address.

## Source verification

`tests/cases/fixtures/execution-overlay-owner.v1.json` was generated through the
selected Service owner's guarded APIs and validated `ReadClient`, in a disposable
store, with no Runtime or Matrix dispatch. The reproducible generator accepts
explicit Service and Runtime checkouts. `runtime-graph-owner.v1.json` is the
Runtime owner's disposable real-owner DTO example. Test changes to observations,
run status and restoration are explicitly synthetic consuming-port variations;
they do not claim native production authority, live execution or restoration.

Full live qualification, production native descriptor/admission, authenticated
Matrix node responses and review evidence, and complete Procedure instruction
and adapter coverage remain separate gates.
