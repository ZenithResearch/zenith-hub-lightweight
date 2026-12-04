"""Check the helper delegates only to the supported read-only owner port."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

HELPER = Path(__file__).resolve().parents[2] / "profiles/cases/setup.py"
SPEC = importlib.util.spec_from_file_location("source_reconciliation_helper", HELPER)
helper = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(helper)


class TransitionPortTests(unittest.TestCase):
    def fixture(self, supported=True):
        temporary = tempfile.TemporaryDirectory(prefix="hub-source-inspection-")
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name).resolve()
        root.chmod(0o700)
        (root / "store.sqlite").write_bytes(b"synthetic owner handle; no database read")
        (root / "store.sqlite").chmod(0o600)
        plan = root / "reviewed.json"
        raw = json.dumps({"schema": "owner.identity-transition-plan.v1", "plan_id": "retained-plan", "database": str(root / "store.sqlite")}).encode()
        plan.write_bytes(raw)
        plan.chmod(0o600)
        calls = []

        class Identity:
            def __init__(self, database):
                calls.append(("constructor", database))

            def transition_inspect(self, file, **pins):
                calls.append(("inspect", file, pins))
                return {"fixture": "supported-owner-readback"}

            def transition_apply(self, *args, **kwargs):
                raise AssertionError("transition apply must be unreachable")

            def recover(self, *args, **kwargs):
                raise AssertionError("recovery must be unreachable")

        if not supported:
            Identity.transition_inspect = None

        package = types.ModuleType("service_management")
        package.__file__ = str(Path(sys.prefix) / "lib/service_management/__init__.py")
        identity = types.ModuleType("service_management.store_identity")
        identity.StoreIdentity, identity.StoreMetadata = Identity, object
        storage = types.ModuleType("service_management.sqlite_store")
        storage.SQLiteUnitOfWork = lambda *args, **kwargs: self.fail("storage construction is unreachable")
        queries = types.ModuleType("service_management.queries_v2")
        queries.register_namespace = lambda storage, *, request_iri_base: self.fail("namespace writes are unreachable")
        queries.READ_OPERATIONS = {"case.list"}
        modules = {m.__name__: m for m in [package, identity, storage, queries]}
        value = {"planFile": str(plan), "planId": "retained-plan", "sha256": hashlib.sha256(raw).hexdigest()}
        return value, modules, calls

    def test_only_supported_inspector_receives_the_exact_reviewed_pins(self):
        value, modules, calls = self.fixture()
        with patch.dict(sys.modules, modules):
            result = helper.owner_operation("transition-inspect", value)
        self.assertEqual(result, {"fixture": "supported-owner-readback"})
        self.assertEqual(calls[-1], ("inspect", Path(value["planFile"]), {"expected_plan_id": value["planId"], "expected_plan_sha256": value["sha256"]}))

    def test_old_owner_has_no_apply_or_raw_inspection_fallback(self):
        value, modules, calls = self.fixture(supported=False)
        with patch.dict(sys.modules, modules), self.assertRaisesRegex(ValueError, "case_source_owner_inspection_unsupported"):
            helper.owner_operation("transition-inspect", value)
        self.assertEqual(len(calls), 1)

    def test_changed_plan_is_rejected_before_owner_construction(self):
        value, modules, calls = self.fixture()
        value["sha256"] = "0" * 64
        with patch.dict(sys.modules, modules), self.assertRaisesRegex(ValueError, "case_source_owner_plan_changed"):
            helper.owner_operation("transition-inspect", value)
        self.assertEqual(calls, [])


if __name__ == "__main__":
    unittest.main()
