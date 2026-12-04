"""Use the pinned Frank test owners through the Hub planning pipe, with fixture proofs."""

import base64
from copy import deepcopy
from hashlib import sha256
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

pytest.importorskip("test_case_proposal")
pytest.importorskip("test_reviewed_case_proposal")

from frank_executor import procedure_manifest, reviewed_case_proposal
from frank_executor.model import canonical
from service_management import Service
from service_management.errors import ServiceError
from service_management.guarded_client import GuardedClient
from service_management.queries_v2 import ReadScope, ScopedReadVerifier
from service_management.reviewed_planning import PREPARE_MANIFEST, PUBLISH_PROPOSAL
from test_case_proposal import guarded_owner, published_procedure, selected  # noqa: F401
from test_procedure_manifest import procedure  # noqa: F401
from test_reviewed_case_proposal import FixturePlanningReader


def test_hub_pipe_prepares_and_recovers_actual_frank_reviewed_proposal(selected, guarded_owner, monkeypatch):
    pipe = Path(__file__).resolve().parents[2] / "profiles/cases/reviewed_case_planning.py"
    spec = importlib.util.spec_from_file_location("reviewed_case_planning", pipe)
    bridge = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(bridge)

    owner = guarded_owner
    subject = owner["authority"].subject
    planning = FixturePlanningReader(owner, selected)
    read_scope = ReadScope("hub-planning-fixture", ("fixtures",), False,
        frozenset({"case.handling.inspect", "case.object.read", "command.result.get", "case.plan.manifest.list"}),
        frozenset({PREPARE_MANIFEST, PUBLISH_PROPOSAL}), **owner["owner"])
    receiver = Service(owner["store"], verifier=owner["authority"], clock=owner["api"].clock,
        runtime=owner["api"].runtime, semantic_repository=owner["repository"], guarded_store=owner["owner"],
        procedure_origin_reader=owner["origin_reader"], reviewed_planning_cases=("case-1",),
        reviewed_planning_reader=planning,
        read_verifier=ScopedReadVerifier(owner["authority"], lambda *args: read_scope))

    def transport(path, body, evidence):
        if path == "/v2/queries":
            return receiver.query_v2(body, evidence)
        assert path == "/v2/commands"
        return receiver.execute_v2(body, evidence)

    def send(mode, body):
        raw = canonical(body)
        return bridge.service_dispatch({"mode": mode, "endpoint": "http://127.0.0.1:5001", "requestJson": raw.decode(),
                                        "authorityBase64": base64.b64encode(raw).decode()})

    handling = deepcopy(selected["handling"])
    handling["review_requirements"] = []
    handling["handling_graph"]["nodes"][1].update(kind="task", responsibility=None, review_requirement_ids=[])
    seed = {"schema": "service.command.v2", "request_id": "hub-authored-case-blueprint", "operation": "case.source.publish",
        "expected_store": {key: owner["owner"][key] for key in ("store_id", "dataset_epoch")},
        "resource": {"kind": "Case", "id": "case-1"}, "expected_version": selected["case_ref"]["canonical_version"],
        "payload": {"request_version": selected["request_ref"]["canonical_version"], "kind": "original", "body": {
            "schema": "zenith.hub-case-planning-template.v1", "handling": handling,
            "runtime_inputs": selected["runtime_inputs"], "runtime_support": selected["runtime_support"],
        }}}
    template = GuardedClient(transport).execute(seed, canonical(seed))["artifact_ref"]

    binding = selected["procedure_client"].query({
        "schema": "procedure.query.v1", "request_id": "hub-planning-source", "operation": "procedure.publication.get",
        "expected_store": selected["runtime_store"], "namespace": selected["namespace"],
        "payload": {key: selected[key] for key in ("procedure_id", "source_ref", "pin")},
    })["data"]["binding"]
    origin = {key: binding[key] for key in ("procedure_id", "source_ref", "pin", "manifest", "manifest_input", "manifest_schema_ref")}
    origin.update(namespace=selected["namespace"], publication_ref=selected["publication_ref"], runtime_store=selected["runtime_store"])
    pointer = lambda name: {"path": name, "sha256": sha256(selected["manifest_raw"]).hexdigest() if name == "exact-manifest" else "f" * 64}
    config = {"schema": "zenith.hub-reviewed-case-plan-preparation.v1", "case_ref": selected["case_ref"],
        "procedure_origin": origin, "runtime_endpoint": selected["procedure_client"].endpoint, "service_reader": {},
        "publication_reader": pointer("read-publication"), "planning_reader": pointer("read-planning"),
        "proposal": {"authored_template_ref": template, "runtime_reader": {},
            "runtime_publication": pointer("publication-review"), "manifest_bytes": pointer("exact-manifest"),
            "frank_assembler_files": {"frank_executor/case_proposal.py": "c" * 64,
                                      "frank_executor/reviewed_case_proposal.py": "d" * 64}}}
    records = {"review": canonical(config), "exact-manifest": selected["manifest_raw"],
        "publication-review": canonical({"schema": "runtime.procedure-configuration.v2",
                                         "expected_store": selected["runtime_store"], "publication": {}})}
    monkeypatch.setattr(bridge, "pinned", lambda descriptor, *args, **kwargs: records[descriptor["path"]])
    monkeypatch.setattr(bridge, "service_transport", lambda endpoint: transport)
    monkeypatch.setattr(bridge, "read_wallet", lambda *args, **kwargs: canonical)
    monkeypatch.setattr("service_management.owner_procedure_reader.load_procedure_origin_reader",
                        lambda *args, **kwargs: owner["origin_reader"])
    monkeypatch.setattr("service_management.owner_reviewed_planning.load_reviewed_planning_reader",
                        lambda *args, **kwargs: planning)
    monkeypatch.setattr("process_runtime_client.procedure.ProcedureClient",
                        lambda *args, **kwargs: selected["procedure_client"])
    def select_assembler(publication, runtime_store, assembler_pins):
        assert publication == {} and runtime_store == selected["runtime_store"]
        assert assembler_pins == config["proposal"]["frank_assembler_files"]
        return SimpleNamespace(
            source={name: origin[name] for name in ("namespace", "procedure_id", "source_ref")}, frank=procedure_manifest,
            manifest_sha256=origin["manifest"]["content_hash"], adapters=selected["manifest_verifier"]._adapters,
        ), reviewed_case_proposal

    monkeypatch.setattr("process_runtime.procedure_composition._reviewed_case_publication", select_assembler)

    common = {"mode": "prepare", "endpoint": "http://127.0.0.1:5001", "serviceStore": owner["owner"],
              "subject": subject, "caseId": "case-1", "preparation": pointer("review")}
    before = owner["store"].transact(lambda tx: tx.handoff_counts())
    assert bridge.current_case({**common, "mode": "current-case"}) == {
        "case_id": "case-1", "case_version": 1, "lane": "guarded_v2", "owner_observation": owner["owner"],
    }
    manifest = bridge.prepare({**common, "kind": "manifest", "requestId": "hub-review-manifest", "manifestRef": None})
    manifest_command = json.loads(manifest["commandJson"])
    manifest_result = send("issue", manifest_command)
    proposal = bridge.prepare({**common, "kind": "proposal", "requestId": "hub-review-proposal",
                               "manifestRef": manifest_result["artifact_ref"]})
    command = json.loads(proposal["commandJson"])
    assert command["payload"]["content"]["handling_graph"] == handling["handling_graph"]
    assert command["payload"]["content"]["source_refs"][-1] == template
    assert proposal["runtimeGraph"]["schema"] == "runtime.execution-graph.v1"
    assert all(set(node) == {"step_id", "depends_on"} for node in proposal["runtimeGraph"]["nodes"])
    listed = send("query", {"schema": "service.query.v2", "request_id": "list-hub-reviewed-manifests",
        "operation": "case.plan.manifest.list", "expected_store": command["expected_store"],
        "resource": command["resource"], "payload": {
            "expected_activation_id": owner["owner"]["activation_id"],
            "runtime_store": selected["runtime_store"], "pin": selected["pin"], "cursor": None, "limit": 25}})
    assert any(row["manifest_ref"] == manifest_result["artifact_ref"] and row["reviewed_observation"]
               for row in listed["rows"])
    recovery = {"schema": "service.query.v2", "request_id": "read-hub-proposal", "operation": "command.result.get",
                "expected_store": command["expected_store"], "resource": command["resource"], "payload": {"command": command}}
    assert send("query", recovery) == {"status": "absent"}

    def hidden_case(*args):
        raise ServiceError("not_found")

    with monkeypatch.context() as hidden:
        hidden.setattr(bridge, "service_transport", lambda endpoint: hidden_case)
        with pytest.raises(ServiceError) as error:
            send("query", recovery)
        assert error.value.code == "not_found"

    result = send("issue", command)
    assert send("query", recovery) == {"status": "committed", "commandDigest": proposal["commandDigest"], "result": result}
    assert result["case"]["current_plan_revision_id"] is None and result["release"] is None and result["plan_ref"] is None
    assert owner["store"].transact(lambda tx: tx.handoff_counts()) == before
