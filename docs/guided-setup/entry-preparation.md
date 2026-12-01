# Prepared welcome entry

The current welcome uses the additive v3 navigation contract in [navigation-continuity.md](navigation-continuity.md). This document retains the v1/v2 contract and its historical qualification; their inspection-bound tickets remain supported.

The welcome page prepares entry before enabling **Continue**. It preserves the existing installation, profile/provider settings, connections, Matrix sessions, rooms and key stores. There is no storage or ontology migration.

## Flow and ownership

1. **Checking installation…** performs authoritative repository validation and pinned native source/runtime inspection. Concurrent preparations for the same target share one in-flight operation.
2. **Preparing Requests…** requests Next's public route prefetch and awaits the destination module, its HTML response and a Requests snapshot. Next's public `router.prefetch` returns void; this is not a promise that its internal route cache is populated. Browser navigation latency must be measured separately.
3. A final short entry check confirms the evidence. Only then does **Continue** become available.
4. Continue sends `consume-entry`. It does no repository revalidation, native content hashing, publication, registration or writer-queue work. It checks the prepared evidence, then opens `/hub/requests`.
5. Expiry or changed bindings remove readiness. A failed click fence returns to preparation; it does not conceal a new expensive inspection behind an enabled Continue button. Errors offer **Retry preparation**. Focus rechecks use the short fence when evidence remains current.

A first-time/unregistered installation instead offers **Register verified installation**. Registration is an explicit existing `finish-welcome` action and may publish installation/evidence/welcome records. Read-only preparation never registers a source/installation, creates a profile, installs software, starts a service or grants permission. After registration, preparation runs again before Continue becomes available.

## Additive internal HTTP contract

Existing `zenith.hub-setup-action.v1` operations and their v1 preparation response remain supported. The following closed operation shapes are additive, behind the same local-operator, origin and CSRF admission:

- `{schema, operation: "prepare-entry", entryVersion: 2, instanceId?}` returns `zenith.hub-entry-preparation.v2`, `ready`, and either `registrationRequired`, or an opaque process-local `entryTicket`, `validUntil` and a cosmetic `targetBinding` SHA256. A server-issued inspection handle may accompany a registration prompt.
- `{schema, operation: "entry-status", entryTicket}` checks readiness.
- `{schema, operation: "consume-entry", entryTicket}` checks readiness and marks entry in process memory. The two checks return `zenith.hub-entry-check.v2` with `ready`, `entered`, `validUntil` and numeric timings.

Tickets are not persistent credentials or write admissions. They are bounded to eight retained tickets per inventory, expire within the original 30-second inspection window, and do not survive a process restart. Repeating consume during that window is harmless and writes no storage. Browser target bindings detect stale display state; the server independently validates all authoritative bindings.

## Evidence and integrity

Preparation validates the entire committed repository and captures the exact selected Software, Host and Installation object versions. Inspection lookups share a validated initial snapshot and a validated final snapshot rather than revalidating the entire repository for every field. Repository cache misses fully validate; subsequent reads fence the validated snapshot as described in validated-read-cache.md. Entry leases remain separate from the general read cache and keep their original inspection expiry.

The private entry lease binds the completely validated captured SQLite state through unchanged database versions/file identities, generation, and every byte-verified representation's filesystem identity. Each check verifies representation metadata, fencing generation, SQLite `data_version`, `total_changes` and `schema_version` across asynchronous filesystem work. Database and WAL file identities/timestamps are captured before validation and rechecked afterwards and at entry, catching raw file edits that bypass SQLite counters; the database inode is also bound to the one opened by the repository. No database state is reconstructed on click. It then verifies the inspected installation and receipt/configuration metadata and repeats the repository fence.

File witnesses include device, inode, owner, group, mode, link count, size and nanosecond modification/change times. Real paths and parent directory identities/permissions are pinned. A same-size edit with restored mtime still changes ctime. Atomic replacements, permission changes, symlink retargeting and newly appearing optional configuration files invalidate readiness. The receipt is parsed from the same secured read that supplies its witness. Provider configuration binds the saved setup plus the configuration file's metadata; no configuration secrets are read to prepare entry.

This optimization assumes a trusted local filesystem/kernel supplying file identities and nanosecond metadata. It is not protection against a compromised kernel or arbitrary execution as the server. The filesystem and SQLite cannot form a global atomic transaction: the fences reject changes observed across checking, and a subsequent action retains its own authorization and revision checks. A ready entry is not authorization to execute work.

## Client continuity and timing

Requests may reuse a one-use, 30-second, in-memory warm snapshot, then refresh normally. No new local/session storage holds messages, credentials or entry tickets. Existing draft/view restoration is unchanged. All write actions still use the existing server admission and revision checks.

Operation-local tracing uses constant stage names and numeric timings/counts only, with a 256-span cap. It records application/repository queue wait, repository validation, source/runtime scans, representation/SQLite persistence and short entry fences. Timings are returned only to the admitted caller, without automatic logging of paths, IDs, tickets, message content or credentials. Nested spans overlap and must not be summed as disjoint work.

Browser-memory timings separate click-to-consume acknowledgement from acknowledgement-to-Requests mount and total click-to-mount; only numeric values are attached to the destination main element for QA.

## Qualification

The isolated prior returning-entry baseline took 8,633 ms: 11 full repository validations consumed 7,860 ms; the three source/runtime hash scans together consumed about 706 ms. Queue wait was negligible and no persistence occurred. This was not a measurement of the earlier browser's shared queue.

Focused fixtures cover first registration, no background writes, forged/expired evidence, changed source/receipt/configuration/object bindings, representation tampering, destination warming, stale/unmounted responses, focus checks and recoverable failure. Timings and browser results for the candidate are recorded after validation; the old flow remains available to older clients.

Candidate isolated measurement: read-only preparation took 6,307 ms (six validations, one source/runtime content scan); consume took 34 ms (two metadata/database fences and one native metadata check). Repository generation was unchanged. Background writes invalidate the lease conservatively; the measurements do not claim parallel writers can be ignored.

Live browser qualification on the preserved development server: click-to-Requests mount measured **731 ms** (341 ms consume acknowledgement, 390 ms navigation), then **780 ms** (753 ms consume, 27 ms navigation). Automatic expiry visibly replaced Continue with disabled Checking installation; renewed preparation restored entry. Both existing synthetic Requests remained visible. Browser measurements include shared-process load and should not be confused with the isolated 34 ms backend fence. No new message, room, receiver permission or key-sharing operation was submitted. Devgraph remained on its original process.

Validation: the broader fixture run passed 210 tests, with one optional native wheel check skipped; focused v2 tests additionally exercised the revised database counters and raw-file fences. All 32 design checks, TypeScript and imported-source integrity checks passed. Production build passed with the pre-existing tracing warnings. The build demonstrates packaging/compilation; live timing was measured on the local development server, not a production deployment.
