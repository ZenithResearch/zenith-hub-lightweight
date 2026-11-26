# Homepage entry and sign-in recovery

The homepage checks installation presence independently of inference, Matrix login,
and Work-service health. Continue opens the main Hub; Configure opens the model
connection controls. Existing setup, connections, credentials and data are retained.

## Continue contract

`GET /api/setup?view=welcome` returns the existing setup DTO with a scoped,
receipt-only installation view. It omits unrelated service probes. If an owned
installed Hermes copy is known, it also avoids global installation discovery.
Full Settings requests still perform their normal discovery and health checks.
Simultaneous GETs share an in-flight read, each caller receives an independent DTO,
and a POST invalidates the in-flight slot for subsequent reads.

While the homepage is visible, `prepare-entry` obtains a server-issued inspection
handle for the selected local copy. It uses the existing pinned native inspector
and expires after 30 seconds. Inspection can register missing source-snapshot
metadata, but creates no placeholder installation, welcome marker, model binding,
profile or service. It does not download, install, start or reconfigure software.

`finish-welcome` accepts the optional opaque `inspectionHandle` and opt-in
`entryOnly: true`. The latter returns `{schema: "zenith.hub-entry.v1", entered:
true}` rather than waiting for the full Settings snapshot. Existing callers still
receive the original response. `expectedRevision` remains accepted and validated;
database-backed entry binds the selected copy and its receipt layout instead of
rejecting unrelated setup observations. Other configuration writes retain their
revision checks. The legacy storage path retains its original checks.

First admission commits the verified installation, exact source-version reference,
inspection evidence and welcome marker through the existing single writer. Repeat
admission of an unchanged previously admitted copy rechecks its filesystem
fingerprint, selected descriptor/host/installation versions, receipt binding and
proof expiry. It does not rewrite its object, persisted presence or welcome marker.
The fresh short-lived evidence may inform the transient entry decision, without
being represented as a newly committed presence observation. Changed, expired or
fabricated evidence is rejected; a subsequent click prepares a new inspection.
Concurrent Continue actions share one admission. The button immediately reads
“Opening Hub…” and the prefetched Hub loading view appears before Work probes end.

## Provider sign-in

An unfinished or expired provider flow offers **Regenerate sign-in** and **Clear
sign-in**. Regenerate first cancels the old device-code flow, then requests a new
one for the chosen provider. It does not log out a configured backend, delete
credentials, change models or replace an approved authorization. Native expiry is
retained as optional absolute `expires_at` metadata. Expired codes/links are hidden.

## Matrix login

Password is the initial choice when the server supports it. Matrix returns a
session token which the Hub retains in its private credential store; the submitted
password is not retained. Access-token import remains available for existing
sessions. An operator's explicit method choice survives later discovery results.

After a Hub restart, a stale CSRF token can be refreshed once only when the server
explicitly rejected the action before execution (`403 cross_site_action`). The
same reviewed body is then resubmitted. Denied passwords, uncertain outcomes and
transport failures are never replayed automatically. Retained login results remain
available for explicit reconciliation. No account password is reset by this work.

## Verification

Focused tests cover source tampering, exact version changes, scoped discovery,
coalesced reads, concurrent entry, no-write repeat admission, expired proof reads,
provider-code recovery and Matrix's limited safe replay. All fixture files and
legacy object-controller roots are isolated from live application storage.

Live verification on 2026-11-26 reproduced `setup_revision_changed` before the fix.
The unchanged installed copy then reached `/hub` in 1,464 ms from the actual
Continue click in the development build. First installation registration had taken
6,543 ms; first admission remains a durable operation, not just navigation. Full
Work/Settings service reads continue asynchronously. No real provider sign-out or
Matrix message was performed to exercise the fixtures.

## Hermes configuration in Settings

Settings' Hermes controls open `/settings/hermes?instance=<existing-id>` rather
than returning to `/`. The shared configuration screen shows the saved provider
and model, says when no additional setup is required, and reports connection
health separately. Change model connection edits a draft; Keep current
configuration returns to the summary without applying it. A completed reviewed
configuration remains on this Settings screen. Done returns to the Settings
gallery. The welcome page retains its initial installation/configuration flow.

Hermes' native capabilities probe advertises chat without the work-service
`applicationReady` admission flag. The dependency summary uses fresh reachable
chat capability for Hermes and keeps Runtime execution admission checks strict.
A configured Hermes whose connection is unavailable or stale is described as
configured and needing a connection check, rather than requiring setup again.
No stored objects, profiles, credentials or connections are rewritten for these
presentation and navigation changes.
