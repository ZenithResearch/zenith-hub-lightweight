"""Procedure Workspace boundary with the paired Runtime v2 SDK and fixture proof ports."""

from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

try:
    from process_runtime_client.procedure_v2_contract import validate_wire as validate_v2
except ModuleNotFoundError:
    validate_v2 = None


@unittest.skipUnless(validate_v2 is not None, "requires the paired Procedure v2 SDK")
class ProcedureWorkspaceAdapterTests(unittest.TestCase):
    def setUp(self):
        script = Path(__file__).resolve().parents[1] / "profiles/process-macos/procedure_workspace.py"
        spec = spec_from_file_location("test_procedure_workspace_adapter", script)
        self.adapter = module_from_spec(spec)
        spec.loader.exec_module(self.adapter)
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        for name in ("config", "data"):
            (self.root / name).mkdir(mode=0o700)
        self.owner = {"store_id": "12d6aa2c-3262-49e3-91c9-8fda1697deca",
                      "dataset_epoch": "fb9d2615-d297-4539-8472-00b487100c16",
                      "activation_id": "73a0de32-fd10-4e7c-bc77-1a72620c2d69"}
        self.phases = []
        self.commands = []
        self.queries = []
        self.originals = {}
        self.fail_issue = False
        self.fail_resume = False
        self.wrong_digest = False

    def fixture_workspace(self, wire, *, mutation=True, recovery=True, session_marker=None, holder=None):
        operation = "procedure.source.create"
        resource = "procedures/owned/sources/sample"
        old_grant = {"operation": f"runtime.{operation}.v1", "resource": resource}
        new_grant = {"operation": f"runtime.{operation}.v2", "resource": resource}
        lookup = {"operation": "runtime.procedure.command.result.get.v2", "resource": resource}
        grants = ([old_grant] + ([new_grant] if wire == 2 else [])) if mutation else []
        if wire == 2:
            grants.append(lookup)
        scope = {"expected_store": self.owner, "grants": grants}
        if wire == 2 and recovery:
            scope["recovery"] = [old_grant, new_grant]
        wallet = {"schema": f"castalia.wallet-service-command.runtime-procedure.v{wire}",
                  "application": "runtime", "runtime_procedure": scope}
        if session_marker is not None:
            wallet["fixture_session_marker"] = session_marker
        if holder is not None:
            wallet["store_binding"] = {"store_id": "1" * 32, "subject_id": holder, "application": "runtime",
                                       "purpose": "secs-service-holder-proof.v1"}
        wallet_pin = self.pinned_file(self.adapter.WALLET_CONFIG, wallet)
        config = {"schema": f"hub.procedure-workspace-owner.v{wire}", "runtime_endpoint": "http://127.0.0.1:49100",
                  "namespace": "owned", "expected_store": self.owner, "wallet_sha256": "b" * 64,
                  "wallet_config_sha256": wallet_pin}
        pin = self.pinned_file(self.adapter.CONFIG, config)

        def v1_client(_endpoint, *, timeout):
            self.assertEqual(timeout, 8)
            return self.probe_client(1)

        def v2_client(_endpoint, *, timeout):
            self.assertEqual(timeout, 8)
            return self.probe_client(2)

        return self.adapter.ProcedureWorkspace(self.root, pin, client_factory=v1_client,
                                               v2_client_factory=v2_client, signer=self.signer)

    def pinned_file(self, name, value):
        raw = self.adapter.canonical(value)
        path = self.root / name
        path.write_bytes(raw)
        path.chmod(0o600)
        return self.adapter.digest(raw)

    def signer(self, phase, body):
        self.phases.append((phase, body))
        if (phase == "issue" and self.fail_issue) or (phase == "resume" and self.fail_resume):
            raise self.adapter.BoundaryError("procedure_command_unconfirmed")
        return b"fixture-authority"

    def probe_client(self, wire):
        test = self

        class Probe:
            validate_wire = staticmethod(validate_v2 if wire == 2 else test.adapter.validate_wire)

            def execute(self, body, proof):
                test.assertEqual(proof, b"fixture-authority")
                test.commands.append(body)
                data = {"procedure_id": "sample", "source_version": 1, "source_mode": "native", "reconciliation": "native",
                        "source_ref": {"id": "urn:fixture:source", "revisionId": "urn:fixture:source:v1", "sha256": "a" * 64,
                                       "byteLength": 1, "mediaType": "application/ld+json"}}
                if wire == 2:
                    data.update(display_metadata=body["payload"]["display_metadata"], recorded_at_ms=10)
                result = {"schema": f"procedure.result.v{wire}", "operation": body["operation"], "request_id": body["request_id"],
                          "namespace": body["namespace"], "store": test.owner, "result": data, "duplicate": False}
                self.validate_wire(result, "command_result")
                original = test.originals.get(body["request_id"])
                if original:
                    return {**original, "duplicate": True}
                test.originals[body["request_id"]] = result
                return result

            def query(self, body, proof):
                test.assertEqual(wire, 2)
                test.assertEqual(proof, b"fixture-authority")
                test.assertEqual(body["operation"], "procedure.command.result.get")
                test.queries.append(body)
                target = body["payload"]
                result = test.originals.get(target["original_request_id"])
                data = {"status": "absent"} if result is None else {
                    "status": "committed", "original_request_digest": "c" * 64 if test.wrong_digest else target["original_request_digest"],
                    "original_result": result}
                self.validate_wire({"schema": "procedure.query-result.v2", "operation": body["operation"],
                                    "request_id": body["request_id"], "namespace": body["namespace"],
                                    "store": test.owner, "data": data}, "query_result")
                return {"data": data}

        return Probe()

    def prepare(self, workspace, wire):
        payload = {"procedure_id": "sample", "semantic_content": {
            "id": "urn:fixture:sop:sample", "version": "1", "applicability": ["urn:fixture:work"],
            "inputSchema": {"type": "object"}, "outcomes": {"type": "object"}, "rules": ["Keep the original."],
            "actions": [], "schemaDialect": "https://json-schema.org/draft/2020-12/schema"}, "instructions": []}
        selection = {"operation": "procedure.source.create", "request_id": "d" * 48, "payload": payload}
        if wire == 2:
            payload["display_metadata"] = {"title": "Sample"}
            selection["wire_version"] = 2
        review = workspace.handle({"mode": "review", **selection})["preview"]
        return {"mode": "apply", **selection, "command_sha256": review["command_sha256"]}

    def shortcut(self, mode):
        return {"mode": mode, "request_id": "d" * 48}

    def test_author_profile_checks_exact_action_id_and_wire_without_using_owner_authority(self):
        workspace = self.fixture_workspace(2)
        check = {"mode": "check-author-profile", "operation": "procedure.source.create", "procedure_id": "sample",
                 "wire_version": 2}
        self.assertEqual(workspace.handle(check), {"namespace": "owned", "store": self.owner,
                                                  "operation": check["operation"], "procedure_id": "sample",
                                                  "wire_version": 2, "selection": "profile-selected"})
        for extra in ({"procedure_id": "another"}, {"operation": "procedure.source.import"}):
            self.assertEqual(workspace.handle({**check, **extra})["selection"], "owner-approval-needed")
        for extra in ({"procedure_id": "sample\n"}, {"operation": "procedure.source.revise"}, {"namespace": "other"}):
            with self.assertRaisesRegex(self.adapter.BoundaryError, "invalid_procedure_request"):
                workspace.handle({**check, **extra})
        legacy = self.fixture_workspace(1)
        self.assertEqual(legacy.handle({**check, "wire_version": 1})["selection"], "profile-selected")
        with self.assertRaisesRegex(self.adapter.BoundaryError, "procedure_v2_unavailable"):
            legacy.handle(check)
        self.assertEqual((self.phases, self.commands, self.queries, list((self.root / "data").iterdir())),
                         ([], [], [], []))

    def test_legacy_checkpoint_recovers_through_new_read_grant_without_write_grant(self):
        legacy = self.fixture_workspace(1)
        command = self.prepare(legacy, 1)
        original = legacy.handle(command)["result"]
        with self.assertRaisesRegex(self.adapter.BoundaryError, "procedure_read_only_recovery_unavailable"):
            legacy.handle(self.shortcut("recover"))
        self.assertEqual([phase for phase, _ in self.phases], ["issue"])
        path = legacy.command_path(command["request_id"])
        checkpoint = self.adapter.read_retained(path)
        checkpoint.pop("authority_selection")
        self.adapter.retain(path, checkpoint)
        frozen = path.read_bytes()
        upgraded_reader = self.fixture_workspace(2, mutation=False)
        result = upgraded_reader.handle(self.shortcut("recover"))["result"]
        self.assertEqual(result, original)
        self.assertEqual(path.read_bytes(), frozen)
        self.assertEqual([phase for phase, _ in self.phases], ["issue", "query"])
        self.assertEqual(self.queries[0]["payload"], {"procedure_id": "sample", "original_wire_version": 1,
                         "original_operation": command["operation"], "original_request_id": command["request_id"],
                         "original_request_digest": command["command_sha256"]})
        self.assertNotEqual(self.queries[0]["request_id"], command["request_id"])
        self.assertEqual(len(self.commands), 1)

    def test_missing_result_and_retry_use_distinct_phases_and_same_v2_command_after_restart(self):
        writer = self.fixture_workspace(2)
        command = self.prepare(writer, 2)
        self.fail_issue = True
        with self.assertRaisesRegex(self.adapter.BoundaryError, "procedure_command_unconfirmed"):
            writer.handle(command)
        restarted = self.fixture_workspace(2)
        with self.assertRaisesRegex(self.adapter.BoundaryError, "procedure_original_result_absent"):
            restarted.handle(self.shortcut("recover"))
        self.assertEqual([phase for phase, _ in self.phases], ["issue", "query"])
        self.assertEqual(self.commands, [])
        self.fail_issue, self.fail_resume = False, True
        actual = restarted.handle(self.shortcut("retry"))["result"]
        self.assertEqual(actual["schema"], "procedure.result.v2")
        self.assertEqual([phase for phase, _ in self.phases], ["issue", "query", "resume", "issue"])
        self.assertEqual(self.phases[0][1], self.phases[-1][1])
        self.assertEqual(restarted.handle(self.shortcut("recover"))["result"], actual)
        self.assertEqual(self.queries[-1]["payload"]["original_wire_version"], 2)
        self.assertEqual(self.phases[-1][0], "query")
        self.assertEqual(len(self.commands), 1)

    def test_substituted_result_and_missing_original_permission_fail_as_reads(self):
        workspace = self.fixture_workspace(2)
        command = self.prepare(workspace, 2)
        workspace.handle(command)
        target = {"procedure_id": "sample", "original_request_id": command["request_id"],
                  "original_operation": command["operation"], "original_wire_version": 2,
                  "original_request_digest": command["command_sha256"]}
        with self.assertRaisesRegex(self.adapter.BoundaryError, "invalid_procedure_request"):
            workspace.handle({"mode": "read", "operation": "procedure.command.result.get", "request_id": "e" * 48,
                              "wire_version": 2, "payload": target})
        self.wrong_digest = True
        with self.assertRaisesRegex(self.adapter.BoundaryError, "procedure_review_changed"):
            workspace.handle(self.shortcut("recover"))
        no_original_grant = self.fixture_workspace(2, recovery=False)
        with self.assertRaisesRegex(self.adapter.BoundaryError, "forbidden"):
            no_original_grant.handle(self.shortcut("recover"))
        self.assertEqual([phase for phase, _ in self.phases], ["issue", "query"])
        switched_issuer = self.fixture_workspace(2, session_marker="new issuer selection")
        with self.assertRaisesRegex(self.adapter.BoundaryError, "procedure_original_issuer_changed"):
            switched_issuer.handle(self.shortcut("retry"))
        self.assertEqual(len(self.commands), 1)


    def test_renewed_same_holder_can_resume_original_without_new_issue_fallback(self):
        first = self.fixture_workspace(2, holder="test-holder")
        command = self.prepare(first, 2)
        self.fail_issue = True
        with self.assertRaisesRegex(self.adapter.BoundaryError, "procedure_command_unconfirmed"):
            first.handle(command)
        switched = self.fixture_workspace(2, session_marker="new profile", holder="test-holder")
        self.fail_issue, self.fail_resume = False, True
        with self.assertRaisesRegex(self.adapter.BoundaryError, "procedure_original_issue_unconfirmed"):
            switched.handle(self.shortcut("retry"))
        self.assertEqual([mode for mode, _ in self.phases], ["issue", "resume"])
        self.assertEqual(self.commands, [])
        self.fail_resume = False
        result = switched.handle(self.shortcut("retry"))["result"]
        self.assertEqual(result["request_id"], command["request_id"])
        self.assertEqual(self.phases[0][1], self.phases[-1][1])
        self.assertEqual([mode for mode, _ in self.phases], ["issue", "resume", "resume"])


if __name__ == "__main__":
    unittest.main()
