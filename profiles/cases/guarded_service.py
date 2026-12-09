"""Private, installed Service SDK bridge for reviewed Case release and recovery."""

import base64
from http.client import HTTPConnection
import json
import sys
from urllib.parse import urlsplit

MAX_INPUT = 6_000_000
MAX_RESULT = 2_000_000
REVIEWED_COMMANDS = {"case.plan.approve-and-release", "case.plan.replacement.prepare",
                     "case.plan.replacement.reauthorize", "case.plan.replacement.abandon"}


def invoke(value):
    from service_management.contracts import canonical
    from service_management.guarded_client import GuardedClient
    from service_management.read_client import ReadClient
    from service_management.native_authority import MAX_AUTHORITY_BYTES

    if type(value) is not dict or set(value) != {"endpoint", "mode", "request", "authorityBase64"}:
        raise ValueError("invalid SDK pipe request")
    endpoint = urlsplit(value["endpoint"])
    if endpoint.scheme != "http" or value["endpoint"] != f"http://127.0.0.1:{endpoint.port}":
        raise ValueError("Service endpoint must be numeric loopback")
    request = value["request"]
    proof = base64.b64decode(value["authorityBase64"], validate=True)
    if not 0 < len(proof) <= MAX_AUTHORITY_BYTES:
        raise ValueError("invalid native envelope")

    def transport(path, body, evidence):
        envelope = canonical({"schema": "service.transport.v2", "request": json.loads(body),
                              "authority_base64": base64.b64encode(evidence).decode("ascii")}).encode()
        client = HTTPConnection("127.0.0.1", endpoint.port, timeout=8)
        try:
            client.request("POST", path, body=envelope, headers={"Content-Type": "application/json"})
            response = client.getresponse()
            raw = response.read(MAX_RESULT + 1)
            if response.status != 200 or len(raw) > MAX_RESULT:
                raise ValueError("owner result unavailable")
            return json.loads(raw)
        finally:
            client.close()

    if value["mode"] == "issue" and request.get("operation") in REVIEWED_COMMANDS:
        return GuardedClient(transport).execute(request, proof)
    if (value["mode"] == "query" and request.get("operation") == "command.result.get"
            and request.get("payload", {}).get("command", {}).get("operation") in REVIEWED_COMMANDS):
        return ReadClient(transport).query(request, proof)["data"]
    raise ValueError("unsupported guarded SDK operation")


if __name__ == "__main__":
    try:
        raw = sys.stdin.buffer.read(MAX_INPUT + 1)
        if len(raw) > MAX_INPUT:
            raise ValueError("SDK pipe request exceeds limit")
        result = invoke(json.loads(raw))
        print(json.dumps({"result": result}, ensure_ascii=False, allow_nan=False, separators=(",", ":")))
    except Exception:
        print('{"error":"release_result_unavailable"}')
        sys.exit(1)
