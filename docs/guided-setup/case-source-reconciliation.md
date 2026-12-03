# Reconcile a Case source after an owner move or restore

This explicit local operation reconciles a registered Hub Case source after the
Service owner's supported offline move/restore has completed. It never moves or
restores a database, applies a migration, checkpoints SQLite, resumes intake or
creates a key. Navigation and ordinary Case reads never invoke it.

The installed Service must provide
`StoreIdentity.transition_inspect(plan_file, expected_plan_id=..., expected_plan_sha256=...)`
and the closed `owner.identity-transition-inspection.v1` result. The pinned Hub
helper delegates only to this read-only method. An older installation reports
`case_source_owner_inspection_unsupported`; there is no raw-database or
`transition_apply` fallback. The owner inspector verifies retained before/after
lineage, the exact activated journal/plan/backup and current physical admission.
Busy/WAL observations can require an explicit owner checkpoint before retry.

The private input contains exactly:

```json
{
  "sourceKey": "intake",
  "expectedRevision": 1,
  "ownerPlan": {
    "path": "/absolute/private/reviewed-owner-transition.json",
    "planId": "11111111-1111-1111-1111-111111111111",
    "sha256": "EXACT_REVIEWED_PLAN_SHA256"
  },
  "software": {
    "kind": "case_reader",
    "root": "/absolute/private/installed-owner",
    "receiptSha256": "EXISTING_PINNED_RECEIPT_SHA256",
    "packageSha256": "EXISTING_PINNED_PACKAGE_SHA256"
  },
  "readmission": "none"
}
```

Use the actual retained owner plan ID/hash and installed selection. The examples
are placeholders. Preparation rejects changed bytes rather than adopting the
current contents of a named file. The owner supplies the metadata; caller labels
and paths do not establish dataset identity. The prior activation's database must
match the existing private adapter binding. This slice supports local Service
bindings and one current, completed transition at a time.

```sh
node scripts/cases.mjs source-reconcile-prepare --root /absolute/private/hub --input /absolute/private/input.json --review /absolute/private/review.json
node scripts/cases.mjs review --root /absolute/private/hub --review /absolute/private/review.json
node scripts/cases.mjs source-reconcile-apply --root /absolute/private/hub --review /absolute/private/review.json --review-id EXACT_REVIEW_ID
```

Preparation is read-only. A review expires after five minutes and binds the
source revision, original private binding/permission/key bytes, installed software
closure, exact owner plan and owner inspection. Applying rechecks those inputs and
fresh owner readback under a local reconciliation lock. It creates immutable new
binding/evidence files, then atomically commits the source revision and its
`zenith.hub-case-source-transition.v1` lineage record. Failed partial file staging
is retained for the same review; it is not a source registration or read grant.
The explicit installed selection may be a newer verified installation supporting
the inspector. Its complete byte closure is pinned in the new review/binding;
the old software selection and binding are retained unchanged.

The source key, workspace, kind, logical store ID, registration time and historical
objects stay fixed. Move preserves the dataset epoch and changes activation.
Restore changes both epoch and activation. Unrelated stores and stale, incomplete
or forged transitions fail. Historical source revisions are validated as a chain;
each changed identity requires its exact previous revision and a same-commit edge.
Existing snapshots without transitions retain their original shape and validity.
Older Hub binaries that require every historical identity to equal the current
one cannot open transitioned histories. Retain the current decoder for recovery;
do not remove lineage or select an older writer as a rollback shortcut.

`readmission: "none"` is the default: the reconciled source has `readerRef:null`.
The old binding, reader file and key remain unchanged. For explicitly reviewed
`"same-scope"`, Hub derives a new immutable permission solely from the existing
unexpired private permission. Subject, namespaces, operations, store-wide flag and
expiry are preserved exactly; the new reader ID, authority epoch, activation,
binding digest and dataset epoch differ. The operation cannot broaden a scope,
renew expiry, create a missing key or revive an expired permission. Old proofs
remain unusable. Source revision rechecks reject late observations; restored
epochs invalidate old owner cursors, and new source/authority scopes invalidate
browser cache tickets.

After a lost acknowledgement, applying the same review returns its already
committed transition without issuing another owner operation or source revision,
even after the review expires. A newer transition requires a new explicit review.
The result says `resultKind: "retained-reconciliation"` and names its original
source revision. It is a retained receipt, not a current source/permission read;
later reconfiguration or reconciliation does not rewrite that earlier result.

Private verification receipts live at
`<application-data>/case-source-transitions/<review-id>.json`. The repository
resolves only this fixed private location and validates the receipt against the
exact committed transition, which pins the full receipt's byte hash including
its publication witnesses. A raw application batch and its own self-hash cannot
mint the receipt. The receipt retains publication witnesses constrained to the
exact reviewed new binding and optional permission. Admission checks their exact
bytes and carries their captured file identities through the final pre-transaction
fence, alongside the original files. Later legitimate permission revocation does
not invalidate the immutable historical receipt or repository history; access is
checked separately by the reader. Cached reads and final writer admission check
the immutable receipt's file witnesses;
missing or substituted receipts fail closed after restart/restore. Supported
application backups include every referenced receipt alongside `objects.sqlite`
and its representations. Restore them together; do not manufacture a receipt or
clear history to reopen a source.

This is local supported-owner verification, not cryptographic remote attestation
or protection against a user who forges all private owner and Hub files. The owner
inspection is an observation, not a cross-process lease. No saved root has been
moved, restored or reconciled by implementing this feature; installed qualification
and any live operation remain separately evidenced.
