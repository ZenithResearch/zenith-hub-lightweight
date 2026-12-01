# Matrix live qualification — 2026-11-27

This is a development checkpoint, not release qualification. Private account
identifiers, session tokens, comparison values and key material are excluded.

## Passed

- The existing Hub and homeserver respond on their original loopback ports.
- The existing Tailscale HTTPS route reaches the same homeserver. No route,
  listener, homeserver setting or Devgraph process was changed.
- The official Element Web v1.12.36 release was verified against its published
  size and SHA256 (recorded in the implementation guide), then served from a
  separate private directory on loopback port 4328. It accepted the homeserver.
- The owner signed into Element as the same Matrix account with a separate
  device. Existing sessions were retained.
- An Element-to-Hub SAS request reached the Hub's floating Devices panel.
  After acceptance and the owner's comparison, both clients reported the exact
  peer device verified. A subsequent notification is not permission to start
  another verification.
- New encrypted messages were readable in Element. This establishes normal
  encrypted messaging, not requested session-key forwarding.
- The Hub was gracefully stopped for a consistent private credential/key-store
  backup and SQLite application backup, then restarted with the same data root,
  native candidate and device identity. Identity metadata was byte-identical.
- The owner signed into the official Nheko v0.12.1 client as a separate device.
  Both Nheko and the Hub reported successful mutual SAS verification after the
  owner compared and confirmed directly in both clients. Nheko's real missing-key
  requests reached the Hub; no requests were synthesized.
- After the owner's approval of one exact session transfer, the Hub shared that
  session with the unchanged verified Nheko device through the floating Devices
  panel. The fresh request became `shared` and the one sharing action became
  `complete`; every other recorded request remained expired and unshared.
- Nheko visibly rendered the previously unavailable November 27, 3:43 PM event
  as `hi` after this transfer. This was an existing encrypted event, not a new
  test send. It establishes live Hub-to-Nheko requested session-key forwarding.

## Diagnosed

- Restricted sandbox connectivity checks originally produced false negative
  service-down conclusions. Unrestricted read-only checks returned HTTP 200.
- Hosted Element failed private-endpoint discovery with `Invalid /versions
  response`; direct endpoints returned valid Matrix JSON and CORS headers. A
  local official Element build worked. The exact browser restriction was not
  exposed by the captured errors and is not claimed as established.
- Initial SAS attempts timed out. The pinned SDK allows ten minutes for the
  request, but only five minutes total SAS age and 60 seconds of SAS inactivity.
  Chat-based approval round trips exceeded the shorter limit. The UI now states
  that both clients must confirm promptly. No crypto timeout was changed.
- Element's bundled matrix-js-sdk 45.2.0 sets
  `olmMachine.roomKeyRequestsEnabled = false` in `src/rust-crypto/index.ts`.
  Opening an unavailable message did not produce an incoming key request at the
  Hub. Element's policy was not overridden and no synthetic request was created.
- Nheko v0.12.1's manual retry reuses the pending session's request ID
  ([EventStore.cpp](https://github.com/Nheko-Reborn/nheko/blob/v0.12.1/src/timeline/EventStore.cpp#L786)).
  The Hub deliberately does not renew an expired request from that replay. The
  test client was cleanly restarted with its existing saved session to allow a
  fresh request identity; no Hub expiry or approval rule was weakened.

## Client and approval scope

- Nheko v0.12.1's official Apple silicon image was downloaded and verified
  (73,017,098 bytes, SHA256
  `07390b869a5cef5226281b215a06c7d5c87b20b7bdfec9882c71ee005b2ac949`).
  Its app passed signature verification and Gatekeeper's notarized Developer ID
  assessment and was copied to a separate private client directory. Sign-in and
  mutual SAS verification and requested key forwarding passed.
- The unavailable November 27 event selected for this test was confirmed through
  authenticated metadata to have been encrypted by the current Hub device. Its
  session digest is `92bfd52754ff7e82945cbfa6eef117a064a435b5fd1c5ad37d516ad236ce80c5`.
  An approved transfer of this session may decrypt other messages using the same
  session; the scope is not one event or a timestamp boundary.
- The owner approved one exact session transfer. The initial request expired
  before action, so it was not shared. A fresh real request for the same session
  and unchanged verified peer was checked before sharing; expiry was not extended
  in stored state. The request reference is displayed in the UI, and each
  approval control has an exact accessible request identity.

## Remaining

- Reverse-direction live forwarding into the Hub and broader platform coverage
  remain unqualified. Element's stock requester limitation also remains.
- Preserve the existing stores and identities. Do not reset keys, recover old
  unrelated history, share account secrets or infer forwarding from a new send.
- Keep release qualification false until the remaining supported configurations
  and failure/recovery paths have evidence.

## Code checks for this slice

- Native Matrix qualification: 17 passed, zero failed or skipped.
- Focused sharing and UI fixtures: 12 passed.
- Hub and shared UI TypeScript: passed.
- Imported source hashes and Git whitespace checks: passed.

These checks include no-peer pending requests, duplicate suppression, original
expiry through repeated restarts, expired-request replay, separately approved
fresh request identities, changed peer bindings and terminal SAS cleanup.
