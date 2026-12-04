"""Source-evidence boundary tests; Git responses are deliberate test doubles."""
import hashlib
import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

HELPER = Path(__file__).resolve().parents[2] / "profiles/cases/setup.py"
SPEC = importlib.util.spec_from_file_location("case_reader_native_setup", HELPER)
setup = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(setup)


class SourceEvidenceTests(unittest.TestCase):
    def fixture(self, *, dirty=False, changed=False):
        temporary = tempfile.TemporaryDirectory(prefix="reader-source-proof-", dir=Path(tempfile.gettempdir()).resolve())
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        package = root / "src/service_management"
        package.mkdir(parents=True)
        (package / "__init__.py").write_text("# exact source bytes\n")
        (root / "pyproject.toml").write_text("[project]\nname='service-management'\nversion='0.1.0'\n")
        wheel = root / "service_management-0.1.0-py3-none-any.whl"
        with zipfile.ZipFile(wheel, "w") as archive:
            archive.writestr("service_management/__init__.py", "# changed bytes\n" if changed else "# exact source bytes\n")
        wheels = [{"name": wheel.name, "path": str(wheel), "sha256": hashlib.sha256(wheel.read_bytes()).hexdigest()}]
        def git(args, **options):
            operation = args[3:]
            outputs = {
                ("rev-parse", "--show-toplevel"): str(root).encode() + b"\n",
                ("status", "--porcelain=v1", "--untracked-files=all"): b" M src/service_management/__init__.py\n" if dirty else b"",
                ("rev-parse", "HEAD"): b"a" * 40 + b"\n",
                ("rev-parse", "HEAD^{tree}"): b"b" * 40 + b"\n",
                ("ls-files", "-z", "--", "src/service_management", "pyproject.toml"): b"pyproject.toml\0src/service_management/__init__.py\0",
                ("remote", "get-url", "origin"): b"test://mock-git-origin\n",
            }
            return subprocess.CompletedProcess(args, 0, outputs[tuple(operation)], b"")
        return root, wheels, git

    def test_unknown_never_acquires_a_commit_label(self):
        self.assertEqual(setup.capture_source({"kind": "unknown"}, []), {"kind": "unknown"})
        with self.assertRaisesRegex(ValueError, "case_reader_source_evidence_invalid"):
            setup.capture_source({"repository": "test://claimed", "commit": "c" * 40}, [])

    def test_clean_git_capture_requires_exact_wheel_package_bytes(self):
        root, wheels, git = self.fixture()
        with patch.object(setup.subprocess, "run", side_effect=git):
            proof = setup.capture_source({"kind": "git_checkout", "root": str(root)}, wheels)
        self.assertEqual(proof["commit"], "a" * 40)
        self.assertEqual(proof["serviceWheelSha256"], wheels[0]["sha256"])
        self.assertEqual(proof["verification"], "tracked-package-byte-equality")
        self.assertEqual(proof["buildProvenance"], "unattested")
        self.assertRegex(proof["sourceSnapshotSha256"], r"^[a-f0-9]{64}$")

    def test_dirty_checkout_is_not_commit_provenance(self):
        root, wheels, git = self.fixture(dirty=True)
        with patch.object(setup.subprocess, "run", side_effect=git):
            with self.assertRaisesRegex(ValueError, "case_reader_source_checkout_dirty"):
                setup.capture_source({"kind": "git_checkout", "root": str(root)}, wheels)

    def test_clean_head_with_different_wheel_bytes_is_rejected(self):
        root, wheels, git = self.fixture(changed=True)
        with patch.object(setup.subprocess, "run", side_effect=git):
            with self.assertRaisesRegex(ValueError, "case_reader_source_wheel_mismatch"):
                setup.capture_source({"kind": "git_checkout", "root": str(root)}, wheels)

    def test_old_caller_supplied_source_labels_are_not_accepted_on_installation_readback(self):
        with self.assertRaisesRegex(ValueError, "case_reader_source_evidence_invalid"):
            setup.validate_captured_source({"repository": "test://claimed", "commit": "c" * 40})


if __name__ == "__main__":
    unittest.main()
