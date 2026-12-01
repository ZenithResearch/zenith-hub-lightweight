# Navigation verification and page continuity

Steps 3–4 of [the read-caching plan](read-caching-plan.md). These are application implementation caches, not ontology objects. No database/ontology migration, receiver reconfiguration, credential change or native key-store conversion is required. The finalized Zenith UI components are unchanged; their Hub controllers and hooks own the new read/persistence behavior.

## Installation verification

The application inventory owns an eight-entry process-memory cache with a 4 MiB serialized-evidence budget (caller/ticket copies and object overhead are separate) for the exact Hermes copy, host and pinned verifier/release. A cold read verifies the existing source inventory, Python and environment. Warm reads check the verified files, nested directories, symlinks, ownership/permissions and receipt/configuration bindings. Missing or changed evidence triggers fresh verification or an explicit unknown/error; cached availability never becomes absence or a reason to install a duplicate. Content verification time is retained separately from metadata checks.

A deep recheck becomes eligible after 15 minutes and runs as bounded background work on a subsequent read. It does not gate unchanged navigation. Explicit Retry/Recheck requests can force content verification. Restart/owner disposal drops the cache and requires a new cold check. A changed copy, release, verifier or target binding cannot inherit an earlier navigation ticket.

Configuration's Process discovery has its own bounded instance of the same cache. Absent installation roots and their missing parent directories are witnessed explicitly, so fresh homes do not become inspection failures; creating any witnessed path invalidates the cached result. Metadata is captured before the native inspector runs and fenced again afterward, including package-directory membership, interpreter links and inspector files. The cache is display-only. Install/reuse guards, private example actions and Runtime/Frank execution retain their existing full native inspection and admission checks.

## Additive entry v3

`POST /api/setup` retains `zenith.hub-setup-action.v1` with same-origin/CSRF checks:

```json
{"schema":"zenith.hub-setup-action.v1","operation":"prepare-entry","entryVersion":3,"instanceId":"selected-hermes"}
```

Optional `freshInspection: true` explicitly bypasses content reuse. Older entry v1/v2 requests keep their existing behavior. No stored shape changes.

A registered, previously admitted installation returns `zenith.hub-entry-preparation.v3` with `ready`, an opaque `entryTicket`, `validUntil`, `contentVerifiedAt` and `targetBinding`. Preparation is read-only. Unregistered copies return `registrationRequired`; registration still requires the existing server-issued inspection handle and fresh publication checks.

`entry-status` and `consume-entry` accept the opaque ticket and return `zenith.hub-entry-check.v3`. The ticket is owner-local, bounded to eight records, renewable for 30 seconds and capped at 15 minutes total. Each check reads a compact navigation projection from the same fully validated repository snapshot (current setup/typed rows, selected versions and exact-version membership, without cloning the history ledger), and validates exact selected software/host/installation versions, pinned original source revision, saved target/configuration, receipt and native filesystem witnesses. Unrelated observation/Request generations are allowed only after current global repository validation. Both database and file checks are repeated around asynchronous work.

This ticket cannot be used as an inspection handle, persisted presence claim, review/admission, message-send binding or execution permission. Consuming it performs no registration or object/setup write. Inspection proofs still expire after 30 seconds. A hidden welcome page pauses its checks; focus renews or cheaply prepares another ticket before Continue becomes available.

## Display and polling

The shared status reader coalesces GETs for Hub, setup/welcome, Matrix directory and Requests. Each endpoint retains at most one independent-copy display snapshot in browser process memory, eligible for display for up to five minutes, with a 16 MiB serialized-size retention bound per endpoint (five endpoints maximum). There is no persistent plaintext Request or message/timeline cache. HTTP remains `no-store`.

Configuration changes immediately invalidate relevant displays/actions and supersede in-flight reads; their old results are rejected rather than delivered to a caller. Changed controller sessions clear other retained endpoint values. Aborting one consumer does not cancel another consumer's shared read. Failed refreshes retain prior UI with stale/error state. Requests and Configuration require a current successful read before offering consequential actions, in addition to all existing server checks. Cached reviews cannot authorize an apply.

Welcome, legacy setup, Requests, Configuration, Work, the Hermes HUD and Matrix directory/timeline/device views pause routine network polling while hidden. Visibility/focus triggers one coalesced refresh; overlapping reads and closely spaced focus/visibility events do not create a burst. Matrix device/timeline actions keep their own fresh binding, expiry and approval rules.

Existing Requests filter/selection/form restoration is retained and scoped to the controller session. Existing Matrix window/space/room/independent recipient restoration is retained. Choosing a recipient still does not open or switch the displayed room.

## Drafts on refresh

Unsent Matrix lobby/room drafts are encrypted with AES-GCM in tab-local `sessionStorage`. The separate `zenith-hub-draft-keys` browser IndexedDB database holds one non-exportable AES key; it is unrelated to Matrix, Wallet or native key stores. Draft payloads are scoped to the controller session and exact account/device/room keys, authenticated with their timestamp, bounded to 128 KiB plaintext per scope and expire after a day. No plaintext draft, timeline, access token or Matrix key is written by this cache. It does not protect against malicious code already running in the same browser origin.

Queued writes preserve edit order; restored text is merged under newer edits. Switching controller/account/device cannot restore text to another target. An empty/sent draft clears its encrypted cache. The existing unload warning remains active until the latest edit is durably encrypted, and whenever IndexedDB/session storage is unavailable. Persisted drafts can refresh without a redundant discard warning. If an existing encrypted draft cannot be decrypted because its browser key is unavailable, the ciphertext remains intact and the page stays in memory-only mode; an empty failed restoration cannot overwrite it. Draft restoration never sends a message.

## Qualification

Focused fixtures cover two-minute renewal without another content scan, unrelated generation reuse, explicit rechecks, unregistered copies, forged/expired tickets, exact version/configuration/native-path changes, Process source/addition checks, bounded cache/disposal, shared cancellation and superseded results, hidden/focus polling, and encrypted draft reload/tamper/expiry/order behavior. Recorded qualification on 2026-12-01 (see [navigation-profile.json](navigation-profile.json)):

- Broader setup/Hub/native/UI checks: **240 passed**, no failures, one existing offline macOS Runtime wheel-closure qualification skipped. After the minimal navigation projection, **55 focused cache/inspection/entry checks passed**; final shared-reader/draft/Requests UI checks: **21 passed**, followed by **16 passing** draft-failure/UI checks after tightening the unavailable-key path. These suites overlap and are not a unique-test total.
- TypeScript, imported Zenith UI source hashes, all **32 design-ledger checks** and the final production build passed. The build reports 25 dynamic-filesystem tracing warnings (23 existed before this slice; two are from the new runtime Process metadata reader). This qualification is not a standalone-package privacy audit.
- A live two-minute read-only run completed 34 renewal checks with **zero repeated source/runtime scans** and an unchanged content-verification timestamp. Repository generations changed during normal background observations; these were not suppressed to improve the measurement.
- Thirty live welcome → Continue → Requests transitions all completed. Median **468.5 ms**, p95 **1,873 ms**, maximum **2,550 ms**. The proposed **500 ms p95 target was not met**. Current metadata fences and full validation after background commits remain material costs; cross-generation optimization remains step 5. The client now allows up to eight seconds for a read fence, without extending inspection authority, and shows Opening Requests while it waits.
- Browser checks confirmed both saved Requests, retained inbox filter across navigation, and the pinned Matrix lobby/independent recipient/unsent encrypted draft across a full refresh. The prior discard warning remains for edits not yet encrypted or unavailable storage. Synthetic drafts were cleared without sending a message; the original closed chat presentation was restored.
- A consistent private SQLite backup preceded activation. Post-activation comparison confirmed identical configuration, Matrix account/credential bindings, external resources, instance identities and intake documents. Only setup revision and live Matrix room/invitation/direct observation timestamps changed during the normal refresh. No session/device identity, room, receiver permission, Work record or native key-store migration was created or reset. The original Devgraph process remained running. Production website forwarding stayed disabled.

The full-refresh encrypted-draft check was performed in Codex's in-app browser. Other browsers retain fixture-only qualification. No live message, verification approval or room-key transfer was submitted.

Rollback uses entry v1/v2 and discards process-memory caches; it requires no reverse migration or restoring an older application database over newer user data. The new encrypted draft cache is optional presentation storage and never an authority source.
