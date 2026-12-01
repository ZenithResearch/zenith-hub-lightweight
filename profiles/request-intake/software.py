"""Service-only installation owner. No services, Runtime or Frank are started."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import uuid
import venv
import zipfile

HERE = Path(__file__).resolve().parent
MAC = HERE.parent / "process-macos"
sys.path.insert(0, str(MAC))
import installer_bundle as installer
sys.path.insert(0, str(HERE.parent / "process-example"))
import existing

def read(path):
    return json.loads(path.read_text())

def save(path, value):
    temp = path.with_name(path.name + ".pending-" + uuid.uuid4().hex)
    with temp.open("x") as stream:
        json.dump(value, stream)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(temp, path)

def inventory(root):
    sites = list((root / "venv/lib").glob("python*/site-packages"))
    if len(sites) != 1:
        raise ValueError("Ambiguous Service package directory")
    result = {}
    for file in sites[0].rglob("*"):
        if file.is_symlink():
            raise ValueError("Unsafe Service package link")
        if file.is_file() and file.suffix != ".pyc":
            if file.suffix == ".pth" or file.name in {"sitecustomize.py", "usercustomize.py"}:
                raise ValueError("Executable package configuration is not allowed")
            result[str(file.relative_to(sites[0]))] = installer.digest(file)
    return result

def inspect_owned(root):
    installer.private_directory(root)
    receipt = read(root / "installed.json")
    python = root / "venv/bin/python"
    if (receipt["root"] != str(root) or receipt["pythonSha256"] != installer.digest(python.resolve())
            or receipt["inventory"] != inventory(root)
            or receipt["bundleSha256"] != installer.descriptor(MAC / "installer.v1.json")["bundleSha256"]
            or "include-system-site-packages = false" not in (root / "venv/pyvenv.cfg").read_text()):
        raise ValueError("Service installation changed; inspect it before reuse")
    bundle = Path(receipt["bundle"])
    installer.validate_bundle(bundle, installer.descriptor(MAC / "installer.v1.json"), MAC / "process_mac.py")
    sites = list((root / "venv/lib").glob("python*/site-packages"))
    contract = read(HERE.parent / "setup/component-contracts.json")["components"]["service-management"]
    for name in contract["artifacts"][0]["files"]:
        with zipfile.ZipFile(bundle / "wheels" / name) as wheel:
            for member in wheel.namelist():
                if member.endswith("/") or ".data/" in member or member.endswith(".dist-info/RECORD"):
                    continue
                if (sites[0] / member).read_bytes() != wheel.read(member):
                    raise ValueError("Installed Service closure differs from pinned wheel payload")
    return receipt

def review(root):
    discovered = existing.discover()
    if discovered["errors"]:
        raise ValueError("Existing software inspection is unknown; no duplicate installed: " + discovered["errors"][0]["error"])
    if len(discovered["candidates"]) > 1:
        raise ValueError("Multiple verified Process installs; select ZENITH_PROCESS_EXISTING_ROOTS before proceeding")
    if discovered["candidates"]:
        software = discovered["candidates"][0]
        return {"reuse":True, "software":software, "destination":str(root), "downloadBytes":0,
                "requiredFreeBytes":0, "source":"Verified existing Service Management installation"}
    owned = root / "software"
    if owned.exists():
        receipt = inspect_owned(owned)
        return {"reuse":True, "software":receipt, "destination":str(root), "downloadBytes":0,
                "requiredFreeBytes":0, "source":"Hub-owned Service-only installation"}
    if sys.version_info[:2] != (3,12):
        raise ValueError("Select Python 3.12 with ZENITH_SETUP_PYTHON")
    import platform
    if sys.platform != "darwin" or platform.machine() != "arm64":
        raise ValueError("Managed Service installation currently supports macOS Apple silicon; no unsupported build installed")
    descriptor = installer.descriptor(MAC / "installer.v1.json")
    return {"reuse":False, "destination":str(root), "downloadBytes":descriptor["archiveBytes"],
            "requiredFreeBytes":256*1024**2, "source":descriptor["url"],
            "archiveSha256":descriptor["archiveSha256"], "bundleSha256":descriptor["bundleSha256"],
            "components":["service-management"], "runtime":"Python 3.12"}

def install(root, plan):
    current = review(root)
    if current != plan:
        raise ValueError("Software review changed; prepare a new review")
    if plan["reuse"]:
        return plan["software"]
    if shutil.disk_usage(root).free < plan["requiredFreeBytes"]:
        raise ValueError("At least 256 MiB free space is required for Service-only installation")
    offline = os.environ.get("ZENITH_PROCESS_BUNDLE")
    descriptor = installer.descriptor(MAC / "installer.v1.json")
    bundle = Path(offline).resolve() if offline else installer.ensure(MAC / "installer.v1.json", root / "installer-cache")
    installer.validate_bundle(bundle, descriptor, MAC / "process_mac.py")
    target = root / "software"
    # An interrupted install is retained for diagnosis, never silently overwritten.
    target.mkdir(mode=0o700)
    venv.EnvBuilder(with_pip=True).create(target / "venv")
    contract = read(HERE.parent / "setup/component-contracts.json")["components"]["service-management"]
    names = contract["artifacts"][0]["files"]
    manifest = read(bundle / "bundle.json")["files"]
    wheels = []
    for name in names:
        relative = "wheels/" + name
        if installer.digest(bundle / relative) != manifest[relative]:
            raise ValueError("Service wheel checksum changed")
        wheels.append(str(bundle / relative))
    python = target / "venv/bin/python"
    subprocess.run([str(python), "-I", "-B", "-m", "pip", "install", "--no-index", "--no-deps", *wheels],
                   check=True, capture_output=True, timeout=180)
    receipt = {"schema":"zenith.hub-service-software.v1", "root":str(target), "python":str(python),
               "pythonSha256":installer.digest(python.resolve()), "bundleSha256":descriptor["bundleSha256"], "bundle":str(bundle),
               "inventory":inventory(target)}
    save(target / "installed.json", receipt)
    return receipt

def main():
    os.umask(0o077)
    root = Path(sys.argv[1]).absolute()
    operation = sys.argv[2]
    installer.private_directory(root)
    if operation == "review":
        value = review(root)
    elif operation == "install":
        value = install(root, json.load(sys.stdin))
    elif operation == "inspect":
        selected = json.load(sys.stdin)
        value = inspect_owned(Path(selected["root"])) if selected.get("schema") == "zenith.hub-service-software.v1" else existing.inspect(selected["root"])
        if value != selected:
            raise ValueError("Selected Service software changed")
    else:
        raise ValueError("Unknown software operation")
    print(json.dumps(value))

if __name__ == "__main__":
    main()
