# Explicit local Cases reader preparation

`src/lib/cases/reader-setup.mjs` is an owner-side preparation/apply composition.
No route, startup, source selection or GET invokes it. This slice supports the
retained local intake source and the existing five directory read operations.
The native composition additionally supports explicitly requested guarded reads
only with verified schema-5 capabilities and binding v2. It grants no store-wide
reads and never adds operations to an existing permission automatically.

`createCaseReaderSetup({root, sources, verifySoftware, owner, clock})` requires a
`CaseSourceRepository` bound to the same Hub root. Its `prepare` method receives:

- `identityPlanFile`: an existing private `owner.identity-plan.v1` prepared by
  Service's supported `StoreIdentity.plan` / identity CLI. This module never
  allocates owner identity, creates a database, takes an SQLite snapshot, or
  substitutes a lifecycle implementation.
- `retained`: validated application admissions, Request and Case assignments,
  the full pending Hub operation inventory, and `backupManifest: {path, sha256}`.
  Admissions retain their original `namespace`, `subject`, `storeId`, `keyId`,
  `policyId`, and `requestIriBase`. Requests have `{id, namespace, iri}`; Cases
  have `{id, requestId, namespace, iri}`. The composition must obtain these from
  validated retained application history and canonical owner readback, rather
  than caller-submitted objects. Pending entries are closed
  `{key, revision, sha256, value}` records with exact retained document bytes.
  The source-generation guard binds that history; the native composition also
  verifies the source documents against the rollback SQLite snapshot.
- `software`: the selected installed package evidence understood by the trusted
  installation verifier below.
- `source: {sourceKey, label, bindingRef}`: an explicit directory choice. The
  initial intake source should be registered under the selected stable key;
  no connection scan or receipt-derived synthetic Case directory is created.
- `reader`: either `null` for directory registration alone, or
  `{id, subject, authorityEpoch, expiresAt, namespaceIds, operations}` for an
  explicitly reviewed separate read permission. Namespace IDs must belong to
  the retained admissions; `storeWide` is always false. The scope includes
  `store.describe` and `case.list`, with optional existing inspector operations.
  Guarded handling/object/plan/release/replacement reads must each be explicitly
  named and verified by the schema-5 native composition.

Preparation reads and returns a sealed private review. It creates no files,
sources, permissions or keys. The review includes the exact target identity and
activation, installed byte inventory and provenance, owner source fingerprint,
named consistent owner backup, full original owner outbox inventory and counts,
Hub backup manifest and its verified file inventory, and pending Hub operation
bytes. The Hub backup must include its application database, Service database,
original receiver key and installed-software receipt; all manifest files are
verified before both prepare and apply. Review content is private: do not expose
paths, retained command bytes, raw admission evidence or provenance in a browser
source-list response.

The exact historical equations are:

```text
Request IRI = retainedAdmission.requestIriBase + requestId
Case IRI = retainedAdmission.storeId + ':cases:' + caseId
Request visibility prefix = 'matrix-' + retainedAdmission.namespace + '-'
```

The owner plan must contain exactly these assignments and retained aliases. A
database move changes its private binding location, never the retained alias or
the namespace's immutable Request/Case bases. No historical JSON-LD, command,
receipt, grant or outbox is rewritten by reader setup.

`verifySoftware(selected)` is a trusted, fresh installation-owner verification
port. It must authenticate the actual installed package against its pinned
installer, receipt, wheel payloads and complete transitive package inventory,
as the existing Process/Service installation inspectors do. Source checkout
metadata, a receipt label, claimed version, or a previous metadata witness cannot
establish installation. It returns exactly:

```js
{
  software: {python: '/absolute/installed/venv/bin/python'},
  provenance: {/* immutable authenticated installer/package/receipt evidence */},
  files: [{path: '/absolute/sealed/file', sha256: '...'}],
  packageRoots: ['/absolute/installed/venv/lib/python3.12/site-packages'],
  links: [{path: '/absolute/installed/venv/bin/python', real: '/absolute/python'}]
}
```

The file inventory must include the current Cases bridge, resolved interpreter,
and all package payloads. This module independently hashes the files, rejects
unlisted packages and executable site customization, captures directory entries
before walking to detect concurrent additions, then checks metadata witnesses.
Apply invokes the installation verifier again and requires exactly the reviewed
closure. Immutable installation provenance is retained separately under
`case-readers/provenance/<reviewId>.json`; the existing source and private adapter
binding schemas are unchanged. Normal reads use that captured witness only as a
fence over software already byte-verified by this explicit setup.

`apply(review, {reviewId: review.reviewId})` is called only after the concrete
review has been explicitly approved. The review ID is an exact-content binding,
not a replacement for the application's human approval boundary. It requires
three trusted owner callbacks:

| Callback | Supported operation to adapt |
| --- | --- |
| `applyIdentity({planFile, sha256})` | Verify exact private plan bytes, then call `StoreIdentity.apply(planFile)`; its existing journal recovers/retries that exact owner intent. |
| `registerNamespace({database, metadata, namespaceId, requestPrefix, requestIriBase, caseIriBase})` | Pin exact metadata with `SQLiteUnitOfWork(..., identity_mode='required', expected_metadata=...)`, then call `register_namespace` with the immutable custom bases. |
| `readIdentity({database})` | Return exact metadata from `StoreIdentity.read()` after owner setup. |

These are local owner ports, never browser-selected callbacks, endpoints or
native authority. Guarded/schema-5 semantic setup has its own owner plan and must
be composed separately; these callbacks do not enable it implicitly. Missing
qualified owner/installer support blocks activation.

Apply checks source generation, backup integrity, fresh software bytes, current
private key, and immutable filename conflicts before owner setup. It uses a
private exclusive setup lock, then calls the supported owner operations and
verifies exact identity. Only afterward does it publish a separate private
binding, immutable provenance, optional key and read policy, and the directory
update using generation/revision CAS. Directory registration with `reader:null`
creates no key or permission. A later explicit review may attach the separate
reader to that same binding.

All existing named bindings, policies and provenance are immutable: a mismatch
fails rather than overwriting or resurrecting a revoked grant. An exact retry
reuses the original private intent/key. The private setup-intent file contains
the newly allocated key for same-intent recovery; it is created only during
reviewed apply and is never returned to callers. A crash can retain a private
partial artifact or setup lock; serving remains denied and an operator must
inspect that exact intent before retrying. No automatic lock deletion, key
rotation, data rollback or source reconciliation is performed.

Disposable tests exercise this composition with inert software and test owner
ports. They prove its preparation/CAS/private-artifact behavior, not a production
installer, live owner migration, grant, Matrix intake or execution acceptance.
