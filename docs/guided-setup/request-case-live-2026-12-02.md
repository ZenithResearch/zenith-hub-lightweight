# Reviewed synthetic Request → Case qualification — 2 December 2026

The immediate milestone was exercised through the Hub UI using the existing
protected-preview website Request `ZN-WEB-20261130-C`. This check creates no
company SOP and qualifies no production execution.

## Observed flow

1. The saved Hub launcher was no longer running. Restarted it with Node 24 against
   the existing activated database, without a migration flag, reinstall or change
   to its configuration. Database readiness succeeded.
2. Selected the retained synthetic website Request in Work → Requests. Service
   reported intake at version 1. The other existing Request remained separate.
3. Prepared an explicit synthetic-only qualification, acceptance and obligation.
   The first unsigned review expired without effects. After the user's approval,
   refreshed the same Request/scope into a fresh review; the server allocated the
   final unused Case ID. The new review was applied once.
4. The UI showed **Case created**, Service Request accepted at version 4 and
   retained receipts for all three commands. The resulting Case is
   `case-4492eb00-03e4-4b23-9a28-63c0914e166a`.
5. Reloaded the page. The selected Request, linked Case and exact stored Case
   object reference at revision 1 remained present. The receipt explicitly
   records an open Case without a plan. This remains a creation receipt; a
   dedicated authorized live Cases collection/detail API is separate work.
6. A read-only Hub API check confirmed complete conversion, three retained
   receipts, no pending Case review and the unchanged second Request at intake
   version 1 with no Case.

The obligation is limited to verifying this synthetic Request-to-Case handling.
No customer engagement, SOP/plan selection, Runtime or Frank execution, Case
closure, requester reply or Matrix write is included.

## Preservation evidence and limits

The database still reports schema version 5, the same repository and trusted
ontology definition-set identities, five profiles, four connections and two
installations. There was no configuration migration or replacement installation.
No password, session, device-trust, room membership or key-store reset operation
was performed. Normal background service activity is not a byte-identical store
backup comparison. Devgraph received no operation, and production forwarding was
not enabled.

## Independent isolated checks

- Node 24: all nine `case-conversion.test.mjs` regressions passed, including exact
  lost-ack recovery/restart, duplicate apply, expired/fabricated reviews,
  stale-version rejection, immutable projection validation, paused receiving,
  old receipt-only decoding and independent review cancellation.
- `tests/requests/qualify-cases.mjs` passed against reused installed Service
  software in disposable storage: open Case, no plan, exact retries, revoked
  temporary permission, unchanged receiving grant, no Runtime/Frank and zero
  Matrix traffic or live-store mutations by that qualification.
- Node 20 could not load node:sqlite; tests were rerun with the documented Node 24.
- Documentation whitespace checks passed. These checks do not qualify Anima
  branding execution, complete Cases UI, production authority or capacity.

Next scope: [Cases collection and inspection](cases-view-plan.md), with exact
store-qualified identity, no-plan details and a later graph of retained plans.
Broader dependency work is in the [consolidated procedure plan](../dispatch/dispatcher-case-dag-plan.md).
