# Hub read caching: audit and implementation plan

Status: steps 1–2 implemented and locally qualified on 2026-12-01; steps 3–4 implemented and locally qualified on 2026-12-01; step 5 remains proposed. The 500 ms browser p95 target remains unmet; measured median/p95 are 468.5/1,873 ms. See navigation-continuity.md. The original source audit was at Hub commit `3f6b8a0` on `codex/request-intake`, 2026-12-01. See validated-read-cache.md for implementation boundaries and measured results. No ontology/database migration is required.

## Audit conclusion

The earlier recommendation to cache unchanged verified state is sound. Two parts need tightening:

1. An object revision cannot be treated as a complete cached validation result independently of its relationships. Current selection, exact-version links, atomic RDF-unit membership, projection agreement, definition pins, software identity uniqueness, provenance and inspection associations are validated together. Start with a completely validated repository snapshot; memoize pure parsing separately. Defer partial cross-object revalidation until dependencies and equivalence tests justify it.
2. Navigation cache freshness must be independent of inspection/write authority. Extending the existing 30-second inspection proof would change a registration contract. Instead, reuse verified installation content for navigation while continuing to check its file/configuration bindings. Registration and other actions retain their own authoritative checks.

Do not solve this by increasing every TTL, trusting database generation alone, or adding another browser cache above uncached server reads.

## Current findings

| Finding | Evidence | Consequence |
| --- | --- | --- |
| Ordinary repository reads reconstruct and validate the full state | `src/lib/objects/repository.mjs`: `#read`, `applicationState`, `readSnapshot`, `get`, `getVersion`, application-document reads | Setup, catalog, status and page refreshes can repeat the same work despite unchanged storage. |
| RDF interpretation already has a registry-owned memo | `src/lib/objects/rdf-unit.mjs`: `inspectUnit` WeakMap | Profile existing memo hits; avoid duplicating this cache when tackling future interpretation work. |
| Validation includes old revisions and cross-object constraints | `src/lib/objects/versions.mjs`: RDF-unit/object loops, reference resolution, provenance/inspection validation, current-selection and uniqueness checks | A cache keyed only by object ID/revision is insufficient for the whole validation result. |
| History reconstruction repeats searches | `src/lib/objects/repository-state.mjs`: `captureState` flattens commit objects for each stored object and performs per-object/member queries | Work grows with retained history. This is a source-level scaling concern; its current share of latency needs separate measurement. |
| The entry lease already supplies useful integrity fences | `src/lib/objects/repository.mjs`: `prepareEntryLease`, `checkEntryLease`; `src/lib/objects/file-witness.mjs` | Reuse these mechanisms for a private read cache, with explicit race, lifecycle and mutation-isolation tests. Do not expose internal snapshots as mutable public values. |
| Welcome entry repeatedly prepares after expiry | `src/lib/setup/entry-preparation.mjs`: `heartbeat` calls `start` at expiry; `src/lib/application/inventory.mjs`: preparation invokes inspection | Leaving welcome open can trigger another content scan roughly every original proof window. |
| Upper-layer caches already exist | `src/lib/hub/controller.mjs`: five-second overview cache; `src/lib/hub/status-reader.mjs`: shared in-flight/display cache; `src/lib/setup/controller.mjs`: coalesced snapshot reads | Extend and align existing owners. Another general client cache would leave the underlying work intact. |
| UI continuity already has separate mechanisms | `src/lib/hub/matrix-chat-cache.mjs`; `src/lib/setup/requests-warm.mjs`; Requests session view/draft restoration | Preserve account/device scoping, room/recipient selection and drafts; avoid adding persistent plaintext message/request caches. |

Recorded prior measurements, not rerun during this audit: returning-entry baseline 8,633 ms; optimized read-only preparation 6,307 ms, including six full validations; isolated consume 34 ms; browser click-to-Requests mount 731 and 780 ms. These measurements cover entry, not every endpoint or a percentile distribution.

## Cache ownership and invariants

### Repository-owned validated snapshot

- One bounded, private cache per activated repository owner. Include repository identity, process/owner lifetime, schema/definition/mapping pins and validator implementation version in its identity.
- Cache the result only after complete validation and final database/file fences succeed. Concurrent identical misses share one validation. Failed or superseded work must never publish a result.
- Bind the entry to captured SQLite generation, `data_version`, `total_changes`, `schema_version`, database identity/WAL metadata, and the actual verified representation witnesses. A generation match by itself is insufficient.
- A warm read performs cheap version/file checks, not content hashing, RDF interpretation or whole-history reconstruction. File watchers may invalidate early; correctness must not rely on receiving watcher events.
- A known changed, missing, inaccessible or unsafe representation invalidates the verified read. Do not serve that value as currently verified. A UI may retain its previously rendered display with an explicit stale/unavailable state.
- If a snapshot exceeds the cache memory budget, bypass caching without truncating history or reducing validation. Keep cached Maps, RDF structures and projections private. Return independent public values; an application compiler, controller or caller must not mutate the cached source.
- Initially retain complete global validation for each new database generation. This is deliberately simpler than tracking every relationship dependency.

### Installation content verification

- The native inventory owns a bounded verification cache for the exact software copy. Bind it to the host, installation version, pinned release/source/runtime, verifier digest, receipt/configuration bindings and captured native file identities.
- Cache only the scope the current native verifier actually checked; this does not establish dependency-closure, inference or execution qualification. Unchanged file witnesses permit reuse of the previous successful content verification. Track `contentVerifiedAt` separately from the latest binding/metadata check; do not report an old full scan as newly performed.
- Upgrade, move/replacement, changed paths/permissions/symlinks, changed receipt/configuration, verifier/release changes or a lost filesystem identity invalidate the relevant entry. Unrelated Request/status commits must not force a Hermes source rehash.
- On uncertainty report unknown/unverified; never infer absence or install a replacement automatically.
- Keep a low-priority deep-recheck policy outside navigation, plus an explicit Recheck action. Budget it using measurements; do not repeatedly block the page on its timer.
- First iteration is process memory only. A restart validates once before populating the caches. Do not persist a new trust certificate across restarts in this slice.

### Display and authority

- Saved configuration and cached directory/list data can render immediately. Last observed service health remains timestamped and can refresh independently.
- Never infer current permissions, key availability, receiver activation, inference readiness or worker readiness from a cached installation/configuration entry.
- Registration, review/apply, receiver changes, message sending, verification/key sharing and work execution retain their action-specific origin/CSRF, subject, revision, expiry, revocation and admission checks.
- Scope browser caches to the exact controller session/repository/account/device as applicable. Clear or invalidate them on logout, device/account switch, root change and server-session change. Share cancellation correctly: leaving one page must not abort another consumer's read.

## Ordered delivery

### 1. Characterize reads and lock down cache semantics

Inspect the call fan-out for welcome, Requests, Configuration, floating Matrix, catalog and the scheduled overview. Extend the existing privacy-safe timing spans to distinguish SQLite capture, historical-index construction, file hashing, RDF/unit interpretation, global validation, native content scans and native metadata checks. Record cold/warm behavior with representative retained history, concurrent consumers and background services. Measure how often background tasks advance the repository generation. `writeSetup` increments its revision on each call, so identify its callers before assuming cache invalidation is rare; do not suppress cursor, receipt, audit or recovery writes to improve hit rates.

Write cache-key/invalidation fixtures before replacing `#read`. Specify maximum entry count/bytes and disposal behavior. Do not put identifiers, paths, credentials or content in timing logs.

Acceptance: a reproducible fixture benchmark attributes the work; simultaneous reads and a writer can be driven deterministically; correctness expectations do not depend on filesystem-watcher delivery.

### 2. Cache completely validated repository reads

Implement in `repository.mjs` under the existing application owner. Generalize the entry-only fences into a private reusable read mechanism; do not make the short-lived entry ticket the repository cache API. Preserve method return contracts.

Invalidate/supersede on successful commit, external SQLite/file changes, definition/verifier changes, close/reopen and recovery. Handle a commit that succeeds but throws before acknowledgement. Never seed the committed cache from staged files or an uncommitted proposed state. Retain existing writer generation checks and full proposed-state validation.

Acceptance:

- After one cold validation, 20 unchanged sequential reads and 20 concurrent reads perform no repeated content hashes, RDF interpretation or full validation.
- A concurrent cache miss shares one validation; a newer commit cannot be overwritten by its older completion.
- Rollback or failed publication never promotes staged data; committed-but-lost acknowledgements cannot leave the old generation cached.
- External SQL changes without a generation bump, raw database edits, file replacements, same-size tampering with restored mtime, permission/symlink changes and missing files invalidate or reject.
- Modifying any returned object/Map cannot poison subsequent reads. Separate roots, repositories and definition sets never share results.

This is the first independently reviewable implementation milestone. It requires no ontology or database migration.

### 3. Separate routine navigation from inspection-proof expiry

Reuse the native content verification cache, current metadata bindings and validated repository reads. Keep the 30-second server-issued inspection proof contract for registration/publication unchanged.

Use an additive, opt-in entry preparation revision for the new navigation behavior; retain v1/v2 consumers. Its opaque navigation ticket remains process-local and read-only, bound to exact current target/configuration state. It must never be accepted in place of an inspection handle or write admission. Renewing its validity from unchanged evidence is cheap and must not trigger another source/runtime content scan. Document the wire shape and update producer, consumer and fixtures together before activation.

Acceptance:

- Revisiting welcome and leaving it open for at least two minutes causes no repeated full source/runtime hashing when the inspected copy is unchanged.
- Unrelated Request/health updates do not invalidate the native content cache; relevant configuration/copy changes do.
- First registration remains explicit; forged/expired inspection handles cannot publish; cached navigation cannot grant permissions or manufacture fresh inspection proof.
- Cold/missing evidence has a clear loading state. A failed refresh retains saved setup and provides retry, without reinstallation or duplicate instances.

### 4. Align page continuity and polling

Reuse the existing status reader and Matrix view cache. Separate saved configuration reads from liveness and capability observations. Show retained UI immediately, with refreshing/stale/error distinctions and observed times. Refresh visible, relevant data; coalesce shared requests and pause redundant hidden-page polling. Apply configuration invalidation immediately to the affected display/actions.

Acceptance: navigating Requests/configuration/welcome and refreshing retains inbox filters, selected request, Matrix window/room/recipient and unsent drafts. Failed or delayed refresh does not remove the UI or replace new state with an older response. Stale display never enables a consequential action on its own. No new persistent plaintext message/request store is added.

### 5. Optimize reuse across generations where profiling warrants it

Build the historical commit/version index once per capture rather than flattening it for each object. Memoize pure RDF-unit interpretation by verified content digest plus trusted definition/codec/validator identity; reuse interpretation for the same unit referenced by multiple objects. Bound memory and verify file witnesses before trusting cached content.

Continue global projection/reference/provenance/selection checks per changed snapshot. Defer selective relationship revalidation and any new dependency graph until a measured need and full equivalence tests justify them.

Acceptance: changing one object cannot reuse a result under different definitions, mapping, unit membership or referenced revisions; historical provenance and RDF/SQL projection failures remain rejected. Synthetic history-growth measurements demonstrate the benefit before expanding scope.

## Qualification and rollout

Proposed targets, to be measured on the same fixture and local environment:

- Warm saved-configuration/repository reads: p95 at or below 150 ms.
- Warm Continue/page transitions: p95 at or below 500 ms across at least 30 samples, including normal background polling.
- No full content scan or RDF revalidation on unchanged warm navigation; report cold preparation separately.
- Report cache hit/miss/invalidation counts, validation/hash counts, peak cache bytes and retained-entry bounds. Performance targets must not be met by omitting integrity/action checks.

Run focused cache/concurrency/tamper tests, existing foundation/provenance/inspection/recovery tests, setup/controller and UI continuity regressions, type checks, imported UI source checks, design-ledger checks and production build. A read-only fixture benchmark is distinct from live acceptance. Existing green tests do not establish correctness of a new cache.

First qualify stages 1-2 with cache-disabled behavior retained for comparison and rollback. Then qualify stages 3-4. Stage 5 follows only if measurements warrant it. Update the implementation documentation, exact follow-up input ledger and changelog when implementation lands; preserve historical ledgers. If finalized shared UI components change, commit them in zenith-ui-deployment before importing/committing dependent Hub work.

Before local activation, back up the application database and record the exact setup/instance/request/Matrix device bindings. Preserve wallet, credentials, sessions, key stores, rooms, receiver cursor/policy and user data. Keep website production forwarding disabled. Do not stop, restart, modify or replace Devgraph.

Rollback discards process-memory caches and selects the existing fully validated read/entry paths. It requires no reverse migration and does not restore an older application database over newer user work. Preserve and reconcile any already committed action through its original idempotency/recovery contract.
