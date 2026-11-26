# Reusing existing Process software for a local request

Open **Work → Local requests → Review setup**. The Hub first inspects the owned
`~/Library/Application Support/Zenith/Process` installation. It does not execute
that installation's controller. Operators can replace this search list with
`ZENITH_PROCESS_EXISTING_ROOTS`, a JSON array of absolute paths in the server
environment. Browser callers cannot supply paths or installation claims.

A supported receipt is `hub.process-macos-installed.v1`: its root, interpreter,
bundle, controller and installed inventory must agree. Source and native package
files must match the inventory; component wheel payloads must match the installed
files (pip's rewritten RECORD is checked through the sealed inventory instead).
The venv must remain isolated from global site packages and point to its verified
interpreter. Bytecode lookup is redirected to a fresh unused prefix, with writes disabled.
The review retains the exact observed fingerprint and wheel hashes. They are
checked again on apply, run, receipt verification and closure. Failed inspection
blocks a new installation; it does not mean the copy is absent. The generic Hub
Add flow also blocks another local Process installation when a known copy exists
or its inspection is unresolved, and directs the user to Local requests. Multiple verified
copies require an operator-selected root. Unrelated installation formats are not
automatically adopted by this first reuse adapter.

The review shows **0 download bytes**, the existing software location and private
data destination. Apply prepares the recipe and registers its bounded local Frank
actor in **new test databases**, not the old installation's databases. It creates
no venv, invokes no pip, downloads no wheels, and leaves existing services and their
configuration unchanged. Installation presence and compatibility are separate
from production admission or worker readiness. Existing software may have different
wheel hashes from the current downloadable release; reuse records actual hashes
and does not assert it is the latest normalized release.

The current bounded request is `hello hub` → uppercase. Clicking **Run example**
creates and qualifies a ServiceRequest, accepts and converts it to a Case, approves
a pinned plan, waits for Service's durable Runtime handoff, runs Frank's local
adapter, and verifies its single committed output, receipt and current projection.
This is an isolated development workflow, not production authority qualification.
The original production Runtime remains default-deny; the test does not open its
admission. Devgraph remains an existing read-only connection and receives no
lifecycle or work writes.

Execution success leaves the Case **planned**. **Review Case closure** rechecks the
owner evidence and binds the result digest, receipt and Case version for five
minutes. **Close Case** submits the retained `case.close` intent and waits for
Service to confirm **closed**. A lost response replays the same idempotent command;
closed Cases retain their original receipt. Private workspace JSON stores only
workflow bindings/intents, while Service, Runtime and Frank retain their own data.
No ontology classes or database migration are introduced.

Existing `workspace.json` files using a `generation` remain readable. Newly reused
workspaces use a `software` binding instead. The original downloaded/offline install
path remains available on machines without a known copy. Isolated installer tests
set the root list to `[]`; an operator should not do so to bypass a failed real
inspection.

Validation:

- `python3 tests/process_example_reuse.py` uses small local fixtures and verifies
  changed files, unsafe paths, unknown inspection, old state and zero-install reuse.
- Run `tests/process_example_closure.py` with a qualified installed environment's
  Python. It exercises real Service/Runtime/Frank APIs against temporary test data,
  including early/expired/mismatched reviews and loss of the closure response.
- Existing `tests/process_example_recovery.py` continues to cover delivery and
  execution recovery; the offline installation fixture explicitly isolates discovery.
