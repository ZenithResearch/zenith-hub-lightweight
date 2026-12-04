"""Disposable fixture writer. Invoked only with a sealed installed interpreter."""
import json
import os
from pathlib import Path
import sys
import time
from service_management.application import Service
from service_management.authority import VerifiedCall
from service_management.sqlite_store import SQLiteUnitOfWork


os.umask(0o077)
value = json.load(sys.stdin)
test_root = Path(value["database"]).resolve().parent
if test_root.name == "request-intake":
    test_root = test_root.parent
    assert test_root.name.startswith(("hub-receiver-cutover-", "hub-native-reader-"))
else:
    assert test_root.name.startswith("hub-native-reader-")
assert json.loads((test_root / ".native-test-root.json").read_text()) == {"schema": "zenith.hub-native-test-root.v1", "root": str(test_root)}


class Verifier:
    def verify(self, command, evidence, now):
        return VerifiedCall(value["subject"], "service-management", command.digest, now + 60, "verified_call")


if value["operation"] == "owner-initialize":
    from dataclasses import asdict
    print(json.dumps(asdict(SQLiteUnitOfWork.initialize(value["database"]).identity.read())))
elif value["operation"] == "commands":
    if "expectedMetadata" in value:
        storage = SQLiteUnitOfWork(value["database"], identity_mode="required", expected_metadata=value["expectedMetadata"])
    else:
        storage = SQLiteUnitOfWork(value["database"])
    service = Service(storage, verifier=Verifier())
    print(json.dumps([service.execute(json.dumps(command).encode()) for command in value["commands"]]))
else:
    assert value["operation"] == "semantic-setup"
    from service_management.guarded_admin import setup_plan, setup_apply
    storage = SQLiteUnitOfWork(value["database"], identity_mode="required")
    policy = {"policy_id": "test-policy", "revision": 1, "decision_subjects": {"fixture": {"iri": "urn:test:fixture-owner", "type": "zn:Agent"}},
              "max_decision_seconds": 3600, "release_review_requirements": [], "closure_review_requirements": []}
    setup_plan(storage, value["semanticRoot"], value["planFile"], policy, clock=time.time)
    print(json.dumps(setup_apply(storage, value["planFile"], clock=time.time)))
