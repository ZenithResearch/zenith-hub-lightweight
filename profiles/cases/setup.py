"""Sealed installed-wheel inspection and explicit local owner operations.

This is an offline owner tool, not an ingress or service launcher. Service code
is imported only by a verified installed interpreter with -I; source checkouts
are never added to sys.path. No operation contacts Service/Runtime/Matrix.
"""
import argparse
from dataclasses import asdict
import fcntl
import hashlib
import inspect
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import stat
import subprocess
import sys
import venv
import zipfile

HERE = Path(__file__).resolve().parent
PROFILES = HERE.parent
MAX = 16 * 1024**2


def fail(code):
    error = ValueError(code)
    error.code = code
    raise error


def need(value, code="case_reader_native_invalid"):
    if not value:
        fail(code)


def closed(value, fields):
    return isinstance(value, dict) and set(value) == set(fields.split())


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def sha(value):
    return hashlib.sha256(value).hexdigest()


def load(raw):
    def pairs(items):
        result = {}
        for key, value in items:
            need(key not in result)
            result[key] = value
        return result
    return json.loads(raw, object_pairs_hook=pairs,
                      parse_constant=lambda _: fail("case_reader_native_invalid"))


def real(path, *, exists=True):
    need(isinstance(path, str) and Path(path).is_absolute() and "\0" not in path)
    result = Path(path)
    need(result.resolve(strict=exists) == result, "case_reader_unsafe_path")
    return result


def directory(path, private=False):
    path = real(str(path))
    for parent in (path, *path.parents):
        info = parent.lstat()
        need(stat.S_ISDIR(info.st_mode) and not stat.S_ISLNK(info.st_mode), "case_reader_unsafe_path")
    info = path.stat()
    need(info.st_uid in ({os.getuid()} if private else {0, os.getuid()})
         and not info.st_mode & (0o077 if private else 0o022), "case_reader_unsafe_path")
    return path


def read(path, limit=MAX, private=False):
    path = real(str(path))
    directory(path.parent, private=private)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before, named = os.fstat(fd), path.lstat()
        need(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and before.st_size <= limit
             and (before.st_dev, before.st_ino) == (named.st_dev, named.st_ino)
             and (not private or before.st_uid == os.getuid() and not before.st_mode & 0o077), "case_reader_unsafe_file")
        result = bytearray()
        while True:
            chunk = os.read(fd, min(1024**2, limit + 1 - len(result)))
            if not chunk:
                break
            result.extend(chunk)
            need(len(result) <= limit, "case_reader_file_too_large")
        after, named = os.fstat(fd), path.lstat()
        facts = lambda v: (v.st_dev, v.st_ino, v.st_size, v.st_mtime_ns, v.st_ctime_ns)
        need(facts(before) == facts(after) == facts(named), "case_reader_files_changed")
        return bytes(result)
    finally:
        os.close(fd)


def save_new(path, value):
    path = Path(path)
    directory(path.parent, private=True)
    raw = canonical(value).encode() + b"\n"
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    with os.fdopen(fd, "wb") as stream:
        stream.write(raw)
        stream.flush()
        os.fsync(stream.fileno())
    descriptor = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def sites(root):
    result = list((root / "venv/lib").glob("python*/site-packages"))
    need(len(result) == 1, "case_reader_software_unverified")
    return directory(result[0])


def inventory(site):
    result = {}
    for item in sorted(site.rglob("*")):
        need(not item.is_symlink(), "case_reader_software_unverified")
        if item.is_file() and item.suffix != ".pyc":
            need(item.suffix != ".pth" and item.name not in {"sitecustomize.py", "usercustomize.py"}, "case_reader_software_unverified")
            result[str(item.relative_to(site))] = sha(read(item, 64 * 1024**2))
    return result


def wheel_payload(wheel, site):
    with zipfile.ZipFile(wheel) as archive:
        for member in archive.namelist():
            need(not member.startswith("/") and ".." not in Path(member).parts, "case_reader_unsafe_wheel")
            if member.endswith("/") or ".data/" in member or member.endswith(".dist-info/RECORD"):
                continue
            need(read(site / member, 64 * 1024**2) == archive.read(member), "case_reader_wheel_payload_changed")


def capture_source(selection, wheels):
    """Capture source evidence, never promote a caller's commit label to proof.

    Unknown wheel origin is valid explicit evidence. A verified checkout must
    be clean at its actual HEAD and have exactly the Service package bytes in
    the reviewed wheel; this proves content association, not a reproducible or
    independently attested build process.
    """
    need(isinstance(selection, dict), "case_reader_source_evidence_invalid")
    if closed(selection, "kind") and selection["kind"] == "unknown":
        return {"kind": "unknown"}
    need(closed(selection, "kind root") and selection["kind"] == "git_checkout", "case_reader_source_evidence_invalid")
    root = directory(real(selection["root"]))
    def git(*args):
        value = subprocess.run(["git", "-C", str(root), *args], capture_output=True, check=False)
        need(value.returncode == 0, "case_reader_source_checkout_unverified")
        return value.stdout
    need(git("rev-parse", "--show-toplevel").decode().strip() == str(root), "case_reader_source_checkout_unverified")
    need(not git("status", "--porcelain=v1", "--untracked-files=all"), "case_reader_source_checkout_dirty")
    commit, tree = git("rev-parse", "HEAD").decode().strip(), git("rev-parse", "HEAD^{tree}").decode().strip()
    paths = git("ls-files", "-z", "--", "src/service_management", "pyproject.toml").decode().split("\0")
    tracked, manifest = {}, []
    for relative in filter(None, paths):
        raw = read(root / relative, 64 * 1024**2)
        manifest.append({"path": relative, "sha256": sha(raw)})
        if relative.startswith("src/service_management/") and Path(relative).suffix in {".py", ".pyi", ".json", ".jsonld"}:
            tracked[relative.removeprefix("src/")] = raw
    need(tracked and any(p["path"] == "pyproject.toml" for p in manifest), "case_reader_source_checkout_unverified")
    service = [w for w in wheels if w["name"].startswith("service_management-")]
    need(len(service) == 1, "case_reader_service_wheel_required")
    with zipfile.ZipFile(service[0]["path"]) as archive:
        package = {name: archive.read(name) for name in archive.namelist() if name.startswith("service_management/") and not name.endswith("/")}
    need(package == tracked, "case_reader_source_wheel_mismatch")
    need(commit == git("rev-parse", "HEAD").decode().strip() and tree == git("rev-parse", "HEAD^{tree}").decode().strip()
         and not git("status", "--porcelain=v1", "--untracked-files=all"), "case_reader_source_checkout_changed")
    origin = subprocess.run(["git", "-C", str(root), "remote", "get-url", "origin"], capture_output=True, check=False)
    return {"kind": "git_checkout", "root": str(root), "repository": origin.stdout.decode().strip() if origin.returncode == 0 else None,
            "commit": commit, "tree": tree, "sourceSnapshotSha256": sha(canonical(sorted(manifest, key=lambda item: item["path"])).encode()),
            "serviceWheelSha256": service[0]["sha256"], "verification": "tracked-package-byte-equality", "buildProvenance": "unattested"}


def validate_captured_source(source):
    unknown = closed(source, "kind") and source["kind"] == "unknown"
    captured = (closed(source, "kind root repository commit tree sourceSnapshotSha256 serviceWheelSha256 verification buildProvenance")
                and source["kind"] == "git_checkout" and isinstance(source["root"], str) and Path(source["root"]).is_absolute()
                and (source["repository"] is None or isinstance(source["repository"], str))
                and all(isinstance(source[k], str) and re.fullmatch(r"(?:[a-f0-9]{40}|[a-f0-9]{64})", source[k]) for k in ("commit", "tree"))
                and all(isinstance(source[k], str) and re.fullmatch(r"[a-f0-9]{64}", source[k]) for k in ("sourceSnapshotSha256", "serviceWheelSha256"))
                and source["verification"] == "tracked-package-byte-equality" and source["buildProvenance"] == "unattested")
    need(unknown or captured, "case_reader_source_evidence_invalid")


def package_plan(value):
    need(closed(value, "destination python wheels source") and isinstance(value["wheels"], list) and value["wheels"])
    destination = real(value["destination"], exists=False)
    directory(destination.parent, private=True)
    need(not destination.exists(), "case_reader_installation_exists")
    python = Path(value["python"])
    need(python.is_absolute() and python.is_file())
    python = python.resolve()
    wheels, names = [], set()
    for item in value["wheels"]:
        need(closed(item, "path sha256"))
        wheel = real(item["path"])
        need(wheel.name.endswith(".whl") and wheel.name not in names)
        names.add(wheel.name)
        raw = read(wheel, 64 * 1024**2)
        need(sha(raw) == item["sha256"], "case_reader_wheel_changed")
        wheels.append({"path": str(wheel), "name": wheel.name, "sha256": sha(raw), "byteLength": len(raw)})
    need(len([w for w in wheels if w["name"].startswith("service_management-")]) == 1, "case_reader_service_wheel_required")
    source = capture_source(value["source"], wheels)
    body = {"schema": "zenith.hub-case-reader-package-plan.v1", "destination": str(destination),
            "python": str(python), "pythonSha256": sha(read(python, 64 * 1024**2)),
            "wheels": sorted(wheels, key=lambda w: w["name"]), "source": source}
    return {**body, "reviewId": sha(canonical(body).encode())}


def selection_for(root):
    receipt = read(root / "installed.json", private=True)
    package = read(root / "package.json", private=True)
    return {"kind": "case_reader", "root": str(root), "receiptSha256": sha(receipt), "packageSha256": sha(package)}


def package_apply(value):
    need(closed(value, "plan reviewId"))
    plan = value["plan"]
    need(closed(plan, "schema destination python pythonSha256 wheels source reviewId")
         and plan["schema"] == "zenith.hub-case-reader-package-plan.v1"
         and plan["reviewId"] == value["reviewId"], "case_reader_package_review_required")
    body = {k: v for k, v in plan.items() if k != "reviewId"}
    need(sha(canonical(body).encode()) == plan["reviewId"], "case_reader_package_review_changed")
    validate_captured_source(plan["source"])
    root = real(plan["destination"], exists=False)
    directory(root.parent, private=True)
    if root.exists():
        receipt = load(read(root / "installed.json", private=True))
        need(receipt.get("reviewId") == plan["reviewId"], "case_reader_installation_exists")
        selected = selection_for(root)
        software_inspect({"selection": selected, "bridge": str(HERE / "bridge.py")})
        return selected
    need(sha(read(Path(plan["python"]), 64 * 1024**2)) == plan["pythonSha256"], "case_reader_python_changed")
    payloads = []
    for item in plan["wheels"]:
        raw = read(Path(item["path"]), 64 * 1024**2)
        need(sha(raw) == item["sha256"] and len(raw) == item["byteLength"] and Path(item["path"]).name == item["name"], "case_reader_wheel_changed")
        payloads.append((item, raw))
    source_selection = {"kind": "unknown"} if plan["source"].get("kind") == "unknown" else {"kind": "git_checkout", "root": plan["source"].get("root")}
    need(capture_source(source_selection, plan["wheels"]) == plan["source"], "case_reader_source_evidence_changed")
    root.mkdir(mode=0o700)
    (root / "wheels").mkdir(mode=0o700)
    for item, raw in payloads:
        with (root / "wheels" / item["name"]).open("xb") as stream:
            stream.write(raw)
        os.chmod(root / "wheels" / item["name"], 0o600)
    save_new(root / "package.json", plan)
    subprocess.run([plan["python"], "-I", "-B", "-m", "venv", str(root / "venv")], check=True, capture_output=True, timeout=90)
    python = root / "venv/bin/python"
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(root), "PIP_CONFIG_FILE": "/dev/null", "PIP_NO_CACHE_DIR": "1"}
    subprocess.run([str(python), "-I", "-B", "-m", "pip", "install", "--no-index", "--no-deps", "--no-compile", *[str(root / "wheels" / item["name"]) for item, _ in payloads]], env=env, check=True, capture_output=True, timeout=180)
    subprocess.run([str(python), "-I", "-B", "-m", "pip", "check"], env=env, check=True, capture_output=True, timeout=30)
    site = sites(root)
    for item, _ in payloads:
        wheel_payload(root / "wheels" / item["name"], site)
    receipt = {"schema": "zenith.hub-case-reader-installed.v1", "reviewId": plan["reviewId"],
               "root": str(root), "python": str(python), "pythonSha256": plan["pythonSha256"],
               "packageSha256": sha(read(root / "package.json", private=True)), "pyvenvSha256": sha(read(root / "venv/pyvenv.cfg")), "inventory": inventory(site)}
    save_new(root / "installed.json", receipt)
    selected = selection_for(root)
    software_inspect({"selection": selected, "bridge": str(HERE / "bridge.py")})
    return selected


def software_inspect(value):
    need(closed(value, "selection bridge"))
    selected, evidence, extra = value["selection"], None, []
    root = directory(real(selected.get("root", "")))
    if selected.get("kind") == "case_reader":
        need(closed(selected, "kind root receiptSha256 packageSha256"))
        raw = read(root / "installed.json", private=True)
        package_raw = read(root / "package.json", private=True)
        need(sha(raw) == selected["receiptSha256"] and sha(package_raw) == selected["packageSha256"], "case_reader_installation_changed")
        receipt, package = load(raw), load(package_raw)
        validate_captured_source(package["source"])
        need(closed(receipt, "schema reviewId root python pythonSha256 packageSha256 pyvenvSha256 inventory")
             and receipt["schema"] == "zenith.hub-case-reader-installed.v1"
             and receipt["root"] == str(root) and receipt["packageSha256"] == sha(package_raw)
             and package["reviewId"] == receipt["reviewId"]
             and sha(read(root / "venv/pyvenv.cfg")) == receipt["pyvenvSha256"], "case_reader_installation_changed")
        need(inventory(sites(root)) == receipt["inventory"], "case_reader_installation_changed")
        for wheel in package["wheels"]:
            file = root / "wheels" / wheel["name"]
            need(sha(read(file, 64 * 1024**2)) == wheel["sha256"], "case_reader_wheel_changed")
            wheel_payload(file, sites(root))
            extra.append(file)
        evidence = {"kind": "pinned-wheel-installation", "receiptSha256": sha(raw), "packageSha256": sha(package_raw),
                    "source": package["source"], "reviewId": receipt["reviewId"], "wheels": [{k: w[k] for k in ("name", "sha256", "byteLength")} for w in package["wheels"]]}
        python = Path(receipt["python"])
        need(python == root / "venv/bin/python" and sha(read(python.resolve(), 64 * 1024**2)) == receipt["pythonSha256"], "case_reader_python_changed")
        extra.extend([root / "installed.json", root / "package.json"])
    elif selected.get("kind") in {"process", "hub_service"}:
        need(closed(selected, "kind root evidence"))
        # Reuse the existing authenticated immutable installation owners. Their
        # pinned manifests/wheels remain authoritative, including version limits.
        sys.path.insert(0, str(PROFILES / "process-example"))
        sys.path.insert(0, str(PROFILES / "request-intake"))
        import existing
        import software
        receipt = existing.inspect(str(root)) if selected["kind"] == "process" else software.inspect_owned(root)
        need(receipt == selected["evidence"], "case_reader_installation_changed")
        python = Path(receipt["python"])
        evidence = {"kind": selected["kind"], "evidence": receipt}
        extra.extend([root / "installed.json", PROFILES / "process-example/existing.py", PROFILES / "request-intake/software.py", PROFILES / "process-macos/installer_bundle.py", PROFILES / "process-macos/installer.v1.json", PROFILES / "process-macos/process_mac.py", PROFILES / "setup/component-contracts.json"])
        if selected["kind"] == "process":
            extra.extend(root / name for name in ["bundle.json", "installed-files.json", "control.py"])
            bundle = load(read(root / "bundle.json"))
            extra.extend(root / name for name in bundle["files"])
        else:
            bundle = Path(receipt["bundle"])
            extra.append(bundle / "bundle.json")
            extra.extend(bundle / name for name in load(read(bundle / "bundle.json"))["files"])
    else:
        fail("case_reader_installation_kind_unsupported")
    site = sites(root)
    required = ["store_identity.py", "queries_v2.py", "semantic_repository.py", "semantic_profile.py", "guarded_admin.py"]
    need(all((site / "service_management" / name).is_file() for name in required), "case_reader_installed_owner_upgrade_required")
    cfg = read(root / "venv/pyvenv.cfg").decode()
    lines = [line.split(" = ", 1) for line in cfg.splitlines() if line]
    need(all(len(line) == 2 for line in lines) and len({line[0] for line in lines}) == len(lines), "case_reader_software_unverified")
    config = dict(lines)
    need(not set(config) - {"home", "include-system-site-packages", "version", "executable", "command", "prompt"}
         and config.get("include-system-site-packages") == "false"
         and Path(config.get("executable", "")).is_absolute()
         and Path(config["executable"]).resolve() == python.resolve()
         and Path(config.get("home", "")).is_absolute()
         and (Path(config["home"]) / Path(config["executable"]).name).resolve() == python.resolve(), "case_reader_software_unverified")
    files = {str(site / relative): expected for relative, expected in inventory(site).items()}
    bridge = real(value["bridge"])
    need(bridge == HERE / "bridge.py", "case_reader_unsafe_bridge")
    for file in [python.resolve(), root / "venv/pyvenv.cfg", bridge, Path(__file__).resolve(), *extra]:
        file = real(str(file))
        files[str(file)] = sha(read(file, 64 * 1024**2))
    links = [] if python.resolve() == python else [{"path": str(python), "real": str(python.resolve())}]
    return {"software": {"python": str(python)}, "provenance": evidence,
            "files": [{"path": file, "sha256": files[file]} for file in sorted(files)],
            "packageRoots": [str(site)], "links": links}


def initialize_paths(database):
    return [str(database) + suffix for suffix in ("", "-wal", "-shm", ".activation.json", ".identity-journal.json", ".identity-lock",
            ".initialize-plan.json", ".initialize-plan.json.backup.sqlite", ".hub-initialize-intent.json", ".hub-initialize-receipt.json", ".hub-initialize-failure.json", ".hub-initialize.lock")]


def parent_witness(database):
    parent = directory(database.parent, private=True)
    info = parent.stat()
    return {"path": str(parent), "directory": True, "identity": ":".join(str(getattr(info, key)) for key in ("st_dev", "st_ino", "st_uid", "st_gid", "st_mode"))}


def initialize_review(review):
    fields = "schema root workspaceId generation source database parentWitness absentPaths backupManifest backupAssociation retained mappings softwareSelection software preparedAt actions reviewId"
    need(closed(review, fields) and review["schema"] == "zenith.hub-case-store-initialize-review.v1", "case_reader_initialize_review_invalid")
    need(sha(canonical({k: v for k, v in review.items() if k != "reviewId"}).encode()) == review["reviewId"], "case_reader_review_changed")
    database = real(review["database"], exists=False)
    need(database.is_relative_to(real(review["root"])) and review["absentPaths"] == initialize_paths(database)
         and review["parentWitness"] == parent_witness(database), "case_reader_initialize_parent_changed")
    need(review["retained"]["requests"] == [] and review["retained"]["cases"] == [] and review["retained"]["pendingOperations"] == []
         and review["mappings"]["iriAssignments"] == [] and review["actions"] == ["owner.store.initialize", "owner.namespace.register"], "case_reader_initialize_nonempty_source")
    return database


def initialization_receipt(database, review, *, recover=False):
    from service_management.store_identity import StoreIdentity
    intent = load(read(Path(str(database) + ".hub-initialize-intent.json"), private=True))
    need(closed(intent, "schema review") and intent["schema"] == "zenith.hub-case-store-initialize-intent.v1" and intent["review"] == review, "case_reader_initialize_intent_changed")
    need(parent_witness(database) == review["parentWitness"], "case_reader_initialize_parent_changed")
    receipt = load(read(Path(str(database) + ".hub-initialize-receipt.json"), private=True))
    need(closed(receipt, "schema reviewId root workspaceId source database databaseDevice databaseInode metadata ownerPlanFile ownerPlanSha256 ownerBackupSha256 backupManifest softwareSelection state")
         and receipt["schema"] == "zenith.hub-case-store-initialize-receipt.v1" and receipt["reviewId"] == review["reviewId"]
         and receipt["root"] == review["root"] and receipt["workspaceId"] == review["workspaceId"] and receipt["source"] == review["source"]
         and receipt["database"] == str(database) and receipt["backupManifest"] == review["backupManifest"] and receipt["softwareSelection"] == review["softwareSelection"]
         and receipt["state"] == "initialized", "case_reader_initialize_receipt_changed")
    info = database.lstat()
    need(str(info.st_dev) == receipt["databaseDevice"] and str(info.st_ino) == receipt["databaseInode"], "case_reader_initialize_file_changed")
    plan_file = Path(str(database) + ".initialize-plan.json")
    plan_raw = read(plan_file, private=True)
    plan = load(plan_raw)
    need(receipt["ownerPlanFile"] == str(plan_file) and sha(plan_raw) == receipt["ownerPlanSha256"]
         and plan["metadata"] == receipt["metadata"] and plan["aliases"] == [] and plan["iri_assignments"] == []
         and plan["backup_sha256"] == receipt["ownerBackupSha256"] and sha(read(Path(plan["backup"]), 64 * 1024**2, private=True)) == receipt["ownerBackupSha256"], "case_reader_initialize_plan_changed")
    owner = StoreIdentity(database)
    journal = load(read(owner.journal_file, private=True))
    need(journal["plan_file"] == str(plan_file) and journal["plan_id"] == plan["plan_id"], "case_reader_initialize_plan_changed")
    if recover:
        owner.recover()
    need(asdict(owner.read()) == receipt["metadata"], "case_reader_store_identity_changed")
    return receipt


def fresh_initialize(operation, value):
    """Admission/receipt wrapper only; all storage lifecycle stays in the owner."""
    from service_management.sqlite_store import SQLiteUnitOfWork
    from service_management.queries_v2 import register_namespace
    if operation == "initialize-inspect":
        need(closed(value, "database"))
        database = real(value["database"])
        intent = load(read(Path(str(database) + ".hub-initialize-intent.json"), private=True))
        need(closed(intent, "schema review") and intent["schema"] == "zenith.hub-case-store-initialize-intent.v1", "case_reader_initialize_intent_changed")
        initialize_review(intent["review"])
        return initialization_receipt(database, intent["review"])
    need(closed(value, "review reviewId") and value["reviewId"] == value["review"].get("reviewId"), "case_reader_initialize_review_required")
    review = value["review"]
    database = initialize_review(review)
    intent_file, receipt_file, failure_file = [Path(str(database) + suffix) for suffix in (".hub-initialize-intent.json", ".hub-initialize-receipt.json", ".hub-initialize-failure.json")]
    lock_file = Path(str(database) + ".hub-initialize.lock")
    lock_existed = lock_file.exists() or lock_file.is_symlink()
    descriptor = os.open(lock_file, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    try:
        info = os.fstat(descriptor)
        need(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and not info.st_mode & 0o077 and info.st_nlink == 1, "case_reader_unsafe_file")
        fcntl.flock(descriptor, fcntl.LOCK_EX)
        need(parent_witness(database) == review["parentWitness"], "case_reader_initialize_parent_changed")
        if intent_file.exists():
            intent = load(read(intent_file, private=True))
            need(intent == {"schema": "zenith.hub-case-store-initialize-intent.v1", "review": review}, "case_reader_initialize_intent_changed")
            if receipt_file.exists():
                return initialization_receipt(database, review, recover=operation == "initialize-recover")
            need(not failure_file.exists(), "case_reader_initialize_target_exists")
            # No receipt can establish ownership of an already existing file.
            # A partial owner operation stays uncertain instead of being adopted.
            need(not any(Path(file).exists() or Path(file).is_symlink() for file in initialize_paths(database) if file not in {str(intent_file), str(lock_file)}), "case_reader_initialize_uncertain")
        else:
            need(operation == "initialize-apply", "case_reader_initialize_intent_missing")
            need(not lock_existed, "case_reader_initialize_target_exists")
            need(not any(Path(file).exists() or Path(file).is_symlink() for file in initialize_paths(database) if file != str(lock_file)), "case_reader_initialize_target_exists")
            save_new(intent_file, {"schema": "zenith.hub-case-store-initialize-intent.v1", "review": review})
        try:
            storage = SQLiteUnitOfWork.initialize(database)
        except FileExistsError:
            save_new(failure_file, {"schema": "zenith.hub-case-store-initialize-failure.v1", "reviewId": review["reviewId"], "state": "competing-target"})
            fail("case_reader_initialize_target_exists")
        except Exception:
            fail("case_reader_initialize_uncertain")
        metadata = storage.identity.read()
        # Persist the saved namespace projection policy before publishing the
        # successful initialization receipt. No business row is created here.
        for namespace in review["mappings"]["namespaces"]:
            register_namespace(storage, namespace["namespaceId"], namespace["requestPrefix"], request_iri_base=namespace["requestIriBase"], case_iri_base=namespace["caseIriBase"])
        plan_file = Path(str(database) + ".initialize-plan.json")
        plan_raw = read(plan_file, private=True)
        plan = load(plan_raw)
        need(plan["aliases"] == [] and plan["iri_assignments"] == [] and all(count == 0 for count in plan["inventory"]["counts"].values()), "case_reader_initialize_nonempty_source")
        created = database.lstat()
        receipt = {"schema": "zenith.hub-case-store-initialize-receipt.v1", "reviewId": review["reviewId"], "root": review["root"], "workspaceId": review["workspaceId"],
                   "source": review["source"], "database": str(database), "databaseDevice": str(created.st_dev), "databaseInode": str(created.st_ino), "metadata": asdict(metadata),
                   "ownerPlanFile": str(plan_file), "ownerPlanSha256": sha(plan_raw), "ownerBackupSha256": plan["backup_sha256"], "backupManifest": review["backupManifest"],
                   "softwareSelection": review["softwareSelection"], "state": "initialized"}
        save_new(receipt_file, receipt)
        return initialization_receipt(database, review)
    finally:
        os.close(descriptor)


def owner_operation(operation, value):
    # -I excludes the checkout. Verify the imported implementation lives in the
    # running venv, then use only supported owner APIs below.
    import service_management
    need(Path(service_management.__file__).resolve().is_relative_to(Path(sys.prefix).resolve()), "case_reader_not_installed_owner")
    from service_management.store_identity import StoreIdentity, StoreMetadata
    from service_management.sqlite_store import SQLiteUnitOfWork
    from service_management.queries_v2 import register_namespace
    from service_management.queries_v2 import READ_OPERATIONS
    supported = sorted(({"store.describe"} | set(READ_OPERATIONS)) & {
        "store.describe", "case.list", "case.inspect", "case.activity", "request.inspect",
        "case.handling.inspect", "case.object.read", "case.plan.inspect", "case.release.inspect", "case.replacement.inspect"})
    need("request_iri_base" in inspect.signature(register_namespace).parameters, "case_reader_installed_owner_upgrade_required")
    if operation in {"initialize-apply", "initialize-recover", "initialize-inspect"}:
        return fresh_initialize(operation, value)
    if operation == "identity-plan":
        need(closed(value, "database planFile aliases iriAssignments"))
        return StoreIdentity(real(value["database"])).plan(value["planFile"], aliases=value["aliases"], iri_assignments=value["iriAssignments"])
    if operation == "identity-apply":
        need(closed(value, "planFile sha256"))
        file = real(value["planFile"])
        raw = read(file, private=True)
        need(sha(raw) == value["sha256"], "case_reader_identity_plan_changed")
        plan = load(raw)
        return StoreIdentity(real(plan["database"])).apply(file)
    if operation == "transition-inspect":
        need(closed(value, "planFile planId sha256"))
        file = real(value["planFile"])
        raw = read(file, private=True)
        need(sha(raw) == value["sha256"], "case_source_owner_plan_changed")
        plan = load(raw)
        need(plan.get("schema") == "owner.identity-transition-plan.v1" and plan.get("plan_id") == value["planId"], "case_source_owner_plan_changed")
        identity = StoreIdentity(real(plan["database"]))
        need(callable(getattr(identity, "transition_inspect", None)), "case_source_owner_inspection_unsupported")
        # This supported owner method only observes an already activated
        # transition. No apply, recovery, migration or raw DB inspection here.
        return identity.transition_inspect(file, expected_plan_id=value["planId"], expected_plan_sha256=value["sha256"])
    if operation == "namespace-register":
        need(closed(value, "database metadata namespaceId requestPrefix requestIriBase caseIriBase"))
        metadata = StoreMetadata.parse(value["metadata"])
        storage = SQLiteUnitOfWork(real(value["database"]), identity_mode="required", expected_metadata=metadata)
        register_namespace(storage, value["namespaceId"], value["requestPrefix"], request_iri_base=value["requestIriBase"], case_iri_base=value["caseIriBase"])
        return {"registered": True}
    if operation == "identity-read":
        need(closed(value, "database semanticRoot"))
        database = real(value["database"])
        connection = sqlite3.connect(database.as_uri() + "?mode=ro", uri=True, isolation_level=None)
        try:
            connection.execute("BEGIN")
            version = connection.execute("PRAGMA user_version").fetchone()[0]
            if version == 3:
                need(StoreIdentity(database).guard(connection, required=False) is None, "case_reader_native_owner_incompatible")
                need(value["semanticRoot"] is None, "case_reader_semantic_store_required")
                return {"metadata": None, "schemaVersion": 3, "semanticRoot": None, "operations": supported}
            metadata = StoreIdentity(database).read()
            if version == 5:
                root = directory(real(value["semanticRoot"]), private=True)
                from service_management.semantic_repository import SemanticRepository
                repository = SemanticRepository(root, metadata)
                results = [load(row[0]) for row in connection.execute("SELECT result_json FROM owner_semantic_setup_results")]
                need(any(result.get("semantic_root") == str(root) for result in results), "case_reader_semantic_root_mismatch")
                for table, kind in [("service_requests", "Request"), ("cases", "Case")]:
                    for (raw,) in connection.execute("SELECT data_json FROM " + table):
                        repository.validate_projection(connection, kind, load(raw))
                if connection.execute("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='owner_case_artifacts'").fetchone():
                    supported = sorted(set(supported) | ({"case.plan.proposal.list"} & set(READ_OPERATIONS)))
                if connection.execute("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='owner_execution_maps'").fetchone():
                    try:
                        from process_runtime_client.owner import validate_owner_wire
                        validate_owner_wire({"schema":"owner.runtime-query.v1","request_id":"capability-check","operation":"version.graph","expected_store":{"store_id":metadata.store_id,"dataset_epoch":metadata.dataset_epoch},"payload":{"pin":{"process_id":"capability-check","process_version":"version-one","compilation_hash":"a"*64}}}, "query")
                        supported = sorted(set(supported) | ({"case.execution-map.list", "case.execution-map.inspect"} & set(READ_OPERATIONS)))
                    except (ImportError, ValueError):
                        pass  # An installed base reader cannot claim the optional extension.
                return {"metadata": asdict(metadata), "schemaVersion": 5, "semanticRoot": str(root), "operations": supported}
            need(version == 4 and value["semanticRoot"] is None, "case_reader_semantic_store_required")
            return {"metadata": asdict(metadata), "schemaVersion": 4, "semanticRoot": None, "operations": supported}
        finally:
            connection.close()
    fail("case_reader_owner_operation_unsupported")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("software-inspect", "package-plan", "package-apply", "identity-plan", "identity-apply", "namespace-register", "identity-read", "transition-inspect", "initialize-apply", "initialize-recover", "initialize-inspect"))
    args = parser.parse_args()
    os.umask(0o077)
    try:
        raw = sys.stdin.buffer.read(MAX + 1)
        need(len(raw) <= MAX)
        value = load(raw)
        result = {"software-inspect": software_inspect, "package-plan": package_plan, "package-apply": package_apply}.get(args.operation)
        print(canonical(result(value) if result else owner_operation(args.operation, value)))
    except Exception as error:
        print(canonical({"error": getattr(error, "code", "case_reader_native_unavailable")}))
        raise SystemExit(1)


if __name__ == "__main__":
    main()
