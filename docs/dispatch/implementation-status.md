# Hub consolidation implementation ledger

Active goal: implement the R1–R6 resolution plan completely. Started 2 December
2026. This file tracks implementation evidence separately from the design pass.

## Organization and source baseline

The original consolidation ran in the **Light Hub and Service Broker** project.
The current implementation continues in the user's projectless chat with
repository-scoped subtasks and one integrator for saved installation changes.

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
| R1 Service identity | Saved intake identity and Cases binding active | Service `ab29685` adds completed-transition inspection. Installed move/restore and saved-data rehearsal passed before live cutover |
| R2 owner reads/source directory | Active for the saved intake namespace, with live browser verification | Scoped reader shows the original Case, its linked Request and activity |
| Shared Cases UI | Committed and imported | Zenith UI `2b82ac7`, `564d023`, `e0d3379`, `ebc77c0`, `2fb9955`: list, no-plan view, complete node/content inspection, graph and map selection |
| Runtime identity/settlement/graph | Hub Runtime reader composed and verified on the installed disposable entry point | Runtime `19c5bb3` includes identity, exact handoff/retirement and graph/run observations. Native issuer/receiver compatibility and live provisioning remain open |
| R3/R4 guarded decisions | Service owner implementation committed; Hub controls/qualification pending | Service `64c0dfa` plus follow-ups implement guarded lanes, initial release, replacement and exact recovery. No new live release controls are exposed |
| R5/R6 graph/semantic bindings | Owner implementation and read composition integrated | Service `cf1f95b` / `8e44986` retain exact typed objects and mappings. Hub separates Service-retained topology from optional current Runtime observations |
| Anima execution qualification | Pending | Actual seat/subskill/adapter coverage and reviewed synthetic version; production forwarding stays disabled |
| Saved-root cutover / live acceptance | Complete | Both sealed activation reviews and the separate resume review applied. Verified the saved Case and a successful poll by the original receiver |
| Procedure source and publication | Runtime source and CLI composition qualified in disposable stores | Runtime `1eef7a4` and `219d048` preserve immutable original files, recovery and pinned Frank composition. Native Procedure issuance is pending |
| Generated proposals | Service and Frank exact paired source tested | Service `0f447e1` and Frank `2199c6a` retain owner-verified Procedure provenance and authored support pairs. Production guarded Service v2 issuance and Anima qualification remain pending |
| Native Runtime observations | Matched disposable signed reads verified | secS `04726037` and Wallet `20498bf`, with 14 receiver checks on each of two verifier pins. Reviewed owner renewal and installed rollout are separate gates |
| Native Service read visibility | Source composition and focused checks passed | Service `4e3e1f9` scopes visibility to the verified subject and exact Store, epoch and activation. Qualified Service v2 proof issuance is pending |
| Initial release host | Disposable generated-proposal rehearsal passed | Explicit Apply retained one Service release and outbox entry. Original-result read recovered the exact release after a simulated lost reply. Provisioned proposal discovery and mutation authority remain open |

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

The saved intake Cases source and its namespace-scoped reader are active after
reviewed backup, identity and compatible receiver cutover. Browser qualification
verified the original Case, linked Request, owner activity, unplanned state and
selection after navigation and reload. An authorized empty result and simulated
denied and unavailable responses displayed distinctly. The separate reviewed
resume preserved the receiver namespace, first resumed cursor, room, account,
device and key, and completed a fresh poll. Both original Requests and the
original open Case remained present, with zero plan revisions or outbox entries.

The reviewed backup CLI for current v2 intake passes 44 related checks plus a
focused schema5-completeness check. It derives paused receivers, captures complete
Hub/Service snapshots and private files, rejects changes/partial overwrites, and
recovers the exact completed backup. Closed WAL sources use fenced immutable
reads; only fresh copies change journal mode. The explicit Hub-only backup mode
for never-used intake passes local and installed-wheel qualification through
initialization, recovery, an empty Cases source and its first open Case. Integrated
clean-clone smoke and hosted CI remain release gates.

The Cases server resolves Runtime access from the activated Hub's owner-private
configuration. The authorized reader supplies its verified SDK witness. A missing
binding leaves retained Service topology readable. Native issuer/receiver
qualification, live provisioning and vertical execution acceptance remain open.

The saved cutover preserved setup, connections, Request/Case identities and IRIs,
sessions, keys, room/device identity and the original receiver cursor. Production
forwarding remains disabled. Runtime and Procedure qualification uses disposable
roots. Wallet and Devgraph authority are outside the saved Cases activation.

### Installed Runtime observation entry point

The targeted installed fixture in `tests/cases/reader-native.test.mjs` is selected
by `--test-name-pattern='installed R5 maps'` with the pinned
`ZENITH_CASE_READER_TEST_R5_WHEELS` closure. One selected check passed with zero
skips. It opens the activated disposable Hub via `casesControllerForEnv`, reads
the installed Service plan/map and a 2,347,444-byte Unicode plan, and uses the
installed Runtime SDK through a synthetic issuer and loopback observation server.
Removing the binding during an observation withholds the late Runtime response
and keeps the Service-retained topology available. The fixture supplies no live
native issuer or receiver evidence. The fixture's recorded source associations
and exact wheel hashes are:

| Owner | Source commit | Wheel SHA-256 |
| --- | --- | --- |
| Service Management | `8e4498616faebbbd27388da1f61ff2ca591b7068` | `f68cbb31ac4fa449ee21768dda77dfd7a00da12571f0f1d0270c3f11f9dc45ec` |
| Process Runtime | `19c5bb3453d14e405a26035df491c261e1da6be0` | `e93a8f28892128684640c9cc992d1951620fb17d9d2912a85b31ea33887d81e8` |

Build provenance for these wheels is unattested.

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
