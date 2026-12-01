# Floating Matrix conversations

The user explicitly approved message history, sending and persistent encryption
keys for the Hub Matrix device. Chat remains inside the existing floating window;
the room/space list and Settings account controls keep their existing owners.
Hermes is independent. No room message is sent just by opening or reading chat.

## API and account binding

`POST /api/matrix/conversation` accepts the closed
`zenith.hub-matrix-conversation-action.v1` shape:

- `timeline`: `instanceId`, `roomId`.
- `send`: those fields plus `binding`, `message` (1–4,000 characters), and
  `transactionId` (`hub_` plus a UUID).

Both require the local operator origin and existing Matrix CSRF session. The
server resolves credentials privately, verifies whoami, device, joined membership
and permissions, and binds the response to the endpoint/account/device and exact
credential generation. The browser validates the same target before display.

`zenith.hub-matrix-conversation.v1` returns that binding, identity, encryption,
canSend, cryptoError, observation time and at most 50 projected messages. Redacted
messages become notices; text is rendered as text, never server-supplied HTML.
Room-list evidence and legacy setup probe flags do not authorize chat sending.

The selected timeline refreshes every five seconds only while open and visible.
Drafts are room/account scoped and memory-only. Send requires fresh evidence; the
server rechecks permission and encryption immediately before transmission. An
unknown result retains the exact ciphertext and Matrix transaction ID in a
private journal. Only explicit Retry repeats that same request. A successful
journal drops message content and retains the result ID and digest.

## Encryption and private storage

The maintained Element Matrix bot SDK supplies its Rust-backed Megolm client;
no bot membership/command loop is started. Native crypto runs in a supervised
child process. Its HTTP is proxied through the existing DNS-pinned, redirect-free
Hub transport with a narrow protocol allowlist. Native code is never browser-side.

`profiles/matrix-chat/native-crypto.json` pins crypto-nodejs 0.7.0 official release
assets by platform, bytes and SHA256. SDK 0.11.0-element.0 is exact in package-lock.
Node 24 or later is required.
`npm run matrix:prepare` explicitly verifies/installs the project-local binary
before use, including CI with npm install scripts disabled. Chat itself never
downloads a runtime or changes global software. Unsupported platforms fail closed.

Storage beneath the existing setup root:

- `credentials/matrix-clients/<identity>/identity.json`: exact endpoint/user/device
  binding and public device identity.
- The same directory's `crypto/`: persistent native SQLite room/device keys.
- `sync.json`: delivery cursor, acknowledged only after processing to-device keys.
- `owner.json`: one active worker per store; only a dead owner's lock is reclaimed.
- `credentials/matrix-send-journal/<identity>/`: explicit-send retry records.

Identity is hashed from endpoint/user/device. Directories are private (0700).
Existing session handles and account/device IDs remain unchanged. Opening an
externally imported client session does not clone its device: encrypted chat
requires a Hub-owned device. Missing stores with already-published keys fail
closed; the Hub never silently resets or replaces that identity. Operational
crypto files are not ontology objects and require no database schema migration.
Preserve these files with the private setup root; losing them may lose decryption
access. Do not publish them in repository artifacts, logs or screenshots.

## Limits

The current window reads recent messages, sends text, and shows undecryptable
history honestly. It does not implement older-page pagination, attachment uploads,
SAS/cross-signing verification, encrypted backup/recovery import or automatic
room-key migration from other clients. Older messages require their keys to have
reached this device. Unavailable keys never trigger a plaintext fallback. Matrix
conversation content is excluded from the Hermes MVP page-context bridge.

## Validation

Routine tests use disposable local protocol fixtures, never existing rooms.
They cover origin/credential isolation, membership, session replacement, encrypted
fail-closed behavior, idempotent and ambiguous sends, redactions/edits, text-only
rendering contracts, response identity, native binary integrity and page-context
exclusion. Native Mac arm64 tests encrypt/decrypt real Megolm, reopen the SQLite
store, retain device identity, reject a simultaneous owner, reject missing
keys and prove an idle crypto worker does not keep its owning Hub alive. Production, standalone and development HTTP checks exercise the actual
route, native worker, encrypted send/read and key continuity across restart.
Other pinned operating-system binaries have not been locally qualified.

Earlier live Mac arm64 qualification, before the authorized send below: the existing Gabriel Hub session and encrypted
room opened in the floating window, native device keys initialized, and Send
became available for an unsent draft. Three older encrypted events remained
undecryptable because their room keys are not on this device. The existing
account and encrypted store reopened after a drive-unmount interruption; the
unsent browser draft survived. That draft was cleared. No live test message was
sent. Existing installations, profiles, connections and Matrix account/selection
bindings compare unchanged against the pre-change private baseline.

## Rooms and direct messages

The floating window separately lists **Direct messages** and **Rooms**, with the
existing spaces carousel filtering group rooms. Direct status comes from this
account's Matrix `m.direct` data; member count and application labels do not define
it. A failed account-data read is shown as unverified, never verified empty.
The protocol is the [Matrix Direct Messaging convention](https://spec.matrix.org/latest/client-server-api/#direct-messaging).

The **+** control opens three small forms in the same window: **New message**,
**Create room**, and **Join room**. New messages take a full Matrix user ID. New
group rooms take a name and up to 20 optional full Matrix IDs to invite; this
shortcut creates private, invite-only, encrypted rooms. Existing Settings controls
retain advanced room configuration. Joining accepts a full room ID or alias;
verified invitations also have a **Review join** action in the list.

All creation, joining and invitation effects use the existing persisted
`/api/matrix` review/apply contract. Review alone sends no invitation. The user
confirms the recipient or room before applying. No welcome/test message is sent.
New DMs reuse a verified existing encrypted DM where possible; otherwise
`createRoom` uses `is_direct`, the named invitee and explicit encryption. Unrelated
`m.direct` mappings are merged from a fresh read, never replaced by a one-room map.
Accepting a genuine direct invitation records its actual inviting user.

The controller retains a created room ID before subsequent account-data writes.
A failed mapping step stays partial and blocks unchecked replay. After the user
reconciles the retained outcome in Settings, a new review for the same recipient
resumes that exact retained room and its mapping instead of creating another.
Unknown network outcomes offer **Check result**, which reads retained operations
and never automatically repeats a creation. Existing room/account identifiers,
credentials and database owners remain unchanged; no ontology changes or schema
migration are required. Pending setup reviews remain accessible in Settings.

Qualification adds room/DM discovery and projection tests, closed and bounded
recipient inputs, mapping preservation/reuse, genuine incoming DM invitations,
alias joins, partial mapping recovery and existing account isolation. A real
native-crypto fixture has two different Matrix users/devices exchange encrypted
messages in both directions. Production, standalone and development HTTP checks
cover reviewed room invites, DM creation/reuse and encrypted message send/read.
All write qualification uses disposable fixtures; no live room, invitation or
message is created for these checks. Cross-client account-data writes use Matrix's
last-write-wins protocol; the immediate fresh merge cannot provide a server-side
compare-and-swap guarantee against another client writing at the same instant.

Independent discovery/account-data reads run concurrently. Slow refreshes recheck the account before publication, retain original per-room timestamps, and omit expired room, DM-map or invitation evidence. The UI permits a bounded longer refresh instead of reporting a premature timeout; stale evidence does not authorize new chat actions.

## Stable directory and message bar

The floating messenger always keeps one message bar visible. When no chat is open, a compact room dropdown beside **Send** selects the
message recipient without changing the displayed directory. Clicking a directory
room remains the explicit way to open its chat. Send remains
disabled until the selected conversation passes the existing fresh account,
room-membership, permission and encryption checks. Text typed before choosing a
room moves into that room's draft; existing room drafts are kept during refreshes.

Background refreshes retain the last directory and open conversation. A stale
list is labelled as saved while revalidation runs; it is not proof of current
membership or permission. Failed transport reads retain the UI, while an explicit
sign-out, disabled connection, changed endpoint/account/device or mismatched
verification removes the corresponding cached directory. New room creation and
invitation actions still require live verified discovery.

A bounded, versioned `sessionStorage` presentation cache restores the pinned
window, room/space selection, separate message recipient and directory on a browser reload in the same tab.
It expires directory data after 24 hours, tolerates blocked browser storage and
never stores credentials, CSRF tokens, messages, encryption keys, send attempts or
permission bindings. Draft text stays in component memory, not browser storage.
The cache is a convenience view, not part of the application database's authority;
no stored connection, ontology or database-schema migration is introduced.

## Authorized live follow-up, 2026-11-26

A labeled test message was sent once to the existing **hello world** room from
the floating directory's message bar. Choosing its recipient did not open the
chat. The homeserver retained an `m.room.encrypted` Megolm event with no plaintext
body, and the existing Hub device decrypted the exact test text. Refreshing the
directory and reloading the whole page retained the pinned window and selected
recipient, with the directory still open. The test message was left in the room;
no test room, replacement account or encryption identity was created.

Three older messages remain undecryptable. Their encrypted envelopes identify
two other sending devices; the current device's own new messages are readable.
The existing current crypto store is ready. A read-only backup discovery returned
404 `M_NOT_FOUND`, and no cross-signing master identity was returned. The current
Hub integration does not yet implement verified-device historical key requests
or backup recovery. A password reset or successful login does not itself supply
those historical room keys. See the Matrix specifications for
[key requests](https://spec.matrix.org/latest/client-server-api/#key-requests) and
[encrypted key backups](https://spec.matrix.org/latest/client-server-api/#server-side-key-backups).

An older Hub crypto store is preserved separately. The current pinned reader
rejected a private offline copy during initialization with a missing `user_id`
field. Its contents have not been qualified for historical recovery. Original
database and WAL hashes remained unchanged, and the temporary copies were removed.
No keys were exported, imported, replaced or published by that inspection.
Further recovery requires a compatible reader for preserved keys or a surviving
original client with the necessary room keys, followed by a reviewed import or
verified-device flow. Creating a new empty backup would not recover old keys.

These checks used the existing account and room. Existing sessions, service
processes, connection bindings and data were retained. No runtime code change was
needed for the successful send and refresh test.

## Clearing irrelevant unavailable history

The warning offers **Clear unavailable history** when the current encrypted
conversation works. This dismisses only the unavailable event IDs currently in
view, scoped to the endpoint/account/device/room in the existing per-tab UI cache.
No event is redacted and no keys or server history are removed. Refreshes retain
the choice. A newly unavailable message still appears; an old dismissed event
becomes visible if its keys later arrive and it can be decrypted. Current crypto,
authentication and delivery errors remain visible and cannot be dismissed through
this action.

Matrix supports room-key sharing among verified devices in either direction.
The Hub needs an explicit verified-device/history-recovery flow, and compatible
crypto bindings, before offering that control. Each device retains its own
identity. This presentation cleanup does not prevent later recovery or sharing.

Live cleanup qualification: the three unavailable entries were dismissed in the
existing Hub tab. The three readable messages remained, and both a conversation
refresh and a complete page reload retained the cleaned view. No Matrix redaction,
message deletion or key-store operation was used.
