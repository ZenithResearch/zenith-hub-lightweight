# Validated repository read cache

Implements steps 1–2 of [the read-caching plan](read-caching-plan.md). No database/ontology migration or change to inspection expiry, review/admission, setup choices, connections, credentials, Matrix sessions or key stores is required. HTTP cache headers and client persistence are unchanged.

## Ownership and integrity

Cache entries and read scopes are operational implementation structures, not new ontology types or stored objects. Each `HubRepository` owner has one private, process-memory cache of a completely validated committed snapshot. Its identity includes the repository, definition set and cache/validator format version; the validator/registry are fixed for that owner's lifetime. A changed implementation/definition set is activated by reopening the owner.

A miss captures SQLite state, validates authoritative JSON-LD and bindings against trusted pins, checks cross-object relationships, projections, current selection, provenance, inspection associations and Request history, then verifies filesystem/database fences before publishing. Base definition files and their manifest are witnessed even when the repository contains no typed objects. No staged/proposed state seeds this cache.

A hit checks database generation, SQLite `data_version`, `total_changes`, `schema_version`, database/WAL identities and timestamps, and every verified representation's file/directory identity. File changes, missing/unsafe paths and permission/symlink changes invalidate or reject the read. Generation alone is insufficient. Filesystem notifications are not required.

Concurrent readers share the same validation or warm check, then receive independent decoded values. Commit/rebuild/rollback/close advances the cache epoch. Late completion from an earlier epoch cannot replace the newer snapshot; sustained concurrent changes produce a recoverable `repository_read_busy` response after bounded retries. A committed write invalidates before acknowledgement, including lost-acknowledgement failures. Writers retain full proposed-state validation and also check storage/version fences before publication and under the SQLite transaction lock.

Unexplained raw database edits/replacement or a database/WAL physical rewrite without a corresponding SQLite version change returns `repository_storage_changed`. That owner refuses reads/writes until reopened; it does not certify storage using potentially stale SQLite pages. This conservative rule also applies to an out-of-owner checkpoint which physically changes those files without a detectable logical commit. Reopen the Hub to establish a fresh owner after such maintenance; do not work around it by deleting or recreating storage. Legitimate detected external commits cause fresh validation.

## Read contracts and memory

- `applicationState()` retains its complete historical return contract.
- `applicationState({scope: 'application'})` is an explicit internal opt-in. It returns the same fully validated snapshot, object/version validation entries and current operational state, with a `scope: 'application'` marker and without `state.commits`. Consumers needing commit history must keep the complete read.
- Setup/resources/status, catalog/inventory and audited display-only callers use the compact application scope. Request history/recovery/receipt validators keep complete history. All their global checks still run before either projection is cached.
- Snapshot, document and object-view methods copy only their required verified projection. Object documents are taken from the exact bytes already verified during validation. Historical object views retain their original commit selection/time and pinned references.

The cache retains serialized private buffers, packed with fast built-in deflate for larger variants. It holds no mutable public object/Map. The default bound is **32 MiB of retained encoded buffers and metadata**, with a separate **256 MiB aggregate decoded-size bound** across variants. Oversized snapshots bypass retention, without truncating history or skipping validation. Transient validation and caller-owned decoded values are separate from the retained-cache budget; these numbers are not a whole-process heap cap.

The trusted constructor options `readCache`, `readCacheMaxBytes` and `readCacheMaxDecodedBytes` support tests/qualification. Set `ZENITH_HUB_READ_CACHE=0` before launching/restarting Hub to select fully validated uncached reads. This requires no migration or database restore. The existing writer/recovery and integrity checks remain active. `readCacheStatus()` supplies numeric internal diagnostics only; no new public status endpoint is added.

## Profiling

The existing operation-local tracing now includes bounded numeric aggregate totals in addition to its detailed spans. Detailed spans stop at 256; aggregate labels stop at 128, while counts for existing labels continue. Labels are implementation constants; paths, IDs, credentials, payloads and file contents are not recorded. Nested durations overlap.

Stages distinguish SQLite capture, historical reconstruction, commit-history verification, file hashing, RDF interpretation/memo hits, graph/Request validation, metadata checks, cache hit/miss/coalescing/invalidation/bypass, encoding/packing and return-value cloning. RDF interpretation already had a registry-owned memo; this slice instruments that existing behavior rather than replacing it.

Reproduce with fixture-only temporary storage:

```sh
node scripts/profile-repository-reads.mjs --without-cache --samples 20 --concurrency 20 --history 12
node scripts/profile-repository-reads.mjs --samples 30 --concurrency 20 --history 12
```

For an explicitly selected, already activated Hub:

```sh
node scripts/profile-repository-reads.mjs --setup-dir '<existing Hub setup directory>' --samples 30 --concurrency 20
```

Existing-root mode does not initialize/migrate/synchronize catalog, install/start software, call native services or mutate application records. Opening SQLite can perform normal connection/WAL housekeeping. Numeric reports indicate whether generation changed during the observation; they never print the contents of the read. Default mode uses only a disposable synthetic fixture.

## Recorded qualification

See [read-cache-profile.json](read-cache-profile.json) for numerical results from the preserved local database. Baseline used three sequential samples and three concurrent reads to limit load; its maximum is not a robust p95 estimate. The packed candidate used 30 sequential samples and 20 concurrent reads.

- Baseline median: **638.7 ms**; maximum of three: **653.2 ms**.
- Cached sequential median: **5.2 ms**; p95: **8.3 ms**.
- Cached burst p95: **87.2 ms** for 20 simultaneous reads, with one shared cache check.
- Setup/catalog, resources and status projections: **12.8 / 6.2 / 6.4 ms**.
- Retained encoded cache plus metadata: **14,186,491 bytes**, below 32 MiB; decoded aggregate: **124,164,569 bytes**, below 256 MiB.
- No repository generation change occurred during either live-data profile. Warm reads performed metadata checks and cloning, with no file hashing, SQLite/history reconstruction, graph revalidation or native scan.

These are local backend read measurements, not browser navigation percentiles, production load qualification or proof of Runtime/Frank readiness. Cold validation, real writes and generation changes still require full global validation. The 30-second inspection-proof and welcome renewal behavior remain for step 3; UI/polling redesign and selective validation across generations are outside this slice.

Focused regressions cover coalescing, independent return values, scoped/full history agreement, stale completion, close/reopen, memory bypass, commit/rollback/lost acknowledgements, same-generation external SQL, raw database edits/replacement, source/definition tampering, permissions/symlinks/missing files and existing provenance/inspection/recovery behavior. Qualification completed on 2026-12-01:

- Core application/catalog/inspection/cache checks: 160 passed. Subsequent cache/foundation checks after write-fence changes: 70 passed; final close/write-fence checks: 4 passed. These suites overlap and are not a unique-test total.
- Final combined cache/timing regression run: 22 passed, no skips.
- Requests and application launch/session consumers: 192 passed, no skips. Two timing-sensitive intake fixtures now wait for the enable-time baseline poll before injecting later events; production polling behavior is unchanged.
- Typecheck, imported-source verification, 32 design-ledger checks and production build passed. The build retained the existing dynamic-filesystem tracing warnings.
- After one warm-up, ten live HTTP samples measured `/api/database` p50/p95 **13.3/21.5 ms**, and `/api/setup?view=welcome` **20.2/35.5 ms**. These are local HTTP timings, not click-to-render measurements.
- The activated SQLite database was backed up before restarting only the Hub. Post-restart comparisons confirmed identical repository/definition identities, saved setup/resources, instance identities and inbox documents. The browser showed both saved Requests and retained Configuration entries after navigating between pages.
- Existing Matrix device/session and key stores were untouched; no messages, rooms, receiver permissions or work records were created or changed by qualification. Devgraph remained running with the same process. Website production forwarding remained disabled.

Steps 3–5 remain separate work. In particular this cache does not remove the welcome inspection-proof renewal or change browser refresh/polling behavior.
