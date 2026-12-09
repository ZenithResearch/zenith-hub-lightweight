"""Private pipe for authenticated Runtime SDK observations."""

import base64
import binascii
import json
import sys


MAX_INPUT_BYTES = 5_900_000
MAX_AUTHORITY_BYTES = 4_400_000


def read_observation(value):
    from process_runtime_client import OwnerRuntimeClient, RuntimeClientError
    from process_runtime_client.owner import validate_owner_wire

    if type(value) is not dict or set(value) != {"endpoint", "query", "authorityBase64"}:
        raise ValueError("invalid pipe request")

    query = value["query"]
    if type(query) is not dict:
        raise ValueError("invalid owner query")

    if query.get("operation") == "store.describe":
        validate_owner_wire(query, "store_query")
    elif query.get("operation") in ("version.graph", "run.observation"):
        validate_owner_wire(query, "query")
    else:
        raise RuntimeClientError("unsupported_contract")
    if query["expected_store"] is None:
        raise RuntimeClientError("identity_required")

    proof = base64.b64decode(value["authorityBase64"], validate=True)
    if not 0 < len(proof) <= MAX_AUTHORITY_BYTES:
        raise RuntimeClientError("unauthenticated")

    client = OwnerRuntimeClient(value["endpoint"])
    if query["operation"] == "store.describe":
        return client.describe_store(
            request_id=query["request_id"], expected_store=query["expected_store"], evidence=proof,
        )
    if query["operation"] == "version.graph":
        return client.version_graph(query, evidence=proof)
    return client.run_observation(query, evidence=proof)


def main():
    try:
        from process_runtime_client import RuntimeClientError
    except ImportError:
        print(json.dumps({"error": "runtime_sdk_unavailable"}))
        return 1

    try:
        raw = sys.stdin.buffer.read(MAX_INPUT_BYTES + 1)
        if len(raw) > MAX_INPUT_BYTES:
            raise ValueError("pipe request too large")
        result = read_observation(json.loads(raw))
        print(json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(",", ":")))
        return 0
    except RuntimeClientError as error:
        print(json.dumps({"error": error.code}))
    except (ValueError, TypeError, binascii.Error):
        print(json.dumps({"error": "malformed_request"}))
    return 1


if __name__ == "__main__":
    sys.exit(main())
