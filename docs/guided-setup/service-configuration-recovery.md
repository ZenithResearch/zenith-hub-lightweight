# Recover existing service configuration

The Hub keeps installed software, configured connections, liveness and execution readiness separate. Inspect before installing another copy.

## Read models and ownership

`GET /api/hub` retains `zenith.hub-overview.v1` and adds optional `installedSoftware` and `softwareInspection` display fields. Older consumers and saved snapshots remain readable. The software list is produced by the sealed Process installation inspector. It contains display identities, component versions and Settings links; it creates no ontology object, configured instance, credential or graph. Inspection failures are explicit and never establish absence. Installation/apply still independently checks for existing copies.

Settings displays inspected software separately from configured instances and suppresses its redundant Add card. Work uses the same evidence without presenting Frank as an HTTP daemon or treating package installation as worker registration. Frank's production actor and authority configuration remains owned by Frank.

## Correct a saved service address

Select a configured Runtime or Service Management connection, choose **Edit connection**, and review the updated address before saving. This updates the existing instance and configuration through the application repository; it does not install, start, adopt or copy the external service or its data. The instance identifier, label, credential reference and other bindings are retained.

The additive `plan-update-connection` action accepts only `resourceKey`, `endpoint` and `expectedRevision`. It is limited to existing setup-owned connection records for these two components. Origin/CSRF checks, endpoint normalization, unchanged host and scheme, duplicate detection, current setup revision, retained review, expiry and apply-time checks all remain enforced. An intervening setup change rejects the old review. Native connection review also rejects changing an existing instance's component or mode.

No database-schema or ontology migration is required. Changes to typed configuration continue producing validated stored-object revisions through the existing repository compiler; installed-software display rows are not substituted for those records.

## Readiness and recovery boundaries

A reachable Service or Runtime that rejects readiness is labelled **Running · execution not ready**. Details expose only the sanitized native readiness result. Liveness does not open new-run admission or replace default-deny authority. A production Frank configuration with zero actors still needs owner-approved authority and actor/provider bindings; the local deterministic example does not qualify that production profile.

Hermes's existing reviewed Start uses its retained installation, configuration and provider. Check a live reply before requesting authentication or configuration again. Settings ignores aborted reads from a departed page, and a disk-full review reports that storage must be freed without discarding existing setup.

For the bounded end-to-end check, use **Set up local process example** and its fixed `hello hub` input. This reuses the verified software with retained private development databases. Review Case closure separately. Incoming Matrix Requests, production services, Devgraph, sessions and keys are outside that test's mutations.


## Live qualification — 30 November 2026

The existing Hub was restarted through its database-aware development launcher against the same repository, definition set, schema version 5 and catalog. No migration or replacement installation was performed. The four prior instance identities were retained. Only the saved Runtime address changed, from loopback port 18092 to its verified owner's port 8092. A connection to the existing Service Management server on 8091 was added. Both connections remain externally managed.

Hermes started with its existing OpenAI/Codex provider and `gpt-6.1-sol` configuration. A synthetic UI message returned `HUB CONNECTION OK`; no reauthentication or model change was required. Settings and Work recognized the reused software and preserved the readiness distinction.

One new fixed-input local workflow was run through the UI using the existing Process software. Frank committed `{"text":"HELLO HUB"}`. The UI verified Runtime receipt `receipt-781556fb-dad4-4cce-b1d0-09a6aca7b5a6`, separately reviewed closure, and closed synthetic Case `case-dadc6ff1-40a9-5f03-ae99-9250fefccb5e`. After a second Hub restart, the same Case, output and receipt were retained and the receipt was verified again. The two earlier local workflow actions remained present.

A consistent private database backup preceded the changes. Post-restart comparison reconstructed configuration from the backup's authoritative profile/connection projections: all original instance identities and other configurations were retained; both original Requests and their statuses were retained. The Matrix device/key identity file remained byte-identical. Native worker ownership, sync state and crypto database files changed through normal operation; the key store was retained rather than replaced or reset. Existing Matrix and Devgraph server processes stayed running throughout.

The existing Process owner launcher initially rejected 186 extra generated bytecode files. Those unrecorded `.pyc` files were reversibly quarantined privately; no recorded package bytes, controller, inventory or application database was replaced. The final native doctor passed installation/configuration checks and confirmed ownership/liveness of both services. It still reports zero production Frank actors, `adapter_required`, and Runtime `/ready` returns 503 with default-deny authority and closed new-run admission. **This qualifies the local development workflow, not production execution.**

Validation: 95 combined Hub/setup checks passed; one Runtime upgrade rehearsal was skipped because its offline wheel closures were not supplied. Six dependency-free reuse regressions passed. Hub and UI-library type checks, the UI-library build, imported-source hash checks and whitespace checks passed. The reusable Settings component is committed locally in the UI library at `3902f5722fead29aeb4e682ff82f45aa22e8a8b7`; Hub work remains in the existing working branch alongside preserved ongoing changes.

Storage exhaustion was a live failure, not an authentication failure. After verifying no active cache users, unused npm download data and an unused messaging-build cache were cleared. Private backup and source were retained. Available disk space remains low, and the live setup review/apply operations still took roughly 20–40 seconds under the current database/polling load; this run does not claim that broader latency work is complete. No production Next build or production authority/profile activation was qualified here.
