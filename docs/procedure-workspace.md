# Procedure workspace

The Hub's Procedures page provides structured SOP authoring and original-file import. The connected Runtime owner stores the canonical Procedure records and file bytes. The connection starts inactive and requires a separately reviewed Procedure owner, exact dataset and namespace, and finite Wallet authority. The generic process workspace continues to edit executable drafts separately.

## Local owner selection

An operator can connect an already provisioned local Runtime Procedure owner. The owner must have the supported Procedure SDK, compiled native scope, required Runtime identity, and physical Procedure storage. Configure the existing Runtime through its documented Procedure startup configuration. This Hub flow does not create or reconfigure an owner dataset, launch a second Runtime, or install or renew authority.

1. Under the private owner composition root place an approved installed Runtime environment at `venv/bin/python`, the selected Wallet CLI at `native/castalia-wallet-service`, and its scoped configuration at `config/procedure-wallet.json`. Source authoring, import and reads require the Runtime package. Executable publication separately requires the owner's selected Frank verifier. The Wallet configuration uses `castalia.wallet-service-command.runtime-procedure.v1` and limits each allowed operation to its exact Procedure catalog or source resource on the selected activated store.
2. In the same root create owner-only `config/procedure-workspace.json` with these fields. Use the selected local Runtime endpoint and current owner pins.

| Field | Selection |
| --- | --- |
| `schema` | `hub.procedure-workspace-owner.v1` |
| `runtime_endpoint` | Exact `http://127.0.0.1:<port>` origin |
| `namespace` | The exact Procedure namespace admitted by Wallet |
| `expected_store` | Exact `store_id`, `dataset_epoch`, and `activation_id` |
| `wallet_sha256`, `wallet_config_sha256` | SHA-256 of the selected installed executable and Wallet configuration |

3. Start the local Hub with `ZENITH_LOCAL_OPERATOR=1`, `ZENITH_PROCEDURE_OWNER_ROOT` set to that private absolute root, and `ZENITH_PROCEDURE_WORKSPACE_SHA256` set to the exact SHA-256 of the Hub owner selection. The private root, its `config` and `data` directories, and the configuration files must be owner-controlled. The adapter requires the local macOS arm64 operator profile. The browser cannot choose a filesystem path, owner store, namespace, Runtime origin, or signer.

## Author, import, and publish

1. Open **Procedures**. Select a retained Procedure or write the normalized SOP fields. Use **Create draft** for native structured content and **Import originals** for explicitly selected original files and their asserted provenance. Instructions are files attached to declared roles and steps. Upload uses at most 1 MiB for the whole JSON request, including base64 and metadata.
2. Review the exact owner, namespace, procedure ID and revision where applicable, structured fields, attachment lengths and SHA-256 hashes. Apply creates a native draft or an unreconciled import. Original and instruction bytes are read back through their exact owner references. Revising creates a new immutable version. If Apply loses its acknowledgement, recover the same review ID. Recovery uses the exact retained request with current owner authority.
3. Provide coverage evidence and review **Reconcile** for an imported draft. This leaves a new, exact reconciled source revision. A source revision alone does not publish a Runtime executable.
4. Select the executable draft revision, expected Runtime version, compilation pin, and approved manifest reference to prepare **Publish**. Runtime verifies the approved manifest and exact Procedure source. Publication retains the immutable Procedure-to-executable binding without creating a run.
5. Use the exact publication selection in the reviewed Case proposal flow. The existing Case Plan tab can select a generated proposal once the Service owner retains it. The proposal needs Case and Request revisions, Service manifest evidence, authored handling content, Runtime inputs, and explicit handling-node to executable-step support. Those selections are part of the owner-reviewed Case proposal flow.

The review expires after five minutes before initial Apply. The private recovery record retains the original request identity and payload. If authority issuance was interrupted before any Runtime dispatch, explicitly retry the original Apply with that same review ID. After a dispatch could have started, both recovery actions resume the same native request. Resume uses the retained proof window and current scope. It can complete the original approved write if its first Runtime request never arrived. The Runtime Procedure ledger remains authoritative for the result, source revisions, and attachments. Uploaded text is retained as data and schema validation is local.
