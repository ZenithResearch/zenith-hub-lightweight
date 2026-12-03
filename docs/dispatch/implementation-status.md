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
| D0/R1–R6 design review | Passed with explicit recipient amendment | Resolution review is a design baseline, not live qualification |
| R1 Service identity | Owner and Hub reconciliation implemented; saved setup pending | Service `ab29685` adds read-only completed-transition inspection. Hub lineage and same-scope readmission pass actual installed move/restore tests; saved-data rehearsal remains |
| R2 owner reads/source directory | Native reader and compact Cases view integrated; live setup pending | Separate reviewed installation, identity, source and namespace-limited read permission. GET creates no setup or grants |
| Shared Cases UI | Committed and imported | Zenith UI `2b82ac7`, `564d023`, `e0d3379`, `ebc77c0`, `2fb9955`: list, no-plan view, complete node/content inspection, graph and map selection |
| Runtime identity/settlement/graph | Owner contracts committed; live adapter pending | Runtime `19c5bb3` includes identity, exact handoff/retirement and graph/run observations. No production native helper activation is claimed |
| R3/R4 guarded decisions | Service owner implementation committed; Hub controls/qualification pending | Service `64c0dfa` plus follow-ups implement guarded lanes, initial release, replacement and exact recovery. No new live release controls are exposed |
| R5/R6 graph/semantic bindings | Owner implementation and read composition integrated | Service `cf1f95b` / `8e44986` retain exact typed objects and mappings. Hub separates Service-retained topology from optional current Runtime observations |
| Anima execution qualification | Pending | Actual seat/subskill/adapter coverage and reviewed synthetic version; production forwarding stays disabled |
| Saved-root cutover / live acceptance | Pending | Concrete backup/identity/reader/receiver-cutover review after disposable qualification |

## Verified implementation checks

- The Hub Cases suite passes 114 checks with 13 installed-package scenarios skipped
  in that run. A focused regression also passes for expired/changed
  execution-map cursors: the browser receives a resettable continuation failure
  and can read the first page again. Tests cover scope admission, post-read
  reauthorization, source selection, visibility-bound cursors, cache invalidation,
  handling/executable graph associations, full node content and lazy chunk reads.
- The complete Service owner suite at `ab29685` passes 407 tests with ten optional
  checks skipped. The strict Ajv2020 consumer compiles all five v2 wire schemas
  and validates actual retained producer fixtures plus malformed map negatives.
  Nested wire-resource IDs are made portable without rewriting immutable semantic
  definition files. An absent/incompatible optional Runtime SDK rejects execution-
  map setup before any plan, backup or extension write.
- Runtime owner graph/identity focused qualification passes 58 checks. The full
  producer result is 254 checks with 21 optional native checks skipped; this does
  not qualify production native helper operation mappings or grants.
- Shared UI build, provenance and all 42 Case component tests pass. The complete
  content fixture checks all 200 original JSON leaves and types. Host accumulation
  checks contiguous chunks, exact scope/Case/plan/full-reference association,
  Unicode byte counts, size bounds, resets and late completions. No partial body
  becomes a completed plan and no private body is stored in browser preferences.
- One real installed R5 qualification passes with zero skips using the committed
  Service `8e44986` and Runtime `19c5bb3` wheel closure. It verifies explicit SDK/
  extension admission, map list/inspect, two-page discovery, tampered-reference
  rejection and a 2,349,040-byte native response preserving Unicode exactly. The
  normal 2-MiB pipe rejects that response; the private Case reader's bounded 8-MiB
  pipe succeeds. No Runtime daemon runs. Build provenance remains unattested.
  The large proposal was published through the trusted owner artifact API; the
  existing public mutation ingress remains limited to 64 KiB.
- Two real installed source-reconciliation tests pass with zero skips at Service
  `ab29685`. Supported owner move/restore preserves two canonical Cases and their
  IRIs, rejects old reader authority and rejects a pre-restore cursor. The original
  permission-substitution probe was rerun independently: final admission rejects
  it and leaves the source unchanged. Complete private receipts are hash-bound in
  immutable transition records and included in supported backups.
- All ten installed setup/recovery scenarios pass with zero skips at Service
  `ab29685`, including actual offline installation, metadata/alias
  promotion, schema5 semantic reads, empty configured/legacy intake, explicit
  never-used store initialization and exact lost-acknowledgement recovery. These
  fixtures preserve namespace bases, pending IDs and zero business objects for
  empty intake; they do not authorize live migration.
- Receiver cutover has independent review and disposable installed-wheel coverage
  for old Request/Case IRIs, key/cursor preservation, exact retry, stale activation
  rejection and new same-namespace intake. A partial policy publication stays
  fenced until exact reviewed recovery. Resume is a separate reviewed step.
- Hub TypeScript and imported source provenance pass. An isolated Node24 webpack
  production build passes. The final standalone API check passes against that isolated source snapshot,
  including explicit migration, startup/restart, retained setup/connections and
  no-write Cases admission. It is separate from visual acceptance.

## Review closure and outstanding qualification

Independent probes closed effective-policy cache reuse, cross-source selection,
activation changes at reader construction, nested owner references, raw map
substitution and expired map-continuation recovery. Full Case content retains its
original owner reference while being labelled as a typed-content projection;
its pretty-printed text is not claimed to be original JSON-LD bytes.

The running development Hub exposes `/hub/cases` without registering sources or
granting access. It correctly reports that sources are not registered. Browser
qualification of disposable four-Case fixtures stalled in the browser tool and
remains unverified; a successful build is not visual acceptance.

The reviewed backup CLI for current v2 intake passes 44 related checks plus a
focused schema5-completeness check. It derives paused receivers, captures complete
Hub/Service snapshots and private files, rejects changes/partial overwrites, and
recovers the exact completed backup. Closed WAL sources use fenced immutable
reads; only fresh copies change journal mode. A never-used/missing-Service
Hub-only backup mode remains pending full-goal work.

Before saved-root activation: complete the saved-data rehearsal, preserve legacy IRI namespace
bases, and review the exact source/read permission and paused receiver cutover.
Before guarded operations: qualify production native operation compatibility,
policy activation and end-to-end release/replacement. No unplanned Case requires
Runtime. The current Hub composition has no production Runtime read adapter;
live availability stays explicitly unavailable while saved topology is readable.

Saved setup, connections, Requests/Cases, sessions, keys, room/device identity,
Wallet data, production forwarding and Devgraph have not been migrated or granted
new authority. The development Hub was restarted only to relocate its generated
Next cache to private external storage while retaining its original cache path.
Production builds use disposable external roots; native tests use disposable
local/external roots. No qualification root is a live receiver or execution service. No saved application state was moved or deleted.

## Community membership intake handoff (planning only)

Per the founder's corrected handoff, community signup is a Request to join Zenith,
submitted through website intake and processed by the Hub. The current direction
is tracked in [Hub issue #25](https://github.com/ZenithResearch/zenith-hub-lightweight/issues/25).
The prior private waitlist database/Resources API requirement is withdrawn; the
landing chat reports PR #65 closed unmerged. Do not implement both directions.

The team will author the test SOP. The planned Frank authoring role will turn its
retained, reviewed content into a DAG saved through the Hub, following the same
Case-plan/release boundaries as other Requests. No membership SOP or planner
capability is claimed to exist today. This is a later website-intake/SOP fixture,
not a new resource type or an automatically accepted Case.

This correction is planning only. It requests no activation, applicant-data
transfer, synthetic send, provisioning or interruption of the current Cases work.
