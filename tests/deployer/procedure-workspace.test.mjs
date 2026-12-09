import assert from "node:assert/strict";
import test from "node:test";
import { createProcedureWorkspace } from "../../src/lib/procedure-workspace.mjs";

const origin = "http://127.0.0.1:4208";
const store = { store_id: "store", dataset_epoch: "epoch", activation_id: "activation" };
const env = { ZENITH_LOCAL_OPERATOR: "1", ZENITH_PROCEDURE_OWNER_ROOT: "/private/operator",
  ZENITH_PROCEDURE_WORKSPACE_SHA256: "a".repeat(64) };
const context = { env, platform: "darwin", arch: "arm64" };

function request(csrf, from = origin) {
  return new Request(origin + "/api/procedures", { headers: { host: "127.0.0.1:4208",
    ...(csrf ? { origin: from, "content-type": "application/json", "x-zenith-csrf": csrf } : {}) } });
}

test("Procedure review passes immutable bytes through the fixed owner and recovery accepts only the original ID", async () => {
  const calls = [];
  const controller = createProcedureWorkspace({ ...context, run: async (file, args, options) => {
    assert.equal(file, "/private/operator/venv/bin/python");
    assert.equal(args.at(-1), env.ZENITH_PROCEDURE_WORKSPACE_SHA256);
    const value = JSON.parse(options.input);
    calls.push(value);
    const reply = value.mode === "status" ? { namespace: "owned", store }
      : value.mode === "review" ? { preview: { request_id: value.request_id, command_sha256: "b".repeat(64), payload: {} } }
        : { result: { request_id: value.request_id } };
    return { stdout: JSON.stringify(reply) };
  } });
  const { csrf } = await controller.get(request());
  const good = request(csrf);
  const operation = "procedure.source.import";
  const payload = { procedure_id: "sample", originals: [{ name: "notes", content_base64: "YWJj" }] };
  await assert.rejects(controller.post(request(csrf, "https://foreign.invalid"), { mode: "review", operation, payload }), { code: "wrong_origin" });
  await assert.rejects(controller.post(good, { mode: "review", operation, payload, namespace: "other" }), { code: "invalid_procedure_request" });
  const { review } = await controller.post(good, { mode: "review", operation, payload });
  assert.doesNotMatch(JSON.stringify(review), /YWJj/);
  await controller.post(good, { mode: "apply", review_id: review.id });
  await assert.rejects(controller.post(good, { mode: "apply", review_id: review.id }), { code: "procedure_review_expired" });
  await assert.rejects(controller.post(good, { mode: "recover", review_id: review.id, payload }), { code: "invalid_procedure_request" });
  await controller.post(good, { mode: "recover", review_id: review.id });
  await controller.post(good, { mode: "retry", review_id: review.id });
  assert.deepEqual(calls, [
    { mode: "status" }, { mode: "review", request_id: review.id, operation, payload },
    { mode: "apply", request_id: review.id, operation, payload, command_sha256: review.command_sha256 },
    { mode: "recover", request_id: review.id },
    { mode: "retry", request_id: review.id },
  ]);
});

test("Procedure review expires before any write and an unconfigured Hub starts disabled", async () => {
  const disabled = createProcedureWorkspace({ env: {} });
  assert.deepEqual(await disabled.get(request()), { schema: "hub.procedure-workspace.v1", mode: "disabled" });
  let now = 0;
  const calls = [];
  const controller = createProcedureWorkspace({ ...context, clock: () => now, run: async (_file, _args, { input }) => {
    const value = JSON.parse(input);
    calls.push(value.mode);
    return { stdout: JSON.stringify(value.mode === "status" ? { namespace: "owned", store }
      : { preview: { request_id: value.request_id, command_sha256: "b".repeat(64) } }) };
  } });
  const req = request((await controller.get(request())).csrf);
  const { review } = await controller.post(req, { mode: "review", operation: "procedure.source.create", payload: {} });
  now += 5 * 60 * 1000;
  await assert.rejects(controller.post(req, { mode: "apply", review_id: review.id }), { code: "procedure_review_expired" });
  assert.deepEqual(calls, ["status", "review"]);
});

test("Procedure v2 selection is sealed in review and original recovery has its own mode", async () => {
  const calls = [];
  const controller = createProcedureWorkspace({ ...context, run: async (_file, _args, { input }) => {
    const value = JSON.parse(input);
    calls.push(value);
    const reply = value.mode === "status" ? { namespace: "owned", store, wire_versions: [1, 2], recovery_scope: "d".repeat(64) }
      : value.mode === "review" ? { preview: { request_id: value.request_id, command_sha256: "c".repeat(64), wire_version: value.wire_version } }
        : value.mode === "recover" ? { error: "procedure_original_result_absent" }
          : { result: { request_id: value.request_id, schema: "procedure.result.v2" } };
    return { stdout: JSON.stringify(reply) };
  } });
  const status = await controller.get(request());
  assert.deepEqual(status.wire_versions, [1, 2]);
  assert.equal(status.recovery_scope, "d".repeat(64));
  const req = request(status.csrf);
  const operation = "procedure.source.create";
  const payload = { procedure_id: "sample", display_metadata: { title: "Sample" } };
  const selection = { operation, payload, wire_version: 2 };
  await assert.rejects(controller.post(req, { mode: "review", ...selection, wire_version: "2" }), { code: "invalid_procedure_request" });
  const { review } = await controller.post(req, { mode: "review", ...selection });
  await assert.rejects(controller.post(req, { mode: "apply", review_id: review.id, wire_version: 1 }), { code: "invalid_procedure_request" });
  await controller.post(req, { mode: "apply", review_id: review.id });
  await assert.rejects(controller.post(req, { mode: "recover", review_id: review.id }), { code: "procedure_original_result_absent", status: 404 });
  assert.deepEqual(calls, [
    { mode: "status" }, { mode: "review", request_id: review.id, ...selection },
    { mode: "apply", request_id: review.id, command_sha256: review.command_sha256, ...selection },
    { mode: "recover", request_id: review.id },
  ]);
});

test("Procedure author profile checks a single prospective ID without preparing a review", async () => {
  const calls = [];
  let substituted = false;
  const controller = createProcedureWorkspace({ ...context, run: async (_file, _args, { input }) => {
    const { mode, ...target } = JSON.parse(input);
    calls.push(mode);
    const reply = { namespace: "owned", store, ...target,
      ...(mode === "check-author-profile" && { selection: "owner-approval-needed" }),
      ...(substituted && { procedure_id: "different-id" }) };
    return { stdout: JSON.stringify(reply) };
  } });
  const req = request((await controller.get(request())).csrf);
  const check = { mode: "check-author-profile", operation: "procedure.source.import", procedure_id: "sample", wire_version: 2 };
  await assert.rejects(controller.post(req, { ...check, payload: {} }), { code: "invalid_procedure_request" });
  await assert.rejects(controller.post(req, { ...check, procedure_id: "sample\n" }), { code: "invalid_procedure_request" });
  await assert.rejects(controller.post(req, { ...check, operation: "procedure.source.revise" }), { code: "invalid_procedure_request" });
  const { mode, ...target } = check;
  assert.deepEqual(await controller.post(req, check), { schema: "hub.procedure-author-profile.v1",
    namespace: "owned", store, ...target, selection: "owner-approval-needed" });
  substituted = true;
  await assert.rejects(controller.post(req, check), { code: "procedure_workspace_incompatible" });
  assert.deepEqual(calls, ["status", mode, mode]);
});
