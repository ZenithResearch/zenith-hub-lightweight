import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import types

REPO = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("request_software", REPO / "profiles/request-intake/software.py")
software = importlib.util.module_from_spec(spec)
spec.loader.exec_module(software)

class SoftwareTests(unittest.TestCase):
    def test_reuses_existing_software_and_never_runs_installer(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(software.existing, "discover", return_value={"candidates":[{"root":"/fixture","python":"/fixture/python"}],"errors":[]}):
            plan = software.review(Path(directory))
            with patch.object(software.installer, "ensure", side_effect=AssertionError("No download")):
                self.assertEqual(software.install(Path(directory), plan)["root"], "/fixture")
            self.assertEqual(plan["downloadBytes"], 0)
            self.assertFalse((Path(directory) / "software").exists())

    def test_unknown_inspection_and_multiple_copies_block_install(self):
        for discovered in [{"candidates":[],"errors":[{"error":"inspection failed"}]},
                           {"candidates":[{"root":"/one"},{"root":"/two"}],"errors":[]}]:
            with patch.object(software.existing, "discover", return_value=discovered):
                with self.assertRaises(ValueError):
                    software.review(Path("/fixture"))

    def test_disk_rejection_happens_before_download_or_install(self):
        plan = {"reuse":False,"requiredFreeBytes":256*1024**2}
        with tempfile.TemporaryDirectory() as directory, patch.object(software, "review", return_value=plan), patch.object(software.shutil, "disk_usage", return_value=types.SimpleNamespace(free=1)), patch.object(software.installer, "ensure", side_effect=AssertionError("No download")):
            with self.assertRaisesRegex(ValueError, "free space"):
                software.install(Path(directory), plan)
            self.assertFalse((Path(directory) / "software").exists())

    def test_changed_review_is_not_applied(self):
        with patch.object(software, "review", return_value={"reuse":True}):
            with self.assertRaisesRegex(ValueError, "review changed"):
                software.install(Path("/fixture"), {"reuse":False})

if __name__ == "__main__":
    unittest.main()
