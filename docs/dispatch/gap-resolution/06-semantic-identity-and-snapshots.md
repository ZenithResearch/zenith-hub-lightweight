# R6 material subplan — stable semantic identity and exact evidence

Status: proposed consuming-profile mapping; no ontology/schema publication.
Parent: [resolution plan](../gap-resolution-plan.md). Owners: normalized-domain
review, Service/Runtime projections and Hub repository validation. Required by
R1/R2 reference contracts and R3/R5 plan approval/inspection.

## Non-negotiable distinction

`CasePlan.case` retains the stable Case IRI required by the normalized schema.
An approval additionally binds exact canonical Request/Case versions and stored
object revisions. These are different relationships and version spaces; never
replace a stable Case with an Artifact/snapshot merely because metadata agrees.
A later Case revision cannot reinterpret the evidence a prior plan approved.

No CasePlanRevision ontology class is introduced. Each complete immutable plan
version is zn:CasePlan (an Artifact); Case remains the existing optional handling
context. Operational store/activation metadata does not acquire an ontology class
just to appear in the database.

## Reference and ownership matrix

| Field/reference | Target and identity kind | Validation/owner |
| --- | --- | --- |
| CasePlan.id | Immutable plan-version IRI | Service owns complete retained content; never reuse for changed bytes |
| CasePlan.case | Stable canonical Case IRI | Must resolve to Case, using R1's validated historical IRI map |
| revision.previousRevision | Exact prior plan-version IRI | Same Case, valid immediate lineage; not necessarily approved replacement |
| sourceEvidence | Exact retained evidence artifact versions | Complete source, decisions and original records, with role-specific bindings |
| currentApprovedPlan | Exact selected immutable plan version | Separate mutable Service selection, never embedded as rewritten plan content |
| approval Request/Case snapshot refs | Stable subject + owner store/epoch + canonical version + exact object/document revision/hash | Service verifies all fields jointly at fresh release |
| procedure/raw source/manifest refs | Exact immutable artifact versions and trusted schemas | Procedure/Runtime owner; no current-version substitution |
| Runtime pin/run/step/Attempt | Exact operational execution references | Runtime APIs verify; no invented ontology placeholder for an unknown object |

R1 records a persisted IRI assignment/alias manifest for existing Cases: preserve
their original stable IRI as the authoritative historical identity. New owner
metadata must not cause a newer projection to invent another Case IRI for the
same aggregate. New Cases use a persisted namespace policy. Writable descendants do not inherit
mutable ownership of original Case IRIs/aliases; R1 limits initial forks to empty
new datasets with read-only source ancestry. No owl:sameAs is
inferred merely because two stores contain the same local Case ID.

## Concrete RDF/profile proposal

Use an optional, versioned Service consuming profile layered over the pinned
normalized Request/Case/CasePlan definitions. Keep the existing base definition
set readable. Pin the exact local context/schema/vocabulary closure offline;
new objects record its profile/definition-set digest, while old objects keep theirs.
The following is the proposed field mapping, not a claim these predicates/profile
files already exist in the application registry:

| JSON role | RDF mapping / constraint |
| --- | --- |
| CasePlan.case | `dcterms:subject` → stable Case IRI, with a single Case target enforced by this consuming profile |
| revision.previousRevision | `prov:wasRevisionOf` only for actual revision of retained content; otherwise use a role-qualified prior-version reference without asserting that stronger derivation |
| sourceEvidence (general support/approval) | `dcterms:references` or the Service profile's role-qualified evidence link → exact retained record; no derivation implied |
| Actual source/original document | `dcterms:source` only when the resource is genuinely derived from that exact original; retain qualified source role |
| Approved direct replacement | Existing `zn:supersededBy` from old plan version → approved replacement only; never asserted for an unapproved draft |
| Approval evidence context | Versioned Service-owned `sm:caseSnapshot`, `sm:requestSnapshot`, `sm:planSnapshot`, `sm:manifestSnapshot`, `sm:policySnapshot` links to exact retained evidence artifacts |
| Evidence artifact's subject | `dcterms:subject` → its stable Case/Request/Artifact subject; version/document/digest fields remain explicit Service profile terms |
| Publication binding | `dcterms:source` → retained exact source version plus Service/Runtime profile role-specific executable/manifest refs |

`sm:` denotes a proposed Service application consuming vocabulary, not normalized
Zenith Core. Define and pin its operational binding terms in the owner profile;
general domain terms must be reused or reviewed with their actual domain owner.
No new shared class or global taxonomy change is required for these application
bindings. The profile restricts the broader topic/source relations to the exact
expected field roles and target types; generic RDF range alone is insufficient.

DCMI subject supplies the topic relation ([official definition](https://www.dublincore.org/specifications/dublin-core/dcmi-terms/terms/subject/)).
PROV-O's revision relation applies to genuine revised content, not merely an earlier
chronological plan ([W3C definition](https://www.w3.org/TR/2013/REC-prov-o-20130430/#wasRevisionOf)).
DCMI [source](https://www.dublincore.org/specifications/dublin-core/dcmi-terms/terms/source/)
asserts derivation, while [references](https://www.dublincore.org/specifications/dublin-core/dcmi-terms/terms/references/)
can link supporting records without that assertion. Use an explicit Service
prior-version/evidence role when that is the actual known relationship.
Reuse these definitions with offline pins rather than redefining them as new
Zenith classes. Additional provenance inferences must be reviewed; do not assert
an information record is the same entity as the real Case it describes.

Populate normalized previousRevision only when an actual derivation predecessor
is known. For substantial revised content, emit prov:wasRevisionOf; for a broader
verified derivation use the weaker prov:wasDerivedFrom relation. A chronological
predecessor alone belongs in the application evidence record, not a fabricated
normalized derivation. The serializer/validator selects this explicitly; a static
context must not map every prior approval ID to prov:wasRevisionOf. Existing
historical projection bytes remain retained without semantic promotion.

A snapshot evidence artifact is zn:Artifact about the stable subject. It records
store/epoch, canonical owner version, exact object IRI/revision, document byte hash,
content/schema digest, definition/profile pins and observation provenance. It does
not change CasePlan.case. Its own typed JSON-LD file and owner row are committed
under the repository contract. The historical Case object may keep its stable
@id across stored revisions; the evidence artifact explicitly selects one stored
revision instead of treating the current graph as the old observation.

Approval context belongs in a separately typed retained evidence artifact
referenced by sourceEvidence, or in the explicitly registered application content
schema. Do not append unknown fields to normalized CasePlan's closed envelope.
Authenticated submitter/decision subject and an explicitly mapped Entity creator
are distinct; raw provider usernames cannot silently become a human identity.

## Compilation, persistence and consistency

1. Inventory actual pinned definitions/context and freeze the field/reference-kind
   matrix. Check any needed optional domain extension before producer schema work.
2. Publish source-controlled proposed consuming schema/context/vocabulary fixtures
   in the owning repo; generate/import exact pinned closures for consumers. Keep
   network/schema retrieval disabled during validation.
3. Build owner projection/validation functions: verify canonical record/version,
   full retained content, target type, exact schema/bytes and all graph links.
   Matching IDs/hashes alone does not prove a valid semantic projection.
4. Commit each ontology-typed object's JSON-LD and the application pointer as a
   validated repository revision. DB semantic columns are validated projections;
   updates go through the authoritative object/owner path or are rejected.
5. Expose stable identity and selected evidence refs in owner read models so Hub
   can traverse them without guessing URLs, latest versions or file locations.
6. Use the profile consistently in R3 decisions, R5 mapping artifacts and legacy
   alias resolution. Preserve full source fields in round trips, not summaries.

For native SOP sources retain structured normative content and deterministic
rendering; imported originals remain immutable evidence with separate author/
submitter provenance. All source/manifest/plan definitions are exact versions.
Their semantic type, lineage and field ownership are validated together.

## Compatibility and migration

Preserve old JSON-LD bytes, base pins and incomplete historical records. Do not
recast a receipt/text-only scope as a complete CasePlan. Add explicit new evidence
artifacts when an authorized historical migration is reviewed; mark unavailable
historical facts as unknown rather than manufacturing an earlier observation.
The profile is additive and selected explicitly; no global normalized release or
Unreleased promotion is performed by this plan.

Rollback disables new profile writers while retaining new artifacts/contexts and
all original data for readers/forward recovery. Old consumers keep their supported
old forms; a consumer unable to understand a new profile fails visibly rather
than dropping bindings and treating it as trusted legacy content.

## Acceptance and negative tests

- R6-01: RDF traversal from a CasePlan reaches the stable Case and separately
  reaches exact approved Case/Request snapshot artifacts and source/manifest refs.
- R6-02: a newer canonical Case/object revision leaves old plan evidence unchanged;
  fresh approval of stale Request/Case versions is rejected.
- R6-03: an Artifact in place of Case, another store's equal Case ID, wrong
  revision/hash/pin, unsupported context or missing content schema fails validation.
- R6-04: JSON → stored JSON-LD → authorized read → projection round trip retains
  full fields and semantic links; edited projected DB labels cannot bypass owner
  validation even when IDs/type metadata/hashes are internally consistent.
- R6-05: lineage alone cannot assert approved supersession; unapproved drafts do
  not replace selection or receive supersededBy assertions. Approval/support
  evidence and chronological predecessors cannot acquire false source/revision
  derivation assertions.
- R6-06: original immutable Case IRIs, receipts and definition pins remain valid;
  alias conflicts and unsupported profile fallback fail visibly.
- R6-07: denied evidence/creator mapping cannot be inferred from local names;
  RDF export follows the same owner read authorization as UI inspection.

Exit: producer/consumer/RDF fixtures and negative semantic substitutions pass with
no network resolver; an independent domain review confirms mapping and inheritance.
