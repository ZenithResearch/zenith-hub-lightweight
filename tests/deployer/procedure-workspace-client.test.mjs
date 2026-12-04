import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  authorInputs, finishProcedure, parsePublication, publicationInputs, readProcedure, readRetainedFile, readSourceHistory, reviewProcedure,
} from "../../src/components/hub/procedures/procedure-client.ts";
import { editableSop, emptySopContent, updateSopFields } from "../../src/vendor/zenith-ui/Procedures/SopContent.ts";

const store = { store_id: "fixture-store", dataset_epoch: "fixture-dataset", activation_id: "fixture-activation" };
const access = { csrf: "fixture-csrf", namespace: "fixture", store, maxBytes: 1024 * 1024 };
const reviewId = "1".repeat(48);
const sourceRef = { id: "urn:test:procedure", revisionId: "urn:test:procedure:1",
  sha256: "a".repeat(64), byteLength: 153, mediaType: "application/ld+json" };
const instructionRef = { id: "urn:test:instruction", revisionId: "urn:test:instruction:1",
  sha256: createHash("sha256").update(Buffer.from([0x61, 0, 0x62])).digest("hex"), byteLength: 3, mediaType: "text/plain" };
const row = { procedure_id: "test-sop", source_mode: "imported", reconciliation: "reconciled",
  source_version: 1, source_ref: sourceRef };
const put = (overrides = {}) => ({ mode: "import", procedureId: row.procedure_id,
  content: JSON.stringify({ id: "urn:test:normative-source", rules: ["Review this entry."] }),
  assertedAuthor: "urn:test:original-author", originals: [], instructions: [], keepInstructions: true, ...overrides });
const fetched = (operation, data, scope = store) => Response.json({
  schema: "hub.procedure-workspace-result.v1",
  result: { schema: "procedure.query-result.v1", namespace: access.namespace, store: scope,
    request_id: "fixture-request", operation, data },
});

test("import encodes bounded original bytes, instruction assignments and asserted provenance", async () => {
  const original = { file: new File([new Uint8Array([0x00, 0xff, 0x0a])], "original.pdf"), name: "archive",
    mediaType: "application/pdf", origin: { repository: "urn:test:archive", revision: "r2", path: "files/sop.pdf" } };
  const instruction = { file: new File(["Review"], "instructions.txt"), name: "review-notes",
    mediaType: "text/plain", role: "reviewer", stepIds: "read, inspect", resources: "retained.notes" };
  const draft = put({ originals: [original], instructions: [instruction] });
  const result = await authorInputs(access, draft);
  assert.deepEqual(result, {
    operation: "procedure.source.import", payload: {
      procedure_id: row.procedure_id, semantic_content: JSON.parse(draft.content),
      instructions: [{ name: "review-notes", media_type: "text/plain", content_base64: "UmV2aWV3",
        role: "reviewer", step_ids: ["read", "inspect"], resource_requirements: ["retained.notes"] }],
      originals: [{ name: "archive", media_type: "application/pdf", content_base64: "AP8K", origin: original.origin }],
      asserted_original_author: "urn:test:original-author",
    },
  });
  await assert.rejects(authorInputs({ ...access, maxBytes: 10 }, draft), /too large/);
  await assert.rejects(authorInputs(access, put()), /needs one to 64/);
});

test("revision retains exact instruction references and fails on a substituted owner scope", async t => {
  const source = { ...row, semanticContent: JSON.parse(put().content), instructions: [{ name: "old-notes", artifact: instructionRef, role: "reviewer",
    step_ids: ["inspect"], resource_requirements: [] }] };
  const draft = put({ mode: "revise", retainedSource: source });
  let current = store;
  t.mock.method(globalThis, "fetch", async (_path, options) => {
    assert.deepEqual(JSON.parse(options.body), { mode: "read", operation: "procedure.file.get", payload: {
      procedure_id: row.procedure_id, source_ref: sourceRef, artifact: instructionRef,
    } });
    return fetched("procedure.file.get", { artifact: instructionRef, content_base64: "YQBi" }, current);
  });
  const revision = await authorInputs(access, draft);
  assert.equal(revision.operation, "procedure.source.revise");
  assert.deepEqual(revision.payload.source_ref, sourceRef);
  assert.deepEqual(revision.payload.instructions, [{ name: "old-notes", media_type: "text/plain",
    content_base64: "YQBi", role: "reviewer", step_ids: ["inspect"], resource_requirements: [] }]);
  current = { ...store, activation_id: "another-activation" };
  await assert.rejects(authorInputs(access, draft), /owner scope changed/);
  assert.deepEqual((await authorInputs(access, { ...draft, keepInstructions: false })).payload.instructions, []);
  await assert.rejects(authorInputs(access, { ...draft, keepInstructions: false,
    content: JSON.stringify({ ...source.semanticContent, id: "urn:test:replaced" }),
  }), /keep the existing SOP identity/);
});

test("structured edits preserve schema values and explicitly ordered core fields", () => {
  const before = { ...JSON.parse(emptySopContent), id: "urn:test:procedure", applicability: ["urn:test:topic"],
    inputSchema: { type: "object", properties: { item: { type: "string" } } }, outcomes: false,
    rules: ["First", "Second\nline"], actions: [{ operation: "urn:test:review", meaning: "Review" },
      { operation: "urn:test:record", meaning: "Record" }] };
  const text = JSON.stringify(before);
  const after = editableSop(updateSopFields(text, { rules: [...before.rules].reverse(), actions: [...before.actions].reverse() }));
  assert.deepEqual(after, { ...before, rules: ["Second\nline", "First"], actions: [...before.actions].reverse() });
  assert.equal(editableSop('{"rules":1}'), null);
  assert.throws(() => updateSopFields("{malformed", { id: "urn:test:replaced" }), /not editable/);
});

test("source history uses the original Procedure and exact scoped cursor", async t => {
  const newer = { ...row, source_version: 2, source_ref: {
    ...sourceRef, revisionId: "urn:test:procedure:2", sha256: "d".repeat(64),
  } };
  const calls = [];
  let rows = [row];
  let next = "exact-cursor";
  t.mock.method(globalThis, "fetch", async (_path, options) => {
    calls.push(JSON.parse(options.body));
    return fetched("procedure.source.history", { rows, next_cursor: next });
  });
  const first = await readSourceHistory(access, row.procedure_id, null, 0);
  assert.deepEqual(first, { rows: [row], nextCursor: "exact-cursor" });
  rows = [newer];
  next = null;
  assert.deepEqual(await readSourceHistory(access, row.procedure_id, first.nextCursor, row.source_version),
    { rows: [newer], nextCursor: null });
  assert.deepEqual(calls, [null, "exact-cursor"].map(cursor => ({
    mode: "read", operation: "procedure.source.history", payload: { procedure_id: row.procedure_id, cursor, limit: 20 },
  })));
  rows = [row];
  await assert.rejects(readSourceHistory(access, row.procedure_id, first.nextCursor, row.source_version), /different Procedure or revision range/);
  rows = [{ ...newer, procedure_id: "other" }];
  await assert.rejects(readSourceHistory(access, row.procedure_id, first.nextCursor, row.source_version), /different Procedure or revision range/);
});

test("retained downloads return exact bytes only after reference, canonical encoding and digest checks", async t => {
  let artifact = instructionRef;
  let encoded = "YQBi";
  t.mock.method(globalThis, "fetch", async (_path, options) => {
    assert.deepEqual(JSON.parse(options.body), { mode: "read", operation: "procedure.file.get", payload: {
      procedure_id: row.procedure_id, source_ref: sourceRef, artifact: instructionRef,
    } });
    return fetched("procedure.file.get", { artifact, content_base64: encoded });
  });
  assert.deepEqual((await readRetainedFile(access, row, instructionRef)).bytes, Uint8Array.of(0x61, 0, 0x62));
  encoded = "YQBh";
  await assert.rejects(readRetainedFile(access, row, instructionRef), /exact retained file/);
  encoded = "YQB!";
  await assert.rejects(readRetainedFile(access, row, instructionRef), /exact retained file/);
  encoded = "YQBi";
  artifact = { ...instructionRef, revisionId: "urn:test:instruction:other" };
  await assert.rejects(readRetainedFile(access, row, instructionRef), /exact retained file/);
});

test("sealed review, apply, recovery and explicit retry keep exact IDs and reject cross-operation results", async t => {
  const operation = "procedure.source.create";
  const payload = { procedure_id: row.procedure_id, semantic_content: {}, instructions: [] };
  let wrongOperation = false;
  let issueUnconfirmed = false;
  const calls = [];
  t.mock.method(globalThis, "fetch", async (pathname, options) => {
    assert.equal(pathname, "/api/procedures");
    assert.equal(options.headers["X-Zenith-CSRF"], access.csrf);
    const body = JSON.parse(options.body);
    calls.push(body);
    if (body.mode === "review") return Response.json({ schema: "hub.procedure-review.v1", review: {
      id: reviewId, request_id: reviewId, operation, namespace: access.namespace, store,
      command_sha256: "c".repeat(64), expires_at_ms: 20000, payload, attachments: [],
    } });
    if (issueUnconfirmed) return Response.json({ error: "procedure_original_issue_unconfirmed" }, { status: 409 });
    return Response.json({ schema: "hub.procedure-workspace-result.v1", result: { schema: "procedure.result.v1",
      operation: wrongOperation ? "procedure.source.revise" : operation, namespace: access.namespace, store,
      request_id: reviewId, duplicate: body.mode === "recover", result: { ...row, source_mode: "native", reconciliation: "native" },
    } });
  });
  const review = await reviewProcedure(access, operation, payload);
  assert.deepEqual(calls, [{ mode: "review", operation, payload }]);
  assert.equal((await finishProcedure(access, "apply", reviewId, review)).source.source_version, 1);
  assert.equal((await finishProcedure(access, "recover", reviewId, null)).recovered, true);
  assert.equal((await finishProcedure(access, "retry", reviewId, null)).recovered, true);
  assert.deepEqual(calls.slice(1), ["apply", "recover", "retry"].map(mode => ({ mode, review_id: reviewId })));
  wrongOperation = true;
  await assert.rejects(finishProcedure(access, "apply", reviewId, review), /Unexpected/);
  await assert.rejects(finishProcedure(access, "recover", "f".repeat(64), null), /exact retained review ID/);
  issueUnconfirmed = true;
  await assert.rejects(finishProcedure(access, "recover", reviewId, null), /Retry original Apply using this same review ID/);
  assert.deepEqual(calls.at(-1), { mode: "recover", review_id: reviewId });
});

test("a publication uses the selected source ref and yields the existing Frank origin selection", async t => {
  const pin = { process_id: "inspect", process_version: "inspect-v1", compilation_hash: "d".repeat(64) };
  const selectors = { pin, draft_revision: 4, expected_process_version: 3, draft_sha256: "c".repeat(64),
    manifest: { content_hash: "e".repeat(64), media_type: "application/json", byte_length: 503 }, manifest_input: "manifest" };
  const payload = publicationInputs(row, JSON.stringify(selectors), true);
  assert.equal(payload.source_ref, sourceRef);
  assert.throws(() => publicationInputs({ ...row, reconciliation: "unreconciled" }, JSON.stringify(selectors), true), /Reconcile/);
  const published = { binding_ref: { ...sourceRef, revisionId: "urn:test:publication:1", sha256: "f".repeat(64) },
    binding: { schema: "procedure.publication.v1", namespace: access.namespace, ...payload,
      manifest_schema_ref: { id: "urn:test:schema", sha256: "e".repeat(64) } } };
  t.mock.method(globalThis, "fetch", async () => fetched("procedure.publication.get", published));
  const exact = publicationInputs(row, JSON.stringify({ pin }), false);
  const lookup = await readProcedure(access, "procedure.publication.get", exact);
  const receipt = parsePublication(lookup, access, exact);
  assert.deepEqual(receipt.selection, { runtime_store: store, namespace: access.namespace, procedure_id: row.procedure_id,
    source_ref: sourceRef, publication_ref: published.binding_ref, pin,
    manifest: selectors.manifest, manifest_input: selectors.manifest_input, manifest_schema_ref: published.binding.manifest_schema_ref });
  assert.throws(() => parsePublication(lookup, access, { ...exact, source_ref: { ...sourceRef, sha256: "9".repeat(64) } }), /Unexpected/);
});
