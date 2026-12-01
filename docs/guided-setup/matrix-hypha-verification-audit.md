# Hypha device verification audit for the Hub

Astra 6.2 source audit, 2026-11-26. Hypha checkout: clean
`codex/local-session-preserving-recovery`, commit `4f68131`, remote
`ZenithResearch/Hypha`. Pinned Rust source:
`bananawalnut/matrix-rust-sdk` at
`d28c164ef37cd67723aa565bf5aec9c0cefc3bb8`, artifact
`26.08.15-zenith.12`. No code, runtime, credential, session or key-store changes.
No tests or live probes were run for this audit. Findings concern source paths,
recorded prior tests and build provenance, not a new live binary qualification.

## Conclusion and reusable work

Hypha implements SAS initiation and response, emoji/number comparison, and
SDK-terminal completion. Reuse that experience, its Element interoperability
fixes and regression cases. Retain the Hub's native capability and store
compatibility gate: Hypha's full Apple SDK/passphrase-backed SQLite and session
vault are not a demonstrated replacement for Hub's Node crypto-only store.

Hypha exposes the local device's authoritative cross-signing status and peer
eligibility, rather than an own-device inventory with a selected peer's exact
fingerprint and durable trust result. The audited controller requires an existing
own identity and advertises SAS only. Separate post-login QR work is on a WIP
branch; it is not part of this checkout's pinned artifact.

A documented Element run completed SAS while the local device remained unsigned
by the current self-signing key. Protocol completion, pairwise peer trust and
server cross-signing status require separate assertions.
[Recorded live result](https://github.com/ZenithResearch/Hypha/blob/4f68131/docs/cross-signing-diagnosis.md#L95)

Hypha has no inspected UI/API for a targeted current-session room-key request or
human approval before forwarding. The Apple build recipe selects high-level
`matrix-sdk-ffi`, whose enabled feature set omits automatic room-key forwarding;
the separate crypto FFI enables it. Do not infer behavior from the other target.
No inspected test demonstrates requested forwarding in both directions.
[Build provenance](https://github.com/ZenithResearch/Hypha/blob/4f68131/Vendor/MatrixRustSDK/PROVENANCE.md#L36)

## Findings the Hub must address

1. **High: identity-verifying SAS can initiate private-secret exchange.** When
   the pinned SDK verifies its own account identity against the unchanged master
   key, it queues requests for missing cross-signing secrets and, if absent,
   the backup decryption key. Device-only SAS does not take this branch. Actual
   transfer additionally requires an own-account, SDK-verified requester and a
   peer holding the secret. This is conditional source behavior, not evidence
   of a live Hypha secret transfer. Enforce the intended policy inside the native
   layer before encryption; a parent seeing only an encrypted envelope cannot
   classify its inner purpose. Test the SAS-only milestone for unintended secret
   requests, responses and backup effects.
   [Completion and conditions](https://github.com/bananawalnut/matrix-rust-sdk/blob/d28c164ef37cd67723aa565bf5aec9c0cefc3bb8/crates/matrix-sdk-crypto/src/verification/mod.rs#L594)
   · [Secret response](https://github.com/bananawalnut/matrix-rust-sdk/blob/d28c164ef37cd67723aa565bf5aec9c0cefc3bb8/crates/matrix-sdk-crypto/src/gossiping/machine.rs#L390)

2. **High: automatic forwarding is broader than the proposed Hub policy.** The
   pinned gossip implementation can reshare to a device previously served an
   outbound session, including another user's device. Its standard request
   addresses all devices in the recipient account. This can be valid SDK
   behavior, but does not implement user-approved, targeted forwarding between
   verified own devices. Prove policy enforcement before native dispatch; test
   a previously served cross-account peer as well as an unverified own device.
   [Forwarding policy](https://github.com/bananawalnut/matrix-rust-sdk/blob/d28c164ef37cd67723aa565bf5aec9c0cefc3bb8/crates/matrix-sdk-crypto/src/gossiping/machine.rs#L766)
   · [Request targets](https://github.com/bananawalnut/matrix-rust-sdk/blob/d28c164ef37cd67723aa565bf5aec9c0cefc3bb8/crates/matrix-sdk-crypto/src/gossiping/mod.rs#L157)

3. **High: incoming consent loses the target identity.** Rust supplies sender,
   device and flow identifiers and can surface cross-user requests. Swift
   publishes a generic incoming state, displays “Another Hypha device,” and
   accepts the stored sender/flow without an own-account check. There is no
   evidence here of an actual wrong-device transfer. Hub must display and bind
   the exact account/device, Ed25519/Curve25519 keys, flow and credential generation.
   [Swift incoming state](https://github.com/ZenithResearch/Hypha/blob/4f68131/Sources/HyphaCore/MatrixRustSDKChatService.swift#L3273)
   · [Consent UI](https://github.com/ZenithResearch/Hypha/blob/4f68131/Sources/Hypha/HyphaSecurityBanner.swift#L168)

4. **High: Hub's installed adapter changes the HTTP transaction ID on retry.**
   `@vector-im/matrix-bot-sdk` 0.11.0-element.0
   `lib/e2ee/RustEngine.js:228` acknowledges native `request.txnId`, but calls
   `MatrixClient.sendToDevices`, whose implementation at
   `lib/MatrixClient.js:1839` generates a timestamp/counter ID. Preserve the native
   ID on the wire. Simulate server acceptance followed by a lost response and
   require the identical HTTP path/payload on retry. Existing room-message send
   idempotency does not prove this separate to-device path.

5. **Medium: declining an incoming request can fail invisibly.** Swift binds
   the pending request to Rust only on Accept. Earlier Decline calls cancellation
   without that active binding; Swift consumes the error and returns the UI to
   idle. Its cancellation mock is empty. Separate observing/cancelling a request
   from consenting to verification, and prove that the peer receives cancellation.
   [Cancellation](https://github.com/ZenithResearch/Hypha/blob/4f68131/Sources/HyphaCore/MatrixRustSDKChatService.swift#L3257)
   · [UI outcome](https://github.com/ZenithResearch/Hypha/blob/4f68131/Sources/HyphaCore/MatrixChatService.swift#L1370)

6. **Medium: listener and terminal-state handling leave gaps.** Initial sync
   precedes verification-controller installation; listener errors are suppressed.
   The retained Swift session is cleared after terminal actions without reliable
   rearming. Cancellation after challenge presentation and late callbacks can
   fail to update the UI correctly. Use a device-lifetime event owner and explicit
   per-flow generations/terminal states. Test cold start, sequential flows,
   remote cancel, expiry and late callbacks. No live cursor loss was demonstrated.
   [Startup](https://github.com/ZenithResearch/Hypha/blob/4f68131/Sources/HyphaCore/MatrixRustSDKChatService.swift#L1187)
   · [Session lifecycle](https://github.com/ZenithResearch/Hypha/blob/4f68131/Sources/HyphaCore/MatrixRustSDKChatService.swift#L3089)
   · [Callback handling](https://github.com/ZenithResearch/Hypha/blob/4f68131/Sources/HyphaCore/MatrixRustSDKChatService.swift#L3330)

## Qualification and reuse boundaries

The earlier methodless Element accept-event parsing and delegate-lock deadlock
fixes are useful regression cases. Keep diagnostics limited to allowlisted
stages and sanitized outcomes: Hypha records that broad crypto debug tracing
can expose backup/recovery material. Preserve Hub's existing missing-store and
identity checks rather than copying sign-in or abandoned-store cleanup paths.

Hypha's SAS coordinator tests inject callbacks; its live peer test exercises
ordinary cross-account distribution. Hub's native peer fixture likewise uses
Alice and Bob. Neither proves a verified same-account A↔B requested-forwarding
flow. Add exact request, encrypted forward, cancellation and resulting decryption
assertions in each direction, with denied device C and a previously served
cross-account device.

Hypha app code is AGPL-3.0-or-later; its pinned Rust SDK modifications are
Apache-2.0 with dependency notices. Reuse the SDK fixes and test knowledge with
appropriate attribution; do not treat wholesale Swift copying, the Apple binary
or store-format replacement as an established Hub integration.
[Licensing and exact SDK source](https://github.com/ZenithResearch/Hypha/blob/4f68131/THIRD_PARTY_NOTICES.md#L3)

The next slice remains the offline Hub native capability/store fixture. It must
also qualify no-master behavior, separate trust outcomes, absence of unintended
secret exchange, targeted forwarding policy and stable to-device transaction IDs.
Only then proceed with one sync owner and a read-only Devices view, followed by
SAS and user-approved room-key sharing. Existing sessions, keys and services stay
intact; old-message recovery remains excluded.
