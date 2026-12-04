import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  authorInputs, checkAuthorProfile, finishProcedure, parseCatalog, parsePublication, publicationInputs, readPendingProcedureCommands,
  readProcedure, readProcedureAccess, readPublicationEligibility, readPublicationPage, readRetainedFile, readRetainedTextPreview,
  readSelectedPublication, readSourceHistory, reviewProcedure, storePendingProcedureCommands,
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

test("prospective author access checks separate exact operations and rejects a substituted owner", async () => {
  const calls = [];
  let scope = store;
  const next = { ...access, wireVersions: [1, 2] };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, options) => {
    const { mode, ...target } = JSON.parse(options.body);
    assert.equal(mode, "check-author-profile");
    calls.push(target);
    return Response.json({ schema: "hub.procedure-author-profile.v1", namespace: access.namespace, store: scope, ...target,
      selection: target.operation === "procedure.source.create" ? "profile-selected" : "owner-approval-needed" });
  };
  try {
    assert.deepEqual(await checkAuthorProfile(next, "create", "sample"),
      { mode: "create", procedureId: "sample", selection: "profile-selected" });
    assert.deepEqual(await checkAuthorProfile(access, "import", "sample"),
      { mode: "import", procedureId: "sample", selection: "owner-approval-needed" });
    scope = { ...store, dataset_epoch: "another-epoch" };
    await assert.rejects(checkAuthorProfile(next, "import", "sample"), /owner scope changed/);
    await assert.rejects(checkAuthorProfile(next, "create", "sample\n"), /lowercase Procedure ID/);
    assert.deepEqual(calls, [
      { operation: "procedure.source.create", procedure_id: "sample", wire_version: 2 },
      { operation: "procedure.source.import", procedure_id: "sample", wire_version: 1 },
      { operation: "procedure.source.import", procedure_id: "sample", wire_version: 2 },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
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
      request_id: reviewId, duplicate: body.mode === "retry", result: { ...row, source_mode: "native", reconciliation: "native" },
    } });
  });
  const review = await reviewProcedure(access, operation, payload);
  assert.deepEqual(calls, [{ mode: "review", operation, payload }]);
  assert.equal((await finishProcedure(access, "apply", reviewId, review)).source.source_version, 1);
  assert.equal((await finishProcedure(access, "recover", reviewId, null)).recovered, true);
  const continued = await finishProcedure(access, "retry", reviewId, null);
  assert.equal(continued.recovered, false);
  assert.equal(continued.continued, true);
  assert.deepEqual(calls.slice(1), ["apply", "recover", "retry"].map(mode => ({ mode, review_id: reviewId })));
  wrongOperation = true;
  await assert.rejects(finishProcedure(access, "apply", reviewId, review), /Unexpected/);
  await assert.rejects(finishProcedure(access, "recover", "f".repeat(64), null), /exact retained review ID/);
  issueUnconfirmed = true;
  await assert.rejects(finishProcedure(access, "recover", reviewId, null), /continue the original Apply/);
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

const nextAccess = { ...access, wireVersions: [1, 2], recoveryScope: "d".repeat(64) };

function uploaded(name = "new-original") {
  return { file: new File(["Revised original"], `${name}.txt`), name, mediaType: "text/plain",
    origin: { repository: "", revision: "", path: "" } };
}

const title = { title: "Review SOP", summary: "Use retained input." };

const retainedSource = { ...row, semanticContent: { id: "urn:test:normative-source" },
  displayMetadata: title, originalAuthor: "urn:test:author", instructions: [], originals: [
    { name: "retain-me", artifact: instructionRef, origin: null },
    { name: "retire-me", artifact: { ...instructionRef, sha256: "e".repeat(64) }, origin: null },
  ] };

const revise = (extra = {}) => put({ mode: "revise", retainedSource, displayMetadata: title,
  originalReplacement: ["retain-me"], originals: [uploaded()], ...extra });

test("v2 author, import and revise retain owner metadata and exact original refs", async () => {
  const created = await authorInputs(nextAccess, put({ mode: "create", displayMetadata: title }));
  assert.equal(created.wireVersion, 2);
  assert.deepEqual(created.payload.display_metadata, title);
  const imported = await authorInputs(nextAccess, put({ displayMetadata: title, originals: [uploaded()] }));
  assert.equal(imported.wireVersion, 2);
  assert.equal(imported.payload.originals[0].name, "new-original");
  assert.deepEqual(imported.payload.display_metadata, title);
  const revised = await authorInputs(nextAccess, revise({ displayMetadata: { title: "Updated SOP" } }));
  assert.equal(revised.wireVersion, 2);
  assert.deepEqual(revised.payload.display_metadata, { title: "Updated SOP" });
  assert.deepEqual(revised.payload.source_ref, sourceRef);
  assert.deepEqual(revised.payload.originals, { choice: "replace", asserted_original_author: "urn:test:original-author", entries: [
    { action: "retain", name: "retain-me", artifact: instructionRef },
    { action: "upload", name: "new-original", media_type: "text/plain", content_base64: "UmV2aXNlZCBvcmlnaW5hbA==" },
  ] });
  const kept = await authorInputs(nextAccess, revise({ originalReplacement: undefined, originals: [] }));
  assert.equal(kept.payload.display_metadata, null);
  assert.deepEqual(kept.payload.originals, { choice: "keep" });
});

test("v2 authoring rejects wrong original scope, unsupported revision paths and missing titles", async () => {
  await assert.rejects(authorInputs(access, revise()), /Procedure v2/);
  await assert.rejects(authorInputs(nextAccess, revise({ originalReplacement: ["unrelated"] })), /exact retained revision/);
  await assert.rejects(authorInputs(nextAccess, revise({ originals: [uploaded("retain-me")] })), /distinct names/);
  await assert.rejects(authorInputs(nextAccess, revise({ retainedSource: { ...retainedSource, source_mode: "native" } })), /Only imported/);
  await assert.rejects(authorInputs(nextAccess, put({ mode: "create", displayMetadata: { title: "  " } })), /Enter a title/);
});

test("v2 catalog and sealed review refuse downgrade, while pure lookup reads a legacy or newer receipt", async t => {
  const modeData = { schema: "hub.procedure-workspace.v1", mode: "local", csrf: access.csrf,
    namespace: access.namespace, store, wire_versions: [1, 2], recovery_scope: nextAccess.recoveryScope };
  const catalog = { rows: [{ ...row, display_metadata: title, recorded_at_ms: 100 }], next_cursor: null };
  const payload = { procedure_id: row.procedure_id };
  let reviewWire = 2;
  let resultWire = 2;
  let duplicate = false;
  let absent = false;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    if (!options.method) return Response.json(modeData);
    const body = JSON.parse(options.body);
    if (body.mode === "read") {
      assert.equal(body.wire_version, 2);
      return Response.json({ schema: "hub.procedure-workspace-result.v1", result: {
        schema: "procedure.query-result.v2", namespace: access.namespace, store, request_id: reviewId,
        operation: body.operation, data: catalog,
      } });
    }
    if (body.mode === "review") {
      assert.equal(body.wire_version, 2);
      return Response.json({ schema: "hub.procedure-review.v1", review: {
        id: reviewId, request_id: reviewId, operation: body.operation, namespace: access.namespace, store,
        wire_version: reviewWire, command_sha256: "a".repeat(64), expires_at_ms: 2000, payload, attachments: [],
      } });
    }
    assert.deepEqual(Object.keys(body).sort(), ["mode", "review_id"]);
    if (absent) return Response.json({ error: "procedure_original_result_absent" }, { status: 404 });
    return Response.json({ schema: "hub.procedure-workspace-result.v1", result: {
      schema: `procedure.result.v${resultWire}`, operation: "procedure.source.revise", namespace: access.namespace,
      store, request_id: reviewId, duplicate, result: resultWire === 2 ? catalog.rows[0] : row,
    } });
  });
  const owner = await readProcedureAccess();
  assert.equal(owner.recoveryScope, nextAccess.recoveryScope);
  const list = await readProcedure(owner, "procedure.source.catalog", { limit: 20, cursor: null }, undefined, 2);
  assert.deepEqual(parseCatalog(list, 2).rows[0].displayMetadata, title);
  assert.throws(() => parseCatalog({ ...catalog, rows: [row] }, 2), /Unexpected/);
  const review = await reviewProcedure(owner, "procedure.source.revise", payload, undefined, 2);
  assert.equal(review.wire_version, 2);
  assert.equal((await finishProcedure(owner, "apply", reviewId, review)).source.displayMetadata.title, title.title);
  resultWire = 1;
  await assert.rejects(finishProcedure(owner, "apply", reviewId, review), /Unexpected/);
  assert.equal((await finishProcedure(owner, "recover", reviewId, null)).recovered, true);
  duplicate = true;
  await assert.rejects(finishProcedure(owner, "recover", reviewId, null), /Unexpected/);
  absent = true;
  await assert.rejects(finishProcedure(owner, "recover", reviewId, null), /no committed result visible/);
  reviewWire = 1;
  await assert.rejects(reviewProcedure(owner, "procedure.source.revise", payload, undefined, 2), /Unexpected/);
});

test("only scoped opaque pending command selectors persist, surviving a fresh CSRF token", () => {
  const disk = new Map();
  const browser = { getItem: k => disk.get(k), setItem: (k, v) => disk.set(k, v), removeItem: k => disk.delete(k) };
  const pending = [{ id: reviewId, procedureId: "test-sop", proof: "never-save-this" }];
  storePendingProcedureCommands(browser, nextAccess, pending);
  assert.doesNotMatch([...disk.values()][0], /never-save-this|fixture-csrf/);
  assert.deepEqual(readPendingProcedureCommands(browser, { ...nextAccess, csrf: "fresh-session-token" }), [
    { id: reviewId, procedureId: "test-sop" },
  ]);
  assert.deepEqual(readPendingProcedureCommands(browser, { ...nextAccess, recoveryScope: "e".repeat(64) }, true), []);
  assert.equal(disk.size, 0);
});

test("publication discovery, exact read and eligibility independently bind the selected source and executable", async t => {
  const pin = { process_id: "inspect", process_version: "inspect-v1", compilation_hash: "d".repeat(64) };
  const manifest = { content_hash: "e".repeat(64), media_type: "application/json", byte_length: 503 };
  const binding = { ...sourceRef, revisionId: "urn:test:publication:1", sha256: "f".repeat(64) };
  const listed = { procedure_id: row.procedure_id, source_ref: sourceRef, next_cursor: null,
    rows: [{ binding_ref: binding, pin, manifest, published_at_ms: 1200 }] };
  const published = { binding_ref: binding, binding: { schema: "procedure.publication.v1", namespace: access.namespace,
    procedure_id: row.procedure_id, source_ref: sourceRef, pin, manifest, published_at_ms: 1200, manifest_input: "manifest",
    manifest_schema_ref: { id: "urn:test:schema", sha256: "e".repeat(64) } } };
  let listedSource = sourceRef;
  let returnedBinding = binding;
  let eligibility = "eligible";
  let generation = "1".repeat(64);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    assert.equal(body.mode, "read");
    const { operation, payload } = body;
    if (operation === "procedure.publication.get") {
      assert.equal(body.wire_version, undefined);
      assert.deepEqual(payload, { procedure_id: row.procedure_id, source_ref: sourceRef, pin });
      return fetched(operation, { ...published, binding_ref: returnedBinding });
    }
    assert.equal(body.wire_version, 2);
    const data = operation === "procedure.publication.list" ? { ...listed, source_ref: listedSource }
      : { binding_ref: returnedBinding, source_ref: sourceRef, procedure_id: row.procedure_id, pin,
        observed_at_ms: 1234, eligibility, selection_digest: generation };
    return Response.json({ schema: "hub.procedure-workspace-result.v1", result: {
      schema: "procedure.query-result.v2", namespace: access.namespace, store, request_id: reviewId, operation, data,
    } });
  });
  const list = await readPublicationPage(nextAccess, row, null);
  assert.deepEqual(list.rows, [{ bindingRef: binding, pin, manifest, publishedAtMs: 1200 }]);
  assert.equal((await readSelectedPublication(nextAccess, row, list.rows[0])).version, "inspect-v1");
  assert.deepEqual(await readPublicationEligibility(nextAccess, row, list.rows[0]), { state: "eligible", observedAtMs: 1234 });
  assert.deepEqual(calls.at(-1).payload, { procedure_id: row.procedure_id, source_ref: sourceRef, binding_ref: binding, pin });
  eligibility = "source_superseded";
  generation = null;
  assert.deepEqual(await readPublicationEligibility(nextAccess, row, list.rows[0]), { state: "source_superseded", observedAtMs: 1234 });
  returnedBinding = { ...binding, sha256: "c".repeat(64) };
  await assert.rejects(readSelectedPublication(nextAccess, row, list.rows[0]), /did not confirm/);
  await assert.rejects(readPublicationEligibility(nextAccess, row, list.rows[0]), /did not confirm/);
  listedSource = { ...sourceRef, sha256: "b".repeat(64) };
  await assert.rejects(readPublicationPage(nextAccess, row, null), /exact source revision/);
});

test("retained Markdown preview keeps markup as text and rejects media or digest substitution", async t => {
  const text = "# Fixture\n<script>opaque</script>\n![image](https://example.invalid/image.png)";
  const bytes = Buffer.from(text);
  const markdown = { ...instructionRef, sha256: createHash("sha256").update(bytes).digest("hex"),
    byteLength: bytes.length, mediaType: "text/markdown" };
  let altered = false;
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    calls++;
    assert.deepEqual(JSON.parse(options.body).payload, { procedure_id: row.procedure_id, source_ref: sourceRef, artifact: markdown });
    return fetched("procedure.file.get", { artifact: markdown,
      content_base64: (altered ? Buffer.alloc(bytes.length) : bytes).toString("base64") });
  });
  assert.deepEqual(await readRetainedTextPreview(access, row, markdown), { artifact: markdown, text, truncated: false });
  assert.equal(calls, 1);
  await assert.rejects(readRetainedTextPreview(access, row, { ...markdown, mediaType: "application/pdf" }), /available to download/);
  assert.equal(calls, 1);
  altered = true;
  await assert.rejects(readRetainedTextPreview(access, row, markdown), /did not confirm/);
});
