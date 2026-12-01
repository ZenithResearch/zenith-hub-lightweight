# Configuration overview and evidence contract

This implements the approved overview/inspector design with the later audit corrections. The alternative guided concept remains design reference only: there is no active task selector, global receipt-ready banner, universal four-step wizard or invented worker-binding action.

## Navigation and ownership

Continue opens /hub/requests directly. Legacy /hub bookmarks redirect there. Legacy /hub?matrix=INSTANCE still targets the exact Matrix configuration. The sidebar contains Requests, Configuration & settings and Help. Configuration groups Apps & services, Request intake and Monitoring history. The existing Local process demo stays explicitly linked with separate example-data wording; verified Devgraph read access retains its existing service link. Existing API/worker code and useful underlying routes remain; the duplicate Work service list is not a sidebar destination.

The compact table groups by catalog descriptor for presentation only. The inspector selects the exact instance or inspected software copy, preserving IDs, custom labels and separate health evidence. One successful connection does not establish health of every instance. A failed copy inspection retains earlier copy IDs as stale; unknown inspection blocks install suggestions for Process software. No placeholder Frank instance is created.

## Per-app evidence

| App | Separate observations | Supported next action |
| --- | --- | --- |
| Hermes | Local installation/external ownership; saved provider/model; API health/capability; configuration-bound successful test reply and time | Open existing Hermes configuration/provider and test controls |
| Matrix | Homeserver connection; account authentication; exact account/device and per-room encryption checks in existing Matrix controls | Open exact Matrix instance configuration and the retained floating room/device UI |
| Service Management | Saved endpoint; API liveness; reported Service readiness; receiver status owned separately by each inbox | Edit/check existing connection or open Request intake |
| Process Runtime | Saved endpoint; liveness; native readiness; sanitized reported reason | Existing reviewed lifecycle/connection controls; native owner configuration for admission |
| Frank | Exact inspected installation; generic worker health and actor/provider registration are unqualified | Supported owner configuration guidance; no fake daemon or worker-binding control |
| Devgraph | Existing external connection and checked read access | Open existing service; scoped writes remain independent |

A false applicationReady value does not imply a specific admission policy. Only the sanitized native readinessReason is displayed. Disabled, stale, unknown, known unavailable, incomplete setup and current readiness are distinct. API capability discovery is not a Hermes model reply. A historical valid test remains historical evidence, with a prompt to test a new reply. /versions and /whoami are not room-decryption checks; importing a token does not import another device’s key store.

## Intake and consequential controls

Room creation/registration and receiving activation are independent. Request intake continues to show each inbox’s actual receiver state and existing exact room/operator/device reviews. Nothing in this redesign creates a receiver permission, changes a cursor, accepts a Request, starts execution or enables website production forwarding. Hermes, Runtime and Frank remain optional for receipt.

Read-only refresh does not fabricate a mutation review. Writes retain the existing supported review/apply, revision, expiry, ownership and recovery contracts. Production Runtime admission and Frank actor/provider configuration are not provisioned by this screen. Installation/start/configuration remain separate actions.

## Compatibility and migration

No ontology or database schema changes and no data migration are required. The Hub overview adds optional presentation/evidence fields and retains existing resources/actions and exact identifiers. Old snapshots without reply proof remain readable and show inference as unverified. The reusable UI retains its older props while adding the compact configuration view. Historical input ledgers remain unchanged; configuration-inputs.json pins this follow-up against presentation-inputs.json. Reusable components are committed in zenith-ui-deployment before Hub import, with exact source hashes.

## Acceptance checks

Focused regressions cover Runtime/Service projection agreement; stopped/disabled/stale/unknown and failed authentication; API health without inference proof; Matrix authentication without room-key claims; Frank without fabricated worker readiness; multiple saved instances and copies; failed-inspection retention; read-link safety; unsupported controls; preserved Request rendering; and no mutation during render. Browser checks cover responsive navigation, app/entry selection, actual Matrix configuration, receiver settings and retained floating chat. Source/type/build results are recorded at delivery.


## Qualified result

- UI library build, source provenance and eight Request/manual tests pass.
- Hub suite: 98 passed, zero failed; one optional native Runtime wheel-closure test skipped because its offline artifacts were not configured. The suite includes the actual configuration page's Matrix entry point, not only its view model.
- Type checking, exact imported-source verification and 32 design checks pass. Production build passes with the same 23 dynamic-filesystem tracing warnings.
- Live browser: compact desktop overview/inspector, exact Runtime/Frank/Matrix checks, existing Matrix account/device controls, receiver state, Monitoring history, and a 390 px layout without horizontal overflow. Apps, intake and monitoring links remain visible on mobile.
- The Requests room remained selected in the floating chat during navigation. A synthetic unsent draft survived navigation and was cleared without sending. Existing request rows remained 55 px tall.
- Existing five saved instances, three inspected Process component entries, two received synthetic Requests and the existing receiving room were retained. No new software, credentials, grants, receiver activation or production forwarding was applied. Devgraph retained its running process.

These checks qualify navigation, configuration presentation and existing read/control entry points. They do not newly qualify production Runtime/Frank execution, a fresh model reply, every room's decryption, or any unperformed migration.

Continue was exercised live and reached Requests directly. The existing inspected welcome-entry check exceeded 15 seconds under current dev-server load before completing. Its authorization and persistence contract remains unchanged; this latency is an open performance follow-up, not a newly qualified fast path. Legacy /hub routing uses Next.js streaming redirect metadata when the HTML response is streamed.
