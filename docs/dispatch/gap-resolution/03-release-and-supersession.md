# R3 material subplan — initial release and explicit replacement

Status: proposed design; no execution, cancellation or plan mutation performed.
Parent: [resolution plan](../gap-resolution-plan.md). Owners: Service decisions/
outbox, Runtime run/effect state, Frank execution adapters. Prerequisites:
[R1](01-store-identity.md), [R4](04-policy-lanes.md), [R6](06-semantic-identity-and-snapshots.md).

## Chosen delivery boundary

The first v2 implementation supports **initial release only**. It cannot replace
an approved selection, pending/failed/uncertain handoff or known run. A new proposal
can be drafted while work exists, but drafting/assessing/publishing creates no
new release. A failed first delivery is reconciled using its original retained
intent rather than approved again under a new ID.

Approval releases exactly the reviewed execution scope with no ordinary second
Start action. Runtime readiness, current credentials and actual effect authority
are still enforced. Case conversion remains a separate obligation decision.

## Initial release contract and state table

`case.plan.approve-and-release` binds canonical store/epoch, exact Request and
Case versions, proposal/content/source/manifest refs, policy and decision evidence,
release scope and `expected_previous_plan=null`. It checks both current selection
and durable release/outbox history under the final Service writer transaction.
A missing current pointer is not proof that an old release never existed.

| Existing state | Fresh initial release | Original exact recovery |
| --- | --- | --- |
| Open/planned Case, no approved selection and no retained release | Allowed after complete review/policy/version checks | Normal subject+command idempotency |
| Prepared proposal only | Allowed for the exact selected proposal | Proposal reads have no release effect |
| Approved selection or pending handoff | Reject `release_exists` | Return original committed result / reconcile original handoff |
| Uncertain delivery | Reject `handoff_unresolved` | Read/retry original exact handoff only |
| Failed delivery, including explicit rejection | No second initial release | Explicit retry/reconciliation of same intent; replacement uses separate protocol |
| Started/terminal run | No second initial release | Exact original result remains readable |
| Closed/stale Case or changed Request/proposal/policy binding | Reject | Already-committed result recovery follows R4, never a new release |

Commit allowed open→planned transition, approved scope, complete immutable
CasePlan version, selected pointer, decision, audit, command result and one exact
pending outbox in a single Service transaction. Preparation may query Runtime,
but final admission reloads policy, authority and all local preconditions. A
concurrent winner or revocation causes rejection; no expected-version rebasing.

Give the release a durable owner identity and unique Case initial-release slot.
Outbox event/Runtime command IDs and bytes exist before dispatch. Runtime handoff
consumption remains idempotent for that event; uncertain acknowledgement does not
allocate a new event or run. Late result/cleanup updates compare the exact attempt
and state before changing anything.

## Separate replacement protocol

Replacement is a later, separately exposed command family, not another mode of
initial approve-and-release. It must ship before supporting UI actions called
Replace/Replan that imply stopping or superseding an existing execution.

A retained `ReplacementIntent` binds:

- Exact old selected plan/release/handoff. Old Runtime run/pin is required for
  after_terminal/cancel_then_replace; retire_unadmitted instead requires the
  verified retirement receipt/tombstone and an absent old run.
- Exact proposed new plan/source/manifest/inputs and Request/Case versions.
- Explicit old-run disposition: `after_terminal` or `cancel_then_replace`.
  A third mode, `retire_unadmitted`, covers the no-run path below.
  Automatic overlap is unsupported in this contract; it requires a separate
  explicitly reviewed future mode, not a permissive default.
- Authenticated business approver, applicable policy, expiry/revalidation rules,
  cancellation authority reference and permitted carried-output selections.
- Durable cancellation/release command identities, expected versions, receipts,
  uncertainty and state transitions. No caller-set actor or completion claim.

| Replacement state | Permitted action / barrier |
| --- | --- |
| Old handoff pending/uncertain | Record inert proposal; reject replacement release until original run/outcome is reconciled |
| Known old run active, after_terminal | Retain reviewed bounded intent; wait for verified terminal run and settled effects |
| Known old run active, cancel_then_replace | Dispatch exact separately authorized Runtime cancellation intent; no new run yet |
| Cancellation ACK lost or version conflicts | Retain uncertainty/conflict; exact retry/readback, no guessed success or silent rebase |
| Old run terminal but an external effect unresolved | Block; terminal cancellation is not proof that a remote provider stopped |
| Old run terminal and effects settled | Revalidate intent, policy, authority and exact selections; commit replacement selection/outbox once |
| Review expired/relevant bindings changed/revoked | Require a fresh appropriate decision; release nothing |
| New release committed, ACK lost | Recover exact new release; no second replacement or duplicated effect |

The one replacement approval may include bounded cancellation and conditional
release after these barriers, so there is no routine extra Start. It does not
invent Runtime cancel permission. If cancellation loses an expected-version race,
the original command is retained; a new cancellation intent/version requires an
explicitly authorized continuation, not a guessed replacement command.

Cases reviews reauthorization and abandonment on the retained intent version.
Reauthorization shows the verified previous run version and keeps the original
replacement and disposition. Abandonment records a separate Service decision
and leaves the selected plan in place. Discarding a local draft or prepared
review makes no Service call. If Apply loses its result, Cases recovers the
sealed original command through the owner result query.

Runtime must provide an authorized bounded run/effect-settlement read, or a
qualified equivalent using declared exact effect references. Its settlement proof
must cover all Attempts and effects of the exact terminal run, with terminal
version/fence, complete enumeration and consistent cursor/high-watermark. A
partial, redacted or permission-filtered subset cannot certify settlement;
unknown/incomplete evidence blocks replacement. Unknown external delivery remains
unresolved. No implementation may treat a cancelled run or an
unavailable provider as proof that external effects are settled. Cancellation and
replacement activity remain visible independently.

Carry-forward is opt-in and names old run/step/Attempt/fence, immutable output and
receipt, digest/type and new target input. Service verifies through Runtime's
owner APIs; never accept caller assertions of success, failed Attempt output or
implicit reuse of the latest value. Preserve both old and new immutable plans,
run history and explicit approved-supersession relationship under R6. A revised
plan does not mutate the old graph, delete evidence or silently cancel work.

## Retiring a proven-unadmitted release

A rejected or never-admitted old handoff may have no run to name. Absence from a
query is not sufficient: an old in-flight consume can still commit. Replacement
of that intent requires an explicitly authorized Runtime `handoff.retire`
operation, added only with this replacement feature. It arbitrates atomically
with handoff.consume for the exact source/event/content digest:

- If consume already committed, return its existing run; use the known-run
  disposition/settlement barriers instead of claiming no run exists.
- If no run committed, retain a durable retired-event tombstone that rejects any
  later consume of that exact handoff. Changed bytes under that identity conflict.
- Exact retirement retry recovers the same tombstone/result across restart.

Service records the verified retirement receipt before allowing an explicit
replacement from that old release. `retire_unadmitted` is a distinct reviewed
old-intent disposition; it never converts a fresh initial approval into a bypass.
Existing pending work is not retired automatically. If the installed Runtime
lacks this capability, that replacement stays unsupported/blocked rather than
assuming a failed or absent run is safe. Runtime effects and authorization remain
owner-controlled. Test concurrent consume-versus-retire in both commit orders.

## Implementation work and recovery

1. Extend v2 closed proposal/release schemas and internal Service transaction
   contracts with previous-selection/history checks and immutable release IDs.
2. Implement initial-release admission plus original-command/result/outbox reads
   before exposing any new approval UI. Wire every ingress through R4.
3. Add Runtime/Service client fixtures for exact handoff consumption and canonical
   run identity; test lost acknowledgements before live use.
4. Implement replacement records/state machine and an owner-controlled poller only
   after the initial path passes. Add cancellation/effect queries at the actual
   owner boundary if missing; no direct Runtime database reads or hidden scheduler.
5. Expose explicit old-run disposition and carry-forward evidence in shared UI.
   Finalize/commit the component in Zenith UI before dependent Hub changes.
6. Qualify the selected synthetic Anima plan using supported adapters. Existing
   branding skill coverage and distinct pre-execution/brand-direction reviews are
   required. No unrelated SOP or external customer effect is used as a shortcut.

Migrations add release/replacement metadata without recreating old events or
rewriting v1 command results. Existing pending outboxes remain their original
intents. Feature rollback disables new release/replacement submission but retains
recovery/delivery of already-committed authorized work. Do not restore pre-release
backups over later decisions. No automatic compensation or external cancellation
occurs as a rollback side effect.

## Acceptance and negative tests

- R3-01: two concurrent initial approvals yield one committed selection/outbox;
  a fresh second ID cannot create another initial release.
- R3-02: crash after each decision/outbox/dispatch boundary recovers original
  IDs and one run, including a malformed or lost success acknowledgement.
- R3-03: pending/unknown/failed prior handoff rejects a second release even if
  the caller supplies the latest Case version or clears a local UI cache.
- R3-04: stale Request/Case/proposal/manifest/policy and revoked authority reject
  fresh release at final admission; exact old recovery remains unchanged.
- R3-05: replacement cannot proceed without a known old run/disposition; no
  implicit overlap, run cancellation, carry-forward or repinning occurs.
- R3-06: cancellation ACK loss, stale run version, parent restart and unresolved
  remote effects never release the replacement early.
- R3-07: only verified committed successful outputs pass carry-forward; wrong
  Attempt/fence/digest/type or fabricated receipt is rejected.
- R3-08: completed Runtime work never directly closes the Case or sends a reply.
- R3-09: consume-versus-retire yields either the original known run or one durable
  retirement, never both an unadmitted receipt and a later admitted old run.
- R3-10: conditional record validation requires run/pin for the two known-run
  modes and an exact retirement receipt with no old run for retire_unadmitted;
  partial/redacted effect enumeration cannot satisfy settlement.

Exit: initial release and full replacement have separate test/feature gates.
Do not mark replacement complete merely because initial approve-and-release works.
