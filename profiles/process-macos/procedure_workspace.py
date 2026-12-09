"""Local Hub adapter for one separately provisioned Procedure owner."""

import base64
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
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
PROCEDURE_ID = re.compile(r"[a-z][a-z0-9._-]{0,63}")
SHA256 = re.compile(r"[a-f0-9]{64}")
RESULT_LOOKUP = "procedure.command.result.get"
AUTHOR_OPERATIONS = ("procedure.source.create", "procedure.source.import")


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
            value = decode(raw)
            fields = ("runtime_endpoint", "command", "command_sha256", "phase")
            return closed(value, (*fields, "authority_selection") if "authority_selection" in value else fields)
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
    def __init__(self, root, selection, *, client_factory=ProcedureClient, v2_client_factory=None, signer=None):
        require(root.is_absolute() and root.resolve(strict=True) == root and SHA256.fullmatch(selection),
                "procedure_workspace_unavailable")
        check_directory(root)
        config = closed(pinned_configuration(root / CONFIG, selection), (
            "schema", "runtime_endpoint", "namespace", "expected_store", "wallet_sha256", "wallet_config_sha256"))
        require(config["schema"] in ("hub.procedure-workspace-owner.v1", "hub.procedure-workspace-owner.v2")
                and all(type(config[field]) is str and SHA256.fullmatch(config[field])
                        for field in ("wallet_sha256", "wallet_config_sha256")), "procedure_workspace_unavailable")
        endpoint = urlsplit(config["runtime_endpoint"])
        require(endpoint.scheme == "http" and endpoint.hostname == "127.0.0.1" and endpoint.port is not None
                and config["runtime_endpoint"] == f"http://127.0.0.1:{endpoint.port}", "procedure_workspace_unavailable")
        self.root, self.config = root, config
        self.client = client_factory(config["runtime_endpoint"], timeout=8)
        self.transport_v2 = config["schema"] == "hub.procedure-workspace-owner.v2"
        self.v2_client_factory, self.v2_client = v2_client_factory, None
        self.signer = signer or self.wallet_evidence

    def procedure_client(self, version):
        require(type(version) is int and version in (1, 2))
        if version == 1:
            return self.client
        require(self.transport_v2, "procedure_v2_unavailable")
        if self.v2_client is None:
            factory = self.v2_client_factory
            if factory is None:
                try:
                    from process_runtime_client.procedure_v2 import ProcedureV2Client
                except ImportError:
                    raise BoundaryError("procedure_v2_unavailable") from None
                factory = ProcedureV2Client
            self.v2_client = factory(self.config["runtime_endpoint"], timeout=8)
        return self.v2_client

    def authority_selection(self):
        selected = {key: self.config[key] for key in ("wallet_sha256", "wallet_config_sha256")}
        binding = pinned_configuration(self.root / WALLET_CONFIG, selected["wallet_config_sha256"]).get("store_binding")
        identity_fields = ("store_id", "subject_id", "application", "purpose")
        if (type(binding) is dict and all(type(binding.get(key)) is str and binding[key] for key in identity_fields)
                and re.fullmatch(r"[a-f0-9]{32}", binding["store_id"])
                and len(binding["subject_id"]) <= 128 and binding["application"] == "runtime"
                and binding["purpose"] == "secs-service-holder-proof.v1"):
            selected["holder"] = {key: binding[key] for key in identity_fields}
        return selected

    def wallet_config(self):
        value = pinned_configuration(self.root / WALLET_CONFIG, self.config["wallet_config_sha256"])
        schema = "castalia.wallet-service-command.runtime-procedure.v2" if self.transport_v2 else (
            "castalia.wallet-service-command.runtime-procedure.v1")
        require(value.get("schema") == schema and value.get("application") == "runtime", "procedure_workspace_unavailable")
        scope = value.get("runtime_procedure", {})
        require(scope.get("expected_store") == self.config["expected_store"] and type(scope.get("grants")) is list
                and type(scope.get("recovery", [])) is list, "procedure_workspace_unavailable")
        return scope

    def wallet_evidence(self, mode, body):
        check_wallet_executable(self.root / WALLET, self.config["wallet_sha256"])
        # The outer Hub process controller owns this child's process group.
        # Keep this fixed Wallet command in that group and pass bytes by stdin.
        result = subprocess.run([str(self.root / WALLET), mode, "--config", str(self.root / WALLET_CONFIG),
                                 "--config-sha256", self.config["wallet_config_sha256"]],
                                input=canonical(body), capture_output=True, cwd=self.root, env={}, timeout=8, check=False)
        require(result.returncode == 0, "procedure_command_unconfirmed" if mode != "query" else "forbidden")
        return signed_evidence(result.stdout)

    def envelope(self, kind, request_id, operation, payload, version=1):
        require(type(request_id) is str and KEY.fullmatch(request_id))
        client = self.procedure_client(version)
        document = {
            "schema": f"procedure.{kind}.v{version}",
            "operation": operation,
            "request_id": request_id,
            "namespace": self.config["namespace"],
            "expected_store": self.config["expected_store"],
            "payload": payload,
        }
        try:
            validator = validate_wire if version == 1 else client.validate_wire
            return validator(document, kind)
        except RuntimeClientError:
            raise BoundaryError("invalid_procedure_request") from None

    @staticmethod
    def version(value, kind):
        schema = value.get("schema")
        require(schema in (f"procedure.{kind}.v1", f"procedure.{kind}.v2"), "procedure_review_changed")
        return int(schema[-1])

    @staticmethod
    def grant(value, version):
        # The v2 resource paths extend the v1 convention. Exact source and
        # catalog resources remain the same for corresponding operations.
        return {"operation": f"runtime.{value['operation']}.v{version}", "resource": resource_for(value)}

    def admit(self, value, kind):
        require(self.grant(value, self.version(value, kind)) in self.wallet_config()["grants"], "forbidden")

    def check_author_profile(self, incoming):
        closed(incoming, ("mode", "operation", "procedure_id", "wire_version"))
        operation, procedure_id, version = (incoming[key] for key in ("operation", "procedure_id", "wire_version"))
        require(operation in AUTHOR_OPERATIONS and type(procedure_id) is str and PROCEDURE_ID.fullmatch(procedure_id))
        self.procedure_client(version)
        target = {"namespace": self.config["namespace"], "operation": operation, "payload": {"procedure_id": procedure_id}}
        selected = self.grant(target, version) in self.wallet_config()["grants"]
        return {"namespace": target["namespace"], "store": self.config["expected_store"], "operation": operation,
                "procedure_id": procedure_id, "wire_version": version,
                "selection": "profile-selected" if selected else "owner-approval-needed"}

    def preview(self, command):
        payload = dict(command["payload"])
        if "semantic_content" in payload:
            try:
                _validate_semantics(payload["semantic_content"])
            except DomainError:
                raise BoundaryError("invalid_procedure_request") from None
        attachments = []
        for kind in ("originals", "instructions"):
            selection = payload.get(kind)
            if selection is None:
                continue
            if type(selection) is dict and selection["choice"] == "keep":
                continue
            original_replacement = type(selection) is dict
            rows = []
            for file in selection["entries"] if original_replacement else selection:
                if file.get("action") == "retain":
                    rows.append(file)
                    continue
                encoded = file["content_base64"]
                raw = base64.b64decode(encoded, validate=True)
                require(base64.b64encode(raw).decode("ascii") == encoded)
                attachment = {**{k: v for k, v in file.items() if k != "content_base64"},
                              "byte_length": len(raw), "sha256": digest(raw)}
                rows.append(attachment)
                attachments.append({"kind": kind, **attachment})
            payload[kind] = {**selection, "entries": rows} if original_replacement else rows
        preview = {"request_id": command["request_id"], "operation": command["operation"], "namespace": command["namespace"],
                   "store": command["expected_store"], "command_sha256": digest(canonical(command)),
                   "payload": payload, "attachments": attachments}
        if self.version(command, "command") == 2:
            preview["wire_version"] = 2
        return preview

    def command_path(self, request_id, *, create=False):
        require(type(request_id) is str and KEY.fullmatch(request_id))
        directory = self.root / COMMAND_DIR
        check_directory(directory.parent)
        if create:
            directory.mkdir(mode=0o700, exist_ok=True)
            sync_directory(directory.parent)
        try:
            check_directory(directory)
        except FileNotFoundError:
            raise BoundaryError("procedure_review_missing") from None
        return directory / (request_id + ".json")

    def retained_command(self, request_id, retained):
        require(retained is not None, "procedure_review_missing")
        saved = retained["command"]
        version = self.version(saved, "command")
        require(retained["phase"] in ("prepared", "dispatch_started")
                and retained["runtime_endpoint"] == self.config["runtime_endpoint"]
                and retained["command_sha256"] == digest(canonical(saved))
                and self.envelope("command", request_id, saved["operation"], saved["payload"], version) == saved,
                "procedure_review_changed")
        return saved, version

    def apply(self, request_id, *, command=None, command_sha256=None):
        path = self.command_path(request_id, create=command is not None)
        with no_follow_file(path.parent / ".owner-lock", os.O_RDWR | os.O_CREAT) as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            retained = read_retained(path)
            first_apply = False
            if command is not None:
                self.admit(command, "command")
                require(command_sha256 == self.preview(command)["command_sha256"], "procedure_review_changed")
                selected = {"runtime_endpoint": self.config["runtime_endpoint"], "command": command,
                            "command_sha256": command_sha256}
                if retained is None:
                    retained = {**selected, "phase": "prepared", "authority_selection": self.authority_selection()}
                    retain(path, retained)
                    first_apply = True
                else:
                    require(selected == {field: retained[field] for field in selected}, "procedure_review_changed")
            saved, version = self.retained_command(request_id, retained)
            phase = retained["phase"]
            issuer = retained.get("authority_selection")
            current_issuer = self.authority_selection()
            same_selection = issuer == current_issuer
            if issuer is not None and not same_selection:
                require(issuer.get("holder") is not None and issuer["holder"] == current_issuer.get("holder"),
                        "procedure_original_issuer_changed")
            self.admit(saved, "command")
            if first_apply:
                evidence = self.signer("issue", saved)
            else:
                try:
                    evidence = self.signer("resume", saved)
                except BoundaryError as error:
                    if phase != "prepared" or str(error) != "procedure_command_unconfirmed":
                        raise
                    # An exact unchanged selection plus the prepared phase proves no
                    # Runtime dispatch could have started. Legacy or renewed same-holder
                    # selections use native Resume only.
                    require(same_selection, "procedure_original_issue_unconfirmed")
                    evidence = self.signer("issue", saved)
            if phase == "prepared":
                retain(path, {**retained, "phase": "dispatch_started"})
            return self.procedure_client(version).execute(saved, evidence)

    def recover(self, request_id):
        # This path performs no Apply, Resume, Issue or journal write. A pure
        # observation of absence remains inconclusive while Apply may be in flight.
        retained = read_retained(self.command_path(request_id))
        saved, version = self.retained_command(request_id, retained)
        require(self.transport_v2, "procedure_read_only_recovery_unavailable")
        query = self.envelope("query", secrets.token_hex(24), RESULT_LOOKUP, {
            "procedure_id": saved["payload"]["procedure_id"],
            "original_wire_version": version,
            "original_operation": saved["operation"],
            "original_request_id": saved["request_id"],
            "original_request_digest": retained["command_sha256"],
        }, 2)
        scope = self.wallet_config()
        require(self.grant(query, 2) in scope["grants"]
                and self.grant(saved, version) in scope.get("recovery", []), "forbidden")
        data = self.procedure_client(2).query(query, self.signer("query", query))["data"]
        if data["status"] == "absent":
            raise BoundaryError("procedure_original_result_absent")
        result = data["original_result"]
        require(data["status"] == "committed" and data["original_request_digest"] == retained["command_sha256"]
                and result["schema"] == f"procedure.result.v{version}"
                and all(result[key] == saved[key] for key in ("request_id", "operation", "namespace"))
                and result["store"] == saved["expected_store"] and result["duplicate"] is False,
                "procedure_review_changed")
        return result

    def handle(self, incoming):
        mode = incoming.get("mode")
        if mode == "status":
            closed(incoming, ("mode",))
            self.wallet_config()
            check_wallet_executable(self.root / WALLET, self.config["wallet_sha256"])
            self.client.capabilities()
            status = {"namespace": self.config["namespace"], "store": self.config["expected_store"]}
            if self.transport_v2:
                try:
                    self.procedure_client(2).capabilities()
                    status["wire_versions"] = [1, 2]
                    status["recovery_scope"] = digest(canonical({
                        "owner": self.config["expected_store"], "namespace": self.config["namespace"],
                        "wallet_selection_sha256": self.config["wallet_config_sha256"],
                    }))
                except (BoundaryError, RuntimeClientError):
                    status["wire_versions"] = [1]
            return status
        if mode == "check-author-profile":
            return self.check_author_profile(incoming)
        if mode in ("recover", "retry"):
            closed(incoming, ("mode", "request_id"))
            route = self.recover if mode == "recover" else self.apply
            return {"result": route(incoming["request_id"])}
        require(mode in ("read", "review", "apply"))
        names = ("mode", "request_id", "operation", "payload")
        if "wire_version" in incoming:
            names += ("wire_version",)
        closed(incoming, (*names, "command_sha256") if mode == "apply" else names)
        kind = "query" if mode == "read" else "command"
        version = incoming.get("wire_version", 1)
        value = self.envelope(kind, incoming["request_id"], incoming["operation"], incoming["payload"], version)
        # Original-result readback may only select a locally checkpointed intent.
        require(value["operation"] != RESULT_LOOKUP)
        self.admit(value, kind)
        if mode == "read":
            return {"result": self.procedure_client(version).query(value, self.signer("query", value))}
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
