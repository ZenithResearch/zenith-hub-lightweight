"""Local Hub adapter for one separately provisioned Procedure owner."""

import base64
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
from urllib.parse import urlsplit

from process_runtime.authority import MAX_AUTHORITY_BYTES, MAX_NATIVE_CONTEXT_BYTES, MAX_NATIVE_PACKET_BYTES
from process_runtime.domain import DomainError
from process_runtime.procedures import _validate_semantics
from process_runtime_client.client import RuntimeClientError
from process_runtime_client.procedure import ProcedureClient
from process_runtime_client.procedure_contract import resource_for, validate_wire


MAX_INPUT = 1024 * 1024 + 4096
CONFIG = "config/procedure-workspace.json"
WALLET_CONFIG = "config/procedure-wallet.json"
WALLET = "native/castalia-wallet-service"
COMMAND_DIR = "data/procedure-workspace-commands"
KEY = re.compile(r"[a-f0-9]{48}")
SHA256 = re.compile(r"[a-f0-9]{64}")


class BoundaryError(ValueError):
    pass


def require(condition, code="invalid_procedure_request"):
    if not condition:
        raise BoundaryError(code)


def closed(value, names):
    require(type(value) is dict and set(value) == set(names))
    return value


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def decode(raw):
    def pairs(entries):
        value = {}
        for key, member in entries:
            require(key not in value)
            value[key] = member
        return value

    def invalid_number(_):
        raise BoundaryError("invalid_procedure_request")

    return json.loads(raw.decode("utf-8"), object_pairs_hook=pairs, parse_constant=invalid_number)


def no_follow_file(path, flags):
    handle = os.open(path, flags | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    info = os.fstat(handle)
    if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_nlink != 1
            or stat.S_IMODE(info.st_mode) != 0o600):
        os.close(handle)
        raise BoundaryError("procedure_workspace_unavailable")
    return os.fdopen(handle, "rb" if flags == os.O_RDONLY else "r+b")


def check_directory(path):
    info = path.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid()
            and not stat.S_IMODE(info.st_mode) & 0o077, "procedure_workspace_unavailable")


def pinned_configuration(path, expected):
    check_directory(path.parent)
    with no_follow_file(path, os.O_RDONLY) as file:
        raw = file.read(65537)
    require(0 < len(raw) <= 65536 and digest(raw) == expected, "procedure_workspace_unavailable")
    return decode(raw)


def check_wallet_executable(path, expected):
    def witness(info):
        return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)

    check_directory(path.parent.parent)
    parent = path.parent.lstat()
    require(stat.S_ISDIR(parent.st_mode) and parent.st_uid == os.getuid()
            and not stat.S_IMODE(parent.st_mode) & 0o022, "procedure_workspace_unavailable")
    handle = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(handle, "rb") as file:
        before = os.fstat(file.fileno())
        require(stat.S_ISREG(before.st_mode) and before.st_uid in (0, os.getuid())
                and before.st_nlink == 1 and before.st_mode & 0o111 and not before.st_mode & 0o022
                and 0 < before.st_size <= 64 * 1024 * 1024, "procedure_workspace_unavailable")
        actual = hashlib.file_digest(file, "sha256").hexdigest()
        require(actual == expected and witness(os.fstat(file.fileno())) == witness(before)
                and witness(path.lstat()) == witness(before), "procedure_workspace_unavailable")


def signed_evidence(raw):
    require(0 < len(raw) <= MAX_AUTHORITY_BYTES, "procedure_workspace_unavailable")
    envelope = closed(decode(raw), ("schema", "packet_hex", "signed_context_hex"))
    require(envelope["schema"] == "runtime.secs-envelope.v1", "procedure_workspace_unavailable")
    for field, limit in (("packet_hex", MAX_NATIVE_PACKET_BYTES), ("signed_context_hex", MAX_NATIVE_CONTEXT_BYTES)):
        value = envelope[field]
        require(type(value) is str and 0 < len(value) <= 2 * limit and len(value) % 2 == 0
                and re.fullmatch(r"[0-9a-f]+", value), "procedure_workspace_unavailable")
    return raw


def sync_directory(path):
    handle = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(handle)
    finally:
        os.close(handle)


def read_retained(path):
    try:
        with no_follow_file(path, os.O_RDONLY) as record:
            raw = record.read(MAX_INPUT + 1)
            require(0 < len(raw) <= MAX_INPUT, "procedure_workspace_unavailable")
            return closed(decode(raw), ("runtime_endpoint", "command", "command_sha256", "phase"))
    except FileNotFoundError:
        return None


def retain(path, value):
    encoded = canonical(value)
    require(len(encoded) <= MAX_INPUT)
    # The owner lock serializes same-root Apply and recovery. Rename makes a
    # command visible only after all reviewed bytes have been written.
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".new-command-", delete=False) as marker:
        name = Path(marker.name)
        try:
            marker.write(encoded)
            marker.flush()
            os.fsync(marker.fileno())
            os.replace(name, path)
            sync_directory(path.parent)
        finally:
            name.unlink(missing_ok=True)


class ProcedureWorkspace:
    def __init__(self, root, selection, *, client_factory=ProcedureClient, signer=None):
        require(root.is_absolute() and root.resolve(strict=True) == root and SHA256.fullmatch(selection),
                "procedure_workspace_unavailable")
        check_directory(root)
        config = closed(pinned_configuration(root / CONFIG, selection), (
            "schema", "runtime_endpoint", "namespace", "expected_store", "wallet_sha256", "wallet_config_sha256"))
        require(config["schema"] == "hub.procedure-workspace-owner.v1"
                and all(type(config[field]) is str and SHA256.fullmatch(config[field])
                        for field in ("wallet_sha256", "wallet_config_sha256")), "procedure_workspace_unavailable")
        endpoint = urlsplit(config["runtime_endpoint"])
        require(endpoint.scheme == "http" and endpoint.hostname == "127.0.0.1" and endpoint.port is not None
                and config["runtime_endpoint"] == f"http://127.0.0.1:{endpoint.port}", "procedure_workspace_unavailable")
        self.root, self.config = root, config
        self.client = client_factory(config["runtime_endpoint"], timeout=8)
        self.signer = signer or self.wallet_evidence

    def wallet_config(self):
        value = pinned_configuration(self.root / WALLET_CONFIG, self.config["wallet_config_sha256"])
        require(value.get("schema") == "castalia.wallet-service-command.runtime-procedure.v1"
                and value.get("application") == "runtime", "procedure_workspace_unavailable")
        scope = value.get("runtime_procedure", {})
        require(scope.get("expected_store") == self.config["expected_store"] and type(scope.get("grants")) is list,
                "procedure_workspace_unavailable")
        return scope["grants"]

    def wallet_evidence(self, mode, body):
        check_wallet_executable(self.root / WALLET, self.config["wallet_sha256"])
        # The outer Hub process controller owns this child's process group.
        # Keep this fixed Wallet command in that group and pass bytes by stdin.
        result = subprocess.run([str(self.root / WALLET), mode, "--config", str(self.root / WALLET_CONFIG),
                                 "--config-sha256", self.config["wallet_config_sha256"]],
                                input=canonical(body), capture_output=True, cwd=self.root, env={}, timeout=8, check=False)
        require(result.returncode == 0, "procedure_command_unconfirmed" if mode != "query" else "forbidden")
        return signed_evidence(result.stdout)

    def envelope(self, kind, request_id, operation, payload):
        require(type(request_id) is str and KEY.fullmatch(request_id))
        document = {
            "schema": f"procedure.{kind}.v1",
            "operation": operation,
            "request_id": request_id,
            "namespace": self.config["namespace"],
            "expected_store": self.config["expected_store"],
            "payload": payload,
        }
        try:
            return validate_wire(document, kind)
        except RuntimeClientError:
            raise BoundaryError("invalid_procedure_request") from None

    def admit(self, command):
        requested = {"operation": f"runtime.{command['operation']}.v1", "resource": resource_for(command)}
        require(requested in self.wallet_config(), "forbidden")

    def preview(self, command):
        payload = dict(command["payload"])
        if "semantic_content" in payload:
            try:
                _validate_semantics(payload["semantic_content"])
            except DomainError:
                raise BoundaryError("invalid_procedure_request") from None
        attachments = []
        for kind in ("originals", "instructions"):
            if kind not in payload:
                continue
            rows = []
            for file in payload[kind]:
                encoded = file["content_base64"]
                raw = base64.b64decode(encoded, validate=True)
                require(base64.b64encode(raw).decode("ascii") == encoded)
                attachment = {**{k: v for k, v in file.items() if k != "content_base64"},
                              "byte_length": len(raw), "sha256": digest(raw)}
                rows.append(attachment)
                attachments.append({"kind": kind, **attachment})
            payload[kind] = rows
        return {"request_id": command["request_id"], "operation": command["operation"], "namespace": command["namespace"],
                "store": command["expected_store"], "command_sha256": digest(canonical(command)),
                "payload": payload, "attachments": attachments}

    def apply(self, request_id, *, command=None, command_sha256=None, retry=False):
        require(type(request_id) is str and KEY.fullmatch(request_id))
        directory = self.root / COMMAND_DIR
        check_directory(directory.parent)
        if command is not None:
            directory.mkdir(mode=0o700, exist_ok=True)
            sync_directory(directory.parent)
        try:
            check_directory(directory)
        except FileNotFoundError:
            raise BoundaryError("procedure_review_missing") from None
        with no_follow_file(directory / ".owner-lock", os.O_RDWR | os.O_CREAT) as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            path = directory / (request_id + ".json")
            retained = read_retained(path)
            first_apply = False
            if command is not None:
                self.admit(command)
                require(command_sha256 == self.preview(command)["command_sha256"], "procedure_review_changed")
                selected = {"runtime_endpoint": self.config["runtime_endpoint"], "command": command,
                            "command_sha256": command_sha256}
                if retained is None:
                    retained = {**selected, "phase": "prepared"}
                    retain(path, retained)
                    first_apply = True
                else:
                    require(selected == {field: retained[field] for field in selected}, "procedure_review_changed")
            require(retained is not None, "procedure_review_missing")
            saved = retained["command"]
            phase = retained["phase"]
            require(phase in ("prepared", "dispatch_started")
                    and retained["runtime_endpoint"] == self.config["runtime_endpoint"]
                    and retained["command_sha256"] == digest(canonical(saved))
                    and self.envelope("command", request_id, saved["operation"], saved["payload"]) == saved,
                    "procedure_review_changed")
            self.admit(saved)
            if first_apply:
                evidence = self.signer("issue", saved)
            else:
                try:
                    evidence = self.signer("resume", saved)
                except BoundaryError as error:
                    if phase != "prepared" or str(error) != "procedure_command_unconfirmed":
                        raise
                    require(command is not None or retry, "procedure_original_issue_unconfirmed")
                    # An explicit repeat of Apply may try the original exact issue when
                    # the private journal proves no Runtime call could have started.
                    evidence = self.signer("issue", saved)
            if phase == "prepared":
                retain(path, {**retained, "phase": "dispatch_started"})
            return self.client.execute(saved, evidence)

    def handle(self, incoming):
        mode = incoming.get("mode")
        if mode == "status":
            closed(incoming, ("mode",))
            self.wallet_config()
            check_wallet_executable(self.root / WALLET, self.config["wallet_sha256"])
            self.client.capabilities()
            return {"namespace": self.config["namespace"], "store": self.config["expected_store"]}
        if mode in ("recover", "retry"):
            closed(incoming, ("mode", "request_id"))
            return {"result": self.apply(incoming["request_id"], retry=mode == "retry")}
        require(mode in ("read", "review", "apply"))
        names = ("mode", "request_id", "operation", "payload")
        closed(incoming, (*names, "command_sha256") if mode == "apply" else names)
        value = self.envelope("query" if mode == "read" else "command", incoming["request_id"],
                              incoming["operation"], incoming["payload"])
        self.admit(value)
        if mode == "read":
            return {"result": self.client.query(value, self.signer("query", value))}
        if mode == "review":
            return {"preview": self.preview(value)}
        return {"result": self.apply(value["request_id"], command=value, command_sha256=incoming["command_sha256"])}


def main():
    try:
        require(len(sys.argv) == 3, "procedure_workspace_unavailable")
        raw = sys.stdin.buffer.read(MAX_INPUT + 1)
        require(0 < len(raw) <= MAX_INPUT)
        incoming = decode(raw)
        require(type(incoming) is dict)
        reply = ProcedureWorkspace(Path(sys.argv[1]), sys.argv[2]).handle(incoming)
    except BoundaryError as error:
        reply = {"error": str(error)}
    except RuntimeClientError as error:
        reply = {"error": "procedure_command_unconfirmed" if error.uncertain else error.code}
    except BlockingIOError:
        reply = {"error": "procedure_workspace_busy"}
    except (ValueError, TypeError, KeyError, AttributeError, RecursionError, UnicodeError):
        reply = {"error": "invalid_procedure_request"}
    except (OSError, RuntimeError, subprocess.SubprocessError):
        reply = {"error": "procedure_workspace_unavailable"}
    sys.stdout.buffer.write(canonical(reply))


if __name__ == "__main__":
    main()
