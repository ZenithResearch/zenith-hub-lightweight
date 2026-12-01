# Connected requester delivery: first bounded implementation

The existing local example already demonstrates ServiceRequest, Case, approved
plan, Service handoff, Runtime/Frank execution, verified output and reviewed Case
closure. It reuses installed software in private development databases. It does
not yet receive a Matrix request or deliver the result to its requester.

## Scope

Use an explicitly selected Matrix message in an operator-selected joined room.
Never watch all rooms or treat message text as authority. Start with the existing
fixed hello hub to HELLO HUB development recipe. Another input mapping or process
must be explicitly supported by its pinned recipe. Confirm room/workflow before
live intake or reply.

## Implementation order and ownership

1. Select and review intake. Browser submits connection, room and event IDs, never
   authoritative body or sender. Read through the existing Matrix/crypto owner;
   validate account, device, membership and decrypted text. Review exact sender,
   text, pin and development scope. Reject unsupported, redacted, edited,
   unavailable or oversized content and avoid processing the Hub's own replies.
2. Retain one source binding in the Hub repository before Service mutation: exact
   endpoint/account/room/event identity, content digest, process pin, review and
   deterministic action/request/Case identities. Duplicate admission returns the
   original binding. A changed source requires explicit disposition. Service owns
   its ServiceRequest and Case; Hub must not introduce a parallel Case authority.
3. Reuse inspected software and the existing Service, Runtime and Frank public
   interfaces. Retain exact command bytes, idempotency keys, handoff, claim/fence,
   journal and receipt. Never fall back from production to development authority.
4. Review Case closure separately from execution success. Recheck owner evidence
   and bind exact Case version, receipt and output digest. Recover uncertain
   closure with the original intent.
5. Review requester delivery only after verified closure. Show exact original
   room/account/event and response text derived from committed output. Reuse the
   existing encrypted send owner and transaction journal; no second sync consumer
   or direct bypass. Unknown send outcomes recover the same transaction.
6. Show one retained request in Work with intake, Case/run correlation, verified
   output, closure and delivery tracked separately. Navigation/reload dispatches
   nothing. Missing prerequisites link to the correct Settings section.

## Acceptance

- No duplicate installations, rooms or devices; preserve all key stores and keep
  Devgraph running and unchanged.
- Unreadable or unsupported input creates no ServiceRequest.
- One reviewed source event produces one request, Case, handoff, run and output
  across duplicate clicks and lost replies.
- Source edits cannot silently change an admitted input.
- Execution success does not close a Case or send a requester response.
- A reviewed reply targets its original account/room/event through normal crypto;
  refresh or navigation cannot send it.
- Fixture interruption gates cover Service acknowledgement, execution receipt,
  closure acknowledgement and Matrix acknowledgement, followed by owner readback.
- Retain selected request and drafts across navigation; transient health failures
  cannot erase recovery state or imply that installed software is absent.
- Live evidence correlates event, Service/Case/run/receipt, closure and reply IDs
  without tokens or raw keys. This is separate from fixture/source validation.
- Production authority, arbitrary workflows and reverse device-key sharing remain
  separately qualified capabilities.
