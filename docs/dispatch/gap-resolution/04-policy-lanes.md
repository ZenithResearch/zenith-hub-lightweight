# R4 material subplan — mixed-version policy and exact recovery

Status: proposed design; no permissions revoked or expanded.
Parent: [resolution plan](../gap-resolution-plan.md). Owners: Service application/
receiver/credential composition; Hub/Frank clients. Depends on [R1](01-store-identity.md)
and supplies admission protection for [R3](03-release-and-supersession.md).

## Chosen policy model

Wire-version compatibility does not grant business-policy bypass. Service stores
an owner-controlled policy lane on a Case, plus a deployment default for new
Cases. Lanes are `legacy_v1` and `guarded_v2`. A caller cannot select, downgrade or
claim a lane in an approval payload. Guarded activation is an explicit reviewed
owner operation with a manifest of affected Cases/subjects/retained work.

No existing Case is silently promoted during read-only Cases delivery. New Cases
use guarded_v2 only after that deployment's guarded capabilities are activated.
A v1 request.convert used by an admitted intake path then inherits the owner
lane; choosing v1 transport does not choose legacy policy.

## Admission/compatibility matrix

| Intent | legacy_v1 Case | guarded_v2 Case |
| --- | --- | --- |
| Authorized read / retained representation | Preserve supported behavior | Supported through authorized v1/v2 readers without changing old content |
| Exact already-committed v1 command retry | Original result under current valid authority | Same original result; no fresh mutation/outbox |
| Fresh v1 plan approval/revision | Existing policy, only if explicitly allowed | Deny: must use guarded complete-proposal/review/release contract |
| Fresh v1 text-only case.plan | Existing policy | Deny as a substitute for guarded complete plan/decision |
| Fresh v1 closure bypassing guarded acceptance policy | Existing policy | Deny; guarded closure must satisfy its owner policy |
| Fresh v2 initial release | Unsupported or explicit reviewed lane promotion first | R3 initial-only checks plus generated/matched review requirements |
| Original retained outbox delivery/reconciliation | Original qualified intent | Preserve explicitly retained original intent; do not create a new release |
| Expired/revoked/forged credential | Deny | Deny, including attempted result recovery |

This retains v1 wire/read/retry compatibility without promising every fresh v1
mutation remains admissible under a newly selected business policy. An existing
subject's broad permission does not override the lane. New dispatcher credentials
never include legacy release bypass scopes. Retired business operations remain
recoverable rather than being silently reinterpreted as v2.

## Transaction ordering and recovery API

For each ingress (HTTP, native helper, CLI, private pipe and internal dispatcher):

1. Parse the selected closed wire contract and bind expected store/epoch/resource.
2. Verify current subject, exact digest, audience, expiry, revocation and native
   operation authority. Reject invalid credentials before revealing a result.
3. Look up the retained command under the verified subject/request ID. A matching
   digest recovers its exact original result; a changed digest conflicts. Recovery
   does not run the command, consume another release slot or dispatch an effect.
4. For fresh intent, reload the owner lane/policy and aggregate/release state
   inside the final writer transaction; check native replay admission there.
   If preparation made external reads, reverify current authority/policy afterward.
5. Apply the allowed transition and atomically retain result/audit/outbox as usual.

The legacy retry path still requires current valid operation evidence under its
supported verifier; it is not an exception for revoked credentials. If a caller
no longer has that operation scope, provide a narrow v2 `command.result.get`
query rather than restoring a write grant. It binds original command ID/digest,
store and original verified subject. Only that subject or an explicitly scoped
owner recovery delegate may read it; the response preserves original result bytes
and provenance. This query never impersonates the original actor or executes its
intent. An uncertain uncommitted intent has no successful result and must remain
uncertain until authorized canonical reconciliation.

Explicit human takeover is a new owner-recorded operation referencing the prior
intent and readback, not retrying Frank's ID under another subject. Current
subject+request_id idempotency boundaries are preserved.

## Activation and grandfathered work

An owner activation manifest records store/epoch, policy version, Cases/namespace
selection, default lane for new Cases, current subjects/scopes, and exact retained
v1 command results/outboxes allowed to recover. Classify old work before changing
the lane:

- Committed result: immutable, recoverable under current valid recovery authority.
- Existing pending/uncertain outbox: retain exact original event/command IDs and
  original business-approval provenance; reconcile it, never convert it into a
  newly approved v2 run.
- Unsigned/uncommitted legacy review: it has no grandfathered release. On lane
  activation it must use the guarded decision path; keep its history for diagnosis.
- Unknown outcome: reconcile canonical results/outbox identity before allowing a
  new guarded release. Neither lack of a local receipt nor an expired review proves
  no owner commit occurred.

Do not silently grandfather all commands from a subject, all future v1 traffic,
or arbitrary database rows. Newly inserted legacy release records after the
activation watermark cannot acquire grandfathered status. Guarded policy changes
are durable and audited; a runtime flag or older client cannot downgrade them.

## Ordered implementation and rollout

1. Freeze the lane/activation/result-recovery schemas, ingress matrix and error
   codes. Native operation descriptors/scopes and verifier mappings are updated
   narrowly where needed, not through a blanket Wallet/secS rewrite.
2. Add persisted Service lane/default/activation metadata and admission checks;
   implement tests through each public ingress plus direct application boundary.
Before guarded activation, define the corresponding guarded mutation paths
selected by that policy, including v2 case.close with expected Case version,
resolution and required exact acceptance evidence. Closure stays an explicit
Service decision; Runtime success or the graph cannot issue it. If a required
v2 capability is missing, activation of that writable policy lane fails rather
than silently stranding existing operations or falling back to legacy mutation.

3. Add current-authority result recovery and explicit takeover APIs/clients.
   Retain frozen v1 result fixtures byte-for-byte; no result normalization on retry.
4. Update Hub/Frank capability negotiation and forms so forbidden legacy actions
   cannot be offered as fallback after v2 rejection. UI disabling is convenience,
   never enforcement.
5. Prepare a private saved-data activation plan and backup. Deploy compatible
   receiver code before enabling the guarded lane or issuing dispatcher grants.
6. Activate only after original pending work is classified. No live policy change
   is applied by documentation or ordinary navigation.

Rollback disables new automation/release exposure while keeping lane enforcement,
old result reads and retained-work reconciliation. Do not roll back to a binary
that lacks enforcement while guarded Cases remain writable. A downgrade to legacy
is not an automatic rollback option: it is a distinct reviewed policy transition,
not permitted by the first implementation.

## Acceptance and negative tests

- R4-01: an automation credential with legacy release permission still cannot
  create a fresh v1 approval/revision/text-plan bypass in guarded_v2.
- R4-02: the identical authorized committed old request returns its exact original
  result after lane activation, producing zero new events/handoffs/effects.
- R4-03: changed bytes under the old key conflict; wrong subject cannot recover
  it; expired/revoked/forged credentials fail even for an existing result.
- R4-04: narrow result-read scope recovers an authorized original result without
  minting old write permission or executing an uncertain request.
- R4-05: HTTP/CLI/helper/pipe/internal paths enforce identical fresh-intent lanes;
  a race changing lane/policy before commit fails the old preparation.
- R4-06: retained pending outbox remains the same identity; post-activation
  fabricated legacy work is not grandfathered. Unknown outcome cannot be retried
  as a new v2 release to escape reconciliation.
- R4-07: old read snapshots, v1 fixtures and existing admitted intake still load;
  no transport choice, UI cache or caller field can downgrade a Case's lane.
- R4-08: rollback retains guarded enforcement and all history; a legacy binary
  cannot reopen guarded storage as a bypass.

Exit: every ingress and credential path passes the matrix, including restart,
concurrency and revocation. R3 release endpoints stay unexposed until this gate.
