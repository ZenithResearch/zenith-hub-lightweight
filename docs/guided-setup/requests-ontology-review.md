# Requests inboxes: ontology and schema review

Status: consuming-profile and multi-inbox integration implemented with explicit
review/apply activation. No canonical ontology, normalized definition pin or live
receiver configuration has changed merely by loading this implementation.
This supersedes the earlier RequestCategory proposal in the channel plan.
Tags and request categories are excluded from this slice.

The exact repository contract is specified in [the audited addendum](requests-inbox-contract.md).
See the [final roundtable result](requests-roundtable-2026-11-30.md).

## User-facing model

Each configured Matrix intake room acts as a separate inbox. **Requests** is the
unified view across those inboxes, with selection of an individual inbox.
For example, General and Facilities rooms remain separate without tagging or
changing their requests' ontology types.

Internally, the persistent Inbox record is bound to the canonical room ID. This
separates stable collection identity from Matrix credentials and operational
settings; it does not add an extra user-facing object to manage. A Matrix room
can contain other conversation, whereas the Hub Inbox retains admitted Requests.
There is no owl:sameAs assertion between the entire room and the collection.

## Exact ontology delta

**New classes: none. New predicates: none. Inheritance changes: none.**

| Element | Already present in normalized v0.1.0 | Use in this slice |
| --- | --- | --- |
| Request | zn:Request → zn:Artifact | Every admitted request retains this type. |
| Inbox | zn:Inbox → zn:Collection → owl:Thing | One stable logical inbound collection for each configured intake room. |
| HAS_ARTIFACT | Existing object property; profiles.json proposes optional Inbox → Artifact membership | An Inbox holds a retained Request as an actual member. |
| rdfs:label | Existing RDF label | Inbox display label, independently of its identity. |
| Requester / recipient | Optional fields in RequestCore | Only populate when supported by evidence. Neither the operating account nor a Matrix sender string proves an ontology actor. |

No Tag, RequestCategory, FacilitiesRequest, MatrixInbox or UnifiedInbox class is
proposed. Room names are labels and do not define ontology types. An inbox
filter on the unified page is an application query, not another stored copy or
another ontology object.

The existing HAS_ARTIFACT profile is marked proposed in the installed release.
Reusing the predicate still requires qualifying the scoped membership schema,
reference validation and projection; this document does not claim those checks
are implemented or that the existing proposal is already a validated profile.

## Example instance graph

The identifiers are synthetic examples. These are instance relationships,
not new class definitions. A receiver initially retains only messages admitted
as Requests, not every message or attachment in the room.

```mermaid
flowchart LR
  G["General Inbox · zn:Inbox"] -->|zn:HAS_ARTIFACT| R1["Request 1 · zn:Request"]
  F["Facilities Inbox · zn:Inbox"] -->|zn:HAS_ARTIFACT| R2["Request 2 · zn:Request"]
```

The Hub renders both collections in the unified Requests view. Separately,
application bindings map General Inbox to its Matrix room ID, and Facilities
Inbox to its own room ID. These are transport bindings, not HAS_ARTIFACT links.

Illustrative JSON-LD for the membership, using existing terms only:

```json
{
  "@context": {
    "zn": "https://zenith-research.ca/ontology/terms/",
    "rdfs": "http://www.w3.org/2000/01/rdf-schema#"
  },
  "@id": "urn:example:inbox:facilities",
  "@type": "zn:Inbox",
  "rdfs:label": "Facilities",
  "zn:HAS_ARTIFACT": {"@id": "urn:example:request:2"}
}
```

The referenced Request must actually exist and pass its type/schema checks.
The application reference also pins its exact object revision. The IRI in a
triple alone cannot identify the inspected revision or prove integrity.

## Schema and repository work proposed

| Surface | Proposed change | Ownership |
| --- | --- | --- |
| RequestCore | No new category/tag fields; retain current content mapping and legacy readers | Existing normalized Request Management contract |
| Inbox projection | A scoped profile for id, type=Inbox, optional label and retained Request membership (types array; exact contract in addendum); validate each member against its actual type and exact committed revision | Hub consuming profile initially; any new portable shared profile belongs in its defining normalized domain |
| Channel configuration v2 | Stable inbox/channel id, label, exact Inbox object reference, homeserver binding and legacy admission namespace | Hub application schema |
| Room binding | Inbox/channel id, canonical Matrix room ID and binding revision | Hub operational schema |
| Operator and receiver | Saved session/device binding, permission scope, per-inbox cursor, enabled state and health, separate from inbox identity | Hub operational/private schemas |
| Unified Requests view | Query retained Requests across configured inboxes; deduplicate by canonical source identity; filter by inbox | Hub UI/application read model |
| Receipt index and JSON-LD | Retain original receipt/object revisions; publish validated membership and exact-version application references | Hub repository transaction boundary |

The existing collection schema supplies stable id and optional label, but not
this membership contract. The consuming profile must constrain members to
Requests without globally narrowing HAS_ARTIFACT or every Inbox to Requests.
A stored arbitrary reference is not automatically collection membership.

Every ontology-typed Inbox and Request has its JSON-LD representation in object
storage and an exact committed-revision reference in the application database.
Projection validation compares semantic content and reference target types,
not only IDs and hashes. If membership changes, commit a new Inbox revision;
retain the prior revision and its exact member references. Do not rewrite the
original Request receipt to change the selected UI inbox.

## Definition files and compatibility

Existing definitions, relative to the pinned normalized bundle:

- modules/request-management.jsonld: Request inheritance.
- schemas/request.schema.json#/$defs/RequestCore: current Request projection.
- modules/messaging.jsonld: Inbox inheritance and meaning.
- modules/core.jsonld: Collection and HAS_ARTIFACT.
- schemas/collection.schema.json: stable collection identity.
- profiles.json: scoped proposed Inbox artifact-membership mapping.

The active bundle is under profiles/object-store/ontology/zenith-0.1.0; its
provenance is recorded in profiles/object-store/registry.json. Do not edit this
published bundle in place. A new Hub profile must declare those dependencies
without claiming to replace the shared collection or Request schemas. If a
canonical change proves necessary, present its actual diff and migration before
changing the running repository's trusted definition set.

Migration preserves old request IDs, exact object revisions, sender/source
observations, pending command bytes, idempotency identities, existing policy/key
stores and operator sessions. Adding an Inbox membership view does not alter
which room produced a Request. Room provisioning and receipt activation remain
separate reviewed operations. No new rooms, accounts, permissions or messages
are created during this design review.

## Acceptance before enabling the new flow

- Two rooms produce two Inbox collections and a deduplicated unified Requests
  view, with independent selection, health, pause/resume and cursors.
- No category or tag is inferred from a room label or required in a Request.
- Inbox membership is queryable as RDF and matches exact-version application
  projections; wrong member types, dangling refs and altered projections fail.
- Renaming an inbox or rotating its operator preserves identity and source
  provenance. Overlapping operators cannot create duplicate Requests.
- Old received and pending records reopen and reconcile without altered IDs,
  commands or original JSON-LD revisions; no automatic key or authority changes.
- Runtime, Frank and Hermes remain optional; Matrix and Devgraph stay running
  and existing sessions, rooms, key stores and data are preserved.


## Integration status

The consuming profile now also pins closed application-only operational schemas.
The v2 room/inbox and receiver implementation retains the normalized terms and
base definition-set pin. No ontology class, inheritance, tag/category field or
domain ownership was added. Exact Request membership references remain validated
against stored JSON-LD revisions; operational room/account/policy bindings are
kept outside those semantic object fields. See request-intake.md for the operator
flow and the contract addendum for failure/recovery boundaries. Live receiving
remains an explicit acceptance action, rather than an effect of discovery.
