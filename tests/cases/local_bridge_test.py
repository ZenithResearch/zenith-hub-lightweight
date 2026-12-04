"""Explicit disposable qualification with the candidate Service on PYTHONPATH."""
import base64
import hashlib
import hmac
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch

from service_management.application import Service
from service_management.authority import LocalDevUntrustedVerifier
from service_management.contracts import canonical
from service_management.errors import ServiceError
from service_management.queries_v2 import register_namespace
from service_management.sqlite_store import SQLiteUnitOfWork
from service_management.store_identity import StoreIdentity

spec = importlib.util.spec_from_file_location("case_read_bridge", Path("profiles/cases/bridge.py").resolve())
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


class LocalBridgeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="hub-case-reader-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.database = self.root / "service.sqlite"
        service = Service(SQLiteUnitOfWork(self.database), verifier=LocalDevUntrustedVerifier(), environment="test", allow_local_dev_untrusted=True)
        for prefix in ("visible", "hidden"):
            commands = [("request.create", None, {"summary": prefix + " request"}),
                        ("request.qualify", 1, {"qualification": "In scope"}),
                        ("request.accept", 2, {"acceptance": "Accepted"}),
                        ("request.convert", 3, {"case_id": prefix + "-case", "obligation": "Prepare a quote"})]
            for i, (op, version, payload) in enumerate(commands):
                service.execute(canonical({"schema": "service.command.v1", "request_id": prefix + "-" + str(i),
                    "operation": op, "resource": {"kind": "ServiceRequest", "id": prefix + "-request"},
                    "expected_version": version, "payload": payload}).encode())
        identity = StoreIdentity(self.database)
        review = self.root / "identity-review.json"
        identity.plan(review, iri_assignments=[{"kind": kind, "id": prefix + suffix, "iri": "urn:original:" + prefix + suffix}
            for prefix in ("visible", "hidden") for kind, suffix in (("Case", "-case"), ("ServiceRequest", "-request"))])
        identity.apply(review)
        metadata = identity.read()
        self.store = {"store_id": metadata.store_id, "dataset_epoch": metadata.dataset_epoch}
        register_namespace(SQLiteUnitOfWork(self.database, identity_mode="required"), "visible", "visible-")
        self.directory = self.root / "case-readers"
        for directory in (self.directory, self.directory / "readers", self.directory / "bindings"):
            directory.mkdir(mode=0o700)
        self.key = b"a" * 64
        self.write(self.directory / "reader.key", self.key)
        self.binding = {"schema": "zenith.hub-case-adapter-binding.v1", "id": "binding-one", "sourceKey": "intake", "workspaceId": "workspace",
            "store": self.store, "activationId": metadata.activation_id, "database": str(self.database), "software": {}, "softwareWitness": {}}
        binding_bytes = self.write(self.directory / "bindings/binding-one.json", self.binding)
        self.policy = {"schema": "zenith.hub-case-read-permission.v1", "id": "reader-one", "subject": "case-reader-one", "sourceKey": "intake", "workspaceId": "workspace",
            "store": self.store, "activationId": metadata.activation_id, "authorityEpoch": "epoch-one", "bindingSha256": hashlib.sha256(binding_bytes).hexdigest(),
            "allowRead": True, "expiresAt": None, "namespaceIds": ["visible"], "storeWide": False,
            "operations": ["store.describe", "case.list", "case.inspect", "case.activity", "request.inspect"]}
        self.write(self.directory / "readers/reader-one.json", self.policy)

    @staticmethod
    def write(path, value):
        raw = value if isinstance(value, bytes) else canonical(value).encode()
        path.write_bytes(raw)
        path.chmod(0o600)
        return raw

    def query(self, op="case.list", id="cases", payload=None):
        return {"schema": "service.query.v2", "request_id": "test-read", "operation": op, "expected_store": self.store,
            "resource": {"kind": "CaseCollection" if op == "case.list" else "Case", "id": id},
            "payload": payload if payload is not None else {"limit": 25, "cursor": None, "state": None}}

    def proof(self, action, key=None):
        data = {"schema": "zenith.hub-case-read-proof.v1", "readerId": "reader-one", "bindingId": "binding-one",
            "action": base64.b64encode(canonical(action).encode()).decode(),
            "policySha256": hashlib.sha256((self.directory / "readers/reader-one.json").read_bytes()).hexdigest(),
            "bindingSha256": hashlib.sha256((self.directory / "bindings/binding-one.json").read_bytes()).hexdigest(),
            "keyId": hashlib.sha256(self.key).hexdigest(), "expiresAt": time.time() + 60}
        raw = canonical(data).encode()
        return {"proof": base64.b64encode(raw).decode(), "mac": hmac.new(key or self.key, raw, hashlib.sha256).hexdigest()}

    def test_list_is_owner_backed_and_namespace_limited(self):
        result = bridge.run(self.directory, self.proof(self.query()))["result"]
        self.assertEqual([r["id"] for r in result["data"]["rows"]], ["visible-case"])
        self.assertEqual(result["data"]["rows"][0]["case_ref"]["iri"], "urn:original:visible-case")

    def test_other_namespace_cannot_be_inspected(self):
        with self.assertRaises(ServiceError) as error:
            bridge.run(self.directory, self.proof(self.query("case.inspect", "hidden-case", {})))
        self.assertEqual(error.exception.code, "not_found")

    def test_receiver_or_fabricated_proof_does_not_grant_case_reading(self):
        with self.assertRaises(ServiceError):
            bridge.run(self.directory, self.proof(self.query(), key=b"b" * 64))

    def test_revocation_rejects_previously_issued_proof(self):
        proof = self.proof(self.query())
        self.write(self.directory / "readers/reader-one.json", {**self.policy, "allowRead": False})
        with self.assertRaises(ServiceError):
            bridge.run(self.directory, proof)

    def test_identity_port_has_no_case_counts_or_private_paths(self):
        action = {"schema": "owner.store-query.v1", "request_id": "identity-test", "operation": "store.describe", "expected_store": self.store}
        value = bridge.run(self.directory, self.proof(action))["result"]
        self.assertEqual(value["store_id"], self.store["store_id"])
        self.assertNotIn(str(self.root), json.dumps(value))
        self.assertNotIn("count", json.dumps(value))

    def test_case_reader_cannot_execute_commands_or_create_placeholder_objects(self):
        action = {"schema": "service.command.v1", "request_id": "unreviewed-create", "operation": "request.create", "resource": {"kind": "ServiceRequest", "id": "visible-new"}, "expected_version": None, "payload": {"summary": "Not allowed"}}
        with self.assertRaises(ServiceError):
            bridge.run(self.directory, self.proof(action))
        result = bridge.run(self.directory, self.proof(self.query()))["result"]
        self.assertEqual(len(result["data"]["rows"]), 1)

    def test_unknown_caller_scope_is_rejected(self):
        action = {**self.query(), "actor": "owner", "namespaceIds": ["hidden"]}
        with self.assertRaises(ServiceError):
            bridge.run(self.directory, self.proof(action))

    def test_symlink_policy_does_not_follow_another_private_permission(self):
        policy = self.directory / "readers/reader-one.json"
        backup = self.directory / "policy-backup.json"
        backup.write_bytes(policy.read_bytes())
        proof = self.proof(self.query())
        policy.unlink()
        policy.symlink_to(backup)
        with self.assertRaises((OSError, ValueError, ServiceError)):
            bridge.run(self.directory, proof)

    def test_move_at_constructor_boundary_cannot_adopt_a_new_activation(self):
        owner = StoreIdentity(self.database)
        plan = self.root / "move-review.json"
        owner.transition_plan("move", plan)
        original = SQLiteUnitOfWork

        def moved_before_construction(*args, **kwargs):
            owner.transition_apply(plan)
            return original(*args, **kwargs)

        with patch("service_management.sqlite_store.SQLiteUnitOfWork", moved_before_construction):
            with self.assertRaises(ServiceError) as error:
                bridge.run(self.directory, self.proof(self.query()))
        self.assertEqual(error.exception.code, "store_identity_mismatch")
        self.assertTrue(original(self.database, identity_mode="required").health())


if __name__ == "__main__":
    unittest.main()
