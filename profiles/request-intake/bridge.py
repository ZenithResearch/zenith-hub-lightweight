"""Private Hub receiver adapter for the existing Service authority port.

The Matrix sender is source attribution, never the verified Service caller.
Only exact, short-lived Hub-local intents can cross this pipe. This adapter
does not claim native secS or organization credential qualification.
"""
import base64
import hashlib
import hmac
import json
import os
import re
from pathlib import Path
import stat
import sys
import time

def private_descriptor(path):
    try:
        descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK)
    except OSError:
        raise ValueError("Unsafe receiver credential") from None
    try:
        info, current = os.fstat(descriptor), path.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                or info.st_mode & 0o077 or info.st_nlink != 1
                or (info.st_dev, info.st_ino) != (current.st_dev, current.st_ino)):
            raise ValueError("Unsafe receiver credential")
        return descriptor
    except BaseException:
        os.close(descriptor)
        raise


def private_metadata(path):
    # Database and sidecar ownership checks must not read their growing contents.
    descriptor = private_descriptor(path)
    os.close(descriptor)


def private_file(path, limit=65536):
    descriptor = private_descriptor(path)
    try:
        if os.fstat(descriptor).st_size > limit:
            raise ValueError("Receiver credential exceeds limit")
        result = bytearray()
        while True:
            chunk = os.read(descriptor, min(8192, limit + 1 - len(result)))
            if not chunk:
                return bytes(result)
            result.extend(chunk)
            if len(result) > limit:
                raise ValueError("Receiver credential exceeds limit")
    finally:
        os.close(descriptor)


def run(root, envelope):
    from service_management.application import Service
    from service_management.authority import VerifiedCall, AUDIENCE
    from service_management.sqlite_store import SQLiteUnitOfWork
    from service_management.errors import ServiceError

    if root.resolve() != root or root.is_symlink() or root.stat().st_uid != os.getuid() or root.stat().st_mode & 0o077:
        raise ValueError("Unsafe receiver directory")
    for name in ["service.sqlite", "service.sqlite-wal", "service.sqlite-shm"]:
        file = root / name
        if file.exists() or file.is_symlink():
            private_metadata(file)
    raw = base64.b64decode(envelope["proof"], validate=True)
    proof = json.loads(raw)
    key = private_file(root / "receiver.key", 128)
    if len(key) != 64 or any(value not in b"0123456789abcdef" for value in key):
        raise ValueError("Unsafe receiver key")
    expected = hmac.new(key, raw, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, envelope["mac"]):
        raise ValueError("Invalid receiver proof")
    owner=None;owner_module=None;owner_raw=None
    if proof.get('schema')=='zenith.hub-receiver-proof.v2':
        import importlib.util
        spec=importlib.util.spec_from_file_location('hub_receiver_owner_binding',Path(__file__).resolve().with_name('owner_binding.py'))
        owner_module=importlib.util.module_from_spec(spec);spec.loader.exec_module(owner_module)
        owner_module.need(owner_module.closed(proof,'schema action scope policySha256 expiresAt ownerBindingId ownerBindingSha256 softwareSelectionSha256'))
        owner=owner_module.load(root,{'id':proof['ownerBindingId'],'sha256':proof['ownerBindingSha256']})
        owner_module.need(owner_module.sha(owner_module.canonical(owner['softwareSelection']).encode())==proof['softwareSelectionSha256'])
    else:
        # An identified database never falls back to a legacy proof's unpinned
        # writer, even if an old policy file is accidentally restored.
        if any((root/name).exists() or (root/name).is_symlink() for name in ('service.sqlite.activation.json','service.sqlite.identity-journal.json')):
            raise ServiceError('forbidden')
    action = base64.b64decode(proof["action"], validate=True)
    scope = proof["scope"]
    v2 = "policyId" in scope or "activationId" in scope
    if v2:
        receiver_id = scope.get("receiverId")
        if not isinstance(receiver_id, str) or not re.fullmatch(r"[a-f0-9]{20}", receiver_id):
            raise ValueError("Invalid receiver namespace")
        policy_id = scope.get("policyId")
        if policy_id not in {"receiver-policy.json", "policies/" + receiver_id + ".json"}:
            raise ValueError("Invalid receiver policy")
        if policy_id.startswith("policies/"):
            parent = root / "policies"
            info = parent.lstat()
            if not stat.S_ISDIR(info.st_mode) or parent.is_symlink() or info.st_uid != os.getuid() or info.st_mode & 0o077:
                raise ValueError("Unsafe policy directory")
        policy_path = root / policy_id
    else:
        policy_path = root / "receiver-policy.json"

    case_operation = scope.get("caseOperationId")
    if case_operation is not None and (not v2 or not isinstance(case_operation, str) or not re.fullmatch(r"[a-f0-9-]{36}", case_operation)):
        raise ValueError("Invalid Case permission")

    class ReceiverVerifier:
        def verify(self, command, evidence, now):
            # Reload the receiver-local permission at every admission, including
            # inside Service's final SQLite writer transaction. Old proofs do not
            # survive pause/reconfiguration even within their 60-second lifetime.
            policy_raw = private_file(policy_path)
            policy = json.loads(policy_raw)
            if v2:
                expected_admission = owner["admission"] if owner is not None else {
                    "namespace": scope["receiverId"],
                    "subject": "hub-matrix-" + scope["receiverId"],
                    "storeId": "urn:zenith:hub:service-store:" + hashlib.sha256(str(root / "service.sqlite").encode()).hexdigest(),
                    "keyId": hashlib.sha256(private_file(root / "receiver.key", 128)).hexdigest(),
                    "policyId": scope["policyId"],
                    "requestIriBase": "urn:zenith:hub:receiver:" + scope["receiverId"] + ":requests:",
                }
                # Retained claims name the old identity; they never retain an old grant.
                # A changed activation, key, store or policy is checked again at final admission.
                if (policy.get("admission") != expected_admission
                        or scope.get("keyId") != expected_admission["keyId"]
                        or scope.get("storeId") != expected_admission["storeId"]
                        or not isinstance(scope.get("activationId"), str)
                        or not scope["activationId"] or len(scope["activationId"]) > 128
                        or policy.get("activationId") != scope["activationId"]):
                    raise ServiceError("forbidden")
            if owner is not None:
                current=owner_module.load(root,{'id':proof['ownerBindingId'],'sha256':proof['ownerBindingSha256']})
                if current!=owner or current['receiverId']!=scope['receiverId'] or current['admission']['keyId']!=hashlib.sha256(private_file(root/'receiver.key',128)).hexdigest():raise ServiceError('forbidden')
            if case_operation is not None:
                parent = root / "case-policies"
                info = parent.lstat()
                if not stat.S_ISDIR(info.st_mode) or parent.is_symlink() or info.st_uid != os.getuid() or info.st_mode & 0o077:
                    raise ServiceError("forbidden")
                permission = json.loads(private_file(parent / (case_operation + ".json")))
                if (set(permission) != {"schema", "operationId", "receiverId", "resourceId", "receiverPolicySha256", "expiresAt", "commands"}
                        or permission["schema"] != "zenith.hub-case-permission.v1"
                        or permission["operationId"] != case_operation or permission["receiverId"] != scope["receiverId"]
                        or permission["resourceId"] != scope["resourceId"]
                        or permission["receiverPolicySha256"] != hashlib.sha256(policy_raw).hexdigest()
                        or type(permission["expiresAt"]) not in {int, float}
                        or not now < permission["expiresAt"] <= now + 305
                        or not isinstance(permission["commands"], list) or not 1 <= len(permission["commands"]) <= 3
                        or proof["action"] not in permission["commands"]):
                    raise ServiceError("forbidden")
            if (hashlib.sha256(policy_raw).hexdigest() != proof["policySha256"]
                    or policy.get("schema") != ("zenith.hub-local-receiver-policy.v2" if v2 else "zenith.hub-local-receiver-policy.v1")
                    or policy.get("receiverId") != scope["receiverId"]
                    or not policy.get("binding")
                    or not (case_operation is not None or (policy.get("allowCreate") is True if command.operation == "request.create" else policy.get("allowRead") is True))):
                raise ServiceError("forbidden")
            if (proof["expiresAt"] <= now or proof["expiresAt"] > now + 65
                    or scope["operation"] not in ({"request.qualify", "request.accept", "request.convert"} if case_operation is not None else {"request.create", "request.execution"})
                    or command.operation != scope["operation"]
                    or command.resource.kind != "ServiceRequest"
                    or command.resource.id != scope["resourceId"]
                    or not command.resource.id.startswith("matrix-" + scope["receiverId"] + "-")):
                raise ServiceError("forbidden")
            return VerifiedCall(("hub-case-" if case_operation is not None else "hub-matrix-") + scope["receiverId"], AUDIENCE, command.digest,
                                proof["expiresAt"], "verified_call")

    if owner is None:
        service = Service(SQLiteUnitOfWork(root / "service.sqlite"), verifier=ReceiverVerifier())
    else:
        import service_management
        if not Path(service_management.__file__).resolve().is_relative_to(Path(sys.prefix).resolve()):raise ServiceError('forbidden')
        from service_management.store_identity import StoreMetadata
        metadata=StoreMetadata.parse(owner['metadata'])
        repository=None
        if owner['semanticRoot'] is not None:
            from service_management.semantic_repository import SemanticRepository
            repository=SemanticRepository(Path(owner['semanticRoot']),metadata)
        storage=SQLiteUnitOfWork(root/'service.sqlite',identity_mode='required',expected_metadata=metadata)
        service=Service(storage,verifier=ReceiverVerifier(),semantic_repository=repository)
    value = service.query(action) if scope["operation"] == "request.execution" else service.execute(action)
    if scope["operation"] == "request.create":
        return {"result":value}
    return {"result":value}

if __name__ == "__main__":
    os.umask(0o077)
    try:
        print(json.dumps(run(Path(sys.argv[1]), json.load(sys.stdin))))
    except Exception as error:
        # Never echo credentials, source bodies, proof bytes or tracebacks into the browser.
        print(json.dumps({"error":getattr(error, "code", "service_intake_failed")}))
        sys.exit(1)
