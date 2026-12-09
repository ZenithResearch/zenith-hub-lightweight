"""Private, narrow owner SDK and Frank assembly pipe for inert Case planning."""

import base64
from http.client import HTTPConnection
import json
from pathlib import Path
import sys
from urllib.parse import urlsplit
from uuid import uuid4

MAX_INPUT = 6_000_000
MAX_RESULT = 2_000_000
MAX_NATIVE_REQUEST = 65_536
ZERO_ID = "00000000-0000-0000-0000-000000000000"
MANIFEST = "case.plan.manifest.prepare-reviewed"
PROPOSAL = "case.plan.generated-proposal.publish-reviewed"
MANIFEST_LIST = "case.plan.manifest.list"
EVIDENCE_LIST = "case.plan.evidence.list"
RECOVER = "command.result.get"
DIRECTORY = "case.recipient-directory.publish-reviewed"
PUBLISH_ROLE = "case.plan.role-evidence.publish-reviewed"
ABSENT_RESULT = "case_planning_original_absent"
WRITES = {MANIFEST, PROPOSAL, DIRECTORY, PUBLISH_ROLE}


class PlanningPipeError(Exception):
    pass


def require(condition, code="case_planning_not_qualified"):
    if not condition:
        raise PlanningPipeError(code)


def exact(value, *fields):
    require(type(value) is dict and set(value) == set(fields))
    return value


def endpoint_port(endpoint):
    host = urlsplit(endpoint)
    require(host.port is not None and host.port > 0 and endpoint == f"http://127.0.0.1:{host.port}")
    return host.port


def service_transport(endpoint):
    from service_management.contracts import canonical
    from service_management.errors import ServiceError
    from service_management.native_authority import MAX_AUTHORITY_BYTES

    port = endpoint_port(endpoint)

    def call(path, body, evidence):
        require(path in ("/v2/commands", "/v2/queries") and type(evidence) is bytes
                and 0 < len(evidence) <= MAX_AUTHORITY_BYTES)
        request = json.loads(body)
        envelope = canonical({"schema": "service.transport.v2", "request": request,
                              "authority_base64": base64.b64encode(evidence).decode("ascii")}).encode()
        client = HTTPConnection("127.0.0.1", port, timeout=8)
        try:
            client.request("POST", path, body=envelope, headers={"Content-Type": "application/json"})
            response = client.getresponse()
            raw = response.read(MAX_RESULT + 1)
            require(len(raw) <= MAX_RESULT, "case_planning_result_unavailable")
            result = json.loads(raw)
            if (response.status == 404 and request.get("operation") == RECOVER and isinstance(result, dict)
                    and result.get("schema") == "service.error.v1" and result.get("request_id") == request["request_id"]
                    and isinstance(result.get("error"), dict) and result["error"].get("code") == ABSENT_RESULT):
                raise ServiceError(ABSENT_RESULT, details=result["error"].get("details"))
            if (response.status in {401, 403} and request.get("operation") == EVIDENCE_LIST
                    and isinstance(result, dict) and result.get("schema") == "service.error.v1"
                    and result.get("request_id") == request["request_id"]):
                raise PlanningPipeError("case_planning_evidence_not_admitted")
            require(response.status == 200, "case_planning_result_unavailable")
            return result
        finally:
            client.close()

    return call


def service_dispatch(value):
    from service_management.contracts import canonical, load_json
    from service_management.errors import ServiceError
    from service_management.guarded_client import GuardedClient
    from service_management.read_client import ReadClient

    exact(value, "mode", "endpoint", "requestJson", "authorityBase64")
    raw = value["requestJson"].encode()
    require(len(raw) <= MAX_NATIVE_REQUEST)
    body = load_json(raw)
    require(canonical(body).encode() == raw)
    evidence = base64.b64decode(value["authorityBase64"], validate=True)
    transport = service_transport(value["endpoint"])
    operation = body.get("operation")
    if value["mode"] == "issue" and operation in {*WRITES, "case.plan.review.retire"}:
        return GuardedClient(transport).execute(body, evidence)
    require(value["mode"] == "query")
    if operation in (MANIFEST_LIST, EVIDENCE_LIST, "case.plan.review.disposition.get"):
        return ReadClient(transport).query(body, evidence)["data"]
    require(operation == RECOVER and body.get("payload", {}).get("command", {}).get("operation") in WRITES)
    try:
        observed = ReadClient(transport).query(body, evidence)["data"]
    except ServiceError as error:
        if error.code == ABSENT_RESULT:
            original = body["payload"]["command"]
            if original["operation"] in (DIRECTORY, PUBLISH_ROLE) and error.details:
                from service_management.guarded_contracts import GuardedCommand

                digest = GuardedCommand.parse(canonical(original).encode()).digest
                if original["operation"] == PUBLISH_ROLE and "role_response_schema" in error.details:
                    exact(error.details, "role_response_schema", "original_command_digest")
                    state = error.details["role_response_schema"]
                    require(state in {"active", "unavailable"} and error.details["original_command_digest"] == digest,
                            "case_planning_result_unavailable")
                    return {"status": "absent", "roleResponseSchema": state, "commandDigest": digest}
                exact(error.details, "fence", "original_command_digest")
                fences = {"advanced_case_version"}
                if original["operation"] == DIRECTORY:
                    fences.add("retained_directory_identity")
                require(error.details["fence"] in fences
                        and error.details["original_command_digest"] == digest, "case_planning_result_unavailable")
                return {"status": "fenced", "fence": error.details["fence"], "commandDigest": digest}
            return {"status": "absent"}
        raise
    return {"status": "committed", "commandDigest": observed["command_digest"], "result": observed["result"]}


def prepare_directory(value):
    from service_management.contracts import canonical
    from service_management.guarded_contracts import GuardedCommand
    from service_management.handling_content import validate_directory

    exact(value, "mode", "command")
    command = value["command"]
    require(command.get("operation") == DIRECTORY and command["payload"]["previous_ref"] is None)
    content = exact(command["payload"]["content"], "directory_id", "entities", "roles", "routes", "source_refs")
    require(content["routes"] == [] and content["source_refs"] == [] and type(content["entities"]) is list
            and 0 < len(content["entities"]) <= 24, "case_planning_invalid_directory")
    try:
        validate_directory(content, None)
        raw = canonical(command).encode()
        prepared = GuardedCommand.parse(raw)
    except (TypeError, ValueError):
        raise PlanningPipeError("case_planning_invalid_directory") from None
    return {"commandJson": raw.decode(), "commandDigest": prepared.digest}


def role_authoring(value):
    from types import SimpleNamespace

    from service_management import reviewed_planning
    from service_management.contracts import canonical, load_json
    from service_management.guarded_contracts import GuardedCommand, ref_shape
    from service_management.owner_procedure_reader import load_procedure_origin_reader
    from service_management.owner_reviewed_planning import ROLE_SOURCE_CANDIDATES_SCHEMA, load_reviewed_planning_reader
    from service_management.procedure_origin import validate_origin
    from service_management.response_schema_setup import load_selected_response_registry
    from service_management.runtime_port import content_digest
    from service_management.semantic_profile import SOURCE_SCHEMA, SemanticProfile

    drafting = value["mode"] == "prepare-role"
    fields = ("mode", "endpoint", "serviceStore", "subject", "caseId", "preparation")
    exact(value, *fields, *(("requestId", "draft") if drafting else ()))
    config = exact(load_json(pinned(value["preparation"]), maximum=262144), "schema", "case_ref", "procedure_origin",
                   "runtime_endpoint", "service_reader", "publication_reader", "planning_reader", "proposal")
    require(config["schema"] == "zenith.hub-reviewed-case-plan-preparation.v1")
    case_ref, origin = ref_shape(config["case_ref"]), config["procedure_origin"]
    validate_origin(origin)
    store, subject, case_id = value["serviceStore"], value["subject"], value["caseId"]
    expected = {key: store[key] for key in ("store_id", "dataset_epoch")}
    require(case_ref["canonical_id"] == case_id and all(case_ref[key] == expected[key] for key in expected))
    read, _, _ = service_case_read_port(value["endpoint"], store, subject, case_id, config["service_reader"])
    current = read("case.handling.inspect", {})
    require(current["case_ref"] == case_ref and current["case"]["state"] == "open"
            and current["case"]["current_plan_revision_id"] is None and current["lane"] == "guarded_v2",
            "case_planning_selection_changed")
    p, r = (exact(config[key], "path", "sha256") for key in ("publication_reader", "planning_reader"))
    publication = load_procedure_origin_reader(p["path"], p["sha256"])
    planning = load_reviewed_planning_reader(r["path"], r["sha256"], expected_service=store,
        expected_runtime=origin["runtime_store"], endpoint=config["runtime_endpoint"], publication_reader=publication)
    candidates = planning.role_source_candidates(origin, subject=subject, case_ref=case_ref)
    require(candidates["schema"] == ROLE_SOURCE_CANDIDATES_SCHEMA and candidates["service_store"] == store
            and candidates["subject"] == subject and candidates["case_ref"] == case_ref
            and candidates["procedure_origin"] == origin)
    profile = SemanticProfile()
    builtin = {"id": SOURCE_SCHEMA, "sha256": profile.schema_hashes[SOURCE_SCHEMA]}
    output_kinds = profile.schemas[SOURCE_SCHEMA]["properties"]["kind"]["enum"]
    schemas = [{**builtin, "label": "Service evidence"}]
    registry_root = (config["proposal"] or {}).get("response_schema_registry_root")
    if registry_root is not None:
        registry = load_selected_response_registry(registry_root, SimpleNamespace(**store))
        if registry is not None:
            schemas.extend({**pin, "label": pin["id"] + " (verify on review)"} for pin in registry.active_pins())
    options_ref = content_digest({"store": store, "case_ref": case_ref, "request_ref": current["source_request_ref"],
        "policy_ref": current["policy_ref"], "origin": origin, "generation": candidates["runtime_selection_sha256"],
        "candidates": candidates["candidates"], "complete": candidates["complete"], "schemas": schemas,
        "output_kinds": output_kinds})
    revision = int(origin["source_ref"]["revisionId"].rsplit(":v", 1)[1])
    if not drafting:
        return {"procedureId": origin["procedure_id"], "sourceRevision": revision, "optionsRef": options_ref,
                "rows": candidates["candidates"], "complete": candidates["complete"], "schemas": schemas,
                "outputKinds": output_kinds}
    draft = exact(value["draft"], "optionsRef", "selection", "schema", "outputName", "bindingName")
    selection = exact(draft["selection"], "role", "step_id", "adapter_id")
    pin = exact(draft["schema"], "id", "sha256")
    require(draft["optionsRef"] == options_ref and selection in candidates["candidates"] and draft["bindingName"] in output_kinds
            and any(pin == {k: row[k] for k in pin} for row in schemas),
            "case_planning_selection_changed")
    body = {"schema": reviewed_planning.ROLE_BINDING, **selection,
            **{key: origin[key] for key in reviewed_planning.ROLE_ORIGIN_FIELDS}, "inputs": {},
            "outputs": {draft["outputName"]: draft["bindingName"]}, "response_schema": pin}
    command = {"schema": "service.command.v2", "request_id": value["requestId"], "operation": PUBLISH_ROLE,
               "expected_store": expected, "resource": {"kind": "Case", "id": case_id},
               "expected_version": current["case"]["version"], "payload": {
                   "expected_activation_id": store["activation_id"], "case_ref": case_ref,
                   "request_ref": current["source_request_ref"], "request_version": current["source_request"]["version"],
                   "policy_ref": current["policy_ref"], "procedure_origin": origin,
                   "eligibility_generation_sha256": candidates["runtime_selection_sha256"], "body": body}}
    raw = canonical(command).encode()
    original = GuardedCommand.parse(raw)
    return {"commandJson": raw.decode(), "commandDigest": original.digest, "optionsRef": options_ref}


def pinned(descriptor, maximum=262144):
    from service_management.wallet_service_authority import _read_pinned

    exact(descriptor, "path", "sha256")
    return _read_pinned(Path(descriptor["path"]), descriptor["sha256"], maximum, executable=False)


def read_wallet(selection, *, application, store, resource, operations, subject=None):
    from service_management.contracts import canonical, load_json
    from service_management.wallet_service_authority import (
        CastaliaWalletRuntimeAuthority, CastaliaWalletServiceAuthority, MAX_CONFIGURATION_BYTES,
        MAX_EXECUTABLE_BYTES, _read_pinned,
    )

    exact(selection, "executable", "executable_sha256", "configuration", "configuration_sha256")
    service = application == "service"
    base = CastaliaWalletServiceAuthority if service else CastaliaWalletRuntimeAuthority
    scope_key = "service_v2" if service else "runtime_procedure"
    profile_schema = ("castalia.wallet-service-command.service-v2.v1" if service
                      else "castalia.wallet-service-command.runtime-procedure.v1")
    wire = "service.query.v2" if service else "procedure.query.v1"
    native_names = {operation: f"{application}.{operation}.v{2 if service else 1}" for operation in operations}
    expected = {canonical({"operation": name, "resource": resource}) for name in native_names.values()}

    class QueryOnlyWallet(base):
        def _check_profile(self):
            _read_pinned(self.executable, self.executable_sha256, MAX_EXECUTABLE_BYTES, executable=True)
            config = exact(load_json(_read_pinned(self.configuration, self.configuration_sha256,
                MAX_CONFIGURATION_BYTES, executable=False)), "schema", "native_configuration",
                "native_configuration_sha256", "wallet_root", "application", "store_binding", "expected_state", scope_key)
            scope = exact(config[scope_key], "expected_store", "grants")
            grants = scope["grants"]
            require(config["schema"] == profile_schema and config["application"] == application
                    and config["store_binding"].get("application") == application
                    and (subject is None or config["store_binding"].get("subject_id") == subject)
                    and scope["expected_store"] == store and type(grants) is list
                    and len(grants) == len(expected) and {canonical(grant) for grant in grants} == expected)

    owner = QueryOnlyWallet(**selection)

    def authorize(request):
        require(request.get("schema") == wire and request.get("operation") in native_names)
        if service:
            require(request.get("expected_store") == {key: store[key] for key in ("store_id", "dataset_epoch")}
                    and request.get("resource") == {"kind": "Case", "id": resource.removeprefix("cases/")})
        else:
            from process_runtime_client.procedure_contract import resource_for, validate_wire

            validate_wire(request, "query")
            require(request["expected_store"] == store and resource_for(request) == resource)
        raw = canonical(request).encode()
        return owner._invoke("query", raw) if service else owner._invoke_runtime("query", raw)

    return authorize


def service_case_read_port(endpoint, store, subject, case_id, profile):
    from service_management.read_client import ReadClient

    expected = {key: store[key] for key in ("store_id", "dataset_epoch")}
    evidence = read_wallet(profile, application="service", store=store, resource=f"cases/{case_id}",
                           operations={"case.handling.inspect", "case.object.read"}, subject=subject)
    client = ReadClient(service_transport(endpoint))

    def read(operation, payload):
        query = {"schema": "service.query.v2", "operation": operation, "request_id": str(uuid4()),
                 "expected_store": expected, "resource": {"kind": "Case", "id": case_id}, "payload": payload}
        data = client.query(query, evidence(query))["data"]
        require(data["case_id"] == case_id and data["owner_observation"] == store, "case_planning_selection_changed")
        return data

    return read, client, evidence


def current_case(value):
    from service_management.contracts import load_json
    from service_management.guarded_contracts import ref_shape

    exact(value, "mode", "endpoint", "serviceStore", "subject", "caseId", "preparation")
    config = exact(load_json(pinned(value["preparation"], maximum=262144)), "schema", "case_ref", "procedure_origin",
                   "runtime_endpoint", "service_reader", "publication_reader", "planning_reader", "proposal")
    require(config["schema"] == "zenith.hub-reviewed-case-plan-preparation.v1")
    case_ref = ref_shape(config["case_ref"])
    store, case_id = value["serviceStore"], value["caseId"]
    require(case_ref["canonical_id"] == case_id and all(case_ref[key] == store[key] for key in ("store_id", "dataset_epoch")))
    read, _, _ = service_case_read_port(value["endpoint"], store, value["subject"], case_id, config["service_reader"])
    data = read("case.handling.inspect", {})
    return {"case_id": case_id, "case_version": data["case"]["version"],
            "lane": data["lane"], "owner_observation": data["owner_observation"]}


def _proposal_bits(config, origin, *, read, service_client, service_evidence, planning, eligibility, version,
                   store, subject, case_ref, request_ref, policy_ref, request_id, manifest_ref):
    from types import SimpleNamespace

    from process_runtime.procedure_composition import _reviewed_case_publication
    from process_runtime_client.procedure import ProcedureClient
    from service_management.contracts import load_json
    from service_management.guarded_contracts import ref_shape
    from service_management.semantic_profile import SOURCE_SCHEMA

    require(config is not None, "case_planning_authored_source_required")
    fields = ("authored_template_ref", "runtime_reader", "runtime_publication", "manifest_bytes", "frank_assembler_files")
    registry_options = {}
    if "response_schema_registry_root" in config:
        exact(config, *fields, "response_schema_registry_root")
        from service_management.response_schema_setup import load_selected_response_registry

        def registry():
            return load_selected_response_registry(config["response_schema_registry_root"], SimpleNamespace(**store))

        response_registry = registry()
        registry_options["matrix_responses"] = response_registry
    else:
        exact(config, *fields)
    ref = ref_shape(config["authored_template_ref"])
    template = read("case.object.read", {"ref": ref})
    require(template["object_ref"] == ref and template["document"]["recordSchema"] == SOURCE_SCHEMA
            and template["document"]["record"]["kind"] == "original", "case_planning_authored_source_required")
    body = exact(template["document"]["record"]["body"], "schema", "handling", "runtime_inputs", "runtime_support")
    require(body["schema"] == "zenith.hub-case-planning-template.v1", "case_planning_authored_source_required")
    require(type(body["handling"]) is dict and type(body["runtime_inputs"]) is dict
            and type(body["runtime_support"]) is list, "case_planning_authored_source_required")
    supported_refs = body["handling"].get("source_refs")
    require(type(supported_refs) is list and ref not in supported_refs, "case_planning_authored_source_required")
    handling = {**body["handling"], "source_refs": [*supported_refs, ref]}

    runtime_store, namespace, procedure_id = (origin[key] for key in ("runtime_store", "namespace", "procedure_id"))
    runtime_configuration = exact(load_json(pinned(config["runtime_publication"])), "schema", "expected_store", "publication")
    require(runtime_configuration["schema"] in ("runtime.procedure-configuration.v1", "runtime.procedure-configuration.v2")
            and runtime_configuration["expected_store"] == runtime_store)
    selected, assembler = _reviewed_case_publication(
        runtime_configuration["publication"], runtime_store, config["frank_assembler_files"])
    require(selected.source == {name: origin[name] for name in ("namespace", "procedure_id", "source_ref")}
            and selected.manifest_sha256 == origin["manifest"]["content_hash"])
    manifest = pinned(config["manifest_bytes"], 1024 * 1024)
    require(config["manifest_bytes"]["sha256"] == origin["manifest"]["content_hash"]
            and len(manifest) == origin["manifest"]["byte_length"])
    runtime_evidence = read_wallet(config["runtime_reader"], application="runtime", store=runtime_store,
        resource=f"procedures/{namespace}/sources/{procedure_id}", operations={
            "procedure.source.get", "procedure.source.history", "procedure.publication.get", "procedure.file.get",
        })
    procedure_client = ProcedureClient(version["endpoint"], authority=runtime_evidence, timeout=5)

    def procedure(operation, payload):
        return procedure_client.query({"schema": "procedure.query.v1", "operation": operation,
            "request_id": str(uuid4()), "expected_store": runtime_store, "namespace": namespace, "payload": payload})["data"]

    source_selection = {"procedure_id": procedure_id, "source_ref": origin["source_ref"]}
    source = procedure("procedure.source.get", source_selection)["source"]

    def read_file(artifact):
        result = procedure("procedure.file.get", {**source_selection, "artifact": artifact})
        return base64.b64decode(result["content_base64"], validate=True)

    qualified = selected.frank.qualify_procedure_files(source, origin["source_ref"], read_file)
    verifier = selected.frank.ProcedureManifestVerifier(reviewed_manifest_sha256=selected.manifest_sha256,
                                                      source_files=qualified, adapters=selected.adapters)
    roles = []
    select_roles = getattr(planning, "role_selections", None)
    if callable(select_roles):
        role_scope = {"subject": subject, "case_ref": case_ref}
        admitted = select_roles(origin, **role_scope)
        if admitted:
            nodes = {node["id"]: node for node in handling["handling_graph"]["nodes"]}
            roles = [row for row in admitted if row["node_id"] in nodes
                     and row["binding_ref"] in nodes[row["node_id"]]["content_refs"]]
    intent = assembler.assemble_reviewed_case_proposal(
        request_id=request_id, policy_ref=policy_ref,
        eligibility_generation_sha256=eligibility["eligibility_generation_sha256"],
        planning_reader=planning, planning_subject=subject, procedure_client=procedure_client,
        service_reader=service_client, service_read_evidence=service_evidence,
        manifest_raw=manifest, manifest_verifier=verifier, runtime_store=runtime_store,
        namespace=namespace, procedure_id=procedure_id, source_ref=origin["source_ref"],
        publication_ref=origin["publication_ref"], pin=origin["pin"], service_store=store,
        case_ref=case_ref, request_ref=request_ref, service_manifest_ref=manifest_ref,
        handling=handling, runtime_inputs=body["runtime_inputs"], runtime_support=body["runtime_support"],
        reviewed_role_bindings=roles, **registry_options,
    )
    if registry_options:
        require(getattr(registry(), "generation_sha256", None) == getattr(response_registry, "generation_sha256", None),
                "case_planning_selection_changed")
    if roles:
        supported = {(item["node_id"], item["step_id"]) for item in body["runtime_support"]}
        for row, value in zip(roles, intent.origin()["role_observations"], strict=True):
            responsibility = nodes[row["node_id"]]["responsibility"]
            observation = value["admission"]
            role, step = observation["role"], observation["step_id"]
            adapter = selected.adapters.get(observation["adapter_id"])
            require(adapter is not None and role in adapter.roles and (row["node_id"], step) in supported
                    and type(responsibility) is dict and responsibility.get("role_id") == role
                    and any(instruction["role"] == role and step in instruction["step_ids"]
                            for instruction in source["instruction_refs"]))
    return intent.command_bytes, intent.command_digest


def prepare(value):
    from service_management import reviewed_planning
    from service_management.contracts import canonical, load_json
    from service_management.guarded_contracts import GuardedCommand, ref_shape
    from service_management.owner_procedure_reader import load_procedure_origin_reader
    from service_management.owner_reviewed_planning import load_reviewed_planning_reader
    from service_management.procedure_origin import validate_origin, verify_publication

    exact(value, "mode", "endpoint", "serviceStore", "subject", "caseId", "preparation", "kind", "requestId", "manifestRef")
    config = exact(load_json(pinned(value["preparation"]), maximum=262144), "schema", "case_ref", "procedure_origin",
                   "runtime_endpoint", "service_reader", "publication_reader", "planning_reader", "proposal")
    require(config["schema"] == "zenith.hub-reviewed-case-plan-preparation.v1")
    case_ref, origin = ref_shape(config["case_ref"]), config["procedure_origin"]
    validate_origin(origin)
    case_id, store, subject = value["caseId"], value["serviceStore"], value["subject"]
    expected = {key: store[key] for key in ("store_id", "dataset_epoch")}
    require(case_ref["canonical_id"] == case_id and all(case_ref[key] == expected[key] for key in expected))
    read, client, service_evidence = service_case_read_port(
        value["endpoint"], store, subject, case_id, config["service_reader"])
    current = read("case.handling.inspect", {})
    require(current["case_ref"] == case_ref and current["case"]["state"] == "open"
            and current["case"]["current_plan_revision_id"] is None and current["lane"] == "guarded_v2"
            and not current["legacy_plan"] and current["active_replacement_intent_id"] is None,
            "case_planning_selection_changed")
    request_ref, policy_ref = current["source_request_ref"], current["policy_ref"]
    p, r = (exact(config[key], "path", "sha256") for key in ("publication_reader", "planning_reader"))
    publication_reader = load_procedure_origin_reader(p["path"], p["sha256"])
    planning = load_reviewed_planning_reader(r["path"], r["sha256"], expected_service=store,
        expected_runtime=origin["runtime_store"], endpoint=config["runtime_endpoint"], publication_reader=publication_reader)
    scope = {"subject": subject, "case_ref": case_ref}
    eligibility = planning.eligibility(origin, **scope)
    generation = eligibility["eligibility_generation_sha256"]
    reviewed_planning.observe_eligibility(planning, origin, generation, **scope)
    version = reviewed_planning.observe_version(planning, origin, **scope)
    request_id = value["requestId"]
    if value["kind"] == "manifest":
        require(value["manifestRef"] is None)
        command = {"schema": "service.command.v2", "request_id": request_id, "operation": MANIFEST,
            "expected_store": expected, "resource": {"kind": "Case", "id": case_id},
            "expected_version": current["case"]["version"], "payload": {
                "expected_activation_id": store["activation_id"], "request_version": current["source_request"]["version"],
                "case_ref": case_ref, "request_ref": request_ref, "policy_ref": policy_ref, "procedure_origin": origin,
                "eligibility_generation_sha256": generation,
            }}
        original = GuardedCommand.parse(canonical(command).encode())
        verify_publication(publication_reader, origin, version, command_digest=original.digest, **scope)
        command_json, command_digest = canonical(original.as_dict()).encode(), original.digest
    else:
        require(value["kind"] == "proposal")
        command_json, command_digest = _proposal_bits(config["proposal"], origin, read=read,
            service_client=client, service_evidence=service_evidence, planning=planning, eligibility=eligibility,
            version={**version, "endpoint": config["runtime_endpoint"]}, store=store, subject=subject, case_ref=case_ref,
            request_ref=request_ref, policy_ref=policy_ref, request_id=request_id, manifest_ref=ref_shape(value["manifestRef"]))
    require(read("case.handling.inspect", {}) == current, "case_planning_selection_changed")
    require(load_json(pinned(value["preparation"]), maximum=262144) == config)
    original = json.loads(command_json)
    recovery = {"schema": "service.query.v2", "request_id": ZERO_ID, "operation": RECOVER,
        "expected_store": expected, "resource": original["resource"], "payload": {"command": original}}
    require(len(command_json) <= MAX_NATIVE_REQUEST and len(canonical(recovery).encode()) <= MAX_NATIVE_REQUEST)
    compiled = version["compiled"]
    require(1 <= len(compiled["steps"]) <= 1000)
    graph = {"schema": "runtime.execution-graph.v1", "roots": compiled["roots"],
             "topological_order": compiled["topological_order"],
             "nodes": [{key: step[key] for key in ("step_id", "depends_on")} for step in compiled["steps"]]}
    return {"commandJson": command_json.decode(), "commandDigest": command_digest, "runtimeGraph": graph}


if __name__ == "__main__":
    try:
        raw = sys.stdin.buffer.read(MAX_INPUT + 1)
        require(len(raw) <= MAX_INPUT)
        value = json.loads(raw)
        mode = value.get("mode")
        if mode == "prepare":
            result = prepare(value)
        elif mode == "prepare-directory":
            result = prepare_directory(value)
        elif mode in ("role-options", "prepare-role"):
            result = role_authoring(value)
        elif mode == "current-case":
            result = current_case(value)
        else:
            result = service_dispatch(value)
        print(json.dumps({"result": result}, ensure_ascii=False, allow_nan=False, separators=(",", ":")))
    except PlanningPipeError as error:
        print(json.dumps({"error": str(error)}, separators=(",", ":")))
    except ImportError:
        print('{"error":"case_planning_not_qualified"}')
    except Exception:
        print('{"error":"case_planning_result_unavailable"}')
