# Hub staging consolidation — 7 December 2026

Integration branch: `codex/hub-staging-20261207` in both Lightweight Hub and Shared
UI. This is a staging integration, not a merge to main or a new production grant.

## Sources retained

All 19 fetched Hub remote branch tips and all seven Shared UI remote branch tips
are incorporated by ancestry. Local follow-ups remain on top:

| Work | Staging treatment |
| --- | --- |
| Request intake, request cards, snapshot/read caches and navigation continuity | Already in the newer local Hub candidate; retained |
| Request-to-Case and Case/Matrix integration PRs | Retain the reviewed source snapshot and its later SOP, planning, navigation and Settings additions; join the older PR history without replacing newer source |
| Infrastructure ontology PR | All 29 feature paths present, 21 byte-identical to its original feature commit and eight with later application changes; join history while retaining current source and verify the infrastructure suite |
| Earlier substrate/provider-delivery proposal PR | Retain the three proposal documents, visibly marked as historical review material |
| Ephemeral Queue credential PR | Merge the optional transport-credential path and its regression test into current setup code; preserve the newer UI provenance and original file-custody path |
| Dashboard/sidebar and Settings icon/layout work | Retain the verified local Hub and Shared UI commits |

The source-snapshot join matters: commit `8dc0d7a2` imported the prior Case release
tree plus 32 staged follow-up paths instead of retaining the complete earlier PR
ancestry. Restoring the older PR tree would remove subsequent work. The staging
history now explicitly records that incorporation. No earlier branch is deleted,
force-pushed or declared user-accepted.

## Usability corrections

- Saved Hermes configuration offers **Start Hermes** when its managed connection
  is stopped. It reads current setup and opens the existing reviewed Start action;
  starting still requires explicit Apply. External connections offer a check.
- The cloud welcome's **Configure Hermes** action is independent of Requests
  preparation and retains the original cloud presentation.
- Settings app, identity, task and check selection stays usable during status
  reads. A mutation or active review still locks the reviewed selection.
- Refresh is a read rather than a setup-wide mutation/invalidation cycle. Cached
  display state stays visible; visible-page polling awaits the actual read and
  uses a thirty-second interval. Cached display is never execution authority.
- Hermes configuration can hydrate from the existing bounded in-memory status
  cache while current checks run.
- Frank's role is **Dispatcher & coordinator**; Process Runtime's role is
  **Workflow state & execution**. This does not activate a coordinator profile.

## Evidence and limitations

Shared UI typecheck, build, source verification and eight navigation/control
checks passed. Hub typecheck and production build passed during preparation.
The final Hub suite has 104 passing checks and one existing offline Runtime wheel
skip. Fourteen Infrastructure checks and 39 provider activation tests passed.
The design verifier retains its 32 checks and historical ledger chain; additive
staging ledgers account for newer navigation, UI and provider hashes.

The full reachable-history secret review found 28 historical false positives:
source expressions, a session storage key, a pinned source commit, SHA256
fingerprints and the ontology domain key `zn/vocabulary`. `.gitleaksignore`
records only those exact immutable finding fingerprints. It excludes no rule,
whole path or future commit. Shared UI's full history scan found no secrets.
The final scan/build/browser and hosted CI results belong to the staging handoff;
earlier passing checks alone do not establish those results.

Existing Case-reader software-only requalification and Procedure owner/new-ID
commissioning gaps remain open. Source consolidation does not grant authority or
make those paths ready. The separately paused SOP goal and later owner-component
drafts are not resumed. General named Hermes profile provisioning and the
coordinator-profile plugin remain design work.

Production website forwarding stays disabled. No Runtime, Service, Frank,
Matrix, Wallet, Devgraph, owner identity, room, key store or business record is
replaced by this integration. A frontend/operator restart uses the existing Hub
root; any optional connection start remains a distinct reviewed operation.
