"""Filesystem authority fixtures, never live Service data or credentials."""
import base64
import hashlib
import hmac
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import types
import unittest
from unittest.mock import patch

REPO = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("security_storage_bridge", REPO / "profiles/request-intake/bridge.py")
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)

class Forbidden(Exception):
    pass

class Service:
    def __init__(self, storage, verifier):
        self.verifier = verifier
    def execute(self, raw):
        value = json.loads(raw)
        action = types.SimpleNamespace(operation=value["operation"], resource=types.SimpleNamespace(**value["resource"]), digest=hashlib.sha256(raw).hexdigest())
        verified = self.verifier.verify(action, None, time.time())
        return {"subject": verified.subject}
    query = execute

class StorageTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name).resolve()
        self.key = b"1" * 64
        (self.root / "receiver.key").write_bytes(self.key)
        (self.root / "receiver.key").chmod(0o600)
        self.policy = {"schema": "zenith.hub-local-receiver-policy.v1", "receiverId": "fixture", "binding": "fixture", "allowCreate": True, "allowRead": True}
        (self.root / "receiver-policy.json").write_text(json.dumps(self.policy))
        (self.root / "receiver-policy.json").chmod(0o600)
        self.modules = {
            "service_management.application": types.SimpleNamespace(Service=Service),
            "service_management.authority": types.SimpleNamespace(AUDIENCE="service-management", VerifiedCall=lambda subject, audience, digest, expiry, mode: types.SimpleNamespace(subject=subject)),
            "service_management.sqlite_store": types.SimpleNamespace(SQLiteUnitOfWork=lambda path: None),
            "service_management.errors": types.SimpleNamespace(ServiceError=Forbidden),
        }
    def tearDown(self):
        self.temp.cleanup()
    def envelope(self):
        action = json.dumps({"operation": "request.create", "resource": {"kind": "ServiceRequest", "id": "matrix-fixture-one"}}).encode()
        proof = json.dumps({"action": base64.b64encode(action).decode(), "scope": {"receiverId": "fixture", "operation": "request.create", "resourceId": "matrix-fixture-one"}, "policySha256": hashlib.sha256((self.root / "receiver-policy.json").read_bytes()).hexdigest(), "expiresAt": time.time() + 30}).encode()
        return {"proof": base64.b64encode(proof).decode(), "mac": hmac.new(self.key, proof, hashlib.sha256).hexdigest()}
    def run_bridge(self, envelope):
        with patch.dict(sys.modules, self.modules):
            return bridge.run(self.root, envelope)
    def test_large_sparse_database_and_sidecars_are_checked_without_content_reads(self):
        inodes = set()
        for name in ["service.sqlite", "service.sqlite-wal", "service.sqlite-shm"]:
            path = self.root / name
            with path.open("wb") as stream:
                stream.truncate(512 * 1024 * 1024)
            path.chmod(0o600)
            info = path.stat()
            inodes.add((info.st_dev, info.st_ino))
        envelope = self.envelope()
        original = os.read
        def checked_read(descriptor, size):
            info = os.fstat(descriptor)
            if (info.st_dev, info.st_ino) in inodes:
                self.fail("Database ownership validation read business data")
            return original(descriptor, size)
        with patch.object(os, "read", side_effect=checked_read), patch.object(Path, "read_bytes", side_effect=AssertionError("Unbounded path read")):
            self.assertEqual(self.run_bridge(envelope)["result"]["subject"], "hub-matrix-fixture")
    def test_database_symlinks_and_nonprivate_modes_are_rejected_without_target_changes(self):
        envelope = self.envelope()
        target = self.root / "preserved"
        target.write_text("preserved")
        target.chmod(0o600)
        (self.root / "service.sqlite").symlink_to(target)
        with self.assertRaises(ValueError):
            self.run_bridge(envelope)
        self.assertEqual(target.read_text(), "preserved")
        (self.root / "service.sqlite").unlink()
        (self.root / "service.sqlite").write_text("fixture")
        (self.root / "service.sqlite").chmod(0o644)
        with self.assertRaises(ValueError):
            self.run_bridge(envelope)
    def test_private_key_and_policy_have_absolute_byte_limits(self):
        envelope = self.envelope()
        (self.root / "receiver.key").write_bytes(b"1" * 129)
        with self.assertRaises(ValueError):
            self.run_bridge(envelope)
        (self.root / "receiver.key").write_bytes(self.key)
        (self.root / "receiver-policy.json").write_bytes(b" " * 65537)
        with self.assertRaises(ValueError):
            self.run_bridge(envelope)
    def test_key_format_is_checked_even_below_the_byte_limit(self):
        envelope = self.envelope()
        for invalid in [b"1" * 65, b"X" * 64, b"1" * 63]:
            (self.root / "receiver.key").write_bytes(invalid)
            with self.assertRaises(ValueError):
                self.run_bridge(envelope)
    def test_descriptor_checks_deny_hardlinks_symlinks_and_nonregular_files(self):
        target = self.root / "target"
        target.write_bytes(b"fixture")
        target.chmod(0o600)
        alias = self.root / "alias"
        os.link(target, alias)
        with self.assertRaises(ValueError):
            bridge.private_metadata(alias)
        alias.unlink()
        alias.symlink_to(target)
        with self.assertRaises(ValueError):
            bridge.private_metadata(alias)
        alias.unlink()
        os.mkfifo(alias, 0o600)
        with self.assertRaises(ValueError):
            bridge.private_metadata(alias)
    def test_growing_file_cannot_escape_bounded_descriptor_read(self):
        target = self.root / "small"
        target.write_bytes(b"fixture")
        target.chmod(0o600)
        with patch.object(os, "read", return_value=b"x" * 129):
            with self.assertRaises(ValueError):
                bridge.private_file(target, 128)

if __name__ == "__main__":
    unittest.main()
