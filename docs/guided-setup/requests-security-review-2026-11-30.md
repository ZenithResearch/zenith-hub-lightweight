# Requests intake security review — 2026-11-30

Status: implementation review and adversarial fixture qualification. This is not
production security clearance or a claim that the entire Hub is secure.

Later the same day, a separately approved [live setup walkthrough](requests-live-qualification-2026-11-30.md) created one room and enabled its receiver. The pre-activation evidence below remains historical; real requester delivery and capacity are still unqualified.

## Scope and evidence

Reviewed the new room-backed Requests flow, its consuming schemas and repository
validation, legacy migration, private Service receiver, filesystem/backup code,
UI state boundary, and the Matrix operation and transport paths it reuses.
Two independent reviewers investigated authority/filesystem boundaries and
repository/concurrency boundaries. Main integrated and cross-reviewed fixes.

No real room was created, receiver enabled, requester message sent, account
changed, key store reset, or Wallet grant requested during this review.
Devgraph and the existing Matrix homeserver were left running. Routine evidence
uses temporary roots, injected transports and mock homeservers. A separate
existing-software Service qualification is isolated from live application data.

## Threat and trust boundaries

- Matrix participants supply untrusted request text. Receipt grants no execution,
  acceptance, Case creation, model classification, forwarding or reply authority.
- Browser requests require the exact loopback origin/Host and scoped process CSRF
  token; owner approval surfaces must not be embedded in hostile pages.
- Multiple controllers/processes may overlap, lose responses, or die. The database
  writer is authoritative; filesystem permission publication requires its own
  coordination and recovery.
- Private credentials, policies, installation bindings and backup artifacts must
  reject unsafe paths/ownership/permissions and remain outside public snapshots.
- The local OS owner is trusted. Loopback and CSRF do not authenticate against
  another process able to act as that OS owner.

## Findings addressed

| Finding | Change and executable evidence |
| --- | --- |
| Old or incomplete UI models could reach inboxes.find and crash, including across Fast Refresh | Shared isRequestsModel validates arrays, nested request/review data and software display values. The adapter accepts only v2 snapshots; old hook layouts reset while the safe session draft restores. security-ui.test.mjs renders invalid models without actionable controls. |
| A losing enable CAS could overwrite a winning activation's policy during cleanup | Cleanup only operates after its own receiver committed and while that activation remains current. The concurrent retained-namespace regression proves the winner can still receive. |
| A delayed stale pause or enable could overwrite a newer private policy | Both legacy and v2 configuration mutations use the same private POSIX kernel lease. Critical effects and pure commit callbacks check lease loss. security-state.test.mjs and operation-lock.test.mjs exercise independent owners and helper/parent death. |
| One completed operation could retire another owner's newer review | Review retirement checks the exact retained review ID. Contention and lease-loss regressions preserve the newer review. |
| Legacy apply could pass a preflight before another owner registered v2 state | The consuming validator rejects unmigrated v1/v2 coexistence in the same committed state. Both facades share the configuration lease. |
| Migration could admit inventory or configuration changed after review/backup | The reviewed exact configuration and full inventory digests are checked inside final CAS, in addition to consistent snapshot backup validation. Original records, keys, cursor and receipts remain unchanged. |
| Generic Matrix controllers could dispatch the same create review twice | The current setup writer atomically claims the operation, rechecks current prior/uncertain operations and current review ID, and builds from the current journal. Both fake-store and real mock-server two-controller regressions cover dispatch count. |
| A creation checkpoint could lose the already-created room identity | The first completed creation checkpoint includes the canonical room ID for rooms, spaces and DMs. Malformed creation identity stays uncertain. |
| A proven permission denial was incorrectly retained as uncertain, preventing a fresh attempt | Only explicitly recognized no-effect failures can become failed. A new reviewed attempt is possible; malformed responses and uncertain effects remain blocked from automatic retry. |
| A trusted-local implementation update could change the meaning of an old review | Internal review digest binds the loaded controller, selected serving/authority dependencies and consuming definitions. Apply rejects changed implementation. Raw dependencies are included in standalone tracing. This is a selected implementation-contract check, not a signature over the entire build. |
| A large, NUL-containing or malformed-Unicode plaintext message could indefinitely pin an inbox cursor | v2 durably records a bounded source/hash rejection before advancing, stores no rejected body and creates no Request. A subsequent valid message is admitted. Rejections and claims cannot coexist for one source. Missing-key failures remain retryable. |
| Missing-key or invalid encrypted traffic could pin later messages in the same room | v2 saves bounded opaque envelopes before checkpointing and retries ten per poll with a rotating offset after new traffic. Exact source/Inbox/original-operator pins survive restarts, replay, lost Service acknowledgements and device changes. Malformed/oversized envelopes use hash-only quarantine; a missing key is never treated as a permanent rejection. |
| Encrypted clear content could imitate a server-authorized redaction | Only original transport redactions can withdraw pending envelopes. Decrypted unsupported/control-event types cannot gain redaction/state authority; replacements are scoped to the original sender. Adversarial regressions cover pending victims and later valid traffic. |
| Owner approval UI lacked framing protection | Global CSP frame-ancestors none and X-Frame-Options DENY cover pages and APIs; regression and final HTTP smoke check verify them. |
| A slow-drip server or slow DNS could hold a configuration operation indefinitely | Matrix paths use absolute deadlines as well as inactivity/size limits. DNS wait and HTTP share that budget; late DNS cannot open a socket. The OS DNS operation itself is not cancelled. |
| Each Service call unnecessarily read the entire SQLite database and sidecars before admission | Database validation is metadata-only using safe descriptors. Key/policy byte reads are bounded. Sparse-file, FIFO, link, permission and growth fixtures cover this. |

The existing strict checks also remain: exact Request JSON-LD/receipt agreement,
immutable source/command/admission history, exact Inbox member versions, canonical
room ownership, current operator checks before Service calls, activation/cursor
CAS, policy revalidation before idempotent replay, and explicit startup activation.
No new ontology class, predicate, inheritance or domain ownership was introduced.

## Service authority qualification

The inspected Service application, SQLite unit of work and authority sources
match the pinned source commit bc084f2a875f7af333d7f01db01c94a9f93c1672.
Their control flow checks authorization inside the SQLite writer transaction and
before idempotent replay. The installed wheel archive inspected during review
differs from the release archive hash even though those three source files match.
This qualifies that source control-flow claim, not the entire installed artifact
or general native organization/provider authority.

The receiver remains a private OS-owner local delegation limited to its namespace,
request.create and request.execution. Pausing prevents later admissions; it cannot
retroactively cancel a transaction already admitted before the pause check.

## Remaining limitations and acceptance gaps

1. **Encrypted retry storage needs operational capacity qualification.** Each
   deferred envelope is bounded and retry work per poll is bounded. There is no
   general queue byte quota, sender rate policy or automatic retention deadline.
   Ciphertext that never gains a key remains visible for its original device;
   changing operators does not transfer its ownership or recover those messages.
   Live encrypted requester delivery remains a separate acceptance check.
2. **Capacity is not production-qualified.** Each admitted Request adds an Inbox
   membership revision and read validation includes history. Burst and long-term
   cost, quotas, retention and sender abuse policy require measured qualification.
   A single coalesced worker and bounded pages prevent overlapping poll fan-out;
   they are not a general admission-rate or storage quota.
3. **Policy files and SQLite are separate commits.** The kernel lease serializes
   cooperating configuration writers and cooperative checks fence delayed local
   writes after helper loss. It cannot retract an already-dispatched external
   operation or forcibly cancel arbitrary noncooperative asynchronous work.
   Interrupted/mismatched activation fails closed and requires explicit pause,
   review and reconciliation.
4. **Plaintext at rest is intentional.** Successfully decrypted request text is
   stored in private Hub/Service files. Matrix transport encryption is not
   encryption of those application databases. The preexisting Hermes page-context
   behavior is unchanged; request intake itself does not automatically send
   messages to Hermes or another model.
5. **Stored definition evolution needs an explicit compatibility path.** Exact
   historical definitions are retained and fail closed against trusted pins.
   A future change to an activated consuming manifest cannot assume that retaining
   old bytes alone makes a new reader accept those definitions.
6. **Live acceptance remains separate.** No live room provisioning, encrypted
   requester admission or legacy migration was applied overnight. The current
   user root had no legacy intake, so no migration was necessary there. Fresh
   managed Service installation on unsupported platforms remains unqualified.

## Validation record

Final verification:

- 316/316 Node checks passed across object repository, application database,
  catalog and Requests suites. The first broad run exposed an old backup fixture
  that created v2 inboxes before legacy cutover; the corrected fixture uses
  unrelated Host revisions, preserving full-history backup coverage. The clean
  rerun passed without weakening the coexistence invariant.
- Matrix setup/conversation/device suites: 79 passed, 0 failed, 3 opt-in native
  verification/store-compatibility cases skipped. These skips are not claimed as
  qualification of live device verification or imported historical stores.
- Hub presentation, discovery and continuity suites: 55 passed, 0 failed,
  1 optional macOS Runtime wheel-closure check skipped.
- 21/21 Python Service/software/storage checks passed. Combined across these
  four final suites: 471 passed, 0 failed, 4 explicitly skipped.
- UI library build/typecheck passed, finalized presentation committed as
  6817432c3ffa6859099270488463c3663bb81dbc before vendoring. Hub source
  provenance check, TypeScript check and diff whitespace check passed.
- Production webpack build passed. All 19 raw dependencies bound by the internal
  review digest were present in standalone output and byte-identical to the
  reviewed source; none changed after route compilation.
- A fresh isolated application root served the built standalone v2 endpoint with
  HTTP 200, an empty inbox catalog and framing protection. Its temporary server
  and data were removed after the check.
- Live database and inbox GETs returned HTTP 200 with CSP frame-ancestors none,
  X-Frame-Options DENY and nosniff. Current Matrix device-state read also returned
  HTTP 200 using the current scoped CSRF token.
- Browser smoke verified the default create-room choice, optional discovery of
  the existing encrypted hello world room, draft restoration after reload,
  unified-inbox navigation and the existing Hermes input. No console error was
  observed in the fresh tab. No room review/apply or receiver activation ran.
- Post-restart saved configuration and resource-registry hashes, repository ID,
  base definition-set ID, all four instance IDs and Matrix device CPCGUANGQK
  exactly matched the captured baseline. There is no legacy intake in this user
  root, so no live migration was required or applied.
- Hub is running on loopback port 4318 through the canonical launcher. The
  existing Matrix server (8008) and Devgraph (8080) were running at final check;
  this work issued no stop, restart or data mutation to either service.

Durable test logs and hash-only preservation evidence are retained in the private
hub-intake-review-20261130 task directory. Live requester delivery, real legacy
cutover, queue quotas and production capacity remain unqualified as listed above.
