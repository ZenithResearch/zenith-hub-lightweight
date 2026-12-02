"""V2 proof fixtures; no installed Service software, Matrix server or live data."""
import base64
import hashlib
import hmac
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import time
import types
import unittest
from unittest.mock import patch

REPO = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("bridge_v2", REPO / "profiles/request-intake/bridge.py")
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)

class Forbidden(Exception):
    pass

class Service:
    before_final = None
    def __init__(self, storage, verifier):
        self.verifier = verifier
    def execute(self, raw):
        value = json.loads(raw)
        command = types.SimpleNamespace(operation=value["operation"], resource=types.SimpleNamespace(**value["resource"]), digest=hashlib.sha256(raw).hexdigest())
        self.verifier.verify(command, None, time.time())
        if Service.before_final:
            Service.before_final()
        verified = self.verifier.verify(command, None, time.time())
        return {"subject": verified.subject}
    query = execute

class V2Tests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name).resolve()
        self.receiver = "a" * 20
        self.key = b"1" * 64
        (self.root / "receiver.key").write_bytes(self.key)
        (self.root / "receiver.key").chmod(0o600)
        (self.root / "policies").mkdir(mode=0o700)
        self.policy_id = "policies/" + self.receiver + ".json"
        self.admission = {
            "namespace": self.receiver,
            "subject": "hub-matrix-" + self.receiver,
            "storeId": "urn:zenith:hub:service-store:" + hashlib.sha256(str(self.root / "service.sqlite").encode()).hexdigest(),
            "keyId": hashlib.sha256(self.key).hexdigest(),
            "policyId": self.policy_id,
            "requestIriBase": "urn:zenith:hub:receiver:" + self.receiver + ":requests:",
        }
        self.policy = {"schema": "zenith.hub-local-receiver-policy.v2", "receiverId": self.receiver, "binding": "binding", "activationId": "activation-1", "admission": self.admission, "allowCreate": True, "allowRead": True}
        self.write_policy()
        self.modules = {
            "service_management.application": types.SimpleNamespace(Service=Service),
            "service_management.authority": types.SimpleNamespace(AUDIENCE="service-management", VerifiedCall=lambda subject, audience, digest, expiry, mode: types.SimpleNamespace(subject=subject)),
            "service_management.sqlite_store": types.SimpleNamespace(SQLiteUnitOfWork=lambda path: None),
            "service_management.errors": types.SimpleNamespace(ServiceError=Forbidden),
        }
    def tearDown(self):
        Service.before_final = None
        self.temp.cleanup()
    def write_policy(self):
        target = self.root / self.policy_id
        target.write_text(json.dumps(self.policy))
        target.chmod(0o600)
    def envelope(self, operation="request.create", scope_patch=None):
        resource = "matrix-" + self.receiver + "-one"
        action = json.dumps({"operation": operation, "resource": {"kind": "ServiceRequest", "id": resource}}).encode()
        scope = {"receiverId": self.receiver, "operation": operation, "resourceId": resource, "activationId": "activation-1", "policyId": self.policy_id, "keyId": self.admission["keyId"], "storeId": self.admission["storeId"]}
        scope.update(scope_patch or {})
        proof = json.dumps({"action": base64.b64encode(action).decode(), "scope": scope, "policySha256": hashlib.sha256((self.root / self.policy_id).read_bytes()).hexdigest(), "expiresAt": time.time() + 30}).encode()
        return {"proof": base64.b64encode(proof).decode(), "mac": hmac.new(self.key, proof, hashlib.sha256).hexdigest()}
    def execute(self, envelope):
        with patch.dict(sys.modules, self.modules):
            return bridge.run(self.root, envelope)
    def case_envelope(self, operation="request.accept"):
        operation_id = "12345678-1234-4234-8234-123456789abc"
        parent = self.root / "case-policies"
        parent.mkdir(mode=0o700, exist_ok=True)
        envelope = self.envelope(operation, {"caseOperationId": operation_id})
        proof = json.loads(base64.b64decode(envelope["proof"]))
        permission = {"schema": "zenith.hub-case-permission.v1", "operationId": operation_id,
                      "receiverId": self.receiver, "resourceId": proof["scope"]["resourceId"], "receiverPolicySha256": proof["policySha256"],
                      "expiresAt": time.time() + 120, "commands": [proof["action"]]}
        target = parent / (operation_id + ".json")
        target.write_text(json.dumps(permission))
        target.chmod(0o600)
        return envelope, target, permission
    def test_receiving_permission_does_not_authorize_case_lifecycle(self):
        for operation in ["request.qualify", "request.accept", "request.convert", "case.close"]:
            with self.assertRaises(Forbidden):
                self.execute(self.envelope(operation))
    def test_case_permission_is_exact_and_does_not_reuse_receiver_subject(self):
        envelope, target, permission = self.case_envelope()
        self.assertEqual(self.execute(envelope)["result"]["subject"], "hub-case-" + self.receiver)
        proof = json.loads(base64.b64decode(envelope["proof"]))
        command = json.loads(base64.b64decode(proof["action"]))
        command["payload"] = {"acceptance": "Changed after review"}
        proof["action"] = base64.b64encode(json.dumps(command).encode()).decode()
        raw = json.dumps(proof).encode()
        changed = {"proof": base64.b64encode(raw).decode(), "mac": hmac.new(self.key, raw, hashlib.sha256).hexdigest()}
        with self.assertRaises(Forbidden):
            self.execute(changed)
    def test_case_permission_binds_the_request_even_if_an_extra_command_is_injected(self):
        envelope, target, permission = self.case_envelope()
        permission["resourceId"] = "matrix-" + self.receiver + "-another"
        target.write_text(json.dumps(permission))
        with self.assertRaises(Forbidden):
            self.execute(envelope)
    def test_case_permission_expiry_revocation_and_receiver_changes_fail_at_final_admission(self):
        envelope, target, permission = self.case_envelope()
        permission["expiresAt"] = time.time() - 1
        target.write_text(json.dumps(permission))
        with self.assertRaises(Forbidden):
            self.execute(envelope)
        envelope, target, permission = self.case_envelope()
        Service.before_final = lambda: target.unlink()
        with self.assertRaises((Forbidden, ValueError)):
            self.execute(envelope)
        Service.before_final = None
        envelope, target, permission = self.case_envelope()
        def change_receiver():
            self.policy["binding"] = "another binding"
            self.write_policy()
        Service.before_final = change_receiver
        with self.assertRaises(Forbidden):
            self.execute(envelope)
    def test_case_permission_cannot_authorize_other_operations_or_insecure_policy_files(self):
        for operation in ["request.create", "case.close", "case.plan", "request.execution"]:
            envelope, target, permission = self.case_envelope(operation)
            with self.assertRaises(Forbidden):
                self.execute(envelope)
        envelope, target, permission = self.case_envelope()
        target.chmod(0o644)
        with self.assertRaises(ValueError):
            self.execute(envelope)
    def test_exact_activation_and_namespace_are_admitted(self):
        self.assertEqual(self.execute(self.envelope())["result"]["subject"], "hub-matrix-" + self.receiver)
    def test_revocation_inside_final_writer_check_rejects_already_signed_proof(self):
        envelope = self.envelope()
        def revoke():
            self.policy["allowCreate"] = False
            self.write_policy()
        Service.before_final = revoke
        with self.assertRaises(Forbidden):
            self.execute(envelope)
    def test_old_activation_is_denied_even_with_current_policy_digest(self):
        self.policy["activationId"] = "activation-2"
        self.write_policy()
        with self.assertRaises(Forbidden):
            self.execute(self.envelope())
    def test_policy_paths_and_credential_store_bindings_cannot_be_forged(self):
        for patch_value in [{"policyId": "../receiver-policy.json"}, {"policyId": "policies/" + "b" * 20 + ".json"}, {"receiverId": "fixture"}]:
            with self.assertRaises(ValueError):
                self.execute(self.envelope(scope_patch=patch_value))
        for patch_value in [{"storeId": "urn:other"}, {"keyId": "0" * 64}]:
            with self.assertRaises(Forbidden):
                self.execute(self.envelope(scope_patch=patch_value))
    def test_read_is_allowed_when_paused_but_create_is_not(self):
        self.policy["allowCreate"] = False
        self.write_policy()
        self.assertEqual(self.execute(self.envelope("request.execution"))["result"]["subject"], "hub-matrix-" + self.receiver)
        with self.assertRaises(Forbidden):
            self.execute(self.envelope())
    def test_v1_proof_cannot_retain_authority_after_legacy_policy_migrates(self):
        self.policy_id = "receiver-policy.json"
        self.admission["policyId"] = self.policy_id
        self.write_policy()
        envelope = self.envelope()
        proof = json.loads(base64.b64decode(envelope["proof"]))
        proof["scope"] = {key: value for key, value in proof["scope"].items() if key in {"receiverId", "operation", "resourceId"}}
        raw = json.dumps(proof).encode()
        envelope = {"proof": base64.b64encode(raw).decode(), "mac": hmac.new(self.key, raw, hashlib.sha256).hexdigest()}
        with self.assertRaises(Forbidden):
            self.execute(envelope)
    def test_private_policy_parent_is_required(self):
        (self.root / "policies").chmod(0o755)
        with self.assertRaises(ValueError):
            self.execute(self.envelope())

if __name__ == "__main__":
    unittest.main()
