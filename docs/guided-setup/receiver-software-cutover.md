# Reviewed receiver software and owner cutover

The previous intake installation is an independently pinned Process/Service
bundle. Initializing its database identity before changing its receiver binary
would leave that binary unable to open the new schema. A separate CaseReader
installation alone does not update the receiving writer.

The supported order is explicit:

1. Pause every receiver using this Hub's intake database. Reconcile unknown
   Request admissions, Case conversions, provisioning and pending handoffs;
   their absence or a timeout is never completion evidence.
2. Install/verify the new sealed CaseReader wheel closure using
   [native Cases setup](case-reader-native.md). Preserve the old installation.
3. Prepare the receiver cutover review and its private backups. It may bind an
   exact preceding owner identity plan and expected full metadata while that
   database is still at legacy schema 3.
4. Apply the separately reviewed Cases identity/source setup. The receiver
   cutover does not repeat or replace identity migration.
5. Apply the exact receiver cutover review. All receivers remain paused.
6. Use the existing **Enable receiving** review to resume. That review reuses
   the saved v2 software selection, checks its current owner binding and retains
   the original namespace, admission and cursor. It does not discover the old
   software again.

## Explicit CLI

Use Node 24 or later. Every command requires an absolute existing private root;
there is no default saved root or environment-file selection.

```
node scripts/receiver-cutover.mjs plan --root /private/hub-root \
  --input /private/review-input.json --review /private/receiver-review.json
node scripts/receiver-cutover.mjs review --root /private/hub-root \
  --review /private/receiver-review.json
node scripts/receiver-cutover.mjs apply --root /private/hub-root \
  --review /private/receiver-review.json --review-id <exact review ID>
```

The input is closed `{selection, metadata, semanticRoot, identityPlan}`.
`selection` is an already installed `case_reader` receipt/package selection;
`metadata` is the full seven-field owner `StoreMetadata`. `semanticRoot` is null
for schema 4, or the existing initialized semantic repository for schema 5.
`identityPlan` is null if no preceding migration is needed, otherwise the exact
private `{path, sha256}` identity plan. No source checkout or editable import can
substitute for the installed wheel closure. Review files are created exclusively.

The review retains a complete application database/representation snapshot,
owner database, Request/Case/claim/idempotency and pending-operation documents,
receiver key, paused policies, all old/new installation receipts and available
package receipts. Semantic files and a preceding identity plan/backup are also
retained where applicable. Backups and original installations are never replaced.
Captured legacy store aliases and Request/Case IRI bases remain exact; path hashes
are not recomputed as a new identity after moving a root.

Apply rechecks current authority bindings, every paused receiver, the key,
Request inventory, installed closure and owner metadata. Its CAS covers those
receiver/source records, allowing unrelated `cases:*` source-registration commits
from the approved prior phase. It uses the existing paused Receiver transition
and creates a new receiver activation without changing account/device, room,
cursor, received objects or original command/result bytes. Future native inserts
use the captured namespace/IRI policy through the supported owner registration API.

## Private binding and proof

`zenith.hub-service-software.v2` stores the exact CaseReader selection and an
immutable private owner-binding pointer. The private binding carries full owner
metadata, the captured admission and optional semantic root. A new private
`zenith.hub-receiver-proof.v2` HMAC binds that file's byte digest and the software
selection. The Python adapter validates it before constructing
`SQLiteUnitOfWork(identity_mode='required', expected_metadata=...)` and injects
the semantic repository for schema 5. Current policy and binding are rechecked at
Service admission. Receiver activation and owner physical activation are distinct.
A normal reviewed resume rotates only the former; a moved/restored owner requires
another explicit owner-binding cutover.

Public Service v1 command/results, Receiver schema, receipts and original identity
fields are unchanged. Legacy proofs cannot become unpinned writers against an
identified store, even if an old policy is restored. Old receipts remain readable
as retained evidence; this does not revive an old grant.

## Recovery and limits

A persistent cutover marker blocks normal intake mutations after any uncertain
partial apply. Use `recover` with the exact original review and review ID; it
reconciles only that same operation. Policy-first crashes leave paused policies,
never restored old permissions. A changed receiver/cursor, key, source inventory,
installed package or owner activation blocks recovery pending explicit canonical
reconciliation. A failure between identity promotion and receiving cutover means
receiving is unavailable while paused; it does not mean requests disappeared or
that a new receiver should be created.

This tool performs no Matrix operation, credential grant, Case decision, execution,
Wallet action or Devgraph access. Source/disposable qualification is separate from
using this path on a saved root. Other native writers to the owner database must
also be coordinated; the cutover cannot infer their business completion.

## Adding another category Inbox after promotion

The reviewed cutover also retains a private `owner-registry.json`: exact owner
metadata, installed selection, semantic root and captured aliases. It does not
contain a credential or grant. When a new room has no Receiver yet, the existing
**Enable receiving** review prepares an inert binding draft for its fresh receiver
namespace using this registry. The browser cannot supply an installation path,
store ID or binding pointer. Apply revalidates installed bytes/current metadata,
registers that namespace's exact Request/Case IRI bases through the owner API,
then creates its distinct private binding before enabling receipt. It installs no
additional software and borrows no other receiver's binding ID.

Existing receivers retain their own bindings and admissions. Legacy roots without
an identified-owner registry keep their prior installed path until explicitly
promoted. Once promoted, new receivers cannot fall back to the old binary.

Adding an intake namespace does **not** expand an existing Case read permission.
The successful enable result reports `caseReadAccess` as
`separate-permission-required`, and the existing success notice directs the
operator to review Case read access for that Inbox. Existing reader keys,
namespace lists and policies remain unchanged. The request can still arrive in
Work → Requests; showing its eventual Cases requires that separate read setup.
