# Hub consolidation implementation ledger

Active goal: implement the R1–R6 resolution plan completely. Started 2 December
2026. This file tracks implementation evidence separately from the design pass.

## Organization and source baseline

Parent chat belongs in the existing **Light Hub and Service Broker** project.
The user completed its required sidebar move. Subagents are repository-scoped
subtasks of this chat, not competing user-owned chats.

| Workstream | Checkout / branch | Responsibility |
| --- | --- | --- |
| Hub integration (root) | Existing hub-request-intake checkout, codex/hub-consolidation | Source bindings/read adapter/routes/cache, owner composition and qualification |
| Service owner | Managed hub-service-consolidation/service-management, codex/hub-service-foundation | R1 identity/migration guards then R2 reads; later R3/R4 owner decisions |
| Runtime owner | Managed hub-runtime-consolidation/process-runtime, codex/hub-runtime-foundation | Runtime identity, atomic handoff retirement and complete effect settlement |
| Shared UI | Existing hub-guided-setup/zenith-ui-deployment, codex/hub-cases-inspection | Shared Cases selector/list/no-plan inspector, then exact graph views |

Service and Runtime worktrees start from remote-verified main bc084f2 and 2efdf96.
Hub/UI preserve the existing conversion drafts d6cf485/fc0f1d6. Original dirty
owner checkouts and the running Hub checkout are retained. Exact paths/branch
creation and test evidence are verified by the responsible workstream before
claiming a completed change.

## Steering carried into implementation

The [recipient dispatch clarification](recipient-dispatch-clarification.md) applies:
zn:Entity is the common parent of Person and Agent. SOP/knowledge-base revisions
own recipients and Matrix routes. Delivery, response and accepted evidence are
separate. Local subagents are one adapter, not the meaning of every task/review.
Existing release-policy approval does not become authority for Matrix senders.

## Delivery state

| Gate | State | Evidence / next requirement |
| --- | --- | --- |
| D0/R1–R6 design review | Passed baseline plus explicit recipient amendment | Resolution review; no implementation qualification implied |
| R1 Service identity | In progress | Owner workstream; saved-data migration remains unapplied |
| R2 owner reads/source directory | In progress | Hub directory/read-composition foundations tested; owner wire contract and live grant/cutover pending |
| Shared Cases UI | In progress | Library-first commit required before dependent Hub commit |
| Runtime identity/retirement/effect settlement | In progress | Owner workstream; no live activation |
| R3/R4 guarded release/policy lanes | Pending dependent contracts | No new release controls exposed |
| R5/R6 graph/semantic bindings | Pending dependent contracts | Entity/Matrix clarification included |
| Anima execution qualification | Pending | Real seat/subskill/adapter coverage; production forwarding stays disabled |
| Saved-root cutover / live acceptance | Pending | Concrete backup/migration/grant review after disposable qualification |

## Verified implementation checks

- `node24 --test tests/cases/*.test.mjs`: 30 passed across cache, directory,
  identity decoder, read transport, navigation preferences and
  read composition. Tests cover scope
  establishment before hydration, each identity dimension, forbidden invalidation,
  late completions, bounded stale retention, mutation isolation and size/LRU bounds.
  The directory tests use real disposable Hub repositories and verify restart,
  identity/duplicate rejection and revision CAS. Read-composition tests cover
  equal IDs across sources, denied access and revocation/restore during an
  in-flight response. These are not complete Cases UI or owner qualification.
- Hub TypeScript `tsc --noEmit`: passed at this foundation checkpoint. A Cases
  route/shared UI import and native adapter still require dependent owner/UI work.
- `node24 --test --test-concurrency=2 tests/application/database.test.mjs
  tests/requests/case-conversion.test.mjs tests/objects/read-cache.test.mjs`:
  42 passed. Existing setup projections, immutable conversion receipts, lost-ACK
  recovery and validated repository caching remain covered.

No stored setup, connections, Requests/Cases, sessions, keys, room/device identity,
Wallet data, production forwarding or Devgraph state has been changed by this
implementation checkpoint. New code is qualified with disposable fixtures first.
