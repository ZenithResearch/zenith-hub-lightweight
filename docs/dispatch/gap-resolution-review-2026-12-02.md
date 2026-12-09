# R1–R6 resolution roundtable — final design review

Date: 2 December 2026. Verdict: **all six findings closed in design** after
independent cross-review and correction. This is a plan/specification verdict,
not an implementation, schema, migration or live acceptance result.

## Reviewed deliverables and method

The root produced the [master resolution plan](gap-resolution-plan.md), six linked
material subplans, and reconciled the older consolidation/Cases documents. Three
independent reviewers re-read the actual documents against owner contracts:

- Domain/storage/ontology: identity, aliases, source/reference kinds, schema
  semantics and visibility isolation.
- Orchestration/authority/recovery: initial/replacement release, terminal effects,
  idempotency, policy lanes and every ingress.
- Product/frontend/coverage: store directory/completeness, graph meaning, cache
  continuity, accessible inspection and shared-library integration.

The recorded fingerprints identify the historical reviewed documents retained by
the instance owner. The linked public documents summarize shared contracts.

Reviewers exchanged/cross-checked findings through the root. The first rerun
found narrower corrections; these were applied and the relevant reviewers
rechecked the actual text. Each final verdict states no remaining material
contradiction/gap in its review scope. No reviewer edited production code or ran
live probes.

## Explicit finding closure

| ID | Final design disposition | Independent verdict |
| --- | --- | --- |
| [R1](gap-resolution/01-store-identity.md) | Persistent owner store/epoch/activation, preserved historical IRIs, inactive/read-only clones, empty new descendants and equivalent Runtime identity dependency | Domain, orchestration and product: pass |
| [R2](gap-resolution/02-cases-directory.md) | Default retained intake source, one selected authorized store, truthful coverage, scoped revisions/cursors, no invented room/receipt and forbidden-cache purge | Domain, orchestration and product: pass |
| [R3](gap-resolution/03-release-and-supersession.md) | Initial-release slot/history check, exact recovery, explicit non-overlap replacement, complete effect settlement and atomic retirement/consume arbitration | Orchestration lead; domain/product cross-check: pass |
| [R4](gap-resolution/04-policy-lanes.md) | Receiver-owned policy lanes; current authority before exact result recovery; fresh legacy bypass denied; retained results/outboxes and rollback enforcement preserved | Orchestration lead; domain/product cross-check: pass |
| [R5](gap-resolution/05-plan-and-execution-graphs.md) | Full handling content and execution subgraph separately labelled/mapped; human/evidence semantics, accessible bounded display, Runtime identity gate | Product lead; domain/orchestration cross-check: pass |
| [R6](gap-resolution/06-semantic-identity-and-snapshots.md) | Stable Case target, separate exact snapshot artifacts, preserved closed schema, qualified source/support/lineage RDF semantics and trusted pins | Domain lead; product/orchestration cross-check: pass |

## Corrections made during the rerun

1. A fork cannot inherit mutable ownership of original Case IRIs, legacy aliases,
   command results, outboxes or grants. Initial supported descendants are empty
   new datasets with immutable source ancestry; archival clones stay read-only.
2. Restricted list cursors use authorized-scope visibility revisions. A hidden
   namespace cannot leak its activity through a global counter or stale cursor.
3. Runtime gets an explicit owner identity/epoch/activation port before execution
   overlays/replacement evidence; it is not assumed to exist today.
4. ReplacementIntent conditionally distinguishes known-run modes from
   retire_unadmitted; all-effects settlement cannot be a partial/redacted subset.
5. Supporting approvals use reference/evidence relations, not false derivation.
   Genuine sources/revisions and mere chronology remain distinct.
6. Guarded activation requires its supported guarded mutation/closure paths; it
   cannot strand old operations or permit fallback to a legacy policy bypass.

The planning review independently checked source retention, Procedure coverage
and client boundaries alongside the three-reviewer roundtable.

## Remaining implementation gates

Finalize closed schemas/operation descriptors/generated clients; implement and
qualify owner identity/migration/activation guards; add the scoped Cases APIs and
UI; produce exact RDF/object round trips; implement release/retirement/effect
protocols; and run the named positive/negative/recovery/compatibility tests.
There are **49 planned acceptance cases** across the six subplans. These are not
49 executed tests. Validate the exact producer/consumer revisions and saved-root
migration rehearsals before a live cutover. Actual new grants/activation remain
separate reviewed actions.

The instance owner retains the selected workflow and source-to-adapter coverage
privately for live acceptance. Shared code provides generic authoring and
registration contracts. This review covered planning only.

## Checks performed and preservation

Documentation validation resolved relative link targets, balanced code fences,
checked six subplan sections/acceptance IDs and verified unique planned test IDs.
`git diff --check` passed. No implementation test, CI run or live mutation is
claimed for this planning task. The earlier Request→Case qualification remains a
separate baseline, not proof of the new designs.

Edits are confined to repository documentation and changelog rationale. Existing
uncommitted work was preserved. No application code, schemas, installations,
configuration, Requests/Cases, sessions, key stores, rooms/device identities,
wallets, grants, forwarding settings or running service was modified. Devgraph
was untouched. No implementation branch, migration, commit, push or activation
was performed by this planning task.

## Reviewed document fingerprints

Fingerprints identify the final reviewed text plus status/link-only publication
updates, not deployed software. SHA-256 values are reproducibility evidence, not
substitutes for semantic validation.

| Document | SHA-256 |
| --- | --- |
| docs/dispatch/gap-resolution-plan.md | `8b96d9188732d1bae6f50baf58b1b4483eae68bcfbf35bac4ac5653ba7e506b3` |
| docs/dispatch/gap-resolution/01-store-identity.md | `ef8458c3833e8adca03dd12812c3f56b814ac2068746890b76ef8365bb89b41d` |
| docs/dispatch/gap-resolution/02-cases-directory.md | `12271f6be036be3b11d23eea9fd2847919c2013e2b31ffa6256c69d95c809f2b` |
| docs/dispatch/gap-resolution/03-release-and-supersession.md | `4a466660225d19787738830afdb5be03b422ab2bfb7b74739c91e5645be5c128` |
| docs/dispatch/gap-resolution/04-policy-lanes.md | `de238664d9df98f0537b55a1896c9d92c0afe94775cf224e406f7ae769132c42` |
| docs/dispatch/gap-resolution/05-plan-and-execution-graphs.md | `b673afeeda491ab0b7493de367d2ec98574191a05722aa2e4715b31f76ef297b` |
| docs/dispatch/gap-resolution/06-semantic-identity-and-snapshots.md | `7083d8fe8f5587ea5651691f283a39bc83b09ada84a7f2ecc8d6ab40dbefa3bd` |
| docs/dispatch/dispatcher-case-dag-plan.md | `60aefb18b4401fd143f4daeb88e4733359ff29350211eb2dbbf4a766fda98884` |
| docs/guided-setup/cases-view-plan.md | `56b3e1293c60ae89fc6daeafe021923862689dd7236b527ba97c4b8afe292584` |
