"""Dependency-free regression tests for reuse inspection and no-install publication."""
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import uuid
import zipfile

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"profiles/process-example"))
import existing
import manage


def write(path,value):
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(value))


def fixture(root):
    root.mkdir(mode=0o700)
    site = root/"venv/lib/python3.12/site-packages"
    site.mkdir(parents=True)
    inventory, bundle = {}, {}
    for name in ("service_management", "process_runtime", "frank_executor"):
        path = site/name/"__init__.py"
        path.parent.mkdir()
        path.write_text("# sealed fixture\n")
        inventory[str(path.relative_to(site))] = existing.digest(path)
        wheel = root/("wheels/"+name+"-0.1.0-py3-none-any.whl")
        wheel.parent.mkdir(exist_ok=True)
        with zipfile.ZipFile(wheel,"w") as archive:
            archive.writestr(name+"/__init__.py",path.read_bytes())
        bundle[str(wheel.relative_to(root))] = existing.digest(wheel)
    (root/"control.py").write_text("# never executed\n")
    python = root/"venv/bin/python"
    python.parent.mkdir();python.write_bytes(b"fixture python")
    (root/"venv/pyvenv.cfg").write_text("home = "+str(python.parent)+"\ninclude-system-site-packages = false\nexecutable = "+str(python)+"\n")
    write(root/"installed-files.json",inventory)
    write(root/"bundle.json",{"schema":"hub.process-macos-bundle.v1","files":bundle})
    write(root/"installed.json",{"schema":"hub.process-macos-installed.v1","root":str(root),
        "python_sha256":existing.digest(python),"bundle_sha256":existing.digest(root/"bundle.json"),
        "control_sha256":existing.digest(root/"control.py"),"installed_files_sha256":existing.digest(root/"installed-files.json")})
    return existing.inspect(root)


class Reuse(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.base = Path(self.temp.name).resolve()
        self.software = fixture(self.base/"installed")
    def tearDown(self):
        self.temp.cleanup()
    def test_changed_source_and_untracked_code_rejected(self):
        site = self.base/"installed/venv/lib/python3.12/site-packages"
        extra=site/"injected.py";extra.write_text("bad")
        with self.assertRaisesRegex(ValueError,"inventory changed"):
            existing.inspect(self.base/"installed")
        extra.unlink();(site/"service_management/__init__.py").write_text("changed")
        with self.assertRaisesRegex(ValueError,"inventory changed"):
            existing.inspect(self.base/"installed")
    def test_path_escape_and_relocation_rejected(self):
        root=self.base/"installed"
        path=root/"venv/lib/python3.12/site-packages/frank_executor/__init__.py"
        path.unlink();path.symlink_to(root/"control.py")
        with self.assertRaisesRegex(ValueError,"Symlink"):
            existing.inspect(root)
    def test_review_reuse_never_installs_and_rechecks_before_execution(self):
        root=self.base/"workspace"
        discovery={"candidates":[self.software],"errors":[]}
        with patch.object(existing,"discover",return_value=discovery), patch.object(manage,"workflow",return_value={}) as workflow, \
             patch.object(manage,"install",side_effect=AssertionError("duplicate install")):
            plan=manage.manage(root,"review")
            self.assertEqual(plan["bytes"],0)
            result=manage.manage(root,"apply",plan["id"])
            self.assertEqual(result["software"],self.software)
            self.assertEqual(manage.manage(root,"apply",plan["id"]),result)
            self.assertFalse(any(root.glob("software-*")))
            key=result["actions"][0]["id"]
            (self.base/"installed/control.py").write_text("changed")
            before=workflow.call_count
            with self.assertRaisesRegex(ValueError,"evidence changed"):
                manage.manage(root,"run",key)
            self.assertEqual(workflow.call_count,before)
    def test_unknown_presence_blocks_duplicate_fallback(self):
        with patch.object(existing,"discover",return_value={"candidates":[],"errors":[{"error":"inspection failed"}]}):
            with self.assertRaisesRegex(ValueError,"no duplicate"):
                manage.manage(self.base/"workspace","review")
    def test_system_packages_cannot_bypass_the_verified_inventory(self):
        config=self.base/"installed/venv/pyvenv.cfg"
        config.write_text(config.read_text().replace("= false","= true"))
        with self.assertRaisesRegex(ValueError,"configuration differs"):
            existing.inspect(self.base/"installed")

    def test_old_generation_remains_readable(self):
        root=self.base/"old";root.mkdir()
        write(root/"workspace.json",{"generation":"software-original","actions":[],"reviewId":str(uuid.uuid4())})
        self.assertTrue(manage.status(root)["installed"])
        self.assertIsNone(manage.status(root)["software"])


if __name__ == "__main__":unittest.main()
