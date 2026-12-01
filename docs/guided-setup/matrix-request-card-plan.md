# Structured Request cards in Matrix — draft implementation plan

Status: the repository-backed presentation foundation is implemented. Existing
admitted messages render through a shared Request card in Work and Matrix using
server-projected JSON with exact receipt/source bindings. The proposed custom
Matrix JSON wire extension below remains a draft; it is not enabled or silently
inferred from the readable body. See the [release audit](../hub-release-audit-2026-11-30.md).

The protected-preview Queue → Matrix → Work test is complete; see
[the preview evidence](website-queue-preview.md). Production forwarding stays
disabled. No paid SQL database is required.

## Intended presentation

Keep the floating Matrix window, MSN styling, room header, sender/time row and
message bar. Replace a recognized Request message's long metadata block with one
compact card:

- Header: request title and a small locally verified intake status, when known.
- Summary: organization and the submitted request text.
- Details disclosure: contact, scheduling preferences and source reference.
- Footer: Open request →, bound to the admitted Request in Work.

Show the text immediately; collapse supporting metadata. The card must fit the
narrow floating window and mobile viewport, allow text selection, and retain
keyboard focus and the user's scroll position. No accept, close, run or automatic
reply controls are added to chat.

## JSON transport proposal

Use a versioned application envelope inside the encrypted `m.room.message`
content. Retain `msgtype: m.text` and a readable `body` for other clients.
A proposed reverse-domain content field is `ca.zenith-research.request`.

```json
{
  "msgtype": "m.text",
  "body": "Deployment-map request from Example Studio: Please map our quote-request triage.",
  "ca.zenith-research.request": {
    "schema": "zenith.matrix-request-card.v1",
    "submission": {
      "system": "website",
      "id": "8614371c-0187-4744-8563-d4f9f1f04de9",
      "form": "deployment-map",
      "submittedAt": "2030-02-01T17:00:00.000Z"
    },
    "details": {
      "summary": "Deployment-map request",
      "description": "Please map our quote-request triage.",
      "organization": "Example Studio",
      "contactEmail": "requests@example.com",
      "preferredTimes": ["2030-02-05T09:00", "2030-02-05T10:30"],
      "timeZone": "America/Vancouver"
    }
  }
}
```

This is a proposed transport/display DTO, not a new ontology class or a committed
JSON-LD object. The admitted semantic object remains normalized `zn:Request`.
Its authoritative object ID, exact revision and JSON-LD file reference come from
the Hub repository, not from sender-provided JSON. Contact details do not prove
a Requester actor identity.

## Ownership and validation

1. The website validates the form and publishes one immutable versioned JSON
   submission to the selected delivery mechanism. Provider selection stays
   outside the card schema.
2. The persistent bot encrypts the whole message content, including structured
   fields. Nothing is added beside the encrypted Matrix envelope. It retains
   exact ciphertext, transaction, room, device and outcome through retries.
3. The Matrix adapter decrypts and validates the recognized field against a
   locally pinned, closed schema with UTF-8 size/depth/field limits. It returns
   an optional safe `requestCard` view alongside the unchanged text fallback.
   It never executes HTML, resolves arbitrary schema URLs or trusts publisher
   claims about admission, approval, identity or authorization.
4. An exact homeserver/room/event source match enriches the view with a local
   Request reference and Service status. Sender and time remain Matrix envelope
   facts. An unadmitted or unverified message cannot display a trusted Received
   or approved state solely because its JSON says so.
5. The UI library renders that view. Opening Work is ordinary navigation; it
   does not admit, accept or execute anything.

Existing text-only messages remain readable. An already admitted legacy message
can show a generic Request summary using its verified local record; its free
text is not parsed into authoritative company/contact fields. Unknown versions,
malformed payloads, redactions and unsupported content use a safe fallback.

## Compatibility work required before implementation

The current website lease parser is closed and accepts only `msgtype`, `body`
and its digest. The crypto worker currently encrypts a body string, and
`projectMessages` drops custom content fields. Adding JSON to just one layer
would lose information or break decoding.

- Preserve the current v1 relay and its immutable pending/completed rows.
- Specify a new content-capable envelope/version and its full-content digest
  with producer/consumer fixtures. Reuse an explicitly named deterministic JSON
  encoding; do not call it RDF canonicalization or a signature.
- Extend the worker's internal message-content operation while retaining the
  current body-string API. Keep the Matrix event type fixed.
- Retain validated submission evidence in an application-owned source binding,
  referring to the admitted exact Request revision. Do not duplicate semantic
  object fields as unrelated database authority.
- Add the optional card DTO to the conversation projection and cached view.
  Old clients continue receiving readable text.
- Do not rewrite, re-encrypt or resend an existing message during this upgrade.

Any larger message-size allowance needs an explicit reviewed limit. Existing v1
limits stay in force until the new envelope is qualified.

## Implementation sequence

1. Finish identifying and qualifying the no-new-database delivery path; keep
   production forwarding disabled and verify the actual account's costs first.
2. Review/pin the JSON schema, provenance rules, version transition and shared
   fixtures across website, bot, receiver and chat.
3. Implement the producer and bot/native-worker compatibility path behind an
   opt-in capability; keep old stored messages and journals loading.
4. Build `MatrixRequestCard` in `zenith-ui-deployment/src/MatrixChat` and compose
   it from `MatrixConversation`. Finalize and commit the library before
   vendoring it or committing Hub changes, per AGENTS.md.
5. Integrate the validated conversation DTO and exact local Request lookup.
6. Qualify one synthetic JSON submission through the protected preview, live
   Matrix and Work. Retain evidence separately from production activation.

## Acceptance

- One submission and its retries produce one Matrix event and one Request.
- JSON fields survive native encryption/decryption and retain a text fallback
  in clients that do not understand the card.
- A forged status, object ID, sender, edit or cross-room copy cannot bind to
  another local Request or gain approval/execution authority.
- Missing keys, redactions, malformed JSON, unknown schemas, control characters,
  oversized Unicode and interrupted sends fail safely without losing drafts.
- Old v1 messages, receipts and sessions remain usable.
- Keyboard and narrow-screen checks pass; refresh retains room, recipient,
  draft, selected Request and scroll behavior.
- Actual Service status and its checked time stay distinct from submitted text.
- No production forwarding, new paid database, Wallet signing or trust change
  occurs merely because this design is reviewed.

## Alternative transport boundary

Encrypted Nostr/Castalia delivery remains a separate proposal. Standard Nostr
event signatures and NIP-44 encryption use secp256k1; a post-quantum signature
inside an application envelope does not alone establish post-quantum
confidentiality. Inspect the existing Castalia contracts before choosing key
types or claiming support. Owner private keys must not be placed in Vercel.

Queue delivery needs a defined retention/expiry and acknowledgement policy.
Vercel function scratch files are not treated as a durable inbox. No new queue,
store, relay or cryptographic feature is selected by this document.
