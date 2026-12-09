# Hub component responsibilities and dispatch

Reviewed 7 December 2026. This document records the user's intended architecture,
checks it against the inspected source contracts, and separates that architecture
from installed or live acceptance. It does not commission a service, grant access,
change a profile, or establish production readiness.

The governing product clarification is: **Frank dispatches and coordinates work;
Hermes profiles perform agent work.** Calling Frank a “Worker” in Settings is
misleading. Calling Process Runtime simply “Execution coordinator” obscures its
different responsibility: durable, authoritative process execution state.

## 1. The core distinction

| Component | Question it answers | Responsibility | Recommended short label |
| --- | --- | --- | --- |
| Service Management | What was requested, what obligation did we accept, and is the Case resolved? | Own Requests, Cases, Case plans and service decisions. Retain the service-owned handoff and progress references. | Requests & Cases |
| Process Runtime | Which step is eligible, who currently holds it, and what result actually committed? | Own executable definitions, pinned runs, dependency readiness, attempts, leases, fences, outputs, artifacts and execution events. | Workflow state & execution |
| Frank | Where should this admitted work be dispatched, and how do we correlate and recover its result? | Match configured capabilities/routes, claim eligible work through Runtime, invoke providers, retain dispatch evidence and submit correlated results. Also prepare explicitly admitted planning/Case-dispatch intents through separate APIs. | Dispatcher & coordinator |
| Hermes profiles | Which configured agent does the task? | Supply the selected agent configuration and execution environment: model, instructions, available skills/tools, context and bounded invocation settings. | Agent workers |
| Matrix | How do people and agents exchange tasks, messages and responses? | Transport messages, preserve event identities, and provide rooms, accounts, devices and encryption. | Messaging & dispatch transport |
| Hub | Where does the operator configure, inspect and control this system? | Present the components, SOPs, Requests, Cases and evidence; compose supported adapters and explicitly reviewed actions. | Operator workspace |

“Coordinate” needs an object. Runtime coordinates **state transitions and DAG
readiness**. Frank coordinates **dispatch and provider interaction**. Service
Management coordinates **the accepted obligation and Case lifecycle**. They do
not each own a second copy of the same workflow state.

A worker here means the agent or other recipient doing the substantive task.
Python modules sometimes use “worker” for a polling thread or executor process.
That implementation term must not make Frank appear to be the agent assigned to
write a report, research a request, or perform another SOP task.

## 2. Component map

Solid arrows describe established owner/API boundaries. Dashed arrows describe
deployment-selected provider routes; a route still needs configuration and
qualification. This is an architecture diagram, not a live-readiness display.

```mermaid
flowchart TD
    Intake[Request channel] --> Service[Service Management: Requests and Cases]
    Service -->|Approved executable handoff| Runtime[Process Runtime: runs, steps and results]
    Runtime -->|Eligible work and current claim| Frank[Frank: dispatch and result coordination]
    Frank -->|Claims, observations and completion commands| Runtime
    Frank -.->|Selected agent provider| Hermes[Hermes profile workers]
    Hermes -.->|Correlated output and evidence| Frank
    Frank -.->|Selected message route| Matrix[Matrix]
    Matrix -.-> Recipient[Recipient Entity: agent or person]
    Recipient -.->|Correlated response| Matrix
    Matrix -.->|Response evidence| Frank
    Service -->|Separately admitted Case-node dispatch| Frank
    Runtime -->|Execution observations| Service
    Frank -->|Case delivery and response evidence| Service
    Service -->|Authorized resolution decision| Closure[Case closure]
    Hub[Hub: configuration and views] --- Service
    Hub --- Runtime
    Hub --- Frank
    Hub --- Hermes
    Hub --- Matrix
```

The two Frank paths are intentionally distinct:

- **Runtime execution:** Frank acts on an eligible, claimed Runtime step.
- **Case-node messaging:** Frank sends an exact Service-admitted Case release
  node to a recipient. A handling node need not have a Runtime executable step.

Neither path permits Frank to invent a dependency decision or close a Case.
Likewise, Matrix dispatch does not require every recipient to run Hermes. A room
can reach people, agents, or both, under the SOP's explicit routing and policy.

## 3. What is “Service Runtime”?

There is no third separately defined execution product named **Service Runtime**
in the inspected Hub catalog. The products are **Service Management** and
**Process Runtime**. The screenshot shows the latter.

Service's documentation also refers to “runtime workers.” Those are its internal
background delivery and projection loops:

1. The delivery loop sends the exact retained Service handoff to Process Runtime.
2. The projection loop reads Runtime events into a rebuildable progress view.

These loops are neither Hermes agent workers nor another workflow engine. They
do not perform the business task, decide that a provider succeeded, or close the
Case. Documentation and UI should name the actual component or loop instead of
using “Service Runtime” as an ambiguous combined label.

## 4. What each component owns

| Record or state | Canonical owner | What other components retain |
| --- | --- | --- |
| Request and intake decision | Service Management | Source event references and bounded display projections |
| Case, obligation, plan revisions and closure | Service Management | Exact Case/plan references; no copied mutable Case aggregate |
| Structured Procedure source, originals and revisions in the current SOP composition | Selected Runtime Procedure owner | Exact source/publication references and authorized display data |
| Executable process draft, compiled immutable version and publication pin | Process Runtime | The exact selected version, never a guessed “latest” definition |
| Run, step, attempt, lease and fence | Process Runtime | Claim snapshots and current owner observations |
| Committed execution outputs, artifacts and receipts | Process Runtime | Correlated references and verified result evidence |
| Provider delivery, pending command bytes, transport cursor and uncertain effect evidence | Frank's private journal | Exact references needed for owner validation and recovery |
| Hermes configuration and agent-local conversation/context | Selected Hermes deployment/profile | Explicit profile/provider references and captured task results |
| Matrix room/event/account/device state and crypto | Matrix homeserver plus selected client's private device/key stores | Exact transport identity and authenticated event evidence |
| Hub connections, adapter selections and UI preferences | Hub application repository | Supported component configuration; no substitute execution authority |

Stores are separate because their facts and recovery rules differ. Frank's
journal saying “sent” cannot make a Runtime step complete. A Runtime step being
complete cannot itself close a Case. A Hub cache or graph is a view of owner
facts, not another owner. Implementation tracking in Devgraph is also separate
from these operational Request/Case/Run records.

The current Procedure storage owner is an implementation choice, not a rule that
every SOP requires an executing Run. Source authoring, publication and execution
are separate actions.

## 5. SOPs, processes, Cases and runs

These words describe different things rather than interchangeable pages:

- **SOP / Procedure source:** how the organization intends work to be handled,
  including original documents, roles, steps, instructions, skills, dependencies,
  inputs, outcomes and evidence requirements.
- **Handling graph:** the Case-oriented tasks, reviews and milestones derived
  from exact authored material. Assignments resolve to Entities or roles.
- **Executable process version:** a validated, immutable definition of the
  subset the selected Runtime and adapters can execute.
- **Case:** one accepted managed obligation. It may remain unplanned, be handled
  through messages, or use one or more explicitly related Runtime runs.
- **Run:** one execution of one exact published process version with its inputs.

```mermaid
flowchart TD
    Source[SOP source and original files] --> Revision[Reviewed structured revision]
    Revision --> Handling[Handling graph and recipient roles]
    Revision --> Definition[Executable draft and compiler validation]
    Definition --> Published[Immutable executable publication]
    Request[Request] --> Case[Case]
    Handling --> Plan[Case plan and explicit support mapping]
    Case --> Plan
    Published --> Plan
    Plan -->|Separate approved release or handoff| Run[Version-pinned Runtime run]
    Plan -->|Separate admitted recipient task| Dispatch[Frank and Matrix dispatch]
    Run --> Evidence[Correlated results and evidence]
    Dispatch --> Evidence
    Evidence --> Resolution[Service-owned resolution and closure decision]
```

Not every handling node needs a Runtime mapping. A message to a recipient can be
part of the Case without pretending that it is a completed executable step. If a
node is supported by Runtime steps, retain the exact node-to-step map. Do not
match by titles, row order or similar-looking IDs.

Review requirements belong to the SOP and applicable policy. The common
normalized parent is `zn:Entity`, with `zn:Person` and `zn:Agent` recipients. Do
not hard-code every review as human-only. The existing installation may still
require explicit operator approval at particular release boundaries; removing
that requirement is a separate policy/implementation change.

This is also why two equivalent top-level authoring pages are confusing. **SOPs**
should be the ordinary authoring/library entry, with executable publications
accessible in that context. The current raw **Processes** workbench is an
advanced executable editor and provisioning surface, not an active-runs page.
Case plan/progress graphs belong inside Cases.

## 6. How Hermes profiles become workers

The intended model uses multiple configured Hermes profiles as agent workers.
It needs an explicit binding between concepts that are currently easy to conflate:

| Concept | Meaning | What it does not prove |
| --- | --- | --- |
| Profile | Selected agent behavior and environment | Permission to access arbitrary systems |
| Recipient Entity | Who the SOP assigns responsibility to | A configured transport or native signing identity |
| Runtime Actor | Registered execution capability/resource identity | That the model/profile exists or has command authority |
| Frank integration and route | How Frank invokes the selected provider | That the invocation or result is admitted |
| Matrix account and device | Transport identity and encryption device | Business authority to complete a task |
| Scoped authority | Which owner operations are allowed under current policy | A reusable blanket grant to every profile or recipient |

A future complete configuration flow should bind:

```mermaid
flowchart LR
    Role[SOP role] --> Entity[Recipient Entity]
    Entity --> Binding[Reviewed execution binding]
    Binding --> Actor[Runtime Actor and capabilities]
    Binding --> Route[Frank integration and route]
    Route --> Profile[Selected Hermes profile]
    Binding --> Scope[Scoped command and result authority]
```

This is not a requirement for one Matrix account, device or private key per
profile. Those choices belong to the deployment and its isolation requirements.
Profile identity, transport identity and signing authority must remain explicit.

For a local provider, Frank invokes the selected Hermes SDK/subprocess profile.
For a message-based provider, Frank sends a correlated work envelope over Matrix
to an independently configured recipient. The second route additionally needs a
recipient-side consumer and compatible response producer. Creating a profile or
joining a room does not install that consumer.

The inspected Frank source has a generic Hermes adapter and a more constrained
live-provider composition that selects a private Hermes home and pins invocation
settings. That demonstrates the dispatcher/provider separation. It is not yet a
general Hub UI for creating arbitrary named profiles, attaching their tools and
skills, registering their Actor mappings and qualifying them as live workers.
The existing HUD profile designs do not by themselves implement that lifecycle.

## 7. A request from receipt to completion

### Can Frank be a Hermes profile?

Yes, the operator-facing coordinator persona can be a named Hermes profile.
The inspected Hermes source has isolated profile homes and a plugin/tool registry.
The inspected Frank core is deterministic execution-client code, not a separate
LLM reasoning loop. No architectural requirement makes that persona another agent
framework or another daemon that an operator must configure independently.

The recommended direction is a **Frank coordinator profile with narrow execution
tools**, reusing the existing dispatch library behind those tools. Keep durable
intent retention, original-command recovery, lease heartbeats, sender/result
correlation, encryption bindings and authority checks in code. They must continue
to work when a model call times out or its conversation is compacted. Runtime owns
workflow state, but cannot reconstruct an unrecorded external provider send.

Routine advancement through an already published DAG does not require an LLM turn
per step. A deterministic driver can perform that work. Invoke the coordinator
profile when interpretation, planning or exception handling requires reasoning,
with its own admitted tools and outputs. A profile's skill text alone is not the
replacement for the execution protocol. The current worker Hermes adapter also
explicitly forbids claim/retry/completion in its prompt; a coordinator needs a
separate toolset and must not be recursively dispatched as its own worker.

This is a feasibility recommendation, not an activated profile or a completed
plugin. No existing journal, Actor identity or permission should be renamed or
migrated merely to change the visible Frank label. The Hermes source inspected
for profile/plugin support was `4c3a388cba9608f8cda0cc604e6c557adb8b298c`;
the exact installed Hermes artifact must be checked before implementation.

### A. Intake and Case creation, without automated execution

1. A website bot, person or other producer submits a message through an admitted
   intake channel. A website forwarding bot is an intake producer, not necessarily
   an execution worker.
2. The configured room receiver decrypts/validates the supported message and
   submits the existing Request creation command to Service Management. The
   source event supplies provenance and deduplication context.
3. Service retains the Request. It appears in the unified Requests view with
   its source room/inbox context.
4. Separately authorized qualification, acceptance and conversion create a
   distinct open Case. Receipt alone does none of those things automatically.

This milestone requires neither Frank, Runtime execution nor a Hermes model.
An open Case with no plan is a valid outcome. Foundation `case.close` is a
separately authorized Service decision; it is not proof that Frank ever ran.

### B. A Case with automated and message-based handling

1. Select the exact reviewed SOP revision and publication, inputs, recipient
   evidence and handling template. Prepare and retain an inert proposal.
2. A separate release/approval admits the selected plan and its execution support.
   Service retains the exact handoff for any Runtime run.
3. Runtime accepts that handoff, pins the executable version and computes ready
   steps from committed dependency results. A scheduler here means deterministic
   eligibility, not an LLM deciding what the company should do.
4. Frank queries eligible work for a configured Actor and claims the selected
   step. Runtime atomically returns its current attempt, lease and fence.
5. Frank records the dispatch intent and invokes the configured Hermes profile
   or other admitted provider. It supervises the lease and retains provider
   evidence. It does not ask the model to invent a new workflow or permission.
6. For a Case message node, the separate Service-admitted dispatch path binds the
   exact Case/plan/node, recipient, route, message and response schema. An
   encrypted route uses its explicitly composed crypto port.
7. Responses must match their exact work or Case-delivery correlation, expected
   sender/recipient binding and schema. Required authority/result verification
   remains independent of transport acknowledgement.
8. For Runtime work, Frank submits the verified observation and completion
   command; Runtime independently validates and commits typed outputs. Only then
   can dependent executable steps become eligible.
9. Service observes correlated execution and response evidence. Closure remains
   the service owner's admitted resolution decision under the plan and policy.
10. A response to the requester is a separate outbound action. A closed Case does
    not imply that a reply was delivered, and a delivered reply does not prove
    the Case is closed.

```mermaid
sequenceDiagram
    participant S as Service Management
    participant R as Process Runtime
    participant F as Frank
    participant H as Hermes profile
    S->>R: Exact approved handoff
    R-->>S: Run creation acknowledgement
    F->>R: Query eligible work and claim
    R-->>F: Current attempt, fence, inputs and lease
    F->>F: Retain dispatch intent
    F->>H: Invoke selected profile with exact work
    H-->>F: Correlated output
    F->>F: Retain and verify result evidence
    F->>R: Observe result and request completion
    R->>R: Validate and commit output atomically
    R-->>S: Correlated execution observation
    Note over S: Separate authorized resolution decision
    S->>S: Close Case when admitted
```

Matrix delivery acknowledgements, model output, execution completion, review
acceptance, Case closure and requester delivery are all different facts.

## 8. Recovery and authority boundaries

Runtime is the authoritative source for current attempts and execution state.
Frank's journal preserves the exact external intent and recovery evidence. If a
send or completion response is lost, recovery inspects/reconciles the original
operation. It must not create a fresh provider invocation merely because the
operator refreshed the Hub or a process restarted.

Runtime owns retry eligibility and fencing. Frank cannot revive an expired
attempt, choose a new dependency order or overwrite an immutable result. A
Matrix acknowledgement establishes transport delivery, not successful work.
Case resolution is not inferred from any of these acknowledgements.

Native credentials and scoped session grants remain separate from profile and
room membership. A finite approved session may cover an authorized set of
operations without requiring a new operator signature per individual write;
receivers still check the current scope, lifetime, revocation and command.
Nothing in this document changes existing approval or custody policy.

## 9. What is present, and what remains

This is a source review, not a new live execution test. The saved installation's
prior read-only findings are recorded in its private acceptance report; a passing
source test or old canary is not proof of today's installed permissions.

| Area | Evidence in inspected sources | Remaining boundary |
| --- | --- | --- |
| Ownership separation | Runtime ownership ADR; Frank architecture and public-client calls; Service lifecycle commands | Keep labels and operator documentation aligned with those contracts |
| Request intake and Case handling | Existing Hub Requests/Cases adapters and Service command/query integration | Restore current saved Case-reader software qualification before claiming current live Case reads |
| SOP source and publication | Procedure authoring/import/history and separate executable publication paths | The current saved Hub has no reviewed Procedure owner selected; do not initialize a duplicate owner |
| Frank dispatch | Eligible-work query, claim, journal, adapter routing and result reconciliation | Select and qualify the intended installed identity, provider bindings and authority |
| Hermes worker route | Hermes SDK adapter and separately constrained live-provider source | General named-profile management and end-to-end worker provisioning in Hub remain incomplete |
| Matrix messaging | Hub's managed encrypted chat/device path | Chat success alone does not qualify execution dispatch or correlated task responses |
| Matrix task dispatch | Generic adapter is plaintext-only; additive Case dispatch supports a separately injected managed-device encryption port and exact ciphertext recovery | Qualify the selected encrypted deployment and recipient-side response flow; do not weaken the encrypted room to make an adapter pass |
| Agent/person assignments | Entity-based handling and recipient contracts | Configure the exact SOP roles, directory, route and response evidence; do not add a universal human-only review node |
| Process navigation | Separate technical process editor and SOP authoring pages exist | Consolidate ordinary authoring entry and move technical provisioning out of primary Operations |

The source-qualified Case encryption composition is described in
[Case Matrix owner composition](../dispatch/case-matrix-owner-composition.md).
It is distinct from the basic Matrix adapter. This distinction avoids both
claiming all task dispatch is encrypted already and claiming the source has no
encrypted dispatch support at all.

### Existing-owner selection and new-ID authority

The [Procedure workspace selection](../procedure-workspace.md#local-owner-selection)
can connect an already qualified Runtime owner without creating a second Runtime.
Selecting that owner does not commission an administrator or grant permission to
create arbitrary new SOP IDs. The prior native commissioning review found ordinary
holder, command issuer and publication evidence, but no enrolled Runtime
administrator; Devgraph administration does not establish Runtime administration.
Unused-ID approval and any existing-instance migration remain separate open gates.
This does not imply that every read or existing admitted SOP operation needs a new
administrator enrollment.

### Case-reader software requalification

The existing [source reconciliation](../guided-setup/case-source-reconciliation.md)
flow can capture verified software and carry a same-scope reader across a completed
owner move/restore. Its validator requires `operation` to be `move` or `restore`,
the owner transition to be activated, and the activation ID to change. Consequently
it cannot express a software-only binding repair with unchanged activation.

The current saved Case-reader failure needs an explicit, separately specified
requalification operation that preserves source, Store, dataset epoch, activation
and scope. Neither a fabricated owner move nor direct witness-file editing is a
supported substitute. This contract gap is independent of Frank's dispatcher role
and the missing Hermes worker-profile configuration.

## 10. Required UI language and configuration follow-up

The staging candidate now applies the Frank/Runtime role and dispatch-check
wording below. Profile-navigation and page consolidation remain proposed. No wire
contract or installed authority changes accompany these labels.

| Current wording | Replacement |
| --- | --- |
| Frank / Worker | Frank / Dispatcher & coordinator |
| Worker not qualified, on the Frank row | Dispatch not qualified |
| Worker health, when referring to Frank | Dispatcher / provider checks |
| Process Runtime / Execution coordinator | Process Runtime / Workflow state & execution |
| Service Runtime, when used as a product name | Name Service Management or Process Runtime explicitly |
| Hermes profiles, when the destination only edits the default model | Hermes configuration, until profile management exists |

Installation, health and use must stay separate. For example:

- Frank can be installed while no dispatch identity or provider is qualified.
- Runtime can be live while new-run admission is closed.
- Hermes can answer the operator while no automation worker binding is admitted.
- Matrix can decrypt chat while a Case dispatch route is not commissioned.
- Service can receive Requests while automated execution remains optional.

The next configuration design should expose dispatcher connections and admitted
routes on Frank, profile creation/configuration and worker capabilities on Hermes,
and runs/admission/outputs on Runtime. It should retain SOP-owned assignment and
exact owner evidence rather than turning those screens into overlapping engines.

Acceptance for that follow-up is: one configured Hermes worker can receive one
admitted task through Frank, Runtime records the exact result where applicable,
Service reflects the correct Case evidence, and refresh/restart cannot duplicate
the task. Existing sessions, identities, stores and transport keys must survive.
That acceptance has not been performed by writing this document.

## Source map and review limits

The user clarification above governs terminology and intended product roles.
Implementation claims were checked against these sources:

- Hub `89694bf6906e2515ab73205cefeaf6693fbd466e`:
  [Settings mapper](../../src/lib/hub/configuration-view.mjs),
  [component setup contracts](../../profiles/setup/component-contracts.json),
  [Procedure workspace](../procedure-workspace.md),
  [process workbench](../workspace-ui.md),
  [recipient dispatch clarification](../dispatch/recipient-dispatch-clarification.md),
  [reviewed Case planning](../dispatch/reviewed-case-planning.md), and
  [Matrix owner composition](../dispatch/case-matrix-owner-composition.md).
- Frank `df290d6a30cdaaece79e4e268b600912775fd756`:
  `docs/architecture.md`, `docs/operations.md`,
  `docs/integration-adapter-v1.md`, `docs/hermes-live-provider-pilot.md`,
  `src/frank_executor/executor.py`, `integrations/hermes.py`,
  `hermes_subprocess.py`, and `case_matrix_dispatch.py`.
- Runtime ownership/API baseline inspected at local checkout
  `53743a4a46540fc657e9a2b0a6eabc334788d3e0`:
  `docs/adr/0001-runtime-ownership.md` and `docs/api-and-executor-v1.md`.
- Service ownership/runtime-worker documentation inspected at source checkout
  `8e9ad1cd14c5be0474785bb7a48ca31e2360ddee`, and ownership/execution-map
  documentation in the consolidation checkout
  `dfb6cf3e32cffb191be0729869a5927ac3285b68`.

The Runtime and Service baseline checkouts above are older than the separately
frozen release candidates. Their ownership statements support this conceptual
review; they are not a fresh exact-head release audit. The Hub/Frank composition
documents provide the later dispatch-specific evidence used here. No repository
was fetched, published, merged or installed for this documentation review.
