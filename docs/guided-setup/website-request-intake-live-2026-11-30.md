# Website-to-Hub Requests qualification — 2026-11-30

## Earlier local rehearsal

An actual submission through the Zenith website's deployment-map UI was saved in
an isolated local website database. Its durable outbox was claimed by a dedicated
non-admin Matrix bot, encrypted with the existing native crypto runtime, and sent
to the existing private Requests room. The running Hub decrypted it and admitted
one Service-owned Request. Work → Requests displayed the synthetic organization,
original website reference, bot source and message text.

The Service state check returned `intake`, version 1. The Hub repository's exact
object version resolved to a stored JSON-LD document typed
`https://zenith-research.ca/ontology/terms/Request`. No Requester identity was
fabricated from the submitted contact details. No acceptance, Case, execution or
reply was created.

## Evidence

- One website submission, one outbox row, one encrypted Matrix event and one
  received Request. The original synthetic marker is `ZN-WEB-20261130-A`.
- The bot has its own persisted session, device and native key store, no server
  administrator role, room power 0 and membership in only the approved Requests
  room. The operator's original Matrix account and device were reused for its
  reviewed invitation.
- A replay for the same submission returned the original Matrix receipt without
  another send. The outbox retained one delivery attempt. Refresh retained the
  inbox selection, selected Request and its details.
- The invitation's HTTP caller timed out after its write. The retained Hub
  operation was read back as complete; the invitation was not resubmitted.
- The original setup-configuration and external-connection registry hashes,
  repository identity, base definition set, original instance IDs and operator
  device identity match the pre-test baseline.
- Synapse, Devgraph and the main Hub stayed on their original processes. No
  existing session or key store was replaced, logged out or reset. No Tailscale
  listener, gateway, trust policy or Devgraph data was changed.

Exact account, device, room, event, object-version and operation IDs, plus
hash-only preservation checks, are retained privately outside the repository.
Credentials and crypto state remain in owner-controlled private storage.

## Transport correction and checks

Live bot sign-in exposed Node's family auto-selection calling the pinned DNS
lookup with `all: true`. The lookup previously returned one address in the
single-address callback shape. It now returns a one-element list when requested,
while preserving the same validated address, endpoint, private-host permission
and TLS checks. The first failed login never opened a socket; recovery reused
the original bot and device identity.

Passed: 22 focused transport/relay checks and 116 setup checks. Coverage includes
the real Node HTTPS lookup contract, encrypted-content journaling, lost replies,
lease expiry, conflicting acknowledgements and concurrent senders. The live
delivery itself used the checksum-verified native encryption runtime.

## Boundaries

This was a local website HTTP rehearsal with actual disposable PostgreSQL storage
through a fixture adapter for the Neon HTTP transport, followed by live Matrix
and live Hub/Service admission. It was not a Vercel or production Neon deployment.
Website emails were disabled. Production forwarding was not activated, and no
continuous bot relay or launch agent was installed.

Protected Vercel Queue qualification was subsequently completed below.
Production migration, worker supervision, operational capacity and activation
remain separate work. Preserve the bot's existing session, device, journals and
keys when doing that work.

## Protected Vercel Queue qualification

`ZN-WEB-20261130-C` passed through the protected website form → Vercel Queue →
expiring authenticated Preview bridge → existing encrypted Matrix bot → existing
Requests room → Work → Requests. No hosted application database or Neon was used.
One matching Service Request reached `intake`, version 1, with one exact stored
normalized Request revision and its verified JSON-LD file reference.

The live event was encrypted. Queue acknowledgement followed durable Matrix
acceptance. An exact-message retry returned `already_processed`, with one matching
Hub admission. A browser refresh retained Inbox and Request selection. No
acceptance, Case, execution, email or reply was created.

The 53 Hub checks, 39 focused website checks, type checking and local/cloud builds
passed. Original setup/connection hashes, database and definition identities,
configured instance/device IDs, bot identity/fingerprints, credentials and prior
receipt were preserved. Synapse, Hub and Devgraph stayed on their original
processes. Production deployment and protection did not change, and forwarding
remains disabled. The supervised worker is not installed as a background service.

See [the Queue runbook](website-queue-preview.md) for the environment-bound
credential correction, explicit unused-source recovery, temporary credential
lifecycle and remaining production gates. Exact acceptance evidence stays in
private local storage outside the repository.
