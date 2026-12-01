# Hub responsiveness audit

## Scope

Audit the development Hub before connecting real Matrix intake to Service, Runtime
and Frank. Preserve setup, the activated database, saved connections, sessions,
device identities and key stores. No duplicate software or Devgraph lifecycle,
policy or data changes. No ontology or database migration.

## Findings and fixes

- Setup's catalog guard, catalog projection and setup read validated the repository
  separately. A combined read now derives setup and catalog from one fully validated
  snapshot. Later reads still verify stored bytes, projections and references.
- Settings started a GET every five seconds without waiting for an earlier GET.
  It now permits one status read and polls every fifteen seconds while visible.
  Local requests also coalesces status checks, with faster progress during actions.
- Work waited for optional installed-software inspection before showing its
  overview. It now publishes the overview first.
- Work and Settings share bounded in-memory display snapshots. Reads coalesce,
  subscriber cancellation is isolated, and mutation invalidation prevents an
  earlier response from repopulating the cache. No credentials are persisted.
  Cached display state never authorizes a mutation.
- The global Hermes UI stays in the root layout; its status polling pauses while
  hidden. Navigation to local requests uses the client router.
- Cold-start readiness probes retain exact repository/server identity checks and
  allow an explicit bounded startup timeout. This is not a service-speed claim.

## Evidence

- Baseline isolated validated database status: 506, 521, 524 ms after opening.
- Combined validated setup/catalog read: 518, 534, 530 ms. This replaces repeated
  full reads in that path, not every API call.
- Warm browser navigation after a clean preview reload: Work to Settings 884 ms;
  Settings to Work 139 ms. The unsent Hermes draft stayed visible.
- Some background Matrix/service checks still take seconds. Both drives are
  nearly full; development compilation and storage remain constraints.
- No Matrix message was sent and no Service Case created by this audit.

## Validation

108 application/catalog/Hub fixtures passed; one offline Runtime fixture skipped
because its wheel closure was unavailable. TypeScript passed. New regressions
cover read coalescing, cancellation, mutable-result isolation, expiry, failed and
incompatible reads, invalidation races, and tampered stored objects still failing
validation on a later read. Live delivery is a separate acceptance gate.

## Data-root continuity correction

The first restored server was using the older external walkthrough root. The
newer existing root under the user's Application Support directory contains the
qualified Matrix device CPCGUANGQK, three saved connections, the reused Process
software binding and the completed/closed local Case. The audit verified both
repository identities before switching the launcher back to that newer root.
Neither database was merged, replaced, migrated or deleted. The old walkthrough
root remains available independently.

This was a launcher selection error, not evidence that Frank, connections or
the completed Case had disappeared. Always verify repository identity, selected
Matrix device and retained workspace before selecting a data root for launch.

## Loading and installation presentation

Settings retains its title and back navigation even before a snapshot arrives.
Work's optional inspection state is an additive, non-persisted presentation input:
pending and failed inspection are distinct from verified absence. Existing callers
may omit it. No HTTP schema, object definition or stored Case changes.

The request-page return navigation also preserves the shared HUD. A live return
with cold data took 7.4 seconds to load its Settings data, retaining the unsent
draft; the title/navigation shell now appears independently of that data check.

## Final current-root browser check

On the corrected current database, warm Work to Settings took 164 ms and Settings
to Work took 190 ms. The unsent Hermes draft remained identical in both directions
and was cleared after the test. The final Work screen also read back Service
Management and Frank as Installed / reused, the existing Devgraph as Ready, and
the saved Runtime connection as unavailable. No new run or request was dispatched.

Final distinct focused coverage: 150 passed, one offline Runtime qualification
skipped. TypeScript and patch whitespace checks passed after the last changes.
The connected-requester plan is prepared; actual Matrix intake/reply is not yet
implemented or live-qualified by these changes. The room/workflow selection is
pending before live qualification.
