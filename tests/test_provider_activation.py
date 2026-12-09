import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import time
import unittest
from unittest import mock


SOURCE = Path(__file__).parents[1] / "profiles/process-macos/process_mac.py"
SPEC = importlib.util.spec_from_file_location("process_mac", SOURCE)
process_mac = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(process_mac)


def private_file(path: Path, value: dict) -> bytes:
    raw = process_mac.workspace_bytes(value)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    path.write_bytes(raw)
    path.chmod(0o600)
    return raw


class ProviderActivationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name).resolve() / "Process-Workspace"
        self.root.mkdir(mode=0o700)
        for name in ("config", "data", "logs", "authority", "native"):
            (self.root / name).mkdir(mode=0o700)
        private_file(self.root / "config/workspace-admission.json",
                     {"schema": "runtime.new-run-admission.v1", "enabled": False,
                      "composition_digest": "0" * 64})
        self.previous = self.root / "authority/COMPLETE.json"
        self.previous_raw = private_file(self.previous, {"receipt": "existing"})
        self.rows = [
            {"role": "wallet-command", "filename": "castalia-wallet-service", "sha256": "a" * 64},
            {"role": "context-verifier", "filename": "process-runtime-secs-check", "sha256": "b" * 64},
        ]
        self.receipt = {"identity_not_after": int(time.time()) + 86400}
        self.patches = mock.patch.multiple(
            process_mac,
            workspace_holds=mock.Mock(return_value=False),
            workspace_stopped=mock.Mock(),
            workspace_ready=mock.Mock(return_value=self.receipt),
            workspace_selected=mock.Mock(return_value=(self.previous, None)),
            workspace_profile=mock.Mock(return_value={}),
            native_rows=mock.Mock(return_value=self.rows),
        )
        self.patches.start()

    def tearDown(self):
        self.patches.stop()
        self.temp.cleanup()

    def test_base_start_does_not_require_independent_projection(self):
        report = {"components": {
            "runtime": {"managed": True, "live": True, "ready": False},
            "service": {"managed": True, "live": True, "ready": False},
            "provider-projection": {"managed": False, "live": False, "ready": False},
        }}
        self.assertTrue(process_mac.base_components_started_default_deny(report))
        report["components"]["service"]["live"] = False
        self.assertFalse(process_mac.base_components_started_default_deny(report))

    def test_provider_runtime_plan_binds_one_actor_and_run(self):
        handoff_id = "a" * 64
        run_id = "handoff-" + handoff_id[:48]
        proposal = process_mac.workspace_prepare_renewal(
            self.root, actor_id="frank-anima", run_id=run_id, handoff_id=handoff_id
        )
        raw, plan = process_mac.workspace_renewal_plan(self.root, proposal["plan_sha256"])
        self.assertEqual(plan["schema"], "castalia.wallet-workspace-live-provider-authority.v1")
        self.assertEqual(plan["actor_id"], "frank-anima")
        self.assertEqual(plan["run_id"], run_id)
        self.assertEqual(plan["handoff_id"], handoff_id)
        self.assertEqual(proposal["permission_count"], 23)
        self.assertEqual(hashlib.sha256(raw).hexdigest(), proposal["plan_sha256"])
        with self.assertRaises(process_mac.InstallError):
            process_mac.workspace_prepare_renewal(self.root, actor_id="frank-anima")

    def test_provider_service_setup_recovers_exact_complete_without_reissue(self):
        proposal = process_mac.workspace_prepare_provider_service(self.root)
        plan_pin = proposal["plan_sha256"]
        calls = []

        def native(argv, root):
            calls.append(tuple(map(str, argv)))
            config = self.root / "authority/provider-service/1/config"
            values = {
                "command-authority.json": {"command": True},
                "wallet-command.json": {"wallet": True},
                "service-receiver.json": {"receiver": True},
            }
            hashes = {}
            for name, value in values.items():
                hashes[name] = hashlib.sha256(private_file(config / name, value)).hexdigest()
            receipt = {
                "schema": "castalia.wallet-provider-service-authority-complete.v1",
                "plan_sha256": plan_pin,
                "root": str(self.root),
                "generation": 1,
                "configuration_hashes": hashes,
                "not_before": int(time.time()) - 5,
                "not_after": int(time.time()) + 3500,
                "scope": "finite local provider lifecycle authority in one isolated Service Management store",
                "activation": False,
                "service_started": False,
            }
            private_file(self.root / "authority/provider-service/1/COMPLETE.json", receipt)
            return {
                "schema": "castalia.wallet-provider-service-authority-output.v1",
                "status": "configured_not_activated",
                "root": str(self.root),
                "generation": 1,
            }

        with mock.patch.object(process_mac, "workspace_run", side_effect=native):
            first = process_mac.workspace_provider_service_setup(self.root, plan_pin)
            second = process_mac.workspace_provider_service_setup(self.root, plan_pin)
        self.assertFalse(first["provider_enabled"])
        self.assertTrue(second["duplicate"])
        self.assertEqual(len(calls), 1)
        status = process_mac.workspace_provider_service_status(self.root)
        self.assertEqual(status["state"], "configured_native_unqualified")
        self.assertEqual(status["generation"], 1)

    def test_provider_service_authority_rotates_to_next_create_only_generation(self):
        calls = []

        def native(argv, root):
            plan = json.loads(
                (self.root / "config/provider-service-plan.json").read_text()
            )
            generation = int(plan["generation"])
            calls.append(generation)
            config = self.root / f"authority/provider-service/{generation}/config"
            values = {
                "command-authority.json": {"generation": generation, "command": True},
                "wallet-command.json": {"generation": generation, "wallet": True},
                "service-receiver.json": {"generation": generation, "receiver": True},
            }
            hashes = {}
            for name, value in values.items():
                hashes[name] = hashlib.sha256(private_file(config / name, value)).hexdigest()
            plan_pin = hashlib.sha256(
                (self.root / "config/provider-service-plan.json").read_bytes()
            ).hexdigest()
            receipt = {
                "schema": "castalia.wallet-provider-service-authority-complete.v1",
                "plan_sha256": plan_pin,
                "root": str(self.root),
                "generation": generation,
                "configuration_hashes": hashes,
                "not_before": int(time.time()) - 5,
                "not_after": int(time.time()) + 3500,
                "scope": "finite local provider lifecycle authority in one isolated Service Management store",
                "activation": False,
                "service_started": False,
            }
            private_file(
                self.root / f"authority/provider-service/{generation}/COMPLETE.json",
                receipt,
            )
            return {
                "schema": "castalia.wallet-provider-service-authority-output.v1",
                "status": "configured_not_activated",
                "root": str(self.root),
                "generation": generation,
            }

        with mock.patch.object(process_mac, "workspace_run", side_effect=native):
            first = process_mac.workspace_prepare_provider_service(self.root)
            process_mac.workspace_provider_service_setup(self.root, first["plan_sha256"])
            second = process_mac.workspace_prepare_provider_service(
                self.root, first["plan_sha256"]
            )
            rotated = process_mac.workspace_provider_service_setup(
                self.root, second["plan_sha256"]
            )

        self.assertEqual(second["generation"], "2")
        self.assertEqual(rotated["generation"], 2)
        self.assertEqual(calls, [1, 2])
        self.assertTrue(
            (self.root / "authority/provider-service/1/COMPLETE.json").is_file()
        )
        status = process_mac.workspace_provider_service_status(self.root)
        self.assertEqual(status["generation"], 2)
        self.assertEqual(status["permission"]["state"], "active")

    def test_partial_provider_service_authority_is_never_replayed(self):
        proposal = process_mac.workspace_prepare_provider_service(self.root)
        (self.root / "authority/provider-service/1").mkdir(mode=0o700, parents=True)
        with mock.patch.object(process_mac, "workspace_run") as native:
            with self.assertRaises(process_mac.InstallError):
                process_mac.workspace_provider_service_setup(
                    self.root, proposal["plan_sha256"]
                )
        native.assert_not_called()

    def test_live_provider_identity_check_rejects_changed_run(self):
        holder = {
            "schema": "identity", "store_id": "store", "subject_id": "subject",
            "purpose": "runtime", "application": "runtime", "key_generation": 1,
            "key_id": "key", "public_key_hex": "01", "public_key_sha256": "02",
            "created_at": 1, "key_created_at": 1, "not_before": 1,
            "not_after": 9999999999, "state": "active", "revoked_at": None,
            "state_revision": 1,
        }
        old = {"holder": holder, "command_issuer": {"key": "issuer"},
               "identity_not_after": 9999999999,
               "journal_capacity": "local_review_pilot_512", "scope": "authoring"}
        handoff_id = "a" * 64
        run_id = "handoff-" + handoff_id[:48]
        new = {**old, "holder": {**holder, "state_revision": 2},
               "scope": process_mac.WORKSPACE_PROVIDER_SCOPE,
               "actor_id": "frank-anima", "run_id": run_id, "handoff_id": handoff_id}
        plan = {"schema": "castalia.wallet-workspace-live-provider-authority.v1",
                "actor_id": "frank-anima", "run_id": run_id, "handoff_id": handoff_id}
        process_mac.workspace_renewal_identity(old, new, plan)
        with self.assertRaises(process_mac.InstallError):
            process_mac.workspace_renewal_identity(old, {**new, "run_id": "run-2"}, plan)

    def test_provider_admission_dispatches_one_item_with_exact_policy(self):
        policy = private_file(
            self.root / "config/provider-requester-policy.json",
            {"schema": "service.castalia-requester-policy.v1", "allowed": ["did:castalia:member:test"]},
        )
        policy_pin = hashlib.sha256(policy).hexdigest()
        service_receipt = {
            "configuration_hashes": {"wallet-command.json": "c" * 64}
        }
        result = {
            "schema": "service.provider-worker-result.v1",
            "command": "admit-once",
            "processed": 1,
            "results": [{"request_id": "req-1"}],
        }
        with mock.patch.object(
            process_mac,
            "workspace_provider_service_status",
            return_value={"state": "configured_native_unqualified", "generation": 2,
                          "permission": {"state": "active"}},
        ), mock.patch.object(
            process_mac, "workspace_provider_service_receipt", return_value=service_receipt
        ), mock.patch.object(process_mac, "workspace_run", return_value=result) as run:
            observed = process_mac.workspace_provider_worker(
                self.root, "workspace-provider-admit-once", policy_pin
            )
        self.assertEqual(observed, result)
        argv = [str(value) for value in run.call_args.args[0]]
        self.assertIn("--requester-policy", argv)
        self.assertEqual(argv[argv.index("--limit") + 1], "1")
        self.assertEqual(argv[argv.index("--intake-database") + 1], str(self.root / "data/provider-intake.db"))
        self.assertEqual(argv[argv.index("--service-database") + 1], str(self.root / "data/service.db"))
        self.assertEqual(
            argv[argv.index("--receiver-policy") + 1],
            str(self.root / "authority/provider-service/2/config/service-receiver.json"),
        )
        self.assertNotIn("--runtime-endpoint", argv)

    def test_provider_pull_dispatches_one_item_with_fixed_route_and_private_token(self):
        self.rows.append({
            "role": "provider-intake-opener", "filename": "secs-provider-intake-v1",
            "sha256": "e" * 64,
        })
        pull = private_file(
            self.root / "config/provider-pull.json",
            {"schema": "hub.provider-pull.v1", "region": "sfo1",
             "topic": "zenith-intake-v1", "consumer_group": "zenith-provider-mac",
             "lease_seconds": 300},
        )
        token = self.root / "config/provider-vercel-oidc-token"
        token.write_text("header.payload.signature\n")
        token.chmod(0o600)
        result = {"schema": "service.provider-worker-result.v1", "command": "pull-once",
                  "processed": 1, "results": [{"request_id": "req-1"}]}
        with mock.patch.object(process_mac, "workspace_run", return_value=result) as run:
            observed = process_mac.workspace_provider_worker(
                self.root, "workspace-provider-pull-once",
                provider_config_sha256=hashlib.sha256(pull).hexdigest(),
            )
        self.assertEqual(observed, result)
        argv = [str(value) for value in run.call_args.args[0]]
        self.assertEqual(argv[argv.index("--limit") + 1], "1")
        self.assertEqual(argv[argv.index("--topic") + 1], "zenith-intake-v1")
        self.assertEqual(argv[argv.index("--intake-opener-sha256") + 1], "e" * 64)
        self.assertEqual(argv[argv.index("--oidc-token-file") + 1], str(token))
        self.assertNotIn("header.payload.signature", argv)
        self.assertNotIn("--service-database", argv)

    def test_provider_pull_can_forward_only_ephemeral_sdk_oidc_environment(self):
        self.rows.append({
            "role": "provider-intake-opener", "filename": "secs-provider-intake-v1",
            "sha256": "e" * 64,
        })
        pull = private_file(
            self.root / "config/provider-pull.json",
            {"schema": "hub.provider-pull.v1", "region": "sfo1",
             "topic": "zenith-intake-v1", "consumer_group": "zenith-provider-mac",
             "lease_seconds": 300},
        )
        result = {"schema": "service.provider-worker-result.v1", "command": "pull-once",
                  "processed": 0, "results": []}
        with mock.patch.dict(process_mac.os.environ,
                             {"VERCEL_OIDC_TOKEN": "header.payload.signature",
                              "UNRELATED_SECRET": "must-not-pass"}, clear=False):
            with mock.patch.object(process_mac, "workspace_run", return_value=result) as run:
                observed = process_mac.workspace_provider_worker(
                    self.root, "workspace-provider-pull-once",
                    provider_config_sha256=hashlib.sha256(pull).hexdigest(),
                )
            child_environment = process_mac.environment(self.root, transport_oidc=True)
        self.assertEqual(observed, result)
        argv = [str(value) for value in run.call_args.args[0]]
        self.assertNotIn("--oidc-token-file", argv)
        self.assertNotIn("header.payload.signature", argv)
        self.assertTrue(run.call_args.kwargs["transport_oidc"])
        self.assertEqual(child_environment["VERCEL_OIDC_TOKEN"], "header.payload.signature")
        self.assertNotIn("UNRELATED_SECRET", child_environment)

    def test_provider_pull_rejects_changed_configuration_before_dispatch(self):
        self.rows.append({
            "role": "provider-intake-opener", "filename": "secs-provider-intake-v1",
            "sha256": "e" * 64,
        })
        private_file(
            self.root / "config/provider-pull.json",
            {"schema": "hub.provider-pull.v1", "region": "sfo1", "topic": "topic",
             "consumer_group": "group", "lease_seconds": 300},
        )
        token = self.root / "config/provider-vercel-oidc-token"
        token.write_text("header.payload.signature\n")
        token.chmod(0o600)
        with mock.patch.object(process_mac, "workspace_run") as run:
            with self.assertRaises(process_mac.InstallError):
                process_mac.workspace_provider_worker(
                    self.root, "workspace-provider-pull-once",
                    provider_config_sha256="d" * 64,
                )
        run.assert_not_called()

    def test_provider_reference_pull_uses_separate_pinned_topic(self):
        self.rows.append({
            "role": "provider-intake-opener", "filename": "secs-provider-intake-v1",
            "sha256": "e" * 64,
        })
        pull = private_file(
            self.root / "config/provider-reference-pull.json",
            {"schema": "hub.provider-pull.v1", "region": "sfo1",
             "topic": "zenith-reference-v1",
             "consumer_group": "zenith-provider-mac-reference",
             "lease_seconds": 300},
        )
        token = self.root / "config/provider-vercel-oidc-token"
        token.write_text("header.payload.signature\n")
        token.chmod(0o600)
        result = {"schema": "service.provider-worker-result.v1",
                  "command": "pull-references-once", "processed": 1,
                  "results": [{"object_id": "ref-1"}]}
        with mock.patch.object(process_mac, "workspace_run", return_value=result) as run:
            observed = process_mac.workspace_provider_worker(
                self.root, "workspace-provider-pull-references-once",
                provider_config_sha256=hashlib.sha256(pull).hexdigest(),
            )
        self.assertEqual(observed, result)
        argv = [str(value) for value in run.call_args.args[0]]
        self.assertIn("pull-references-once", argv)
        self.assertEqual(argv[argv.index("--topic") + 1], "zenith-reference-v1")
        self.assertEqual(
            argv[argv.index("--consumer-group") + 1],
            "zenith-provider-mac-reference",
        )
        self.assertNotIn("header.payload.signature", argv)

    def test_provider_activation_preview_uses_only_the_retained_intake(self):
        result = {"schema": "service.provider-worker-result.v1",
                  "command": "activation-brand-package-once", "processed": 1,
                  "results": [{"request_id": "req-1", "stage": "request_admitted",
                               "activation": {"handoff_id": "a" * 64,
                                              "run_id": "handoff-" + "a" * 48}}]}
        with mock.patch.object(process_mac, "workspace_run", return_value=result) as run:
            observed = process_mac.workspace_provider_worker(
                self.root, "workspace-provider-activation-once")
        self.assertEqual(observed, result)
        argv = [str(value) for value in run.call_args.args[0]]
        self.assertIn("--intake-database", argv)
        self.assertNotIn("--service-database", argv)
        self.assertNotIn("--runtime-endpoint", argv)

    def test_provider_projection_binds_exact_stores_authority_and_origins(self):
        policy = private_file(
            self.root / "config/provider-requester-policy.json",
            {"schema": "service.castalia-requester-policy.v1", "fixture": True})
        projection = private_file(self.root / "config/provider-projection.json", {
            "schema": "hub.provider-projection.v1",
            "browser_origin": "https://anima.example",
            "public_base_url": "https://matrix-home.example.ts.net/zenith/provider",
            "requester_policy_sha256": hashlib.sha256(policy).hexdigest(),
            "port": 8293,
        })
        for name in ("provider-intake.db", "service.db"):
            target = self.root / "data" / name
            target.touch(mode=0o600)
        runtime_config = self.root / "authority/runtime/config"
        runtime_config.mkdir(mode=0o700, parents=True)
        private_file(runtime_config / "wallet-command.json", {"runtime": True})
        receipt = {
            "scope": process_mac.WORKSPACE_PROVIDER_SCOPE,
            "permission": {"state": "active"},
            "configuration_hashes": {"wallet-command.json": "c" * 64},
        }
        with mock.patch.object(
            process_mac, "workspace_provider_service_status",
            return_value={"state": "configured_native_unqualified", "generation": 1,
                          "permission": {"state": "active"}},
        ), mock.patch.object(
            process_mac, "workspace_ready", return_value=receipt,
        ), mock.patch.object(
            process_mac, "workspace_permission", return_value={"state": "active"},
        ), mock.patch.object(
            process_mac, "workspace_config_directory", return_value=runtime_config,
        ), mock.patch.object(
            process_mac, "config",
            return_value={"mode": "workspace", "runtime_port": 8292,
                          "service_port": 8291},
        ):
            argv, pin = process_mac.workspace_provider_projection_argv(
                self.root, hashlib.sha256(projection).hexdigest())
            plist = process_mac.job(self.root, process_mac.PROVIDER_PROJECTION)
        values = [str(value) for value in argv]
        self.assertEqual(pin, hashlib.sha256(projection).hexdigest())
        self.assertEqual(values[values.index("--public-base-url") + 1],
                         "https://matrix-home.example.ts.net/zenith/provider")
        self.assertEqual(values[values.index("--runtime-endpoint") + 1],
                         "http://127.0.0.1:8292")
        self.assertEqual(values[values.index("--port") + 1], "8293")
        self.assertNotIn("tailscale", " ".join(values).lower())
        self.assertIn("_run-provider-projection", plist["ProgramArguments"])
        self.assertIn(pin, plist["ProgramArguments"])

    def test_provider_projection_bootstrap_carries_no_runtime_authority(self):
        policy = private_file(
            self.root / "config/provider-requester-policy.json", {"fixture": True})
        projection = private_file(self.root / "config/provider-projection.json", {
            "schema": "hub.provider-projection.v1",
            "browser_origin": "http://127.0.0.1:4337",
            "public_base_url": "https://matrix-home.example.ts.net/zenith/provider",
            "requester_policy_sha256": hashlib.sha256(policy).hexdigest(),
            "port": 8293,
        })
        for name in ("provider-intake.db", "service.db"):
            (self.root / "data" / name).touch(mode=0o600)
        expired = {"scope": process_mac.WORKSPACE_PROVIDER_SCOPE,
                   "not_before": 1, "not_after": 2, "identity_not_after": 3}
        with mock.patch.object(
            process_mac, "workspace_provider_service_status",
            return_value={"state": "configured_native_unqualified",
                          "permission": {"state": "active"}},
        ), mock.patch.object(
            process_mac, "workspace_ready", return_value=expired,
        ), mock.patch.object(
            process_mac, "workspace_permission", return_value={"state": "expired"},
        ), mock.patch.object(
            process_mac, "workspace_config_directory"
        ) as runtime_config:
            argv, _ = process_mac.workspace_provider_projection_argv(
                self.root, hashlib.sha256(projection).hexdigest())
        values = [str(value) for value in argv]
        self.assertIn("--runtime-unavailable", values)
        self.assertNotIn("--runtime-endpoint", values)
        self.assertNotIn("--runtime-wallet-command", values)
        runtime_config.assert_not_called()

    def test_provider_projection_rejects_unreviewed_or_insecure_origin(self):
        policy = private_file(
            self.root / "config/provider-requester-policy.json", {"fixture": True})
        projection = private_file(self.root / "config/provider-projection.json", {
            "schema": "hub.provider-projection.v1",
            "browser_origin": "https://anima.example",
            "public_base_url": "http://matrix-home.example.ts.net",
            "requester_policy_sha256": hashlib.sha256(policy).hexdigest(),
            "port": 8293,
        })
        with self.assertRaises(process_mac.InstallError):
            process_mac.workspace_provider_projection_config(
                self.root, hashlib.sha256(projection).hexdigest())

    def test_provider_projection_allows_only_numeric_loopback_http_for_local_browser(self):
        policy = private_file(
            self.root / "config/provider-requester-policy.json", {"fixture": True})
        projection_path = self.root / "config/provider-projection.json"
        base = {
            "schema": "hub.provider-projection.v1",
            "public_base_url": "https://matrix-home.example.ts.net/zenith/provider",
            "requester_policy_sha256": hashlib.sha256(policy).hexdigest(),
            "port": 8293,
        }
        for origin in ("http://127.0.0.1:4337", "http://[::1]:4337"):
            projection = private_file(projection_path, {**base, "browser_origin": origin})
            _, value, _ = process_mac.workspace_provider_projection_config(
                self.root, hashlib.sha256(projection).hexdigest())
            self.assertEqual(value["browser_origin"], origin)
        for origin in ("http://localhost:4337", "http://anima.example",
                       "http://127.0.0.1:4337/path"):
            projection = private_file(projection_path, {**base, "browser_origin": origin})
            with self.subTest(origin=origin), self.assertRaises(process_mac.InstallError):
                process_mac.workspace_provider_projection_config(
                    self.root, hashlib.sha256(projection).hexdigest())

    def test_provider_admission_open_is_reviewed_applied_and_idempotent(self):
        receipt = {"scope": process_mac.WORKSPACE_PROVIDER_SCOPE,
                   "plan_sha256": "f" * 64,
                   "not_before": int(time.time()) - 5,
                   "not_after": int(time.time()) + 3500,
                   "identity_not_after": int(time.time()) + 86400}
        private_file(self.root / "config/workspace-admission.json",
                     {"schema": "runtime.new-run-admission.v1", "enabled": False,
                      "composition_digest": "0" * 64})
        with mock.patch.object(process_mac, "workspace_ready", return_value=receipt):
            proposal = process_mac.workspace_prepare_provider_admission(self.root, True)

            def apply(argv, root):
                plan = json.loads((self.root / process_mac.WORKSPACE_PROVIDER_ADMISSION_PLAN).read_text())
                raw = private_file(self.root / "config/workspace-admission.json", plan["policy"])
                canonical = json.dumps(plan["policy"], sort_keys=True, separators=(",", ":")).encode()
                return {"schema": "runtime.new-run-admission-result.v1",
                        "data": {"policy_digest": hashlib.sha256(canonical).hexdigest(),
                                 "enabled": True, "composition_digest": "f" * 64}}

            with mock.patch.object(process_mac, "workspace_run", side_effect=apply) as run:
                completed = process_mac.workspace_apply_provider_admission(
                    self.root, proposal["plan_sha256"])
                duplicate = process_mac.workspace_apply_provider_admission(
                    self.root, proposal["plan_sha256"])
        self.assertTrue(completed["enabled"])
        self.assertFalse(completed["duplicate"])
        self.assertTrue(duplicate["duplicate"])
        self.assertEqual(run.call_count, 1)

    def test_delivery_requires_open_admission_and_exact_receipt_handoff(self):
        handoff_id = "a" * 64
        runtime_receipt = {"scope": process_mac.WORKSPACE_PROVIDER_SCOPE,
                           "plan_sha256": "f" * 64,
                           "handoff_id": handoff_id,
                           "run_id": "handoff-" + handoff_id[:48],
                           "not_before": int(time.time()) - 5,
                           "not_after": int(time.time()) + 3500,
                           "identity_not_after": int(time.time()) + 86400,
                           "configuration_hashes": {"wallet-command.json": "d" * 64}}
        runtime_dir = self.root / "authority/renewals/2/config"
        result = {"schema": "service.provider-worker-result.v1",
                  "command": "deliver-handoff-once", "processed": 1,
                  "results": [{"state": "started"}]}
        admission = {"schema": "runtime.new-run-admission.v1", "enabled": True,
                     "composition_digest": "f" * 64}
        with mock.patch.object(process_mac, "workspace_ready", return_value=runtime_receipt), \
                mock.patch.object(process_mac, "workspace_admission",
                                  return_value=(admission, "e" * 64)), \
                mock.patch.object(process_mac, "workspace_config_directory",
                                  return_value=runtime_dir), \
                mock.patch.object(process_mac, "owns_listener", return_value=True), \
                mock.patch.object(process_mac, "config", return_value={"runtime_port": 8092}), \
                mock.patch.object(process_mac, "workspace_run", return_value=result) as run:
            observed = process_mac.workspace_provider_worker(
                self.root, "workspace-provider-deliver-handoff-once")
        self.assertEqual(observed, result)
        argv = [str(value) for value in run.call_args.args[0]]
        self.assertNotIn("--intake-database", argv)
        self.assertEqual(argv[argv.index("--handoff-id") + 1], handoff_id)

    def test_delivery_rejects_closed_runtime_admission_before_dispatch(self):
        runtime_receipt = {"scope": process_mac.WORKSPACE_PROVIDER_SCOPE,
                           "plan_sha256": "f" * 64, "handoff_id": "a" * 64,
                           "not_before": int(time.time()) - 5,
                           "not_after": int(time.time()) + 3500,
                           "identity_not_after": int(time.time()) + 86400}
        closed = {"schema": "runtime.new-run-admission.v1", "enabled": False,
                  "composition_digest": "f" * 64}
        with mock.patch.object(process_mac, "workspace_ready", return_value=runtime_receipt), \
                mock.patch.object(process_mac, "workspace_admission",
                                  return_value=(closed, "e" * 64)), \
                mock.patch.object(process_mac, "workspace_run") as run:
            with self.assertRaises(process_mac.InstallError):
                process_mac.workspace_provider_worker(
                    self.root, "workspace-provider-deliver-handoff-once")
        run.assert_not_called()

    def test_provider_admission_rejects_changed_policy_before_dispatch(self):
        private_file(
            self.root / "config/provider-requester-policy.json",
            {"schema": "service.castalia-requester-policy.v1", "allowed": []},
        )
        with mock.patch.object(
            process_mac,
            "workspace_provider_service_status",
            return_value={"state": "configured_native_unqualified", "generation": 1,
                          "permission": {"state": "active"}},
        ), mock.patch.object(
            process_mac,
            "workspace_provider_service_receipt",
            return_value={"configuration_hashes": {"wallet-command.json": "c" * 64}},
        ), mock.patch.object(process_mac, "workspace_run") as run:
            with self.assertRaises(process_mac.InstallError):
                process_mac.workspace_provider_worker(
                    self.root, "workspace-provider-admit-once", "d" * 64
                )
        run.assert_not_called()

    def test_provider_lifecycle_dispatch_requires_exact_runtime_authority(self):
        service_receipt = {
            "configuration_hashes": {"wallet-command.json": "c" * 64}
        }
        runtime_receipt = {
            "scope": process_mac.WORKSPACE_PROVIDER_SCOPE,
            "actor_id": "frank-anima",
            "handoff_id": "a" * 64,
            "run_id": "handoff-" + "a" * 48,
            "not_before": int(time.time()) - 5,
            "not_after": int(time.time()) + 3500,
            "identity_not_after": int(time.time()) + 86400,
            "configuration_hashes": {"wallet-command.json": "d" * 64},
        }
        runtime_dir = self.root / "authority/renewals/2/config"
        result = {
            "schema": "service.provider-worker-result.v1",
            "command": "advance-brand-package-once",
            "processed": 1,
            "results": [{"case_id": "case-1"}],
        }
        with mock.patch.object(
            process_mac,
            "workspace_provider_service_status",
            return_value={"state": "configured_native_unqualified", "generation": 1,
                          "permission": {"state": "active"}},
        ), mock.patch.object(
            process_mac, "workspace_provider_service_receipt", return_value=service_receipt
        ), mock.patch.object(
            process_mac, "workspace_ready", return_value=runtime_receipt
        ), mock.patch.object(
            process_mac, "workspace_config_directory", return_value=runtime_dir
        ), mock.patch.object(
            process_mac, "owns_listener", return_value=True
        ), mock.patch.object(process_mac, "config", return_value={"runtime_port": 8092}), mock.patch.object(
            process_mac, "workspace_run", return_value=result
        ) as run:
            observed = process_mac.workspace_provider_worker(
                self.root, "workspace-provider-advance-once"
            )
        self.assertEqual(observed, result)
        argv = [str(value) for value in run.call_args.args[0]]
        self.assertNotIn("--requester-policy", argv)
        self.assertEqual(argv[argv.index("--process-id") + 1], process_mac.PROVIDER_PROCESS_ID)
        self.assertEqual(argv[argv.index("--process-version") + 1], process_mac.PROVIDER_PROCESS_VERSION)
        self.assertEqual(argv[argv.index("--compilation-hash") + 1], process_mac.PROVIDER_PROCESS_COMPILATION)

    def test_reviewed_frank_operation_runs_one_exact_brand_step(self):
        run_id = "handoff-" + "a" * 48
        config = private_file(self.root / "config/frank-live-provider.json", {"selected": True})
        plan = private_file(self.root / "config/provider-frank-operation.json", {
            "schema": "hub.provider-frank-operation.v1", "action": "execute",
            "config_sha256": hashlib.sha256(config).hexdigest(), "run_id": run_id,
            "step_id": "qualify-intake", "request_id": "claim-qualify-1", "effect_key": None,
        })
        receipt = {"scope": process_mac.WORKSPACE_PROVIDER_SCOPE,
                   "actor_id": process_mac.PROVIDER_FRANK_ACTOR, "run_id": run_id,
                   "not_before": int(time.time()) - 5, "not_after": int(time.time()) + 3500,
                   "identity_not_after": int(time.time()) + 86400}
        with mock.patch.object(process_mac, "workspace_ready", return_value=receipt), \
                mock.patch.object(process_mac, "workspace_permission", return_value={"state": "active"}), \
                mock.patch.object(process_mac, "owns_listener", return_value=True), \
                mock.patch.object(process_mac, "workspace_run", return_value={"effect_key": "effect-1"}) as run:
            result = process_mac.workspace_provider_actor_operation(
                self.root, "workspace-provider-frank-operation", hashlib.sha256(plan).hexdigest())
        self.assertEqual(result["actor_id"], process_mac.PROVIDER_FRANK_ACTOR)
        argv = [str(value) for value in run.call_args.args[0]]
        self.assertEqual(argv[argv.index("--scope") + 1], "zenith.anima.brand-package")
        self.assertEqual(argv[argv.index("--step-id") + 1], "qualify-intake")
        self.assertEqual(argv[argv.index("--run-id") + 1], run_id)

    def test_reviewed_human_decision_uses_exact_pinned_file(self):
        run_id = "handoff-" + "a" * 48
        config = private_file(self.root / "config/brand-approval.json", {"selected": True})
        decision = private_file(self.root / "config/brand-approval-decision.json", {"approved": True})
        plan = private_file(self.root / "config/provider-review-operation.json", {
            "schema": "hub.provider-review-operation.v1", "action": "decide",
            "config_sha256": hashlib.sha256(config).hexdigest(), "run_id": run_id,
            "request_id": None, "decision_sha256": hashlib.sha256(decision).hexdigest(),
        })
        receipt = {"scope": process_mac.WORKSPACE_PROVIDER_SCOPE,
                   "actor_id": process_mac.PROVIDER_REVIEW_ACTOR, "run_id": run_id,
                   "not_before": int(time.time()) - 5, "not_after": int(time.time()) + 3500,
                   "identity_not_after": int(time.time()) + 86400}
        with mock.patch.object(process_mac, "workspace_ready", return_value=receipt), \
                mock.patch.object(process_mac, "workspace_permission", return_value={"state": "active"}), \
                mock.patch.object(process_mac, "owns_listener", return_value=True), \
                mock.patch.object(process_mac, "workspace_run", return_value={"approved": True}) as run:
            process_mac.workspace_provider_actor_operation(
                self.root, "workspace-provider-review-operation", hashlib.sha256(plan).hexdigest())
        argv = [str(value) for value in run.call_args.args[0]]
        self.assertEqual(argv[argv.index("--decision-sha256") + 1], hashlib.sha256(decision).hexdigest())
        self.assertEqual(argv[argv.index("--decision") + 1],
                         str(self.root / "config/brand-approval-decision.json"))

    def test_provider_actor_operation_denies_authority_for_other_actor(self):
        run_id = "handoff-" + "a" * 48
        config = private_file(self.root / "config/frank-live-provider.json", {"selected": True})
        plan = private_file(self.root / "config/provider-frank-operation.json", {
            "schema": "hub.provider-frank-operation.v1", "action": "work",
            "config_sha256": hashlib.sha256(config).hexdigest(), "run_id": run_id,
            "step_id": None, "request_id": None, "effect_key": None,
        })
        receipt = {"scope": process_mac.WORKSPACE_PROVIDER_SCOPE,
                   "actor_id": process_mac.PROVIDER_REVIEW_ACTOR, "run_id": run_id}
        with mock.patch.object(process_mac, "workspace_ready", return_value=receipt), \
                mock.patch.object(process_mac, "workspace_run") as run:
            with self.assertRaises(process_mac.InstallError):
                process_mac.workspace_provider_actor_operation(
                    self.root, "workspace-provider-frank-operation", hashlib.sha256(plan).hexdigest())
        run.assert_not_called()


class RuntimeObservationRenewalPlanTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve() / "Process-Workspace"
        self.root.mkdir(mode=0o700)
        (self.root / "native").mkdir(mode=0o700, parents=True)
        for directory in ("config", "logs", "data"):
            (self.root / directory).mkdir(mode=0o700)
        self.rows = []
        for role, name in (("wallet-command", "castalia-wallet-service"),
                           ("context-verifier", "process-runtime-secs-check")):
            path = self.root / "native" / name
            body = name.encode()
            path.write_bytes(body)
            path.chmod(0o500)
            self.rows.append({"role": role, "filename": name, "sha256": hashlib.sha256(body).hexdigest(),
                              "bytes": len(body), "mode": 0o500})
        patch = mock.patch.multiple(process_mac, workspace_profile=mock.Mock(return_value={}),
                                    native_rows=mock.Mock(return_value=self.rows))
        patch.start()
        self.addCleanup(patch.stop)
        setup = self.root / "config/workspace-setup-plan.json"
        setup_pin = hashlib.sha256(private_file(setup, {"fixture": "initial"})).hexdigest()
        self.previous = self.write_receipt(1, setup_pin)
        private_file(self.root / "config/workspace-admission.json", self.admission(setup_pin))
        private_file(self.root / "config/frank-workspace.json", self.master(self.previous))
        self.target = {
            "expected_store": {"store_id": "123e4567-e89b-42d3-a456-426614174000",
                               "dataset_epoch": "d2483146-3f67-4d03-ac20-b6615be6dc8c"},
            "pin": {"process_id": "development-sop", "process_version": "development-v1",
                    "compilation_hash": "95" * 32},
            "run_id": "run-1",
        }

    def admission(self, pin):
        return {"schema": "runtime.new-run-admission.v1", "enabled": False, "composition_digest": pin}

    def holder(self, generation):
        value = {"schema": "castalia.wallet-service-identity.v1", "store_id": "wallet-store",
                 "subject_id": "service:frank-workspace", "purpose": "command",
                 "application": "runtime", "key_generation": 1, "key_id": "holder-1", "public_key_hex": "d" * 64,
                 "public_key_sha256": "e" * 64, "created_at": 900, "key_created_at": 900,
                 "not_before": 900, "not_after": 10000, "state": "active", "revoked_at": None,
                 "state_revision": generation}
        if generation > 1:
            value["previous_state_sha256"] = self.state_pin(self.holder(generation - 1))
        return value

    def state_pin(self, holder):
        return hashlib.sha256(process_mac.workspace_bytes(holder).rstrip(b"\n")).hexdigest()

    def master(self, selection):
        path = Path(selection["path"])
        receipt = json.loads(path.read_bytes())
        return {"schema": "frank.workspace.v1", "runtime_endpoint": "http://127.0.0.1:8292",
                "journal": str(self.root / "data/frank-workspace.db"), "wallet": {
                    "executable": str(self.root / "native/castalia-wallet-service"),
                    "executable_sha256": self.rows[0]["sha256"],
                    "configuration": str(path.parent / "config/wallet-command.json"),
                    "configuration_sha256": receipt["configuration_hashes"]["wallet-command.json"]}}

    def write_receipt(self, generation, plan_pin, *, mutate=None, **extra):
        authority = self.root / "authority"
        if generation > 1:
            authority /= f"renewals/{generation}"
        receipt = {"schema": f"castalia.wallet-workspace-{'setup' if generation == 1 else 'renewal'}-complete.v1",
                   "root": str(self.root), "activation": False, "native_generation": generation,
                   "plan_sha256": plan_pin, "not_before": 1000, "not_after": 1000 + 100 * generation,
                   "identity_not_after": 10000, "native_sha256": "a" * 64, "holder": self.holder(generation),
                   "command_issuer": {"node_id": "issuer", "key_id": "issuer:fixture", "public_key_hex": "c" * 64},
                   "journal_capacity": "local_review_pilot_512", "scope": process_mac.WORKSPACE_AUTHORING_SCOPE,
                   "service_started": False, "runtime_store_initialized": False, "process_created": False,
                   "run_created": False, **extra}
        config = authority / "config"
        start, end = receipt["not_before"], receipt["not_after"]
        issuer, holder = receipt["command_issuer"], receipt["holder"]
        command = {"schema": "secs.service-authority-configuration.v1", "wallet_root": str(self.root / "authority/wallet"),
                   "native_root": str(self.root / "authority/native"), "issuer_root": str(self.root / "authority/command-issuer"),
                   "journal_root": str(self.root / "authority/command-journal"), "native_generation": generation,
                   "native_sha256": receipt["native_sha256"], "issuer_key_id": issuer["key_id"],
                   "issuer_node_id": issuer["node_id"], "issuer_public_key_hex": issuer["public_key_hex"], "maximum_ttl": 30,
                   "journal_capacity": receipt["journal_capacity"], "wallet_observation_pin": {
                       "schema": "secs.wallet-current-startup-pin.v2", "store_id": holder["store_id"],
                       "minimum_state_revision": holder["state_revision"], "minimum_key_generation": holder["key_generation"],
                       "expected_wallet_reference_sha256": "f" * 64}}
        command_pin = hashlib.sha256(private_file(config / "command-authority.json", command)).hexdigest()
        wallet = {"schema": "castalia.wallet-service-command.v1", "native_configuration": str(config / "command-authority.json"),
                  "native_configuration_sha256": command_pin, "wallet_root": command["wallet_root"], "application": "runtime",
                  "store_binding": {"store_id": holder["store_id"], "subject_id": holder["subject_id"], "application": "runtime",
                                    "purpose": holder["purpose"], "minimum_revision": holder["state_revision"]},
                  "expected_state": {"state_revision": holder["state_revision"], "state_sha256": self.state_pin(holder)}}
        receiver = {"schema": "runtime.receiver-configuration.v1", "audience": "runtime://receiver-local",
                    "native_verifier": {"executable": str(self.root / "native/process-runtime-secs-check"), "sha256": self.rows[1]["sha256"]},
                    "policy_file": str(config / "runtime-policy.json")}
        policy = {"schema": "runtime.receiver-policy.v1", "audience": receiver["audience"],
                  "keys": [{"key_id": issuer["key_id"], "public_key_hex": issuer["public_key_hex"], "not_before": start,
                            "not_after": end, "production_authority": True, "revoked_at": None, "status": "active"}],
                  "revoked_subject_keys": [], "descriptors": [], "permissions": []}
        target = receipt.get("runtime_observation")
        descriptors = {"runtime.process.get.v1": ("runtime-legacy", "b" * 64)}
        resources = ["processes/"]
        if receipt["scope"] == process_mac.WORKSPACE_PROVIDER_SCOPE:
            descriptors["runtime.run.get.v1"] = ("runtime-legacy-run", "c" * 64)
            resources.append("runs/" + receipt["run_id"])
        if target is not None:
            wallet.update(schema=process_mac.WORKSPACE_OBSERVATION_COMMAND, runtime_observation=target)
            descriptors.update(process_mac.WORKSPACE_OBSERVATION_DESCRIPTORS)
            resources.extend(("store", "versions/" + target["pin"]["process_version"] + "/graph",
                              "runs/" + target["run_id"] + "/observation"))
        for (op, (handler, fingerprint)), resource in zip(descriptors.items(), resources):
            policy["descriptors"].append({"operation": op, "handler_id": handler, "fingerprint": fingerprint})
            policy["permissions"].append({"operation": op, "resource": resource, "resource_match": "prefix" if resource.endswith("/") else "exact", "key_id": holder["key_id"],
                                           "subject_id": holder["subject_id"], "active": True, "effect": "allow",
                                           "not_before_ms": start * 1000, "not_after_ms": end * 1000})
        files = {"wallet-command.json": wallet, "runtime-policy.json": policy, "runtime-receiver.json": receiver}
        if mutate is not None:
            mutate(files)
        receipt["configuration_hashes"] = {name: hashlib.sha256(private_file(config / name, value)).hexdigest()
                                            for name, value in files.items()}
        receipt["configuration_hashes"]["command-authority.json"] = command_pin
        path = authority / "COMPLETE.json"
        return {"path": str(path), "sha256": hashlib.sha256(private_file(path, receipt)).hexdigest()}

    def plan(self, *, action="enable", predecessor=None):
        return {"schema": process_mac.WORKSPACE_OBSERVATION_REVIEW, "workspace_root": str(self.root),
                "previous_complete": self.previous if predecessor is None else predecessor,
                "not_before": "1050", "not_after": "1300", "wallet_command_sha256": self.rows[0]["sha256"],
                "verifier_sha256": self.rows[1]["sha256"], "observation": {"action": action, "target": self.target}}

    def read_plan(self, value, *, allow=True, selection=None):
        raw = private_file(self.root / process_mac.WORKSPACE_RENEW_PLAN, value)
        selection = hashlib.sha256(raw).hexdigest() if selection is None else selection
        return process_mac.workspace_renewal_plan(self.root, selection, observation_review=allow)

    def select_observation(self):
        plan = self.plan()
        raw = process_mac.workspace_bytes(plan)
        plan_pin = hashlib.sha256(raw).hexdigest()
        private_file(self.root / "config" / f"workspace-renewal-plan-history-{plan_pin}.json", plan)
        selected = self.write_receipt(2, plan_pin, previous_complete=self.previous,
                                      runtime_observation=self.target, not_before=int(plan["not_before"]), not_after=int(plan["not_after"]))
        private_file(self.root / process_mac.WORKSPACE_SELECTION,
                     {"schema": "hub.workspace-native-selection.v1", "native_generation": 2,
                      "complete_sha256": selected["sha256"]})
        return selected

    def test_frozen_wallet_shape_validates_only_in_read_only_opt_in(self):
        plan = self.plan()
        raw, loaded = self.read_plan(plan)
        self.assertEqual(process_mac.workspace_bytes(plan), raw)
        self.assertEqual(loaded, plan)
        with self.assertRaises(process_mac.InstallError):
            self.read_plan(plan, allow=False)

    def test_nested_unknown_fields_action_null_and_downgrade_deny(self):
        for edit in (
            lambda plan: plan.update(schema="castalia.wallet-workspace-renewal.v1"),
            lambda plan: plan.update(extra=True),
            lambda plan: plan.update(observation=None),
            lambda plan: plan["observation"].update(action="replace"),
            lambda plan: plan["observation"]["target"].update(run_id="runs/run-1"),
            lambda plan: plan["observation"]["target"]["expected_store"].update(activation_id="unexpected"),
            lambda plan: plan["observation"]["target"]["expected_store"].update(dataset_epoch="INVALID"),
            lambda plan: plan["observation"]["target"]["pin"].update(compilation_hash="AB" * 32),
            lambda plan: plan["observation"]["target"]["pin"].update(process_version=4),
        ):
            value = json.loads(json.dumps(self.plan()))
            edit(value)
            with self.assertRaises(process_mac.InstallError):
                self.read_plan(value)
        downgraded = {key: value for key, value in self.plan().items() if key != "observation"}
        downgraded["schema"] = "castalia.wallet-workspace-renewal.v1"
        with self.assertRaises(process_mac.InstallError):
            self.read_plan(downgraded)

    def test_altered_bytes_review_selection_root_and_policy_pin_deny(self):
        plan = self.plan()
        for changed in ({**plan, "workspace_root": str(self.root.parent)},
                        {**plan, "verifier_sha256": "0" * 64},
                        {**plan, "not_after": "10001"},
                        {**plan, "previous_complete": {**self.previous, "sha256": "0" * 64}}):
            with self.assertRaises(process_mac.InstallError):
                self.read_plan(changed)
        with self.assertRaises(process_mac.InstallError):
            self.read_plan(plan, selection="0" * 64)
        binary = self.root / "native/process-runtime-secs-check"
        binary.chmod(0o700)
        binary.write_bytes(b"altered verifier")
        binary.chmod(0o500)
        with self.assertRaises(process_mac.InstallError):
            self.read_plan(plan)

    def test_digest_valid_predecessor_with_other_verifier_pin_denies(self):
        plan = self.plan()
        self.rows[1]["sha256"] = "0" * 64
        setup = self.root / "config/workspace-setup-plan.json"
        predecessor = self.write_receipt(1, hashlib.sha256(setup.read_bytes()).hexdigest())
        self.rows[1]["sha256"] = plan["verifier_sha256"]
        with self.assertRaisesRegex(process_mac.InstallError, "predecessor verifier differs"):
            self.read_plan({**plan, "previous_complete": predecessor})

    def test_stale_or_different_target_denies_exact_active_target_rolls_back(self):
        selected = self.select_observation()
        with self.assertRaisesRegex(process_mac.InstallError, "another predecessor"):
            self.read_plan(self.plan())
        plan = self.plan(action="rollback", predecessor=selected)
        plan["not_after"] = "1400"
        _,loaded = self.read_plan(plan)
        self.assertEqual(loaded, plan)
        changed = json.loads(json.dumps(plan))
        changed["observation"]["target"]["run_id"] = "run-2"
        with self.assertRaisesRegex(process_mac.InstallError, "current target"):
            self.read_plan(changed)
        changed["observation"]["action"] = "enable"
        with self.assertRaisesRegex(process_mac.InstallError, "rolled back before replacement"):
            self.read_plan(changed)

    def test_receipt_validator_preserves_provider_binding_and_exact_rollback(self):
        old = {"scope": process_mac.WORKSPACE_PROVIDER_SCOPE, "actor_id": "actor-1", "handoff_id": "a" * 64,
               "run_id": "handoff-" + "a" * 48}
        current = {**old, "runtime_observation": self.target}
        process_mac.workspace_observation_receipt(old, current, self.plan()["observation"])
        process_mac.workspace_observation_receipt(current, old, self.plan(action="rollback")["observation"])
        for new in (old, {**current, "actor_id": "different"}, {**current, "runtime_observation": {}}):
            with self.assertRaises(process_mac.InstallError):
                process_mac.workspace_observation_receipt(old, new, self.plan()["observation"])
        with self.assertRaises(process_mac.InstallError):
            process_mac.workspace_observation_receipt(current, {**old, "runtime_observation": None},
                                                      self.plan(action="rollback")["observation"])

    def install_transports(self, *, journal="bound", mutate=None):
        self.native_calls = []
        self.migrations = []
        self.readiness = []
        if journal == "bound":
            (self.root / "data/frank-workspace.db").write_bytes(b"existing settled Frank history")

        def native(argv, root, *, native_renewal=False):
            self.assertTrue(native_renewal)
            self.assertEqual(root, self.root)
            plan_file, pin = argv[3], argv[5]
            raw = plan_file.read_bytes()
            plan = json.loads(raw)
            self.assertEqual(hashlib.sha256(raw).hexdigest(), pin)
            self.native_calls.append((argv[1], pin, plan["observation"]["action"]))
            current = json.loads(Path(plan["previous_complete"]["path"]).read_bytes())
            generation = current["native_generation"] + 1
            output = self.root / f"authority/renewals/{generation}/COMPLETE.json"
            if output.exists():
                self.assertEqual(argv[1], "resume-renewal")
                complete = {"path": str(output), "sha256": hashlib.sha256(output.read_bytes()).hexdigest()}
            else:
                self.assertEqual(argv[1], "renew")
                extras = {"runtime_observation": plan["observation"]["target"]} if plan["observation"]["action"] == "enable" else {}
                complete = self.write_receipt(generation, pin, mutate=mutate, previous_complete=plan["previous_complete"],
                                              not_before=int(plan["not_before"]), not_after=int(plan["not_after"]), **extras)
            return {"schema": "castalia.wallet-workspace-renewal-output.v1", "status": "configured_not_activated",
                    "complete": complete}

        def frank(root, action, master, pin, input_path=None, input_pin=None):
            self.assertEqual(root, self.root)
            self.assertEqual(hashlib.sha256(master.read_bytes()).hexdigest(), pin)
            if action == "check-renewal":
                self.readiness.append(pin)
                return {"schema": "frank.workspace-renewal-readiness.v1", "configuration_sha256": pin, "journal": journal,
                        "ready": True, "pending_commands": 0, "cleanup_retained": False}
            self.assertEqual(action, "migrate-binding")
            raw = input_path.read_bytes()
            self.assertEqual(hashlib.sha256(raw).hexdigest(), input_pin)
            item = json.loads(raw)
            self.migrations.append(item)
            return {"schema": "frank.workspace-migration-result.v1", "configuration_sha256": pin,
                    "previous_configuration_sha256": item["previous_configuration"]["sha256"],
                    "previous_complete_sha256": item["previous_complete"]["sha256"],
                    "renewed_complete_sha256": item["renewed_complete"]["sha256"],
                    "migration_sha256": input_pin, "commands_preserved": True}

        patch = mock.patch.multiple(process_mac, workspace_run=mock.Mock(side_effect=native),
                                    workspace_frank=mock.Mock(side_effect=frank), workspace_stopped=mock.Mock(),
                                    installed=mock.Mock(), workspace_master=mock.Mock(side_effect=lambda root, receipt:
                                        self.master({"path": str(root / "authority/COMPLETE.json" if receipt["native_generation"] == 1
                                                                else root / f"authority/renewals/{receipt['native_generation']}/COMPLETE.json")})))
        patch.start()
        self.addCleanup(patch.stop)

    def prepare(self, action="enable", *, at=1055, selection=None):
        with mock.patch.object(process_mac.time, "time", return_value=at):
            proposal = process_mac.workspace_action(self.root, "workspace-runtime-observation-prepare",
                json.dumps({"action": action, "target": self.target}), selection=selection)
        self.assertEqual(proposal["operations"], list(process_mac.WORKSPACE_OBSERVATION_DESCRIPTORS))
        self.assertTrue(proposal["same_identity"])
        return proposal["plan_sha256"]

    def apply(self, pin, *, resume=False):
        action = "workspace-runtime-observation-resume" if resume else "workspace-runtime-observation-apply"
        return process_mac.workspace_action(self.root, action, selection=pin)

    def test_reviewed_enable_and_exact_new_generation_rollback_with_bound_journal(self):
        self.install_transports()
        pin = self.prepare()
        self.assertEqual(self.native_calls, [])
        self.assertEqual(process_mac.workspace_selected(self.root), (Path(self.previous["path"]), None))
        with self.assertRaises(process_mac.InstallError):
            process_mac.workspace_action(self.root, "workspace-renew", selection=pin)
        enabled = self.apply(pin)
        self.assertEqual(self.migrations[0]["schema"], "frank.workspace-migration.v1")
        self.assertEqual(self.migrations[0]["previous_complete"], self.previous)
        self.assertEqual(self.migrations[0]["renewed_complete"], enabled["complete"])
        self.assertEqual(self.apply(pin, resume=True), enabled)
        self.assertEqual(len(self.native_calls), 1)
        with self.assertRaisesRegex(process_mac.InstallError, "explicitly"):
            process_mac.workspace_prepare_renewal(self.root, pin)
        rollback_pin = self.prepare("rollback", at=1056, selection=pin)
        rolled_back = self.apply(rollback_pin)
        self.assertEqual(self.migrations[1], {"schema": "frank.workspace-observation-rollback.v1",
            "previous_configuration": self.migrations[1]["previous_configuration"],
            "previous_complete": enabled["complete"], "renewed_complete": rolled_back["complete"],
            "runtime_observation": self.target})
        self.assertNotEqual(enabled["complete"], rolled_back["complete"])
        self.assertEqual(process_mac.workspace_selected(self.root)[0], Path(rolled_back["complete"]["path"]))
        self.assertEqual(process_mac.workspace_ready(self.root)["native_generation"], 3)
        self.assertNotIn("runtime_observation", process_mac.workspace_ready(self.root))
        self.assertFalse(process_mac.workspace_admission(self.root)[0]["enabled"])
        self.assertEqual(len(self.readiness), 4)
        self.assertEqual((self.root / "data/frank-workspace.db").read_bytes(), b"existing settled Frank history")
        with self.assertRaisesRegex(process_mac.InstallError, "no longer selected"):
            self.apply(pin, resume=True)

    def test_resume_after_selector_publication_uses_only_reviewed_predecessor(self):
        self.install_transports(journal="absent")
        pin = self.prepare()
        ready = process_mac.workspace_ready

        def lose_ack(root, **kwargs):
            value = ready(root, **kwargs)
            if kwargs.get("own_renewal"):
                raise process_mac.InstallError("returned successor verification interrupted")
            return value

        with mock.patch.object(process_mac, "workspace_ready", side_effect=lose_ack):
            with self.assertRaisesRegex(process_mac.InstallError, "interrupted"):
                self.apply(pin)
        hold = self.root / process_mac.WORKSPACE_RENEW_HOLD
        self.assertTrue(hold.exists())
        self.assertEqual(process_mac.workspace_selected(self.root)[0].parent.name, "2")
        with self.assertRaisesRegex(process_mac.InstallError, "exact retained"):
            self.apply("0" * 64, resume=True)
        receipt = self.apply(pin, resume=True)
        self.assertFalse(hold.exists())
        self.assertEqual(receipt["complete"]["path"], str(process_mac.workspace_selected(self.root)[0]))
        self.assertEqual(self.native_calls, [("renew", pin, "enable"), ("resume-renewal", pin, "enable")])
        self.assertEqual(self.migrations, [])

    def test_policy_substitution_cannot_reach_frank_or_native_selector(self):
        def broaden(files):
            files["runtime-policy.json"]["permissions"][-1]["resource"] = "runs/other/observation"

        self.install_transports(mutate=broaden)
        pin = self.prepare()
        old_master = (self.root / "config/frank-workspace.json").read_bytes()
        with self.assertRaisesRegex(process_mac.InstallError, "exact reviewed operations"):
            self.apply(pin)
        self.assertTrue((self.root / process_mac.WORKSPACE_RENEW_HOLD).exists())
        self.assertEqual(process_mac.workspace_selected(self.root), (Path(self.previous["path"]), None))
        self.assertEqual(self.migrations, [])
        self.assertEqual((self.root / "config/frank-workspace.json").read_bytes(), old_master)

    def test_successor_policy_rechecked_after_frank_before_selector(self):
        self.install_transports()
        original = process_mac.workspace_frank.side_effect
        pin = self.prepare()

        def mutate_after_readiness(*args):
            result = original(*args)
            if args[1] == "check-renewal" and args[2] == self.root / "config/frank-workspace.json":
                policy = self.root / "authority/renewals/2/config/runtime-policy.json"
                policy.write_bytes(policy.read_bytes() + b" ")
            return result

        process_mac.workspace_frank.side_effect = mutate_after_readiness
        with self.assertRaisesRegex(process_mac.InstallError, "native configuration changed"):
            self.apply(pin)
        self.assertEqual(len(self.migrations), 1)
        self.assertTrue((self.root / process_mac.WORKSPACE_RENEW_HOLD).exists())
        self.assertEqual(process_mac.workspace_selected(self.root), (Path(self.previous["path"]), None))


class ProviderReleaseProfileTests(unittest.TestCase):
    def test_checked_in_provider_profile_matches_closed_runtime_schema(self):
        profile = json.loads((SOURCE.parent / "release.workspace.v1.json").read_text())

        self.assertEqual(
            set(profile),
            {"schema", "platform", "machine", "python", "components", "wheels",
             "native_profile", "native"},
        )
        self.assertEqual(len(profile["wheels"]), process_mac.PROVIDER_WHEEL_COUNT)
        process_mac.native_rows(profile)

    def test_previous_provider_closure_is_valid_only_for_upgrade_preflight(self):
        profile = self.profile("workspace-provider-v1", process_mac.WORKSPACE_PROVIDER_ROLES, "a")
        profile["wheels"] = [
            row for row in profile["wheels"]
            if row["name"] not in process_mac.PROVIDER_CRYPTO_PACKAGES
        ]
        wheel_names = {row["name"] for row in profile["wheels"]}

        self.assertEqual(
            len(profile["wheels"]),
            process_mac.BASE_WHEEL_COUNT + len(process_mac.PROVIDER_QUEUE_PACKAGES),
        )
        self.assertTrue(process_mac.PROVIDER_QUEUE_PACKAGES <= wheel_names)
        self.assertFalse(process_mac.PROVIDER_CRYPTO_PACKAGES & wheel_names)
        self.assertFalse(process_mac.valid_wheel_closure(profile, wheel_names))
        self.assertTrue(process_mac.valid_wheel_closure(
            profile, wheel_names, allow_previous_provider=True
        ))
        incomplete = json.loads(json.dumps(profile))
        incomplete["wheels"] = [
            row for row in incomplete["wheels"] if row["name"] != "vercel-queue"
        ]
        self.assertFalse(process_mac.valid_wheel_closure(
            incomplete, {row["name"] for row in incomplete["wheels"]},
            allow_previous_provider=True,
        ))


    def profile(self, native_profile, roles, marker):
        names = ["frank-executor", "process-runtime", "service-management",
                 *(f"dependency-{index}" for index in range(12))]
        if native_profile == "workspace-provider-v1":
            names.extend(sorted(process_mac.PROVIDER_RUNTIME_PACKAGES))
        wheels = [
            {"name": name, "filename": f"{name.replace('-', '_')}-0.1.0-py3-none-any.whl",
             "version": "0.1.0", "bytes": 1, "sha256": marker * 64}
            for name in names
        ]
        components = {
            "frank": {"package": "frank-executor", "version": "0.1.0",
                      "source_commit": marker * 40, "wheel_sha256": marker * 64},
            "process-runtime": {"package": "process-runtime", "version": "0.1.0",
                                "source_commit": marker * 40, "wheel_sha256": marker * 64},
            "service-management": {"package": "service-management", "version": "0.1.0",
                                   "source_commit": marker * 40, "wheel_sha256": marker * 64},
        }
        native = [
            {"role": role, "filename": filename, "bytes": 1, "sha256": marker * 64,
             "source_commit": marker * 40, "mode": 0o500}
            for role, filename in roles.items()
        ]
        return {"schema": "hub.process-macos-release.v2", "platform": "darwin",
                "machine": "arm64", "python": [3, 12], "components": components,
                "wheels": wheels, "native_profile": native_profile, "native": native}

    def test_provider_profile_requires_connector_and_intake_native_closure(self):
        profile = self.profile("workspace-provider-v1", process_mac.WORKSPACE_PROVIDER_ROLES, "a")
        self.assertEqual(
            {row["role"] for row in process_mac.native_rows(profile)},
            set(process_mac.WORKSPACE_PROVIDER_ROLES),
        )
        profile["native"] = profile["native"][:-1]
        with self.assertRaises(process_mac.InstallError):
            process_mac.native_rows(profile)

    def test_explicit_provider_upgrade_accepts_changed_pinned_stack_and_rejects_downgrade(self):
        old = self.profile("workspace-live-provider-v1", process_mac.WORKSPACE_LIVE_ROLES, "a")
        new = self.profile("workspace-provider-v1", process_mac.WORKSPACE_PROVIDER_ROLES, "b")
        process_mac.workspace_upgrade_policy(old, new)
        incomplete = json.loads(json.dumps(new))
        incomplete["wheels"] = [row for row in incomplete["wheels"] if row["name"] != "vercel-queue"]
        with self.assertRaises(process_mac.InstallError):
            process_mac.workspace_upgrade_policy(old, incomplete)
        current_provider = json.loads(json.dumps(new))
        current_provider["wheels"] = [
            row for row in current_provider["wheels"]
            if row["name"] not in process_mac.PROVIDER_CRYPTO_PACKAGES
        ]
        process_mac.workspace_upgrade_policy(current_provider, new)
        missing_verifier = json.loads(json.dumps(new))
        missing_verifier["wheels"] = [
            row for row in missing_verifier["wheels"] if row["name"] != "cryptography"
        ]
        with self.assertRaises(process_mac.InstallError):
            process_mac.workspace_upgrade_policy(current_provider, missing_verifier)
        with self.assertRaises(process_mac.InstallError):
            process_mac.workspace_upgrade_policy(new, old)

    def test_provider_upgrade_reconciles_only_client_executable_pin_and_restores_readiness(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve() / "Process-Workspace"
            for name in ("config", "data", "logs", "authority", "native", "software-upgrades/upgrade/previous"):
                (root / name).mkdir(mode=0o700, parents=True, exist_ok=True)
            private_file(root / "config/local.json", {
                "schema": "hub.process-macos-config.v1", "mode": "workspace",
                "runtime_port": 8292, "service_port": 8291,
            })
            private_file(root / "config/frank.json", {
                "schema": "frank.config.v1", "environment": "production",
                "runtime_endpoint": "http://127.0.0.1:8292",
                "journal": str(root / "data/frank.db"),
                "allow_local_dev_untrusted": False,
                "integrations": {"schema": "frank.integrations.v1", "integrations": [], "actors": []},
            })
            old = {"native_profile": "workspace-live-provider-v1"}
            new = {"native_profile": "workspace-provider-v1"}
            private_file(root / "profile.json", new)
            receipt = {"plan_sha256": "c" * 64,
                       "configuration_hashes": {"wallet-command.json": "d" * 64}}
            old_row = [{"role": "wallet-command", "filename": "castalia-wallet-service",
                        "sha256": "a" * 64}]
            new_row = [{"role": "wallet-command", "filename": "castalia-wallet-service",
                        "sha256": "b" * 64}]
            with mock.patch.object(process_mac, "native_rows", side_effect=[old_row, new_row]):
                old_master = process_mac.workspace_master_for_profile(root, receipt, old)
            private_file(root / "config/frank-workspace.json", old_master)
            private_file(root / "config/workspace-admission.json", {
                "schema": "runtime.new-run-admission.v1", "enabled": False,
                "composition_digest": receipt["plan_sha256"],
            })
            previous = root / "software-upgrades/upgrade/previous"
            with mock.patch.object(process_mac, "native_rows", side_effect=[old_row, new_row]):
                result = process_mac.workspace_upgrade_client_configuration(
                    root, receipt, old, new, previous
                )
            self.assertTrue(result["configuration_migrated"])
            self.assertEqual((previous / "frank-workspace.json").read_bytes(),
                             process_mac.workspace_bytes(old_master))
            migrated = json.loads((root / "config/frank-workspace.json").read_bytes())
            self.assertEqual(migrated["wallet"]["executable_sha256"], "b" * 64)
            self.assertEqual(migrated["wallet"]["configuration_sha256"], "d" * 64)
            private_file(root / process_mac.WORKSPACE_UPGRADE_HOLD,
                         {"schema": "hub.workspace-software-upgrade-operation.v1"})
            with mock.patch.object(process_mac, "native_rows", return_value=new_row), \
                    mock.patch.object(process_mac, "workspace_complete", return_value=receipt):
                self.assertEqual(process_mac.workspace_ready(root, own_upgrade=True), receipt)
                with self.assertRaises(process_mac.InstallError):
                    process_mac.workspace_ready(root)


if __name__ == "__main__":
    unittest.main()
