# Foundation setup and dependency checks

Settings shows an on-page **Setup order & dependencies** view. Hermes and Matrix
are independent foundation services. Hermes installation is followed by provider
configuration and an inference check. A Matrix homeserver connection is followed
by account authentication, then rooms and messaging. A working homeserver on
port 8008 is connected as an externally managed service; it is not reinstalled,
restarted, adopted or given a different identity.

The diagram uses the current catalog and owner observations:

| Edge | Meaning | Effect |
| --- | --- | --- |
| Bundled package → app | The app's release contains that software dependency. | It does not require installing another service instance. Frank includes a Runtime client package. |
| Ready Runtime → Service Management / Frank | Work execution requires an available Runtime with a successful readiness check. | A reachable default-deny Runtime does not satisfy this requirement. |
| Model provider → Hermes | Replies require configured, working inference. | Software installation comes first; choosing a provider does not itself verify inference. |
| Matrix account → Matrix | Rooms and messages require an authenticated account. | A reachable server does not establish account authentication. |

Existing installation preflight remains authoritative. Reviews list missing
platform tools, verified artifacts, disk, identity or configuration requirements;
Apply cannot perform an installation while requirements are unmet. Installation,
configuration and execution requirements are distinct. Configuring an external
connection does not install or control its server.

The `zenith.hub-overview.v1` response gains an optional `dependencies` object,
with `nodes` and typed `edges`, and optional package metadata in catalog rows.
Older clients ignore it; newer UI consumers retain the previous gallery when it
is absent. No stored setup, object definition, catalog package or ontology changes
are required. The graph is a transient view and creates no resource-graph records.

Execution-edge satisfaction requires enabled, non-stale owner evidence observed
within 30 seconds with `applicationReady: true`. Selecting a component in a form
is preserved as `selected` in Hub review metadata and does not assert readiness.
Credentials and private model data are excluded from the graph.

Verification covers independent foundations, bundled packages, reachable versus
ready Runtime, stale/disabled evidence, inference/account requirements, and the
public review response. Native install/configure checks continue to enforce the
existing guided review/apply contract.
