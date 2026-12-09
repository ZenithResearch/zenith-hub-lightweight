# Renew the existing workspace permission

The workspace keeps its machine identity, issuer, native journal, Frank journal, process drafts and published versions. Renewal replaces only the finite permission window for the same five authoring/read operations. The command grant lasts at most one hour; the separately provisioned machine key keeps its original expiry. No permission is renewed automatically, no key is rotated, and run/provider execution remains disabled.

The configured status distinguishes `active`, `not_yet_valid`, `expired` and `unknown` permission observations. Expired permission does not mean the identity should be recreated. Status includes the exact selected receipt's Unix-second window, key expiry when that receipt contains it, and observation time. Refresh status for a current observation. An older receipt without a key-expiry field remains readable and reports that expiry as unavailable.

## Upgrade the stopped workspace software when required

An older installation cannot gain the renewal command by editing its release pins. Use a reviewed new offline workspace bundle. Ordinary workspace upgrades retain the narrow existing rule that permits only the reviewed Frank/controller successor. The explicit `workspace-provider-v1` transition instead requires the complete fixed six-role native closure and the same 15 base package identities plus the fixed fourteen-package provider runtime closure, while allowing the exact release-pinned Wallet, verifier, secS, Runtime, Service and Frank bytes to advance together. It preserves `data`, `authority` and every operator configuration value. When the verified bundle changes the Wallet executable, the upgrade atomically replaces only Frank's executable digest with the new release pin, retains the exact prior client configuration under `software-upgrades/<id>/previous/`, and proves workspace readiness before releasing the hold. Previous software and release receipts remain in that operation directory as well.

Set these values to the owner's exact bundle and manifest SHA256. Run from that bundle's controller using the same pinned Python 3.12 installation:

```sh
WORKSPACE_PYTHON=/opt/homebrew/bin/python3.12
WORKSPACE_ROOT="$HOME/Library/Application Support/Zenith/Process-Workspace"
WORKSPACE_BUNDLE=/absolute/path/to/reviewed-workspace-bundle
WORKSPACE_BUNDLE_SHA=the_exact_64_character_bundle_manifest_sha256
"$WORKSPACE_PYTHON" -I -S -B "$WORKSPACE_ROOT/control.py" workspace-stop --root "$WORKSPACE_ROOT"
"$WORKSPACE_PYTHON" -I -S -B "$WORKSPACE_BUNDLE/process_mac.py" workspace-software-upgrade \
  --root "$WORKSPACE_ROOT" --bundle "$WORKSPACE_BUNDLE" --bundle-sha256 "$WORKSPACE_BUNDLE_SHA"
```

Success returns `hub.workspace-software-upgrade-complete.v1` with the exact new bundle digest, prior and current client-configuration digests, `configuration_migrated`, `data_preserved:true`, `authority_preserved:true`, and `external_effects:false`. The new installed receipt is published after the offline software inventory and reconciled client pin both pass readiness. The original release, software, and client configuration are retained. This command does not renew authority or start services.

An interrupted upgrade retains `logs/workspace-software-upgrade.json` and its previous/candidate software. Normal actions report that reconciliation is required. There is no automatic rollback or upgrade resume; retain the complete installation for owner reconciliation. Never delete the hold, overwrite release pins, copy another workspace's custody, or rerun setup to get around it.

## Prepare and apply a bounded renewal

In the lightweight Hub, stop the workspace, select **Prepare permission renewal**, then review **Renew workspace permissions**. The review shows the new command permission window, unchanged key expiry, prior native receipt digest, fixed scope, target and configuration digest. Applying uses the exact reviewed public proposal bytes and prior composition. Starting the workspace afterward is a separate explicit action.

The equivalent controller commands are:

```sh
"$WORKSPACE_PYTHON" -I -S -B "$WORKSPACE_ROOT/control.py" workspace-status --root "$WORKSPACE_ROOT"
"$WORKSPACE_PYTHON" -I -S -B "$WORKSPACE_ROOT/control.py" workspace-renew-prepare --root "$WORKSPACE_ROOT"
# Set this to plan_sha256 returned above, after reviewing the proposal/window.
WORKSPACE_RENEWAL_SHA=the_exact_64_character_plan_sha256
"$WORKSPACE_PYTHON" -I -S -B "$WORKSPACE_ROOT/control.py" workspace-renew \
  --root "$WORKSPACE_ROOT" --selection-sha256 "$WORKSPACE_RENEWAL_SHA"
"$WORKSPACE_PYTHON" -I -S -B "$WORKSPACE_ROOT/control.py" workspace-start --root "$WORKSPACE_ROOT"
```

Preparation returns `hub.workspace-renewal-proposal.v1`, `same_identity:true`, `authority_changed:false`, the finite `not_before`/`not_after`, original `identity_not_after`, and `plan_sha256`. If a previous public renewal proposal exists, supply its exact SHA256 with `workspace-renew-prepare --selection-sha256 OLD_SHA`; the previous bytes are retained. A proposal cannot extend the original key lifetime.

Apply first checks that Frank has no unresolved command intents or cleanup marker. Native Castalia Wallet alone performs the coupled same-identity renewal under the exact predecessor/current-state checks. It writes immutable successor files under `authority/renewals/<native-generation>/`; original receipts/configs remain unchanged. Frank migrates an existing bound journal's configuration metadata transactionally without replaying observed commands. If no journal exists, the controller rechecks that the database and sidecars remain absent and does not create or migrate one. Closed run admission stays disabled. The additive public `config/workspace-native-selection.json` selects the completed successor only after its client/admission composition is consistent.

Success returns `hub.workspace-renewal-complete.v1` with `identity_preserved:true`, `commands_preserved:true`, `execution_enabled:false`, the exact predecessor/successor receipt bindings and `journal:bound|absent`. Renewal retains the finite native journal capacity; it does not prune history or restore exhausted capacity.

After Native finalizes the renewal and writes its successor receipt, Wallet's supported cleanup removes superseded private custody revisions under an exact current-state check. This makes subsequent renewals possible without replacing the key. Original public receipts/configurations and both command histories remain retained. An interruption before cleanup keeps the completed receipt and renewal hold; exact-plan resume can finish cleanup while custody remains observable. Poisoned or unobservable custody remains blocked for checked owner recovery; this release does not reconcile it automatically.

## Preserve uncertain outcomes

`logs/workspace-renewal.json` holds the full transition until native publication, Frank binding, client/admission files and selected receipt agree. Original and next metadata, the exact proposal and receipts remain available. New proposals, ordinary commands and starts are blocked during an uncertain transition.

When the UI explicitly offers **Resume retained permission renewal**, or the owner has verified that child ownership/Frank cleanup is resolved, resume only the exact same proposal:

```sh
"$WORKSPACE_PYTHON" -I -S -B "$WORKSPACE_ROOT/control.py" workspace-renew-resume \
  --root "$WORKSPACE_ROOT" --selection-sha256 "$WORKSPACE_RENEWAL_SHA"
```

Resume does not choose a fresh window or replace the identity. A fully reaped Native exit4 may release only its generic child-ownership marker while retaining this renewal hold and native recovery state. Unreaped/unknown child ownership, a Frank cleanup marker, substituted metadata or another pending native transition stays blocked. Native recovery prepared before the Wallet mutation cannot replay configuration through a lost guard; it remains `recovery_required` for explicit owner reconciliation. Never edit or remove native recovery files, reset identity, clear pending command history, or manufacture a replacement request to bypass these conditions.

Source tests use fake transports and tiny isolated filesystem fixtures. Offline installed-bundle verification, real native renewal, journal preservation and browser presentation checks must be qualified separately before delivery is accepted.

## Review Runtime owner observation

The observation actions require a matching controller, Native Wallet and Frank release. The selected predecessor must already pin the same verifier bytes as the installed release. Reconcile a mismatched verifier through the software release before preparing observation authority.

Stop the workspace and close run admission before preparing the review. Send the explicit target as a private JSON file through standard input. A new review names `action` as `enable` or `rollback`, with the exact same target shape in both cases.

```json
{
  "action": "enable",
  "target": {
    "expected_store": {"store_id": "123e4567-e89b-42d3-a456-426614174000", "dataset_epoch": "d2483146-3f67-4d03-ac20-b6615be6dc8c"},
    "pin": {"process_id": "example-process", "process_version": "example-version", "compilation_hash": "9595959595959595959595959595959595959595959595959595959595959595"},
    "run_id": "example-run"
  }
}
```

Use the exact Store, epoch, version and Run from the retained owner records. Preparation prints the finite window, predecessor receipt hash, verified executable hashes, and the three operation names. It writes the pending review only. If replacing a previous proposal, pass its exact SHA-256 with `--selection-sha256` to the prepare action.

```sh
"$WORKSPACE_PYTHON" -I -S -B "$WORKSPACE_ROOT/control.py" workspace-runtime-observation-prepare \
  --root "$WORKSPACE_ROOT" --request-stdin < "$OBSERVATION_REVIEW_INPUT"

"$WORKSPACE_PYTHON" -I -S -B "$WORKSPACE_ROOT/control.py" workspace-runtime-observation-apply \
  --root "$WORKSPACE_ROOT" --selection-sha256 "$REVIEWED_PLAN_SHA256"
```

An approved `enable` review adds `runtime.store.describe.v1`, `runtime.version.graph.v1` and `runtime.run.observation.v1` for the exact resources. A same-target enable may renew that window. The stopped-workspace controller requires a settled Frank journal, validates the Native successor and matching Runtime policy, and rechecks Frank after binding the journal. It then selects the successor, leaving Runtime run admission closed. Starting the workspace remains a separate action.

To withdraw observation authority, prepare `rollback` with the currently selected exact target, then apply that review's digest. Rollback publishes a new generation through the same owner and settled-journal path. It removes the three observation permissions and retains the previous generations, holder and legacy rules. A different target requires its own enable review after rollback.

If an application is interrupted, use `workspace-runtime-observation-resume` with its original `--selection-sha256`. It checks the retained operation and handles selector publication that finished before the final acknowledgment. Preparation of a new plan stays blocked while that operation is unresolved.
