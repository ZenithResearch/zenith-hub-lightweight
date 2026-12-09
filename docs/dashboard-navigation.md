# Dashboard and shared navigation

The Hub home at `/hub` uses existing read APIs to show recent Requests and an admitted page of open Cases. The pixel-cloud welcome has an independent **Open Hub** action, so optional Hermes setup does not gate entry. The legacy `/hub?matrix=<id>` settings redirect is retained.

## Routes and ownership

| Navigation | Route | Current behavior |
| --- | --- | --- |
| Dashboard | `/hub` | Independent Request and Case summaries. |
| Operations / Requests | `/hub/requests` | Existing Matrix intake and Request views. Service owns the Request. |
| Operations / Cases | `/hub/cases` | Existing Service source selection and Case views. Plan remains inside a Case. Existing `/hub/cases/<source>/<case>` links are preserved. |
| Operations / Processes | `/workspace` | Existing Runtime process workspace. |
| Operations / SOPs | `/workspace/procedures` | Existing SOP document and revision workflow, separate from Processes. |
| Project Management | `/hub/projects` | Projects, Roadmap and Issues tabs, with existing checked Devgraph connection links. Embedded Devgraph views are not implemented. No Issue-to-Case conversion is introduced. |
| Knowledge Management | `/workspace/knowledge` | Explicit unavailable state with a link to existing SOP documents. |
| Rolodex | `/workspace/rolodex` | Explicit unavailable state with a link to existing Case participants. |
| Wiki | `/workspace/wiki` | Explicit unavailable state with a Help link. |
| Settings | `/settings` | Existing settings. Includes navigation to `/settings/hermes`, intake, response schemas and monitoring history. |

The Hermes profiles destination currently opens the existing Hermes configuration screen. Named-profile creation, runtime binding and the single Hermes/Matrix composer shown in the design study remain separate integration work; the navigation does not establish those capabilities.

## Read and authority boundaries

- Requests reuse the coalesced `/api/requests/inboxes` reader and existing decoder. Up to six currently observed records are sorted by receipt time. Incomplete observation is labelled rather than presented as global coverage.
- Cases use the existing `/api/cases` directory, default reader scope and `case.list` GET path, limited to six open Cases. Workspace, source, store, dataset epoch, viewer and authority epoch must agree with the admitted scope. Admission is checked after the read and displayed Case rows are cleared at expiry or status invalidation. This is one authorized source page, not a global Case count.
- The panels fail independently. An unavailable or unadmitted reader is distinct from an empty result. No Dashboard mutation, grant, registration, execution, reply or background installation scan is added.
- Project Management reuses the existing Hub status projection for checked Devgraph links. It does not query Devgraph directly or change its lifecycle. Superseded connection reads cannot repopulate the view after invalidation.
- Polling is visibility-aware at 30 seconds. Case content is held only in component memory; the new Dashboard does not persist privileged rows in browser storage.

## Navigation, compatibility and review

One shared sidebar supplies desktop and phone navigation. On phones, Menu opens a keyboard-accessible drawer with Escape dismissal, focus restoration, focus containment and a backdrop. The Operations group keeps Processes distinct from nested SOP routes. Settings stays at the bottom of the sidebar.

The existing global Hermes and Matrix components remain mounted in the root layout. Their composer, drafts, profile selectors, accounts, key stores and send behavior are unchanged. The existing cloud artwork is reused.

This is an additive presentation change. No wire schema, ontology definition, database migration, owner permission or saved connection is changed. Shared UI is committed first, then imported byte-for-byte with exact source hashes in `profiles/source-provenance.json`.

Exact Case links and the existing SOP URLs/contracts are retained. Positive live acceptance of a configured Case and exact SOP revision remains separate: the current SOP page's reload/re-entry behavior is a pre-existing gap, not qualified by this navigation change. New destinations marked unavailable are navigation scaffolding, not completed owner-backed features.
