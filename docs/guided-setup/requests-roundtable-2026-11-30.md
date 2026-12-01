# Final Requests schema roundtable — 30 November 2026

Result: **PASS for the corrected contract design**. Implementation and live
qualification are separate gates. The initial review failed the implementation
contract; all three reviewers accepted the exact addendum and final clarifications.

## Scope and relation to today's ontology work

The reviews of normalized domains/taxonomy and repository ownership earlier today
preserve term IRIs, domain identity, immutable releases, and independent consumer
adoption. The current Hub object-store registry selects normalized v0.1.0.
That selection is not an assertion of exclusive future authoring authority.
Module provenance, domain classification, schema conformance, reference resolution
and runtime authority remain independently checked facts.

References to the related discussions:
- [Ontology domains/taxonomy audit](codex://threads/01a22b27-aa31-7cc2-a563-6bbd58d51ef0)
- [Ontology ownership mapping](codex://threads/01a22b69-ee0f-7b61-969f-80a3325a129e)
- [Canonical-source investigation](codex://threads/01a22b29-4343-7fc3-98a2-21a94da6c159)

No new classes, predicates, inheritance edges, tags or categories are required.
Each configured room backs a distinct logical Inbox; Requests is their unified
application view. No new ontology authoring or ownership transfer is assumed.

## Independent positions and cross-review

| Reviewer | Initial finding | Resolution accepted in cross-review |
| --- | --- | --- |
| Ontology/profile alignment | Direction passes; exact consuming profile/mapping and reference contract missing | Closed Hub InboxProjection, types array, RDF-owned label/members, explicit exact member selectors, no canonical term changes |
| Repository/schema integrity | Contract gate fails: generic document refs, source claims, legacy admission and transaction boundaries underspecified | Explicit document commit/read validation, generation/revision CAS before Service, exact legacy context, atomic object/membership publication and guarded cursor |
| Matrix provisioning/UX | Architecture passes; existing create/recovery/crypto mechanisms require qualification | No blind createRoom retry; canonical room ID checkpoint; distinct unsupported E2EE session; authorized restart separated from new activation |

Cross-review preserved these constraints:
- Empty Inbox omits memberRefs; an explicit empty array cannot drift from RDF.
- Inbox-only atomic unit; Requests are referenced-only member targets.
- Every member selector pins an actual committed Request revision, including
  strict decoding of binding-less legacy revision 1.
- New v2 membership associations never reshape closed v1 receipts.
- Database/channel labels are validated projections of authoritative RDF.
- Current revocable policy governs each pending replay, despite retained policy/
  key/store identities. Cursor CAS requires enabled state and current activation.
- Ordinary restart resumes only a completed matching reviewed receiver.
- No inference of actor identity or authority from Matrix sender/account, OWL
  inheritance, schema validity, availability or a matching name.

## Evidence and acceptance limits

The reviewers inspected actual schema fragments, immutable profile resources,
RDF projection/reconstruction, version/reference validation, generic document
storage, pending retries and Matrix setup/crypto paths. A read-only load of the
installed registry verified module pins and the stated Request/Inbox inheritance.
RequestCore requires id/type only and is not currently a registered Request
object projection; the existing adapter performs stricter receipt/content checks.

The exact required behavior is in
[Request inbox repository contract](requests-inbox-contract.md).
Initial implementation should add the closed profile, mapping/pin verification,
legacy decoder and reference/source-identity foundations before enabling v2 data.

This verdict does not establish that new runtime schema integration, migration,
multi-process races, crash recovery, multi-inbox receipt or live room provisioning
already pass. Those tests must run against the implementation before activation.
All reviews were read-only; no live setup, connections, rooms, sessions, key
stores, Service data, homeserver or Devgraph were changed.

## Resource interruption

The first attempt to persist corrections was refused with ENOSPC. With explicit
user approval, no package manager/open cache files were found and only the npm
download cache was cleared. Installed dependencies, source and app data were
preserved. Implementation validation avoids downloads and broad builds while
free space remains limited.

## Implementation cross-review

A further independent review of the foundation found and corrected three
implementation bypasses: mutable pending command/record content, cross-Inbox
membership through generic writes, and an unenforced declared dependency hash.
The final repository reviewer passed that implemented foundation after recheck.
The ontology reviewer independently ran the seven initial contract/decoder
fixtures successfully; the parent subsequently ran 18 combined focused checks.

These results qualify only the repository foundation. They do not qualify live
migration, receiving/provisioning, policy activation or the unfinished UI.

## Migration cross-review and final validation

The repository reviewer additionally rejected three draft migration behaviors:
an incomplete/forged inventory, a late legacy writer and missing room reservation
for an empty cutover. The implementation now validates exact pre-cutover history,
requires every later record to have a claim, guards the old writer inside its
serialized mutation and reserves the migrated room even without records.
The final static migration review passed after those fixes.

Final focused validation passed 25 Node tests, 8 Python tests and TypeScript.
The broader 207-test pass preceded the last narrow migration corrections; the
focused suite covers those corrections and preserved v1 behavior. These counts
are separate runs with overlap, not an additive unique-test total.

This completes the design audit and repository/migration implementation slice.
The review/apply migration facade, per-inbox receiving, room provisioning and
component-library/UI integration are the remaining plan steps. No live cutover,
new permissions, room creation or messages were applied during this work.
