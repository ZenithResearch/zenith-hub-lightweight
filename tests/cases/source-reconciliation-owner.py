"""Disposable installed-owner fixture; no saved-root or network operations."""
from dataclasses import asdict
import hashlib
import json
import os
from pathlib import Path
import sys

from service_management.store_identity import StoreIdentity
from service_management.sqlite_store import SQLiteUnitOfWork

os.umask(0o077)
value = json.load(sys.stdin)
root = Path(value["root"]).resolve(strict=True)
assert root.name.startswith("hub-source-native-")
assert json.loads((root / ".source-test-root.json").read_text()) == {"root": str(root)}
database = Path(value["database"])
assert database.parent == root

if value["operation"] == "initialize":
    from service_management.application import Service
    from service_management.authority import VerifiedCall
    from service_management.queries_v2 import register_namespace
    storage = SQLiteUnitOfWork.initialize(database)
    register_namespace(storage, "native", "native-", request_iri_base="urn:test:native:requests:", case_iri_base="urn:test:native:cases:")

    class Verifier:
        def verify(self, command, evidence, now):
            return VerifiedCall("test-owner", "service-management", command.digest, now + 60, "verified_call")

    service = Service(storage, verifier=Verifier())
    for number in [1, 2]:
        resource = {"kind": "ServiceRequest", "id": "native-request-" + str(number)}
        for version, (operation, payload) in enumerate([
            ("request.create", {"summary": "Disposable request " + str(number)}),
            ("request.qualify", {"qualification": "Synthetic qualification"}),
            ("request.accept", {"acceptance": "Synthetic acceptance"}),
            ("request.convert", {"case_id": "native-case-" + str(number), "obligation": "Synthetic obligation"}),
        ]):
            command = {"schema": "service.command.v1", "operation": operation, "request_id": "native-command-" + str(number) + "-" + str(version), "resource": resource, "expected_version": version or None, "payload": payload}
            service.execute(json.dumps(command).encode())
    print(json.dumps(asdict(storage.identity.read())))
else:
    assert value["operation"] in {"move", "restore"}
    identity = StoreIdentity(database)
    if value["operation"] == "move":
        moved = root / "moved.sqlite"
        os.rename(database, moved)
        new = StoreIdentity(moved)
        os.rename(identity.activation_file, new.activation_file)
        identity = new
    plan_file = root / "owner-transition.json"
    plan = identity.transition_plan(value["operation"], plan_file)
    identity.transition_apply(plan_file)
    print(json.dumps({"database": str(identity.database), "path": str(plan_file), "planId": plan["plan_id"], "sha256": hashlib.sha256(plan_file.read_bytes()).hexdigest()}))
