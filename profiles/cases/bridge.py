"""Private local Case-read adapter, separate from receipt/create permissions."""
import base64
import hashlib
import hmac
import json
import math
import os
from pathlib import Path
import re
import stat
import sys


def load(raw):
    def pairs(items):
        result = {}
        for key, value in items:
            if key in result:
                raise ValueError("duplicate key")
            result[key] = value
        return result
    return json.loads(raw, object_pairs_hook=pairs,
                      parse_constant=lambda _: (_ for _ in ()).throw(ValueError("nonfinite")))


def private_file(path, limit=4 * 1024**2):
    for parent in path.parents:
        info = parent.lstat()
        if not stat.S_ISDIR(info.st_mode):
            raise ValueError("unsafe private directory")
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        info, named = os.fstat(descriptor), path.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                or info.st_mode & 0o077 or info.st_nlink != 1 or info.st_size > limit
                or (info.st_dev, info.st_ino) != (named.st_dev, named.st_ino)):
            raise ValueError("unsafe private file")
        chunks, size = [], 0
        while True:
            chunk = os.read(descriptor, min(8192, limit + 1 - size))
            if not chunk:
                break
            chunks.append(chunk)
            size += len(chunk)
            if size > limit:
                raise ValueError("private file too large")
        named = path.lstat()
        if (info.st_dev, info.st_ino) != (named.st_dev, named.st_ino):
            raise ValueError("private file changed")
        return b"".join(chunks)
    finally:
        os.close(descriptor)


def run(directory, envelope):
    from service_management.application import Service
    from service_management.authority import VerifiedCall, AUDIENCE
    from service_management.contracts import canonical, identifier
    from service_management.errors import ServiceError
    from service_management.queries_v2 import ScopedReadVerifier, ReadScope
    from service_management.sqlite_store import SQLiteUnitOfWork
    from service_management.store_identity import StoreIdentity
    from service_management.read_client import ReadClient

    def denied():
        raise ServiceError("forbidden")

    if (directory.resolve() != directory or directory.is_symlink()
            or directory.stat().st_uid != os.getuid() or directory.stat().st_mode & 0o077
            or not isinstance(envelope, dict) or set(envelope) != {"proof", "mac"}):
        denied()
    raw = base64.b64decode(envelope["proof"], validate=True)
    if len(raw) > 65536:
        denied()
    proof = load(raw)
    if (not isinstance(proof, dict) or set(proof) != {"schema", "readerId", "bindingId", "action", "policySha256", "bindingSha256", "keyId", "expiresAt"}
            or proof["schema"] != "zenith.hub-case-read-proof.v1"
            or not identifier(proof["readerId"]) or not identifier(proof["bindingId"])):
        denied()
    key = private_file(directory / "reader.key", 128)
    if not re.fullmatch(b"[a-f0-9]{64}", key):
        denied()
    if not isinstance(envelope["mac"], str) or not hmac.compare_digest(hmac.new(key, raw, hashlib.sha256).hexdigest(), envelope["mac"]):
        denied()
    action = base64.b64decode(proof["action"], validate=True)
    action_value = load(action)
    binding_raw = private_file(directory / "bindings" / (proof["bindingId"] + ".json"))
    binding = load(binding_raw)
    semantic = isinstance(binding, dict) and binding.get("schema") == "zenith.hub-case-adapter-binding.v2"
    binding_fields = {"schema", "id", "sourceKey", "workspaceId", "store", "activationId", "database", "software", "softwareWitness"} | ({"semanticRoot"} if semantic else set())
    if (not isinstance(binding, dict) or set(binding) != binding_fields
            or binding.get("schema") not in {"zenith.hub-case-adapter-binding.v1", "zenith.hub-case-adapter-binding.v2"} or binding.get("id") != proof["bindingId"]
            or hashlib.sha256(binding_raw).hexdigest() != proof["bindingSha256"]):
        denied()
    database = Path(binding["database"])
    if not database.is_absolute() or database.resolve() != database:
        denied()
    metadata = StoreIdentity(database).read()
    if (binding["store"] != {"store_id": metadata.store_id, "dataset_epoch": metadata.dataset_epoch}
            or binding["activationId"] != metadata.activation_id):
        denied()

    def permission(now):
        current_key = private_file(directory / "reader.key", 128)
        current_binding = private_file(directory / "bindings" / (proof["bindingId"] + ".json"))
        policy_raw = private_file(directory / "readers" / (proof["readerId"] + ".json"))
        p = load(policy_raw)
        if (hashlib.sha256(current_key).hexdigest() != proof["keyId"]
                or hashlib.sha256(current_binding).hexdigest() != proof["bindingSha256"]
                or hashlib.sha256(policy_raw).hexdigest() != proof["policySha256"]
                or set(p) != {"schema", "id", "subject", "sourceKey", "workspaceId", "store", "activationId", "authorityEpoch", "bindingSha256", "allowRead", "expiresAt", "namespaceIds", "storeWide", "operations"}
                or p["schema"] != "zenith.hub-case-read-permission.v1" or p["id"] != proof["readerId"]
                or not identifier(p["subject"]) or not identifier(p["authorityEpoch"])
                or p["allowRead"] is not True or p["store"] != binding["store"]
                or p["activationId"] != binding["activationId"] or p["sourceKey"] != binding["sourceKey"]
                or p["workspaceId"] != binding["workspaceId"] or p["bindingSha256"] != proof["bindingSha256"]
                or (p["expiresAt"] is not None and (type(p["expiresAt"]) not in {int, float} or not math.isfinite(p["expiresAt"]) or p["expiresAt"] <= now * 1000))
                or type(proof["expiresAt"]) not in {int, float} or not math.isfinite(proof["expiresAt"])
                or not now < proof["expiresAt"] <= now + 65
                or type(p["storeWide"]) is not bool or not isinstance(p["namespaceIds"], list)
                or len(p["namespaceIds"]) > 64 or not all(identifier(v) for v in p["namespaceIds"])
                or len(set(p["namespaceIds"])) != len(p["namespaceIds"]) or p["storeWide"] and p["namespaceIds"]
                or not isinstance(p["operations"], list) or not all(isinstance(v, str) for v in p["operations"])
                or len(set(p["operations"])) != len(p["operations"])
                or not set(p["operations"]) <= {"store.describe", "case.list", "case.inspect", "case.activity", "request.inspect", "case.handling.inspect", "case.object.read", "case.plan.inspect", "case.release.inspect", "case.replacement.inspect", "case.execution-map.inspect", "case.execution-map.list", "case.plan.proposal.list"}):
            denied()
        return p

    class LocalReadVerifier:
        def verify(self, query, evidence, now):
            p = permission(now)
            if (query.as_dict() != action_value or query.operation not in p["operations"]
                    or query.expected_store != binding["store"]):
                denied()
            return VerifiedCall(p["subject"], AUDIENCE, query.digest, proof["expiresAt"], "verified_call")

    def scope(call, query, now):
        p = permission(now)
        if call.subject != p["subject"]:
            denied()
        return ReadScope(p["authorityEpoch"], tuple(p["namespaceIds"]), p["storeWide"],
                         frozenset(p["operations"]), frozenset(),
                         p["store"]["store_id"], p["store"]["dataset_epoch"])

    verifier = LocalReadVerifier()
    repository = None
    if semantic:
        from service_management.semantic_repository import SemanticRepository
        semantic_root = Path(binding["semanticRoot"])
        if not semantic_root.is_absolute() or semantic_root.resolve() != semantic_root or not semantic_root.is_dir():
            denied()
        # Use the packaged pinned profile and an already initialized object root.
        # No schema, definitions or directories are created by this read path.
        repository = SemanticRepository(semantic_root, metadata)
    service = Service(SQLiteUnitOfWork(database, identity_mode="required", expected_metadata=metadata), verifier=verifier,
                      read_verifier=ScopedReadVerifier(verifier, scope), semantic_repository=repository)
    if action_value.get("schema") == "owner.store-query.v1":
        return {"result": service.store_query(action)}
    if action_value.get("schema") == "service.query.v2":
        return {"result": ReadClient(lambda route, body, evidence: service.query_v2(body)).query(action_value)}
    denied()


if __name__ == "__main__":
    os.umask(0o077)
    try:
        data = sys.stdin.buffer.read(131073)
        if len(data) > 131072:
            raise ValueError("too large")
        print(json.dumps(run(Path(sys.argv[1]), load(data)), ensure_ascii=False))
    except Exception as error:
        print(json.dumps({"error": getattr(error, "code", "case_read_unavailable")}))
        sys.exit(1)
