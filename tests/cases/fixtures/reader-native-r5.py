"""Installed R5 producer/client fixture: private test files, no Runtime daemon."""
from copy import deepcopy
from datetime import UTC, datetime
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import time
from service_management.application import Service
from service_management.authority import VerifiedCall
from service_management.contracts import canonical
from service_management.execution_map_dependency import require_execution_map_sdk, OWNER_GRAPH_SCHEMA_SHA256
from service_management.guarded_admin import setup_plan, setup_apply
from service_management.guarded_client import validate_result
from service_management.guarded_storage import activation_plan, activation_apply, artifact_scope
from service_management.queries_v2 import ReadScope, ScopedReadVerifier
from service_management.read_client import ReadClient
from service_management.runtime_port import content_digest
from service_management.semantic_profile import DIRECTORY_SCHEMA, HANDLING_SCHEMA
from service_management.semantic_repository import SemanticRepository
from service_management.sqlite_store import SQLiteUnitOfWork

os.umask(0o077)
value = json.load(sys.stdin)
database, root = Path(value["database"]).resolve(), Path(value["semanticRoot"]).resolve()
test_root = database.parent
assert test_root.name.startswith("hub-native-reader-") and root.is_relative_to(test_root)
assert json.loads((test_root / ".native-test-root.json").read_text()) == {"schema": "zenith.hub-native-test-root.v1", "root": str(test_root)}
sdk = require_execution_map_sdk()
assert Path(sdk.__file__).resolve().is_relative_to(Path(sys.prefix).resolve())


class Verifier:
    def verify(self, command, evidence, now):
        return VerifiedCall("fixture", "service-management", command.digest, now + 60, "verified_call")


class Runtime:
    """Wire transport double; owner graph decoding uses the actual installed SDK."""
    supports_guarded_dispatch = True
    def __init__(self):
        self.expected_store = {"store_id": "11111111-1111-4111-8111-111111111111", "dataset_epoch": "22222222-2222-4222-8222-222222222222", "activation_id": "33333333-3333-4333-8333-333333333333"}
        self.compiled = {"schema": "process.compiled.v1", "process_id": "native-map", "inputs": {}, "steps": [{"step_id": "compute", "depends_on": [], "inputs": {}, "outputs": {}, "bindings": {}, "capabilities": [], "resources": [], "max_attempts": 1}], "roots": ["compute"], "topological_order": ["compute"]}
        self.pin = {"process_id": "native-map", "process_version": "native-map-v1", "compilation_hash": content_digest(self.compiled)}
        self.effect_calls, self.graph_reads = [], 0
        self.client = sdk.OwnerRuntimeClient("http://127.0.0.1:1", authority=lambda body: b"disposable-test-proof")
        runtime = self
        class MemoryOpener:
            def open(self, request, timeout):
                body = json.loads(request.data)["request"]
                assert body["operation"] == "version.graph"
                runtime.graph_reads += 1
                graph = {"schema": "runtime.execution-graph.v1", "nodes": [{"step_id": "compute", "depends_on": []}], "roots": ["compute"], "topological_order": ["compute"]}
                result = {"schema": "owner.runtime-query-result.v1", "request_id": body["request_id"], "operation": "version.graph", "data": {"store": deepcopy(runtime.expected_store), "observed_at_ms": 1000, "pin": deepcopy(runtime.pin), "source_revision": 1, "graph": graph, "graph_sha256": content_digest(graph)}}
                return io.BytesIO(canonical(result).encode())
        self.client.opener = MemoryOpener()

    def describe_store(self, *, request_id, expected_store=None):
        return {"schema": "owner.store-info.v1", "request_id": request_id, "service": "process-runtime", **deepcopy(self.expected_store), "capabilities": ["handoff.consume", "run.cancel", "handoff.retire", "run.effect-settlement", "handoff.inspect", "version.graph"]}

    def query(self, query):
        assert query["operation"] == "version.get"
        return {"schema": "runtime.query-result.v1", "operation": "version.get", "data": {"pin": deepcopy(self.pin), "compiled": deepcopy(self.compiled), "ordinal": 1, "source_revision": 1, "published_at_ms": 1000}}

    def version_graph(self, query):
        return self.client.version_graph(query)

    def new_command(self, operation, *, request_id, expected_version, payload):
        assert operation == "handoff.consume"
        return {"schema": "runtime.command.v1", "operation": operation, "request_id": request_id, "resource": "handoffs/" + content_digest({"source": payload["source"], "event_id": payload["event_id"]}), "expected_version": expected_version, "payload": deepcopy(payload)}

    def forbidden(self, *args, **kwargs):
        self.effect_calls.append("provider-effect")
        raise AssertionError("No fixture may dispatch a Runtime mutation")
    consume_handoff = cancel_run = retire_handoff = effect_settlement = handoff_inspect = forbidden


storage = SQLiteUnitOfWork(database, identity_mode="required")
assert storage.transact(lambda tx: tx._connection.execute("SELECT 1 FROM sqlite_schema WHERE name='owner_execution_maps'").fetchone()) is None
entity = {"iri": "urn:test:fixture-owner", "type": "zn:Agent"}
policy = {"policy_id": "r5-native-policy", "revision": 1, "decision_subjects": {"fixture": entity}, "max_decision_seconds": 3600, "release_review_requirements": [], "closure_review_requirements": []}
extension = setup_plan(storage, root, value["extensionPlan"], policy, clock=time.time, execution_maps=True)
setup = setup_apply(storage, value["extensionPlan"], clock=time.time)
assert extension["schema"] == "service.semantic-setup-plan.v2"
repository = SemanticRepository(root, storage.identity.read())
runtime = Runtime()
service = Service(storage, verifier=Verifier(), semantic_repository=repository, runtime=runtime)
activation_apply(service, activation_plan(service, setup["policy_ref"], [value["caseId"]]))
metadata, counter = storage.identity.read(), 0


def execute(operation, payload):
    global counter
    counter += 1
    version = storage.transact(lambda tx: tx.get_case(value["caseId"]).version)
    command = {"schema": "service.command.v2", "request_id": "native-r5-" + str(counter), "operation": operation, "expected_store": {"store_id": metadata.store_id, "dataset_epoch": metadata.dataset_epoch}, "resource": {"kind": "Case", "id": value["caseId"]}, "expected_version": version, "payload": payload}
    return validate_result(command, service.execute_v2(canonical(command).encode()))


source = execute("case.source.publish", {"request_version": 4, "kind": "sop", "body": {"instructions": "Keep complete handling content – 読む 🙂"}})["artifact_ref"]
manifest = execute("case.plan.manifest.prepare", {"request_version": 4, "runtime_store": runtime.expected_store, "pin": runtime.pin})["artifact_ref"]
case, request = storage.transact(lambda tx: (tx.get_case(value["caseId"]), tx.get_request(tx.get_case(value["caseId"]).service_request_id)))
case_ref, request_ref = storage.transact(lambda tx: (repository.validate_projection(tx._connection, "Case", case.as_dict()), repository.validate_projection(tx._connection, "Request", request.as_dict())))
directory = {"directory_id": "native-r5-directory", "source_refs": [source], "entities": [entity], "roles": [], "routes": []}
directory_ref = storage.transact(lambda tx: repository.publish_artifact(tx._connection, directory, artifact_id="native-r5-directory", content_schema=DIRECTORY_SCHEMA, observed_at=datetime.now(UTC).isoformat()))
storage.transact(lambda tx: artifact_scope(tx._connection, directory_ref, value["caseId"]))


def node(key):
    return {"id": key, "label": "Same label – 同じ 🙂", "kind": "task", "instructions": "Exact retained node instructions", "content_refs": [], "responsibility": {"entity": entity, "role_id": None, "source_ref": directory_ref, "route": None}, "evidence_requirements": [], "review_requirement_ids": []}


unicode_value = "界🙂" * 110000
content = {"schema": "case-handling-plan.v1", "case_ref": case_ref, "request_ref": request_ref, "obligation": case.obligation, "instructions": "Keep complete handling content – 読む 🙂", "inputs": {"unicodeLong": unicode_value}, "constraints": ["No provider dispatch"], "source_refs": [source], "runtime": {"runtime_store": runtime.expected_store, "pin": runtime.pin, "inputs": {}, "manifest_ref": manifest}, "review_requirements": [], "handling_graph": {"nodes": [node("design"), node("review"), node("unmapped")], "edges": []}}
# Public guarded commands retain the 64-KiB ingress body bound. This large,
# already-retained proposal uses the trusted owner publication API; release and
# map admission below still use the actual small closed v2 commands.
proposal = storage.transact(lambda tx: repository.publish_artifact(tx._connection, content, artifact_id="native-r5-large-proposal", content_schema=HANDLING_SCHEMA, observed_at=datetime.now(UTC).isoformat()))
storage.transact(lambda tx: artifact_scope(tx._connection, proposal, value["caseId"]))
release = execute("case.plan.approve-and-release", {"decision_id": "native-r5-decision", "request_version": 4, "policy_ref": setup["policy_ref"], "review_refs": [], "reason": "Synthetic release with no provider dispatch", "valid_until": datetime.fromtimestamp(time.time() + 600, UTC).isoformat(), "release_id": "native-r5-release", "plan_id": "native-r5-plan", "proposal_ref": proposal, "runtime_store": runtime.expected_store, "expected_previous_plan": None})
mapping = {"schema": "case-execution-map.v1", "map_id": "native-r5-map-one", "case_ref": content["case_ref"], "plan_ref": release["plan_ref"], "content_ref": proposal, "source_refs": content["source_refs"], "manifest_ref": manifest, "runtime_store": runtime.expected_store, "pin": runtime.pin, "completion_semantics": "runtime-support-only", "nodes": [{"node_id": "design", "step_ids": ["compute"], "aggregation": "all-success"}, {"node_id": "review", "step_ids": ["compute"], "aggregation": "observe-only"}]}
first = execute("case.execution-map.publish", {"request_version": 4, "content": mapping})["artifact_ref"]
second = execute("case.execution-map.publish", {"request_version": 4, "content": {**mapping, "map_id": "native-r5-map-two"}})["artifact_ref"]
scope = ReadScope("native-r5-read", (value["namespace"],), False, frozenset({"case.execution-map.list", "case.execution-map.inspect", "case.object.read"}), frozenset(), metadata.store_id, metadata.dataset_epoch)
service.read_verifier = ScopedReadVerifier(Verifier(), lambda call, query, now: scope)
client = ReadClient(lambda route, body, evidence: service.query_v2(body))


def read(operation, payload):
    query = {"schema": "service.query.v2", "request_id": "native-r5-sdk-" + operation, "operation": operation, "expected_store": {"store_id": metadata.store_id, "dataset_epoch": metadata.dataset_epoch}, "resource": {"kind": "Case", "id": value["caseId"]}, "payload": payload}
    return client.query(query)["data"]


page = read("case.execution-map.list", {"plan_ref": release["plan_ref"], "limit": 1, "cursor": None})
assert page["map_refs"] == [first] and not page["complete"]
assert read("case.execution-map.inspect", {"map_ref": first})["unmapped_node_ids"] == ["unmapped"]
plan_document = read("case.object.read", {"ref": release["plan_ref"]})["document"]
assert plan_document["record"]["content"]["value"]["inputs"]["unicodeLong"] == unicode_value
assert runtime.effect_calls == [] and runtime.graph_reads == 2
print(json.dumps({"planRef": release["plan_ref"], "contentRef": proposal, "mapRefs": [first, second], "sdkModule": str(Path(sdk.__file__).resolve()), "sdkSchemaSha256": OWNER_GRAPH_SCHEMA_SHA256, "extensionSchema": extension["schema"], "unicodeSha256": hashlib.sha256(unicode_value.encode()).hexdigest(), "unicodeBytes": len(unicode_value.encode()), "typedPlanBytes": len(canonical(plan_document).encode()), "graphSdkReads": runtime.graph_reads, "providerEffects": runtime.effect_calls, "largeProposalSeed": "trusted-owner-artifact-publication"}, ensure_ascii=False))
