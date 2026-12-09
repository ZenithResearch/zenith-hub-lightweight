import type {
  ProcedureAttachmentDraft, ProcedureAuthor, ProcedureDisplayMetadata, ProcedureFileRef, ProcedureInstruction, ProcedureJSON,
  ProcedurePendingCommand,
  ProcedureOrigin, ProcedurePublication, ProcedurePublicationEligibility, ProcedurePublicationSummary, ProcedureReceipt,
  ProcedureReview, ProcedureRuntimePin, ProcedureSource, ProcedureTextPreview,
  ProcedureSourceSummary, ProcedureStore, ProcedureWriteOperation,
} from "@/vendor/zenith-ui/Procedures/ProcedureTypes";
import type { ProcedureAuthorProfile } from "@/vendor/zenith-ui/Procedures/ProcedureWorkspace";

const ENDPOINT = "/api/procedures";
const MAX_HTTP_BYTES = 1024 * 1024;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const KEY = /^[a-z][a-z0-9._-]{0,63}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const REVIEW_ID = /^[a-f0-9]{48}$/;
const URI = /^[A-Za-z][A-Za-z0-9+.-]*:[^\s]+$/;
const MEDIA_TYPE = /^[A-Za-z0-9.+-]+\/[A-Za-z0-9.+-]+$/;
const WRITE_OPERATIONS = new Set<ProcedureWriteOperation>([
  "procedure.source.create", "procedure.source.import", "procedure.source.revise",
  "procedure.source.reconcile", "procedure.publish",
]);
const encoder = new TextEncoder();
const validInteger = (value: unknown, min = 1, max = Number.MAX_SAFE_INTEGER): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
const hasPattern = (value: unknown, pattern: RegExp): value is string =>
  typeof value === "string" && pattern.test(value) && value === value.trim();

type ReadOperation = "procedure.source.catalog" | "procedure.source.get" | "procedure.source.history"
  | "procedure.file.get" | "procedure.publication.get" | "procedure.publication.list" | "procedure.publication.eligibility";
type Operation = ReadOperation | ProcedureWriteOperation;
type WireVersion = 1 | 2;
export type ProcedureAccess = { csrf: string; namespace: string; store: ProcedureStore; maxBytes: number;
  wireVersions?: WireVersion[]; recoveryScope?: string };
export const PROCEDURE_PENDING_STORAGE_KEY = "zenith.sop.pending.v1";
const MAX_PENDING_BYTES = 24 * 1024;
export class ProcedureOwnerChanged extends Error {}
export class ProcedurePermissionDenied extends ProcedureOwnerChanged {}
export class ProcedureRetryAvailable extends Error {}
export class ProcedureReviewExpired extends Error {}

function object(value: unknown): ProcedureJSON {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw Error("Unexpected Procedure response.");
  return value as ProcedureJSON;
}

function requireValue(condition: unknown, message = "Unexpected Procedure response."): asserts condition {
  if (!condition) throw Error(message);
}

function sameKeys(value: ProcedureJSON, keys: string[]) {
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function store(value: unknown): ProcedureStore {
  const v = object(value);
  requireValue(sameKeys(v, ["store_id", "dataset_epoch", "activation_id"])
    && typeof v.store_id === "string" && typeof v.dataset_epoch === "string" && typeof v.activation_id === "string");
  return { store_id: v.store_id, dataset_epoch: v.dataset_epoch, activation_id: v.activation_id };
}

export function procedureScope(access: ProcedureAccess) {
  return JSON.stringify([access.namespace, access.store.store_id, access.store.dataset_epoch, access.store.activation_id]);
}

export function supportsProcedureV2(access: ProcedureAccess) {
  return access.wireVersions?.includes(2) ?? false;
}

export function readPendingProcedureCommands(storage: Storage, access: ProcedureAccess | null, clearMismatch = false): ProcedurePendingCommand[] {
  try {
    const raw = storage.getItem(PROCEDURE_PENDING_STORAGE_KEY);
    if (!raw) return [];
    requireValue(access?.recoveryScope && raw.length <= MAX_PENDING_BYTES);
    const value = object(JSON.parse(raw));
    requireValue(sameKeys(value, ["scope", "commands"]) && value.scope === access.recoveryScope && Array.isArray(value.commands));
    const entries = value.commands.map(item => {
      const row = object(item);
      requireValue(sameKeys(row, ["id", "procedureId"]) && hasPattern(row.id, REVIEW_ID) && hasPattern(row.procedureId, KEY));
      return { id: row.id, procedureId: row.procedureId };
    });
    requireValue(new Set(entries.map(row => row.id)).size === entries.length);
    return entries;
  } catch {
    if (clearMismatch) {
      try { storage.removeItem(PROCEDURE_PENDING_STORAGE_KEY); } catch { /* Storage can be unavailable. */ }
    }
    return [];
  }
}

export function storePendingProcedureCommands(storage: Storage, access: ProcedureAccess | null, commands: ProcedurePendingCommand[]) {
  if (!access?.recoveryScope) return;
  if (!commands.length) {
    if (readPendingProcedureCommands(storage, access).length) storage.removeItem(PROCEDURE_PENDING_STORAGE_KEY);
    return;
  }
  const value = JSON.stringify({ scope: access.recoveryScope,
    commands: commands.map(({ id, procedureId }) => ({ id, procedureId })) });
  requireValue(value.length <= MAX_PENDING_BYTES, "Check retained SOP actions before starting another action.");
  storage.setItem(PROCEDURE_PENDING_STORAGE_KEY, value);
}

function verifyScope(access: ProcedureAccess, value: ProcedureJSON) {
  const actual = store(value.store);
  if (value.namespace !== access.namespace || procedureScope({ ...access, store: actual }) !== procedureScope(access)) {
    throw new ProcedureOwnerChanged("The Procedure owner scope changed. Refresh status before continuing.");
  }
}

function reference(value: unknown): ProcedureFileRef {
  const v = object(value);
  requireValue(sameKeys(v, ["id", "revisionId", "sha256", "byteLength", "mediaType"])
    && hasPattern(v.id, URI) && v.id.length <= 384 && hasPattern(v.revisionId, URI) && v.revisionId.length <= 384
    && hasPattern(v.sha256, SHA256) && validInteger(v.byteLength, 0, 2 * MAX_HTTP_BYTES)
    && hasPattern(v.mediaType, MEDIA_TYPE) && v.mediaType.length <= 128);
  return { id: v.id, revisionId: v.revisionId, sha256: v.sha256, byteLength: v.byteLength, mediaType: v.mediaType };
}

export function matchesRef(a: ProcedureFileRef, b: ProcedureFileRef) {
  return a.id === b.id && a.revisionId === b.revisionId && a.sha256 === b.sha256
    && a.byteLength === b.byteLength && a.mediaType === b.mediaType;
}

function sourceReference(value: unknown): ProcedureFileRef {
  const ref = reference(value);
  requireValue(ref.mediaType === "application/ld+json");
  return ref;
}

function displayMetadata(value: unknown): ProcedureDisplayMetadata | null {
  if (value === null) return null;
  const metadata = object(value);
  requireValue(sameKeys(metadata, metadata.summary === undefined ? ["title"] : ["title", "summary"])
    && typeof metadata.title === "string" && metadata.title.trim() === metadata.title && metadata.title.length > 0
    && Array.from(metadata.title).length <= 120 && !/[\u0000-\u001f\u007f]/.test(metadata.title)
    && (metadata.summary === undefined || typeof metadata.summary === "string" && Array.from(metadata.summary).length <= 1000),
  "Enter a title up to 120 characters and a summary up to 1,000 characters.");
  return { title: metadata.title, ...(typeof metadata.summary === "string" && { summary: metadata.summary }) };
}

function sourceSummary(value: unknown, wire: WireVersion = 1): ProcedureSourceSummary {
  const v = object(value);
  requireValue(hasPattern(v.procedure_id, KEY) && validInteger(v.source_version)
    && ((v.source_mode === "native" && v.reconciliation === "native")
      || (v.source_mode === "imported" && (v.reconciliation === "unreconciled" || v.reconciliation === "reconciled"))));
  const summary: ProcedureSourceSummary = { procedure_id: v.procedure_id, source_version: v.source_version, source_mode: v.source_mode,
    reconciliation: v.reconciliation, source_ref: sourceReference(v.source_ref) };
  if (wire === 1) return summary;
  requireValue(validInteger(v.recorded_at_ms));
  return { ...summary, displayMetadata: displayMetadata(v.display_metadata), recordedAtMs: v.recorded_at_ms };
}

function instruction(value: unknown): ProcedureInstruction {
  const v = object(value);
  requireValue(hasPattern(v.name, KEY) && hasPattern(v.role, KEY) && Array.isArray(v.step_ids)
    && v.step_ids.length <= 64 && v.step_ids.every(item => hasPattern(item, ID))
    && Array.isArray(v.resource_requirements) && v.resource_requirements.length <= 64
    && v.resource_requirements.every(item => typeof item === "string" && item.length > 0 && item.length <= 256));
  return { name: v.name, artifact: reference(v.artifact), role: v.role, step_ids: v.step_ids, resource_requirements: v.resource_requirements };
}

function readOrigin(value: unknown): ProcedureOrigin | null {
  if (value === null) return null;
  const v = object(value);
  requireValue(hasPattern(v.repository, URI) && typeof v.revision === "string" && typeof v.path === "string");
  return { repository: v.repository, revision: v.revision, path: v.path };
}

export function parseSource(value: unknown, expected: ProcedureSourceSummary, access: ProcedureAccess): ProcedureSource {
  const v = object(value);
  const row = object(v.source);
  const provenance = object(row.provenance);
  const reconciliation = object(provenance.reconciliation);
  const summary = sourceSummary({ ...row, source_ref: v.source_ref, reconciliation: reconciliation.state });
  requireValue(row.schema === "procedure.source.v1" && row.namespace === access.namespace
    && summary.procedure_id === expected.procedure_id && summary.source_version === expected.source_version
    && matchesRef(summary.source_ref, expected.source_ref) && typeof provenance.authenticated_submitter === "string"
    && (provenance.asserted_original_author === null || typeof provenance.asserted_original_author === "string")
    && Array.isArray(row.imported_document_refs) && row.imported_document_refs.length <= 64
    && Array.isArray(row.instruction_refs) && row.instruction_refs.length <= 64);
  return {
    ...summary, displayMetadata: expected.displayMetadata, recordedAtMs: expected.recordedAtMs,
    semanticContent: object(row.semantic_content), authenticatedSubmitter: provenance.authenticated_submitter,
    originalAuthor: provenance.asserted_original_author,
    reconciliationEvidence: reconciliation.evidence_ref === null ? null : reference(reconciliation.evidence_ref),
    originals: row.imported_document_refs.map(item => {
      const entry = object(item);
      requireValue(hasPattern(entry.name, KEY));
      return { name: entry.name, artifact: reference(entry.artifact), origin: readOrigin(entry.origin) };
    }),
    instructions: row.instruction_refs.map(instruction),
  };
}

function pin(value: unknown) {
  const v = object(value);
  requireValue(sameKeys(v, ["process_id", "process_version", "compilation_hash"]) && hasPattern(v.process_id, ID)
    && hasPattern(v.process_version, ID) && hasPattern(v.compilation_hash, SHA256), "Enter the exact compiled Runtime pin.");
  return { process_id: v.process_id, process_version: v.process_version, compilation_hash: v.compilation_hash };
}

function artifact(value: unknown) {
  const v = object(value);
  requireValue(sameKeys(v, ["content_hash", "media_type", "byte_length"]) && hasPattern(v.content_hash, SHA256)
    && hasPattern(v.media_type, MEDIA_TYPE) && v.media_type.length <= 128 && validInteger(v.byte_length, 0, MAX_HTTP_BYTES),
  "Enter the exact retained manifest reference.");
  return { content_hash: v.content_hash, media_type: v.media_type, byte_length: v.byte_length };
}

export function parsePublication(value: unknown, access: ProcedureAccess, expected?: { procedure_id: string; source_ref: ProcedureFileRef; pin: ReturnType<typeof pin> }): ProcedurePublication {
  const v = object(value);
  const binding = object(v.binding);
  requireValue(binding.schema === "procedure.publication.v1" && binding.namespace === access.namespace
    && hasPattern(binding.procedure_id, KEY) && hasPattern(binding.manifest_input, ID));
  const sourceRef = sourceReference(binding.source_ref);
  const publicationRef = sourceReference(v.binding_ref);
  const compiled = pin(binding.pin);
  const schemaRef = object(binding.manifest_schema_ref);
  requireValue(sameKeys(schemaRef, ["id", "sha256"]) && hasPattern(schemaRef.id, URI) && hasPattern(schemaRef.sha256, SHA256));
  if (expected) {
    requireValue(expected.procedure_id === binding.procedure_id && matchesRef(expected.source_ref, sourceRef)
      && expected.pin.process_id === compiled.process_id && expected.pin.process_version === compiled.process_version
      && expected.pin.compilation_hash === compiled.compilation_hash);
  }
  return {
    sourceRef, publicationRef, version: compiled.process_version,
    selection: { runtime_store: access.store, namespace: access.namespace, procedure_id: binding.procedure_id,
      source_ref: sourceRef, publication_ref: publicationRef, pin: compiled, manifest: artifact(binding.manifest),
      manifest_input: binding.manifest_input, manifest_schema_ref: schemaRef },
  };
}

async function responseJSON(response: Response) {
  if (!response.ok) {
    if (response.status === 401) throw new ProcedureOwnerChanged("Procedure owner authentication changed. Refresh status before continuing.");
    if (response.status === 403) throw new ProcedurePermissionDenied("The Procedure owner denied this action. Refresh status before continuing.");
    const rejection: unknown = await response.json().catch(() => null);
    const code = rejection && typeof rejection === "object" && "error" in rejection ? rejection.error : null;
    if (code === "procedure_original_result_absent") throw Error("The owner has no committed result visible for this action. It may still be pending.");
    if (code === "procedure_read_only_recovery_unavailable") throw Error("Read-only result lookup requires a configured Procedure v2 owner.");
    if (code === "procedure_v2_unavailable") throw Error("The selected owner could not confirm Procedure v2. Refresh the owner status.");
    if (code === "procedure_original_issuer_changed") throw Error("The issuer changed. Check the original result with the current owner authority.");
    if (response.status === 409) {
      if (code === "procedure_review_expired") throw new ProcedureReviewExpired("This review expired before Apply. Review the action again.");
      if (code === "procedure_original_issue_unconfirmed") {
        throw new ProcedureRetryAvailable("The original authority issue could not be confirmed. Check the result or continue the original Apply when available.");
      }
      throw Error("The selected Procedure or review has changed.");
    }
    if (response.status === 413) throw Error("The Procedure request exceeds the upload limit.");
    if ([400, 422].includes(response.status)) throw Error("The Procedure owner rejected these inputs. Check the exact fields and try again.");
    if (response.status === 404) throw Error("The selected Procedure, publication or review was not retained in this scope.");
    throw Error("The Procedure owner did not confirm the request.");
  }
  return object(await response.json());
}

export async function readProcedureAccess(signal?: AbortSignal): Promise<ProcedureAccess | null> {
  const v = await responseJSON(await fetch(ENDPOINT, { cache: "no-store", signal }));
  requireValue(v.schema === "hub.procedure-workspace.v1");
  if (v.mode === "disabled") return null;
  requireValue(v.mode === "local" && typeof v.csrf === "string" && v.csrf.length > 0 && hasPattern(v.namespace, KEY));
  const maxBytes = v.max_request_bytes === undefined ? MAX_HTTP_BYTES : v.max_request_bytes;
  requireValue(validInteger(maxBytes, 1, MAX_HTTP_BYTES));
  const versions = v.wire_versions ?? [1];
  requireValue(Array.isArray(versions) && (versions.length === 1 || versions.length === 2)
    && versions[0] === 1 && (versions.length === 1 || versions[1] === 2)
    && (v.recovery_scope === undefined || versions.length === 2 && hasPattern(v.recovery_scope, SHA256)));
  return { csrf: v.csrf, namespace: v.namespace, store: store(v.store), maxBytes,
    wireVersions: versions as WireVersion[], ...(typeof v.recovery_scope === "string" && { recoveryScope: v.recovery_scope }) };
}

async function post(access: ProcedureAccess, body: ProcedureJSON, signal?: AbortSignal) {
  const raw = JSON.stringify(body);
  requireValue(encoder.encode(raw).byteLength <= access.maxBytes, "The request exceeds the upload limit. Remove some attachments or reduce the JSON.");
  return responseJSON(await fetch(ENDPOINT, {
    method: "POST", headers: { "Content-Type": "application/json", "X-Zenith-CSRF": access.csrf },
    body: raw, cache: "no-store", signal,
  }));
}

export async function checkAuthorProfile(access: ProcedureAccess, mode: ProcedureAuthorProfile["mode"],
  procedureId: string, signal?: AbortSignal): Promise<ProcedureAuthorProfile> {
  requireValue(hasPattern(procedureId, KEY), "Enter a lowercase Procedure ID.");
  const operation = mode === "create" ? "procedure.source.create" : "procedure.source.import";
  const wire = supportsProcedureV2(access) ? 2 : 1;
  const v = await post(access, { mode: "check-author-profile", operation, procedure_id: procedureId, wire_version: wire }, signal);
  requireValue(sameKeys(v, ["schema", "namespace", "store", "operation", "procedure_id", "wire_version", "selection"])
    && v.schema === "hub.procedure-author-profile.v1" && v.operation === operation && v.procedure_id === procedureId
    && v.wire_version === wire && (v.selection === "profile-selected" || v.selection === "owner-approval-needed"));
  verifyScope(access, v);
  return { mode, procedureId, selection: v.selection };
}

function runtimeResponse(v: ProcedureJSON, access: ProcedureAccess, schema: string, operation?: Operation) {
  requireValue(v.schema === "hub.procedure-workspace-result.v1");
  const result = object(v.result);
  verifyScope(access, result);
  requireValue(result.schema === schema && hasPattern(result.request_id, ID) && (!operation || result.operation === operation));
  return result;
}

export async function readProcedure(access: ProcedureAccess, operation: ReadOperation, payload: ProcedureJSON, signal?: AbortSignal, wire: WireVersion = 1) {
  requireValue(wire === 1 || supportsProcedureV2(access), "The selected owner does not support Procedure v2.");
  const v = await post(access, { mode: "read", operation, payload, ...(wire === 2 && { wire_version: 2 }) }, signal);
  return runtimeResponse(v, access, `procedure.query-result.v${wire}`, operation).data;
}

function parseSourcePage(value: unknown, wire: WireVersion = 1) {
  const v = object(value);
  requireValue(Array.isArray(v.rows) && v.rows.length <= 25
    && (v.next_cursor === null || hasPattern(v.next_cursor, /^[A-Za-z0-9_-]{1,2048}$/)));
  return { rows: v.rows.map(row => sourceSummary(row, wire)), nextCursor: v.next_cursor };
}

export function parseCatalog(value: unknown, wire: WireVersion = 1) {
  const page = parseSourcePage(value, wire);
  requireValue(new Set(page.rows.map(row => row.procedure_id)).size === page.rows.length);
  return page;
}

function matchesPin(a: ProcedureRuntimePin, b: ProcedureRuntimePin) {
  return a.process_id === b.process_id && a.process_version === b.process_version && a.compilation_hash === b.compilation_hash;
}

function sourceSelection(source: ProcedureSourceSummary) {
  return { procedure_id: source.procedure_id, source_ref: source.source_ref };
}

export async function readPublicationPage(access: ProcedureAccess, source: ProcedureSourceSummary, cursor: string | null, signal?: AbortSignal) {
  const value = object(await readProcedure(access, "procedure.publication.list", {
    ...sourceSelection(source), cursor, limit: 20,
  }, signal, 2));
  requireValue(sameKeys(value, ["procedure_id", "source_ref", "next_cursor", "rows"])
    && value.procedure_id === source.procedure_id && matchesRef(sourceReference(value.source_ref), source.source_ref)
    && Array.isArray(value.rows) && value.rows.length <= 20
    && (value.next_cursor === null || hasPattern(value.next_cursor, /^[A-Za-z0-9_-]{1,2048}$/)
      && value.next_cursor !== cursor && value.rows.length > 0), "Publication listing did not match this exact source revision.");
  const rows: ProcedurePublicationSummary[] = value.rows.map(item => {
    const row = object(item);
    requireValue(sameKeys(row, ["binding_ref", "pin", "manifest", "published_at_ms"])
      && validInteger(row.published_at_ms, 1, 8_640_000_000_000_000));
    return { bindingRef: sourceReference(row.binding_ref), pin: pin(row.pin),
      manifest: artifact(row.manifest), publishedAtMs: row.published_at_ms };
  });
  requireValue(new Set(rows.map(row => row.bindingRef.revisionId)).size === rows.length
    && new Set(rows.map(row => row.pin.process_version)).size === rows.length);
  return { rows, nextCursor: value.next_cursor };
}

export async function readSelectedPublication(access: ProcedureAccess, source: ProcedureSourceSummary,
  selected: ProcedurePublicationSummary, signal?: AbortSignal) {
  const request = { ...sourceSelection(source), pin: selected.pin };
  const response = await readProcedure(access, "procedure.publication.get", request, signal);
  const publication = parsePublication(response, access, request);
  const binding = object(object(response).binding);
  const manifest = artifact(binding.manifest);
  requireValue(matchesRef(publication.publicationRef, selected.bindingRef) && binding.published_at_ms === selected.publishedAtMs
    && manifest.content_hash === selected.manifest.content_hash && manifest.media_type === selected.manifest.media_type
    && manifest.byte_length === selected.manifest.byte_length,
  "The owner did not confirm the selected publication.");
  return publication;
}

export async function readPublicationEligibility(access: ProcedureAccess, source: ProcedureSourceSummary,
  selected: ProcedurePublicationSummary, signal?: AbortSignal): Promise<ProcedurePublicationEligibility> {
  const data = object(await readProcedure(access, "procedure.publication.eligibility", {
    ...sourceSelection(source), pin: selected.pin, binding_ref: selected.bindingRef,
  }, signal, 2));
  const state = data.eligibility;
  requireValue(sameKeys(data, ["procedure_id", "source_ref", "pin", "binding_ref", "eligibility", "selection_digest", "observed_at_ms"])
    && data.procedure_id === source.procedure_id && matchesRef(sourceReference(data.source_ref), source.source_ref)
    && matchesRef(sourceReference(data.binding_ref), selected.bindingRef) && matchesPin(pin(data.pin), selected.pin)
    && (state === "eligible" || state === "source_superseded" || state === "selection_unavailable" || state === "selection_mismatch")
    && (state === "eligible" || state === "selection_mismatch" ? hasPattern(data.selection_digest, SHA256) : data.selection_digest === null)
    && validInteger(data.observed_at_ms, 1, 8_640_000_000_000_000),
  "The owner did not confirm eligibility for the selected publication.");
  return { state, observedAtMs: data.observed_at_ms };
}

export async function readSourceHistory(
  access: ProcedureAccess, procedureId: string, cursor: string | null, afterRevision: number, signal?: AbortSignal,
) {
  const page = parseSourcePage(await readProcedure(access, "procedure.source.history", {
    procedure_id: procedureId, cursor, limit: 20,
  }, signal));
  let prior = afterRevision;
  for (const row of page.rows) {
    requireValue(row.procedure_id === procedureId && row.source_version > prior,
      "The owner returned history for a different Procedure or revision range.");
    prior = row.source_version;
  }
  requireValue(!page.nextCursor || page.rows.length > 0 && page.nextCursor !== cursor);
  return page;
}

export async function reviewProcedure(access: ProcedureAccess, operation: ProcedureWriteOperation, payload: ProcedureJSON,
  signal?: AbortSignal, wire: WireVersion = 1): Promise<ProcedureReview> {
  requireValue(wire === 1 || supportsProcedureV2(access), "The selected owner does not support Procedure v2.");
  const v = await post(access, { mode: "review", operation, payload, ...(wire === 2 && { wire_version: 2 }) }, signal);
  requireValue(v.schema === "hub.procedure-review.v1");
  const r = object(v.review);
  verifyScope(access, r);
  const previewPayload = object(r.payload);
  requireValue(r.operation === operation && (r.wire_version ?? 1) === wire && hasPattern(r.id, REVIEW_ID) && r.request_id === r.id
    && hasPattern(previewPayload.procedure_id, KEY) && previewPayload.procedure_id === payload.procedure_id
    && hasPattern(r.command_sha256, SHA256) && validInteger(r.expires_at_ms, 1, 8_640_000_000_000_000)
    && Array.isArray(r.attachments) && r.attachments.length <= 128);
  const attachments = r.attachments.map(item => {
    const a = object(item);
    requireValue(typeof a.kind === "string" && hasPattern(a.name, KEY) && hasPattern(a.media_type, MEDIA_TYPE)
      && validInteger(a.byte_length, 0, MAX_HTTP_BYTES) && hasPattern(a.sha256, SHA256));
    return { kind: a.kind, name: a.name, media_type: a.media_type, byte_length: a.byte_length, sha256: a.sha256 };
  });
  return { id: r.id, request_id: r.request_id, operation, namespace: access.namespace, store: access.store,
    command_sha256: r.command_sha256, expires_at_ms: r.expires_at_ms, payload: previewPayload, attachments,
    ...(wire === 2 && { wire_version: wire }) };
}

export async function finishProcedure(
  access: ProcedureAccess, mode: "apply" | "recover" | "retry", id: string, review: ProcedureReview | null, signal?: AbortSignal,
): Promise<ProcedureReceipt> {
  requireValue(hasPattern(id, REVIEW_ID), "Enter the exact retained review ID.");
  const v = await post(access, { mode, review_id: id }, signal);
  const schema = object(v.result).schema;
  requireValue(schema === "procedure.result.v1" || schema === "procedure.result.v2");
  const wire = schema === "procedure.result.v2" ? 2 : 1;
  const result = runtimeResponse(v, access, schema, review?.operation);
  const operation = result.operation as ProcedureWriteOperation;
  requireValue(result.request_id === id && WRITE_OPERATIONS.has(operation) && typeof result.duplicate === "boolean"
    && (mode !== "recover" || result.duplicate === false)
    && (!review || result.request_id === review.request_id && (review.wire_version ?? 1) === wire));
  return { requestId: result.request_id, operation, recovered: mode === "recover", ...(mode === "retry" && { continued: true }),
    source: operation === "procedure.publish" ? null : sourceSummary(result.result, wire),
    publication: operation === "procedure.publish" ? parsePublication(result.result, access) : null };
}

function parseInput(text: string, message: string): ProcedureJSON {
  try {
    return object(JSON.parse(text));
  } catch {
    throw Error(message);
  }
}

export function publicationInputs(source: ProcedureSource, raw: string, publish: boolean) {
  requireValue(encoder.encode(raw).byteLength <= 32 * 1024, "The publication selector is too large.");
  const value = parseInput(raw, "Enter a JSON object with the exact publication selectors.");
  const selected = { procedure_id: source.procedure_id, source_ref: source.source_ref, pin: pin(value.pin) };
  if (!publish) return selected;
  requireValue(source.reconciliation !== "unreconciled", "Reconcile this import before publishing.");
  requireValue(sameKeys(value, ["pin", "expected_process_version", "draft_revision", "draft_sha256", "manifest", "manifest_input"])
    && validInteger(value.expected_process_version) && validInteger(value.draft_revision)
    && hasPattern(value.draft_sha256, SHA256) && hasPattern(value.manifest_input, ID),
  "Enter the exact draft revision, draft SHA-256, expected process version and manifest input.");
  return { ...selected, expected_process_version: value.expected_process_version, draft_revision: value.draft_revision,
    draft_sha256: value.draft_sha256, manifest: artifact(value.manifest), manifest_input: value.manifest_input };
}

function commaList(text: string) {
  return text.split(",").map(item => item.trim()).filter(Boolean);
}

async function encodeFile(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 16_384) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16_384));
  }
  return btoa(binary);
}

async function newAttachment(entry: ProcedureAttachmentDraft) {
  requireValue(hasPattern(entry.name, KEY) && hasPattern(entry.mediaType, MEDIA_TYPE) && entry.mediaType.length <= 128,
    "Use a lowercase attachment name and a valid media type.");
  return { name: entry.name, media_type: entry.mediaType, content_base64: await encodeFile(entry.file) };
}

export async function readRetainedFile(
  access: ProcedureAccess, source: ProcedureSourceSummary, file: ProcedureFileRef, signal?: AbortSignal,
) {
  const result = object(await readProcedure(access, "procedure.file.get", {
    procedure_id: source.procedure_id, source_ref: source.source_ref, artifact: file,
  }, signal));
  const encoded = result.content_base64;
  const mismatch = "The owner did not confirm the exact retained file.";
  requireValue(matchesRef(file, reference(result.artifact)) && file.byteLength <= MAX_HTTP_BYTES
    && typeof encoded === "string" && encoded.length === 4 * Math.ceil(file.byteLength / 3), mismatch);
  let decoded: string;
  try {
    decoded = atob(encoded);
  } catch {
    throw Error(mismatch);
  }
  requireValue(decoded.length === file.byteLength && btoa(decoded) === encoded, mismatch);
  const bytes = Uint8Array.from(decoded, char => char.charCodeAt(0));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  requireValue(Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("") === file.sha256, mismatch);
  return { bytes, encoded };
}

export async function readRetainedTextPreview(access: ProcedureAccess, source: ProcedureSourceSummary, file: ProcedureFileRef,
  signal?: AbortSignal): Promise<ProcedureTextPreview> {
  requireValue(["text/plain", "text/markdown", "application/markdown"].includes(file.mediaType), "This file is available to download.");
  const { bytes } = await readRetainedFile(access, source, file, signal);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw Error("This file has no UTF-8 text preview. Download the original to inspect it.");
  }
  const limit = 64 * 1024;
  return { artifact: file, text: text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, ""), truncated: text.length > limit };
}

async function retainedInstructions(access: ProcedureAccess, source: ProcedureSource, signal?: AbortSignal) {
  const retained = [];
  for (const entry of source.instructions) {
    const { encoded } = await readRetainedFile(access, source, entry.artifact, signal);
    retained.push({ name: entry.name, media_type: entry.artifact.mediaType, content_base64: encoded,
      role: entry.role, step_ids: entry.step_ids, resource_requirements: entry.resource_requirements });
  }
  return retained;
}

async function originalInputs(entries: ProcedureAttachmentDraft[]) {
  const originals = await Promise.all(entries.map(async entry => {
    const file = await newAttachment(entry);
    const { repository, revision, path } = entry.origin;
    if (!repository && !revision && !path) return file;
    requireValue(hasPattern(repository, URI) && repository.length <= 384 && hasPattern(revision, ID) && path.trim().length > 0 && path.length <= 512,
      "An asserted original location needs its repository URI, revision and path.");
    return { ...file, origin: { repository, revision, path } };
  }));
  requireValue(new Set(originals.map(entry => entry.name)).size === originals.length, "Use distinct original attachment names.");
  return originals;
}

function originalAuthor(draft: ProcedureAuthor) {
  const author = draft.assertedAuthor.trim() || null;
  requireValue(author === null || hasPattern(author, URI) && author.length <= 384, "Use a URI for the asserted original author.");
  return author;
}

function draftDisplay(draft: ProcedureAuthor) {
  const title = draft.displayMetadata?.title.trim();
  const summary = draft.displayMetadata?.summary;
  const prior = draft.retainedSource?.displayMetadata;
  if (draft.mode === "revise" && !title && !summary && !prior) return null;
  const selected = displayMetadata({ title, ...(summary ? { summary } : {}) });
  if (draft.mode === "revise" && selected?.title === prior?.title && (selected?.summary ?? "") === (prior?.summary ?? "")) return null;
  return selected;
}

export async function authorInputs(access: ProcedureAccess, draft: ProcedureAuthor, signal?: AbortSignal) {
  requireValue(hasPattern(draft.procedureId, KEY), "Enter a lowercase Procedure ID.");
  const v2 = supportsProcedureV2(access);
  const replacement = draft.originalReplacement;
  requireValue(replacement === undefined || v2 && draft.mode === "revise" && draft.retainedSource?.source_mode === "imported",
    "Only imported sources on a Procedure v2 owner can amend original files.");
  if (draft.mode === "import") requireValue(draft.originals.length > 0 && draft.originals.length <= 64,
    "An import needs one to 64 original files.");
  if (replacement !== undefined) requireValue(draft.originals.length + replacement.length > 0 && draft.originals.length + replacement.length <= 64,
    "Keep or upload one to 64 original files.");
  requireValue(draft.mode === "import" || replacement !== undefined || draft.originals.length === 0, "Choose to amend originals before adding files.");
  const display = v2 ? draftDisplay(draft) : null;
  const wire = v2 ? { wireVersion: 2 as const } : {};
  const retained = draft.mode === "revise" && draft.keepInstructions ? draft.retainedSource?.instructions || [] : [];
  requireValue(retained.length + draft.instructions.length <= 64, "Use at most 64 instruction files.");
  const uploads = [...draft.originals, ...draft.instructions].map(entry => entry.file.size);
  const encodedBytes = [...uploads, ...retained.map(entry => entry.artifact.byteLength)]
    .reduce((total, size) => total + 4 * Math.ceil(size / 3), 0);
  requireValue(encodedBytes + encoder.encode(draft.content).byteLength <= access.maxBytes,
    "The encoded files and SOP JSON are too large for one review.");
  const semantic_content = parseInput(draft.content, "Enter the normalized SOP as a JSON object.");
  const instructions = await Promise.all(draft.instructions.map(async entry => {
    requireValue(hasPattern(entry.role, KEY), "Each instruction needs a lowercase role.");
    const step_ids = commaList(entry.stepIds);
    const resource_requirements = commaList(entry.resources);
    requireValue(step_ids.length <= 64 && step_ids.every(step => hasPattern(step, ID))
      && resource_requirements.length <= 64 && resource_requirements.every(resource => resource.length <= 256),
    "Review the instruction step IDs and resource requirements.");
    return { ...await newAttachment(entry), role: entry.role, step_ids, resource_requirements };
  }));
  if (draft.mode === "revise") {
    const source = draft.retainedSource;
    requireValue(source && source.procedure_id === draft.procedureId, "Open the exact source revision before editing.");
    requireValue(semantic_content.id === source.semanticContent.id, "A revision must keep the existing SOP identity URI.");
    if (draft.keepInstructions) instructions.unshift(...await retainedInstructions(access, source, signal));
    requireValue(new Set(instructions.map(entry => entry.name)).size === instructions.length, "Use distinct instruction attachment names.");
    const payload = { procedure_id: draft.procedureId, semantic_content, source_ref: source.source_ref, instructions };
    if (!v2) return { ...wire, operation: "procedure.source.revise" as const, payload };
    if (!replacement) return { ...wire, operation: "procedure.source.revise" as const, payload: {
      ...payload, display_metadata: display, originals: { choice: "keep" },
    } };
    const originals = source.originals.filter(entry => replacement.includes(entry.name));
    requireValue(originals.length === replacement.length, "Select original files from this exact retained revision.");
    const uploads = await originalInputs(draft.originals);
    const entries = [...originals.map(({ name, artifact }) => ({ action: "retain", name, artifact })),
      ...uploads.map(file => ({ action: "upload", ...file }))];
    requireValue(new Set(entries.map(entry => entry.name)).size === entries.length,
      "Retained and uploaded originals need distinct names. Deselect any original that you are replacing with a same-name file.");
    return { ...wire, operation: "procedure.source.revise" as const, payload: {
      ...payload, display_metadata: display, originals: { choice: "replace", entries, asserted_original_author: originalAuthor(draft) },
    } };
  }
  requireValue(new Set(instructions.map(entry => entry.name)).size === instructions.length, "Use distinct instruction attachment names.");
  const payload = { procedure_id: draft.procedureId, semantic_content, instructions, ...(v2 && { display_metadata: display }) };
  if (draft.mode === "create") return { ...wire, operation: "procedure.source.create" as const, payload };
  const originals = await originalInputs(draft.originals);
  return { ...wire, operation: "procedure.source.import" as const, payload: { ...payload, originals, asserted_original_author: originalAuthor(draft) } };
}
