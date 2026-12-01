# Requests inbox live setup qualification — 2026-11-30

This follow-up qualifies local room creation and receiver activation through the
Hub UI. It does not qualify delivery of a real request from another person,
production capacity, or legacy migration.

## Timeout resolution

The existing Synapse process had a revoked logging file descriptor after storage
reconnection. Its configured log had stopped advancing, and a process sample
showed repeated printing while account checks intermittently timed out. A
supported SIGHUP configuration reload reopened the log without restarting the
homeserver. The same process stayed on port 8008; configuration hashes remained
unchanged. Logging resumed, CPU dropped from about 51% to 0.1%, and subsequent
account checks and the Hub creation review succeeded. No timeout limit or
identity check was weakened.

## Completed UI flow

1. Reviewed creation of one private, invite-only, encrypted room named Requests,
   using the existing operating account and Hub device.
2. Applied creation once and reconciled its completed Matrix/Hub journals. One
   room-backed Inbox was registered with receiving off; no duplicate was made.
3. Reviewed the exact room and receiving scope. The review reused verified
   existing Service Management software, with zero download and no Runtime,
   Frank or Hermes requirement.
4. After the user's exact approval, enabled receiving for new messages from
   other senders. History, own-account messages, replies, acceptance, Case
   creation and execution stayed excluded.
5. Reloaded Settings to confirm Receiving persisted, then opened Work → Requests
   and verified that the configured room appeared in the unified inbox filter.

## Verified result and preservation

- One canonical room binding and one enabled receiver; room and enable operations
  both complete, with no pending or uncertain operation.
- Current private receiver policy matches the saved namespace and activation.
  Background receiver health is receiving with no error.
- The Inbox has a validated ontology-backed object revision and stored JSON-LD.
  Normalized definitions and the base definition-set pin were not changed.
- Saved configuration and resource-registry hashes, repository identity, base
  definition set, all four prior instance IDs and the Matrix device identity
  match the captured pre-setup baseline. Existing sign-in was reused; this
  walkthrough requested no session logout, password change, device reset,
  device-trust grant or room-key transfer.
- Synapse and Devgraph remained on their original processes throughout this
  walkthrough. Devgraph received no configuration, lifecycle or data operation.
- No requester message was sent. The inbox was empty at final verification;
  cross-client encrypted request delivery remains a separate acceptance check.

Exact local room, account, operation IDs and hash-only preservation evidence are
retained in the private task evidence directory, outside the repository.

## Subsequent website delivery

The setup-only boundary above was followed by a successful synthetic website
submission through a dedicated encrypted Matrix bot into Work → Requests. See
[Website-to-Hub qualification](website-request-intake-live-2026-11-30.md) for
the complete evidence, preservation checks and production limits.
