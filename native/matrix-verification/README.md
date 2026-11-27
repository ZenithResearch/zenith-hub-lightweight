# Native Matrix verification candidate

This source extends the official Node crypto binding with SAS and explicitly
approved, targeted room-session forwarding. The pinned upstream cryptography and
SQLite implementations remain the owners. See
[the Hub implementation](../../docs/guided-setup/matrix-messaging-implementation.md)
for the flow, policy boundaries, exact commands and qualification limits.

`source.json` pins the upstream Git commit and crypto source archive hash.
`extension.rs` supplies the additive N-API methods. The explicit build script
applies three narrow account-secret policy changes before compiling in ignored
`.native-sources/` storage. The dependency lock must retain all original versions.
The generated manifest binds the artifact to the current extension and build
script hashes. This is a development candidate, not a production runtime release.

The official Matrix Node binding and Matrix Rust SDK are Apache-2.0; their
copyright/license notices remain in fetched source. The accompanying LICENSE retains the upstream Apache-2.0 terms; it does not
change the Hub application's license or separately license the new Hub integration
code. No Hypha application source was copied.
