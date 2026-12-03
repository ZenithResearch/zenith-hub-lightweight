# Native local Cases setup

The concrete composition is `src/lib/cases/reader-native.mjs`, backed by the
offline owner adapter `profiles/cases/setup.py` and explicit CLI
`scripts/cases.mjs`. It uses the reviewed [reader setup](case-reader.md), actual
installed Service owner methods, and an authenticated installed byte closure.
It starts no service and contacts no Service, Runtime or Matrix endpoint.

Every command requires `--root /absolute/private/hub-root`; there is no default
saved root, environment-file loading, installation scan, or implicit application
initialization. Reader commands require an already activated Hub application.
Input/review files must be owner-private; output review files are created
exclusively in existing private directories and never overwritten. Use Node 24
or later with `node:sqlite`.

## Installed software

The software selection is one of:

- `{kind: "process", root, evidence}`: exact evidence from the existing Process
  installation inspector. Its pinned installer bundle, receipts, interpreter,
  installed inventory and wheel payloads are freshly checked.
- `{kind: "hub_service", root, evidence}`: exact evidence from the existing
  Hub-owned Service installation inspector, with its existing immutable pins.
- `{kind: "case_reader", root, receiptSha256, packageSha256}`: an explicitly
  reviewed offline wheel installation created by the commands below.

An old installed wheel without the required identity, namespace and semantic
owner modules fails with `case_reader_installed_owner_upgrade_required`; the
adapter never substitutes an editable checkout or an unguarded binary. Existing
installer/version limitations remain visible.

For a separately qualified candidate package, first build immutable wheels and
obtain their exact hashes. Source is a build input only. A package input contains
`destination`, absolute `python`, explicit source evidence, and
`wheels: [{path, sha256}]`, covering Service and every transitive dependency.
Use `source: {kind: "unknown"}` when build/source association is unverified. A
caller-supplied repository/commit label is rejected and never promoted to proof.
For content association with an available source checkout, use
`source: {kind: "git_checkout", root: "/absolute/source/checkout"}`. Preparation
captures its actual clean Git HEAD/tree, source-file snapshot SHA-256, and exact
Service wheel SHA-256, then compares the complete packaged Service payload to
the tracked package bytes. Apply rechecks this captured source evidence before
installation. The recorded verification is `tracked-package-byte-equality`;
build provenance remains explicitly `unattested`. This does not claim a
reproducible or independently attested build. Once installed, the immutable
capture is retained without depending on the source checkout's later existence.
Prepare and inspect its exact review before installation:

```sh
node scripts/cases.mjs package-plan --root /absolute/private/root --input /absolute/private/package-input.json --review /absolute/private/package-review.json
node scripts/cases.mjs review --root /absolute/private/root --review /absolute/private/package-review.json
node scripts/cases.mjs package-apply --root /absolute/private/root --review /absolute/private/package-review.json --review-id EXACT_REVIEW_ID
```

Package preparation reads only. Apply creates a fresh destination and copies the
reviewed wheels before installing them with `--no-index --no-deps --no-compile`;
`pip check` verifies the complete installed dependency closure. It retains the
exact package plan, private installation receipt, inventory, resolved interpreter
digest and virtual-environment configuration digest. Wheel payloads are compared
byte-for-byte, including the installed Service ontology/profile assets. A partial
installation is retained and cannot be overwritten. An exact completed retry
reverifies it. Neither phase creates a database, key or read permission.

The installation verifier also rejects executable `.pth`/site customization,
package symlinks, extra or changed payloads, changed Python/configuration,
unsupported owner methods and altered receipts. Normal read fences include the
actual Cases bridge, installed package closure and interpreter; metadata alone
never proves an installation.

Execution-map inspection additionally requires the matching portable Runtime SDK
in that installed closure and explicit owner setup of the execution-map
extension. The Service setup checks the offline schema digest before preparing a
plan or backup; a missing or incompatible SDK cannot create an unreadable
extension. This dependency starts no Runtime daemon and grants no execution
authority. Base Cases reads and semantic handling-plan inspection do not require
the optional extension. Saved executable topology remains Service-owned evidence;
live Runtime status is a separate observation and may be unavailable.

## Retained source and owner plan

For a current v2 intake, explicitly pause every affected receiver using its
existing intake controls and reconcile uncertain/pending operations first. The
backup command never pauses a receiver or stops a process. For an existing
Service store its input is exactly
`{"destination":"/absolute/private/parent/fresh-backup"}`; the owned, private
parent must already exist and the destination must be absent and outside all
source directories. The existing receiver operation lock must already exist.

```sh
node scripts/cases.mjs backup-plan --root /absolute/private/root --input /absolute/private/backup-input.json --review /absolute/private/backup-review.json
node scripts/cases.mjs review --root /absolute/private/root --review /absolute/private/backup-review.json
node scripts/cases.mjs backup-apply --root /absolute/private/root --review /absolute/private/backup-review.json --review-id EXACT_REVIEW_ID
```

Planning reads only and pins the validated Requests inventory, exact paused
policies/admissions, receiver key digest, retained installed receipts, complete
Service logical state/outbox inventory, all historical application
representations and source-transition evidence. Apply holds the existing intake
lock, captures both databases with SQLite's consistent backup API, copies the
reviewed private files, then rechecks both inventories before publishing the
closed `zenith.hub-case-reader-backup.v1` manifest. Its generation is the actual
captured Hub snapshot generation. Unrelated application document writes can
coexist; changed Requests, representation or transition evidence requires a new
review. Existing namespace/store/Request/Case bases come from validated history,
including their original path-independent aliases.

The Hub CLI preflights an already initialized, open WAL store before opening the
existing application owner; absent Hub WAL/SHM coordination files are rejected
without creating them. A quiescent closed Service store needs no held-open
process: when both companions are absent, the capture uses SQLite's immutable
read-only URI with database byte/metadata and sidecar-absence checks before and
after. Existing complete companions use normal read-only SQLite. An incomplete
pair is rejected. Only fresh backup copies change to standalone DELETE journal
mode, so native verification creates no unlisted backup sidecars.
Schema 5 additionally requires a validated receiver owner binding naming the
semantic root; an unbound root is rejected with
`case_backup_semantic_binding_required`, without guessing its path.

The returned `backupManifest: {path, sha256}` is directly usable below. It
retains the HMAC key privately, paused/retained policies, installed receipts with
their original paths, owner bindings/activation receipts, bound semantic files,
immutable source-transition receipts, current private publications and pending
identifiers. Original publication bytes/hashes remain in immutable receipts;
current revoked/narrowed policies are copied independently, and a removed policy
does not make historical evidence unavailable. It creates no
grant, migration, key, send or source record. Completed retries verify the exact
saved review and every referenced byte; a partial destination is retained and
cannot be overwritten. Keep backup and review files private: the backup contains
the receiver key and request content. CLI summaries never print key bytes.

For a configured, paused intake that has never admitted a Request or created a
Case, explicitly request a Hub-only backup with
`{"destination":"/absolute/private/parent/fresh-backup","serviceStore":"absent"}`.
Use the same `backup-plan`, `review`, and `backup-apply` commands. The canonical
`ROOT/request-intake/service.sqlite` and its owner and SQLite sidecars must be
absent. An existing database, orphaned sidecar, retained business operation, or
owner binding stops the review. Receiver health observations remain in the
captured inventory. The paused configuration, key, and policy must still agree.

The result points to a `zenith.hub-case-reader-bootstrap-backup.v1` manifest.
Its `serviceStore` field records
`{"state":"absent","database":"/absolute/private/root/request-intake/service.sqlite"}`.
The manifest stores the Hub database and representations, receiver files, and
Requests inventory. It omits the Service SQLite snapshot. An interrupted capture
is retained without a completion manifest. An exact completed retry verifies the
archived evidence after the reviewed initializer creates the Service store.
Either backup mode can recover a completed archive through its original sealed
review after a driver update. Starting a new capture requires a current review.

Use an existing consistent rollback backup for the paused affected receiver.
The native composition checks the private manifest hash and all listed file
bytes. Its application SQLite snapshot must identify the current repository,
match the manifest's generation, retain every referenced immutable
representation, and contain exactly the current validated `requests:` document
inventory. Receiver/config and Request inventory digests are checked when the
backup records them. A readable unrelated backup cannot satisfy these checks.
Accepted headers are closed and versioned: the existing full
`zenith.hub-request-intake-backup.v2` manifest, or
`zenith.hub-case-reader-backup.v1` with exactly `schema`, `repositoryId`,
`generation`, `definitionSetId`, `sourceDocumentsSha256`, `createdAt` and `files`.
The latter digest covers the sorted exact `{key, revision, value}` source
documents from the backup, which must match current validated source history.
Every file entry is closed `{path, sha256, byteLength}` with optional absolute
original `source`; all referenced immutable application files must be included.
The bootstrap manifest adds `serviceStore` to the latter fields. The fresh
initializer accepts its exact database target. The reader accepts it only with
the matching completed initialization receipt.

Admissions, Request and completed Case IRIs are derived from validated Hub
application history. Pending application records carry exact document keys,
revisions, content hashes and retained command bytes. None of these inventories
is accepted as caller-submitted replacement data. Owner pending handoffs retain
their exact event/Case/revision/state/version manifest in the identity plan.

An empty configured intake is a valid source. Before its first message, the
validated v2 receiver already retains its namespace admission and exact typed
Inbox/room/provision binding. An empty migrated legacy inbox retains the same
admission in its immutable migration marker. Native setup uses those saved
admissions, including their original store alias and Request/Case bases; it
allocates no placeholder Request or Case. The authorized directory list can
therefore return an honestly empty, complete result under that scope. A raw v1
receiver without a retained admission still requires the existing explicit
migration path. A separately configured Service without any intake admission
needs its own future source-registration path; no manual prefix or current-path
fallback is accepted here.
Current intake software installation can precede creation of `service.sqlite`.
For that missing-store case, take the explicit Hub-only backup and then use the
separate reviewed initializer below. Reader preparation and reads never create
that database implicitly.

## A never-used missing Service store

`src/lib/cases/fresh-store-setup.mjs` wraps the installed owner's existing
`SQLiteUnitOfWork.initialize`; it implements no alternative schema/identity
lifecycle. Its input has exactly `database`, `backupManifest`, `software`, and
the planned `source: {sourceKey, label, bindingRef}`. The database must be an
explicit path under this Hub root with an existing private parent. A bootstrap
manifest binds the exact canonical intake database path. The validated intake
must contain no Request, Case or pending business command.

```sh
node scripts/cases.mjs initialize-plan --root /absolute/private/root --input /absolute/private/initialize-input.json --review /absolute/private/initialize-review.json
node scripts/cases.mjs review --root /absolute/private/root --review /absolute/private/initialize-review.json
node scripts/cases.mjs initialize-apply --root /absolute/private/root --review /absolute/private/initialize-review.json --review-id EXACT_REVIEW_ID
node scripts/cases.mjs initialize-recover --root /absolute/private/root --review /absolute/private/initialize-review.json --review-id EXACT_REVIEW_ID
```

Planning reads only. It pins the parent directory's exact device/inode/ownership,
the absence of the target and all owner/wrapper sidecars, the fresh installed
byte closure, the complete Hub rollback backup, retained admissions, source
label and application generation. Because there is no Service database yet,
this initial backup omits `service.sqlite`; every existing application/private
backup file is still verified. Do not admit incompatible writers to that target
during initialization.

For a bootstrap manifest, apply and recovery take the same intake operation
lease as backup capture. Apply reserves a private immutable native intent, then
calls the supported owner initializer. The owner's exclusive creation rejects a
competing target. The owner creates its own persistent logical identity, activation and
`DATABASE.initialize-plan.json` with a consistent empty-store backup. Supported
namespace registration immediately retains the saved Request/Case bases. No
Request, Case or command result is allocated. The wrapper publishes an immutable
receipt containing the exact created file device/inode, full owner metadata,
owner initialize-plan hash and backup hash before returning an acknowledgement.
It registers no Cases source and grants no reader permission.

A lost acknowledgement can recover only that exact intent/receipt and matching
owner file/metadata/plan; explicit recovery invokes the owner's existing recover
method. A different valid database at the same path is never adopted. If an
interruption leaves a target file before the wrapper receipt is durable, recovery
reports uncertainty and requires inspection of that exact operation. The wrapper
does not guess ownership from an otherwise valid owner plan, delete files or
restart initialization over an ambiguous target.

After initialization, prepare the ordinary separate reader review using the
returned `ownerPlanFile`, the same Hub backup and source selection. The adapter
validates its native receipt before accepting the owner's empty initialize plan;
the initial namespace bases still come from saved admissions. The next review
contains the concrete allocated store/epoch/activation and the exact optional
reader grant. The missing-Service backup exception is valid only with that
verified fresh-initialization receipt for the exact manifest and database.
Source-only registration remains possible.

An `identity-plan` input contains exactly `database`, `identityPlanFile`,
`backupManifest: {path, sha256}`, and the installed `software` selection:

```sh
node scripts/cases.mjs identity-plan --root /absolute/private/root --input /absolute/private/identity-input.json
```

This explicitly invokes the installed owner's `StoreIdentity.plan`, which writes
its private reviewed plan and consistent SQLite backup. It neither applies the
identity migration nor grants reads. The exact retained aliases and Request/Case
IRI assignments are supplied to that supported owner operation. Path relocation
never recomputes those historical identities.

## Reader review and apply

A native reader input has exactly `identityPlanFile`, `backupManifest`, `software`,
`source: {sourceKey, label, bindingRef}`, `reader`, and `semanticRoot`. Reader is
`null` for source-directory registration alone, or the explicit namespace-scoped
permission described in the base setup document. Source registration and the
separate private reader permission are distinct reviewed actions.

The original five directory operations remain the default scope. To support the
handling/evidence UI, an owner may explicitly request `case.handling.inspect`,
`case.object.read`, `case.plan.inspect`, `case.release.inspect` and/or
`case.replacement.inspect`. Each requested operation is listed exactly in the
sealed review and private permission. These additions require schema 5, binding
v2 with verified semantic storage, and matching actual installed owner read
capabilities. Schema 3/4 denies them. Existing grants are never upgraded silently.

```sh
node scripts/cases.mjs prepare --root /absolute/private/root --input /absolute/private/reader-input.json --review /absolute/private/reader-review.json
node scripts/cases.mjs review --root /absolute/private/root --review /absolute/private/reader-review.json
node scripts/cases.mjs apply --root /absolute/private/root --review /absolute/private/reader-review.json --review-id EXACT_REVIEW_ID
```

Prepare/review create no grant, key, source record, identity migration or semantic
schema. Apply invokes actual installed `StoreIdentity.apply`, immutable
`register_namespace` and `StoreIdentity.read`, with exact expected metadata pinned
into `SQLiteUnitOfWork`. It rechecks the approved source, backups, software and
review snapshot, then uses the existing private-file and application CAS setup.
No code or caller-owned review object can be changed across an asynchronous gate
and retain the old approval digest.

For schema 3/4, `semanticRoot` must be `null`; the binding stays v1. For an already
explicitly initialized schema-5 store, provide its existing absolute private
semantic root. Native inspection checks the owner's retained setup result and
validates existing canonical Request/Case projections against that packaged
profile. The binding is then explicitly v2 with required `semanticRoot`. An
absent, substituted or incompatible semantic root fails closed; no read or reader
preparation creates it. Semantic setup/policy activation remains its own separate
owner plan and approval.

## Disposable qualification

The native tests build no editable installation and import no Service source
checkout. Supply a directory of prebuilt wheels:

```sh
ZENITH_CASE_READER_TEST_WHEELS=/absolute/disposable/wheels node --test tests/cases/reader-native.test.mjs
```

Each qualified test uses a fresh private temporary root, an actual offline venv
installation, actual Service Request/Case commands, consistent Hub backup,
supported owner identity/namespace operations and the current Cases read bridge.
The schema-5 test separately prepares/applies semantic setup only in that
disposable fixture, then verifies v2 binding reads and absent-root denial. These
checks do not install a production package, migrate a saved root, enable live
receiving or confer execution authority.
The prebuilt-wheel tests explicitly record unknown source provenance; their
installation/read qualification does not establish a production build/source
provenance chain. Wheel SHA-256 remains evidence of the tested build bytes only.
