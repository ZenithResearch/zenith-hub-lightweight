# Reviewed Request → Case

The first operational milestone is an incoming Request becoming an open Case.
There are no company-authored SOPs in the starter application. The bundled
`hub-uppercase` recipe is a fixed development qualification example, not a
company SOP or a default process for customer requests.

## Operator flow

1. Open Work → Requests and select a received Request. Check its current Service state.
2. Expand **Create a Case**. Record why it is suitable, the acceptance decision,
   and the obligation the Case will represent. Stages already completed by
   Service are not repeated.
3. Open **Review Case creation**. Review the exact Request, command sequence,
   generated Case identity and obligation. Applying is an explicit local operator
   decision, separate from the receipt-only inbox permission.
4. Apply once. Service Management performs its normal `request.qualify`,
   `request.accept`, and `request.convert` commands, starting from the observed
   canonical Request version. A successful conversion leaves an **open** Case
   with no plan. Runtime, Frank and Hermes are not required.

Receipt, review, navigation and refresh never perform conversion automatically.
The receiver's existing permission is unchanged. No SOP, plan, execution,
closure, reply, room, session, device or encryption-key operation is included.

## Ownership, schema and ontology

Service Management owns the Request and Case lifecycles. Its application-level
`ServiceRequest` aggregate is carried by the existing v1 command/result contract;
Hub maps its received content to normalized `zn:Request`, a `zn:Artifact`.
Normalized `zn:Case` inherits from `owl:Thing`: the shared ontology describes an
optional handling context, not a universal qualification/acceptance lifecycle.
The concrete lifecycle above belongs to Service Management.

Hub adds an application-owned `zenith.hub-case-conversion.v1` operation record:

| Field | Owner and meaning |
| --- | --- |
| `id`, `caseId` | Server-allocated stable operation and Service Case identities |
| `recordId`, `inboxId`, `requestRef` | Existing admitted Request, Inbox and exact stored Request revision |
| `receiverBinding` | Digest of exact receiver identity, admission, activation and inspected software |
| `initial` | Canonical Service Request state/version read for this intent |
| `qualification`, `acceptance`, `obligation` | Explicit operator evidence; only applicable stages are sent |
| `commands` | Exact canonical command envelopes, expected versions and immutable idempotency IDs |
| `state`, `receipts`, `error` | Operational progress and owner-returned receipts, never alternate lifecycle authority |
| `createdAt`, `objectVersion` | Intent time and, after success, exact stored Case receipt revision |

A completed operation publishes a `zn:Case` JSON-LD file through the existing
application repository/object store, pinned to the installed trusted definition
set. Its stable identity is scoped by the Service store identity and Case ID.
`rdfs:label` projects the recorded obligation; `dcterms:source` links the original
Request; `rdf:value` retains the exact Service conversion receipt and exact
Request revision. The database operation references this Case object revision.
Validation checks the semantic type, source, label, complete receipt and original
Request revision together. No new ontology class or predicate is introduced.
The original Request JSON-LD, receipt and Inbox membership remain unchanged.

The panel displays the Case's immutable creation receipt, not a current all-Case
listing or a live execution monitor. A dedicated authorized Cases collection is
separate navigation work; inbox receipts must not masquerade as that collection. See the
[Cases view follow-up plan](cases-view-plan.md) for collection, expandable
inspection and exact-plan graph scope after conversion is verified.

## Permission, failure and recovery

A five-minute review grants only its exact one-to-three command byte strings for
one Request. A separate private policy binds the receiver policy digest, Request and operation
identity, expiration and command set. The native Service verifier reloads both
permissions at final writer admission. Receipt-only proofs still cannot qualify,
accept or convert. Case planning, closure and other resources remain denied.
The subject for reviewed Case commands is distinct from the receiving subject.

Each command has a durable ID before dispatch. Acknowledgement loss retains an
uncertain operation; it does not allocate another Case. **Review original
conversion** gives a fresh explicit review of the same bytes and identities.
Service exact retries recover committed results before checking today's version.
Partial progress is monotonic and survives application restart. The grant is
removed after the attempt and otherwise expires; recovery does not restore or
broaden an ongoing receiver permission.

A competing canonical edit fails the original expected-version check. Hub keeps
that intent for investigation and does not silently update expected versions,
rewrite evidence, or guess a replacement command. There is no automatic rollback
of qualification or acceptance if a later command fails. Such partial progress is
visible and must be reconciled.

## Compatibility and acceptance

This is additive: old receipt-only application documents and UI snapshots remain
readable; the optional `caseAction` view derives only from validated local
operation records. Case reviews use a separate optional `caseReview` field and
`apply-case-review` / `cancel-case-review` actions. The original `review` field
keeps its room, receiving and migration variants. Case review storage also uses
a separate key so cancelling or completing one does not replace an intake review.
The frozen pre-feature decoder is exercised against actual snapshots before
and after conversion. Existing setup, connections, receiver grants, sessions, keys
and Service records are not migrated or rewritten. Case actions require an existing
reviewed Inbox binding; unmigrated legacy receiving remains readable and uses its
existing explicit migration flow.

Regression coverage includes review without effects, explicit conversion without
execution services, exact retry after acceptance/conversion acknowledgement loss,
restart, duplicate apply, expired/fabricated reviews, competing versions,
immutable projection validation, and final-admission permission revocation.
`node tests/requests/qualify-cases.mjs` additionally exercises the inspected
existing Service installation in disposable storage, without Matrix traffic.
Source and isolated qualification do not assert that a live customer's Request
has been accepted or converted.

## Live synthetic qualification

The reviewed website Request was converted through the UI and its Case reference
survived refresh. See [2 December qualification](request-case-live-2026-12-02.md)
for scope, isolated checks and preservation limits.
