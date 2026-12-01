# Hub release audit — 30 November 2026

## Scope and release order

This is a source, fixture, build and local UI audit of the request-intake checkout. It is not an independent penetration test or a production execution qualification. Preserve the existing activated database, catalog, Matrix devices and encryption stores. Devgraph remains independently running; production website forwarding remains disabled.

1. Review and merge the shared UI branch first. It contains the accumulated Settings, Matrix messaging and Requests presentation, followed by the sidebar and Request card changes. Main is an ancestor; no history rewrite is needed.
2. Review and merge the Hub request-intake branch against the unchanged current Hub main. Import exact committed UI sources and retain their per-file hashes. Include Requests tests in CI.
3. Require source, catalog, contract/design, fixture, typecheck and production-build gates on the published candidates. Do not merge unrelated open PRs or treat local tests as remote CI results.
4. Launch with the existing database-aware CLI and activated root. No schema migration is introduced by these navigation and presentation changes. For a different/legacy root, use the existing explicit migration plan/apply/recovery flow.

## Findings and resolutions

| Finding | Resolution and qualification |
| --- | --- |
| Legacy reuse defaults appear as permanent app names | Alias only exact known default labels to canonical names in the display projection. Custom labels, object identities and stored setup remain unchanged. |
| Work and Settings navigation is scattered | Shared responsive sidebar gives stable Work, Requests and Settings links, a current-page marker and keyboard skip link. Client navigation keeps the global widgets mounted. |
| Local demo is easily confused with live setup | Move the demo under Development tools, describe its separate example data and use review wording for connection links. Completed Hermes/Matrix setup can collapse; unresolved dependencies remain counted. |
| Website Requests are a long Matrix text block | A shared card consumes server-projected JSON from the locally validated received Request. Work and room views show its exact object revision; details are collapsible. |
| A message could claim it was admitted | No sender-supplied status, object ID or custom JSON is trusted. Cards require the exact server/room/event, sender, timestamp and full body to match a validated local receipt. Pending, edited, removed, ambiguous or unmatched messages remain text. Lookup failures preserve ordinary chat. |
| An explicit connection file silently selects the default user database | Standalone registries stay standalone unless an application root/mode is explicitly selected. Application mode rejects a different registry path. The original five failing resource fixtures exposed this on a configured Mac; no live graph was mutated. |
| Requests tests were absent from the main CI workflow | Add the fixture suite and its Python checks with bounded Node concurrency. |

## Contract and ontology alignment

The semantic object remains normalized `zn:Request`. The card is a display DTO, not an ontology class, new status authority or inbound command. Its ID, title, body, receipt time and exact object version come from the repository-validated application record. The original JSON-LD revision and Service receipt remain authoritative. Room-backed `zn:Inbox` membership and source identity continue using the pinned contracts already implemented on this branch.

The existing encrypted `m.text` transport, readable body fallback, transaction IDs, retry journals and stored ciphertext are unchanged. This slice does not add the proposed custom Matrix JSON wire extension: the room card is enriched from the existing admitted receipt, including messages already delivered. Dedicated company/contact/scheduling fields require a separately versioned producer/relay/encryption contract; they are not inferred as authoritative facts from free text.

## UX and security acceptance

- Navigate Work ↔ Requests ↔ Settings without remounting the global Hermes/Matrix widgets.
- An exact Request link selects that receipt, including when Requests is already mounted; refresh retains the selection.
- Preserve Matrix room, recipient and window continuity across refresh, and unsent drafts across client navigation. Unsent drafts remain memory-only; a reload warning protects them. Receipt authority and message bodies are not added to browser storage.
- Check compact/mobile layout, keyboard navigation, readable card details, and Matrix room rendering.
- Exercise forged fields, wrong source binding, same-body edits, redaction, duplicate matches, malformed optional cards and reader failure with fixtures.
- Confirm the existing five instances, two received Requests and connection bindings survive the Hub restart.

## Validation

Baseline: 319 application, object-store and request-intake tests passed. The initial broad run found five resource-isolation failures; the fix passes the focused resource suite. Source hashes and the isolated production build passed. The broad rerun passed 339 tests with four explicit skips; the additional activated-registry negative test also passes. The Requests Python suite passed 21 checks. The main Python suite passed in an isolated environment with the pinned test requirements (71 checks, one skip). Final build/UI and preservation results are recorded below when complete.

## Remaining limits

Persistent Runtime and Service Management can be live while rejecting execution readiness. Default-deny authority, closed new-run admission and Frank actor/provider configuration remain unfinished for live production execution. The isolated development Case closure is separate evidence. Do not present it as completed company setup.

Disk space remains critically low. Large package/weight downloads and container builds are excluded. Live status checks can take several seconds under repository and polling load; this audit does not claim a complete performance rewrite. Matrix delivery and encryption state are preserved, not re-provisioned or live-message tested in this slice.

## Final local evidence

- Application/object/intake baseline: 319 passed. Final complete Requests suite: 181 passed; final targeted source/card/navigation checks: 40 passed.
- Hub/setup/Matrix/deployer/catalog suite: 339 passed, four explicitly optional checks skipped. The added activated-application/foreign-registry rejection is separately qualified; the resource suite passes all nine checks.
- Python: 21 Requests checks passed; the pinned isolated main test environment ran 71 checks successfully, with one skip. The base interpreter lacked PyYAML, so its initial run was not accepted as passing.
- Normal and isolated production builds passed. Normal and standalone object and setup HTTP smoke tests all passed on disposable stores/ephemeral ports. Source provenance and catalog checks passed. The design gate has 32 checks; the contract gate remains separate fixture evidence.
- Build output is about 82 MiB standalone and contains no matched credential directories, live SQLite databases, environment files, PEM/key files or Wallet files. Turbopack still reports 23 dynamic-filesystem tracing warnings; these are not a clean-warning or production penetration-test qualification.
- Desktop and 390px navigation were inspected. Mobile document width equals scroll width (390px); the sidebar becomes a 58px top navigation and the 358px chat stays within the viewport. Keyboard End from the HUD opens its inbox control.
- Both existing encrypted website messages rendered as local receipt cards. Links selected each exact Request, including a query change while Requests was already mounted. The floating room and an unsent synthetic draft survived client navigation; window, room and Request selection survived reload. No message was sent during this audit.
- The original five instance IDs, two received Request IDs/commands/revisions, connection registry, repository, catalog and Matrix device identity are preserved. The setup document changed only its revision and normal Matrix directory observation timestamps; there were no semantic application-record writes after the pre-restart generation.
- Devgraph retained listener PID 55579 through the Hub-only restart. No Devgraph write, new grant, credential reset, replacement install, production forwarding activation or ontology edit was performed.

## Publication status

Hub main was checked live at `35d5894e3c85122250f4848ea265ec8772039c32`; UI main at `aebc788008fcbf83d2550c6ca89e82e78483468d`. Both are ancestors of the local candidates. No current UI PR exists. Hub's other open PRs (#1, #12 and #18) are outside this release and must not be merged implicitly. The local candidates still need branch publication, PR review and CI against their final commits before a main merge.
