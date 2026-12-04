"""Private installed Service SDK pipe for the fixed Case Matrix response lane."""

import base64
from http.client import HTTPConnection
import json
import sys
from urllib.parse import urlsplit

LOOKUP = "case.matrix.delivery.lookup"
RESPONSE = "case.matrix.response.record"
RECOVERY = "command.result.get"
MAX_INPUT = 6_000_000
MAX_RESULT = 2_000_000


class OwnerNotFound(Exception):
    pass


def invoke(value):
    from service_management.contracts import canonical
    from service_management.guarded_client import GuardedClient
    from service_management.native_authority import MAX_AUTHORITY_BYTES
    from service_management.read_client import ReadClient
    from service_management.semantic_profile import SemanticError, SemanticProfile

    if type(value) is not dict:
        raise ValueError("invalid Case Matrix SDK pipe request")
    mode = value.get("mode")
    if mode == "validate" and set(value) == {"mode", "pin", "result"}:
        profile, pin = SemanticProfile(), value["pin"]
        if type(pin) is not dict or set(pin) != {"id", "sha256"} or profile.schema_hashes.get(pin["id"]) != pin["sha256"]:
            return False
        try:
            profile.validate(value["result"], pin["id"])
            return True
        except SemanticError:
            return False

    if set(value) != {"endpoint", "mode", "request", "authorityBase64"}:
        raise ValueError("invalid Case Matrix SDK pipe request")
    endpoint = urlsplit(value["endpoint"])
    if endpoint.scheme != "http" or endpoint.port is None or value["endpoint"] != f"http://127.0.0.1:{endpoint.port}":
        raise ValueError("invalid Service owner endpoint")
    request = value["request"]
    if type(request) is not dict:
        raise ValueError("invalid Service request")
    proof = base64.b64decode(value["authorityBase64"], validate=True)
    if not 0 < len(proof) <= MAX_AUTHORITY_BYTES:
        raise ValueError("invalid Service authority envelope")

    def transport(path, body, evidence):
        envelope = canonical({"schema": "service.transport.v2", "request": json.loads(body),
                              "authority_base64": base64.b64encode(evidence).decode("ascii")}).encode()
        client = HTTPConnection("127.0.0.1", endpoint.port, timeout=8)
        try:
            client.request("POST", path, body=envelope, headers={"Content-Type": "application/json"})
            answer = client.getresponse()
            raw = answer.read(MAX_RESULT + 1)
            if len(raw) > MAX_RESULT:
                raise ValueError("Service response exceeds limit")
            result = json.loads(raw)
            if (mode == "query" and answer.status == 404 and result.get("schema") == "service.error.v1"
                    and result.get("request_id") == request["request_id"]
                    and result.get("error", {}).get("code") == "not_found"):
                raise OwnerNotFound
            if answer.status != 200:
                raise ValueError("Service owner result unavailable")
            return result
        finally:
            client.close()

    operation = request.get("operation")
    if mode == "issue" and operation == RESPONSE:
        return GuardedClient(transport).execute(request, proof)
    if mode == "query" and (operation == LOOKUP or operation == RECOVERY
            and request.get("payload", {}).get("command", {}).get("operation") == RESPONSE):
        return ReadClient(transport).query(request, proof)
    raise ValueError("unsupported Case Matrix SDK operation")


if __name__ == "__main__":
    try:
        body = sys.stdin.buffer.read(MAX_INPUT + 1)
        if len(body) > MAX_INPUT:
            raise ValueError("Case Matrix SDK pipe input exceeds limit")
        print(json.dumps({"result": invoke(json.loads(body))}, ensure_ascii=False, allow_nan=False, separators=(",", ":")))
    except OwnerNotFound:
        print('{"notFound":true}')
    except Exception:
        print('{"error":"case_matrix_owner_unavailable"}')
        sys.exit(1)
