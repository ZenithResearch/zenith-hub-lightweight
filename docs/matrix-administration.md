# Matrix administration in Hub

Hub Settings provides a separate homeserver administration surface at
`/settings/matrix/<saved-instance-id>/administration`. Open it from the existing
Matrix connection's **Homeserver administration** link. This first slice supports
an account overview, pending reset requests and reviewed password recovery. Normal
Matrix sign-in and chat remain separate. Hypha remains compatible with the same
broker; no homeserver, broker or native-client update is required.

## Authority and ownership

The existing `/_hypha/admin/v1` broker owns Synapse service authority, mutation
idempotency, preserved-session postconditions and its durable journal. Hub uses
that typed contract rather than reading service credentials or bypassing it with
raw Synapse Admin API calls. The required mutation features and the optional
`password_reset_preserve_sessions` / `administrator_password_recovery` capabilities
are negotiated. Unsupported preservation blocks recovery; it never falls back to
signing out existing devices.

The administration secret opens a bounded broker session. Its token stays in
Hub process memory, expires no later than the broker grant/idle limits and is
lost on Hub restart. The browser receives only an opaque HttpOnly, SameSite=Strict
cookie scoped to the administration API. Host, origin, fetch-site and CSRF checks
admit mutations. Redirects are not followed; the existing DNS-pinned transport
bounds response size and the administration client adds an absolute deadline.

Administration page content is excluded from the MVP Hermes context bridge.
Secrets/passwords are transient request values, cleared from UI state on submit,
and never placed in reviews, application documents, URLs, logs or browser storage.

## Existing local broker

Normally the broker is served at the same origin as the saved homeserver. A
separate loopback broker requires an explicit deployment binding through
`ZENITH_MATRIX_ADMIN_BROKERS`. This is an implementation binding, independent of
normal Matrix account credentials and ontology-backed service records. Its map is
keyed by an existing Matrix instance and contains exact `matrixEndpoint`,
`brokerEndpoint` and `serverName` values. A changed Matrix endpoint invalidates it.
Remote alternate origins are not inferred from discovery or accepted from a form.

Optional `useLocalKeychain` is restricted to an explicitly bound local broker on
macOS. Its `keychainAuthority` pins the launch executable, script and script SHA256,
plus the running framework executable and its SHA256. Before reading the fixed
`ca.zenith.matrix.hypha-admin-broker.operator` / `matrix-home` entry, Hub verifies
the loopback listener, owner, pinned source/binary and process identity. It checks
the process again after Keychain access. Upgrades require deliberate requalification
of these pins. No arbitrary Keychain query or client-supplied credential target
is exposed. macOS may ask for access; manual protected entry remains available.

The local integration binds the existing server on 8008 to its existing broker
on 18080. Neither process is launched, reconfigured or restarted by this feature.
The private deployment binding is in the ignored operator environment file, with
no raw administration or Matrix password in it.

## Recovery and persistence

Choose an existing active account. An exact pending request uses `users/password`;
when none exists, explicitly confirmed administrator recovery requires its own
capability, target and reason and uses `users/password/recovery`. No participant
reset request is fabricated. Preservation is mandatory for this Hub slice.

Reviews expire in two minutes and bind the selected connection, broker, account
facts and the current admin session. The account and pending request are re-read
before Apply. A new password is accepted only at Apply, with no password hash in
Hub persistence. The broker receives the server-allocated UUID as Idempotency-Key.

Before the only mutation submission, Hub commits secret-free operation metadata
through its existing single-writer application repository. The versioned document
kind is `application`, keyed by `matrix-admin:<uuid>`, with closed adapter-owned
`zenith.hub-matrix-admin-operation.v1` metadata. It introduces no ontology class,
new SQL table, definition pin or storage migration. Recovery reviews reuse the
existing RetainedReview Artifact mechanism. Existing setup and connections remain
authoritative and unchanged.

Lost replies and interrupted operations remain submitted/pending/unknown. New
recovery is blocked until an explicit receipt lookup confirms the original UUID,
operation type, target and `logout_devices=false` effect. A repeated Apply returns
the retained operation and does not issue another reset. Reauthentication after
Hub restart permits receipt reconciliation without restoring an expired review.

After confirmed recovery, return to the saved Matrix connection and sign in with
the new password. Retaining sessions does not recover missing encryption keys.
The owner must enter and submit the actual replacement password privately.

## Validation scope

Fixtures cover authority separation, CSRF/origin admission, scoped Keychain checks,
secret rejection, capability negotiation, exact requests/receipts, expiry, immutable
operation targets, duplicate submissions and restart reconciliation. An isolated
real Hub repository verifies receipt durability and rejects password/token fields.
Existing Matrix setup/chat regressions and production build checks are retained.
Live verification must report password reset and subsequent login separately; a
passing fixture alone does not establish a successful real account recovery.

## Signing in after recovery

Recovery and ordinary Matrix authentication are separate. Return to the saved
Matrix connection and sign in with the new password. Use `@name:server` or a local
username. New password-login reviews normalize a missing leading `@` on a full
Matrix ID and show the canonical identity before any password is submitted.
Malformed IDs fail before submission. Stored reviews are not silently rewritten.
A rejected sign-in is a focused error, even when the HTTP action wrapper succeeds;
unknown outcomes remain retained for reconciliation and are never retried automatically.
