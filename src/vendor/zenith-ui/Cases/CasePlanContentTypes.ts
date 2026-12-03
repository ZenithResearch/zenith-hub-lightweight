import type {CasesScope} from "./CasesTypes.ts";

/** Parsed JSON only. The host retains and verifies the original complete bytes. */
export type CasePlanJsonValue = null | boolean | number | string | CasePlanJsonValue[] | {[key: string]: CasePlanJsonValue};
export type CasePlanContentProgress = {receivedBytes: number; totalBytes?: number; receivedChunks?: number};
type ContentBinding = {scope: CasesScope; caseId: string; casePlanId: string; message?: string};
/** Partial reads never carry renderable content. Only `available` is complete. */
export type CasePlanContentModel = ContentBinding & (
  | {state: "idle" | "forbidden" | "unavailable" | "invalid"; content?: never; progress?: never; nextCursor?: never}
  | {state: "loading"; progress?: CasePlanContentProgress; content?: never; nextCursor?: never}
  | {state: "limited"; progress: CasePlanContentProgress; nextCursor: string; content?: never}
  | {state: "available"; content: CasePlanJsonValue; progress?: never; nextCursor?: never}
);
export type CasePlanContentField = {key: string; value: CasePlanJsonValue};
export type CasePlanContentSection = {id: string; label: string; fields: CasePlanContentField[]};

const object = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max = 4096): v is string => typeof v === "string" && v.length > 0 && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(v);
const scopeKeys = ["workspaceId", "sourceKey", "storeId", "datasetEpoch", "viewerId", "authorityEpoch"] as const;
const whole = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0;

/** Iterative validation avoids truncating deeply nested JSON or invoking getters. */
export function isCasePlanJsonValue(value: unknown): value is CasePlanJsonValue {
  const pending: unknown[] = [value];
  const seen = new WeakSet<object>();
  while (pending.length) {
    const item = pending.pop();
    if (item === null || typeof item === "string" || typeof item === "boolean") continue;
    if (typeof item === "number") { if (!Number.isFinite(item)) return false; continue; }
    if (!item || typeof item !== "object" || seen.has(item)) return false;
    seen.add(item);
    const array = Array.isArray(item);
    if (!array && Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null) return false;
    const keys = Reflect.ownKeys(item);
    if (array && keys.length !== item.length + 1) return false;
    for (const key of keys) {
      if (array && key === "length") continue;
      if (typeof key !== "string") return false;
      if (array && (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= item.length)) return false;
      const descriptor = Object.getOwnPropertyDescriptor(item, key)!;
      if (!("value" in descriptor) || !descriptor.enumerable) return false;
      pending.push(descriptor.value);
    }
  }
  return true;
}
function progress(v: unknown): v is CasePlanContentProgress {
  return object(v) && whole(v.receivedBytes) && (v.totalBytes === undefined || whole(v.totalBytes) && v.totalBytes >= v.receivedBytes)
    && (v.receivedChunks === undefined || whole(v.receivedChunks));
}
export function isCasePlanContentModel(value: unknown): value is CasePlanContentModel {
  if (!object(value)) return false;
  const scope = value.scope;
  if (!object(scope) || !scopeKeys.every(k => text(scope[k])) || !text(value.caseId, 2048) || !text(value.casePlanId, 2048)
    || value.message !== undefined && !text(value.message, 8192)) return false;
  if (value.state === "available") return value.progress === undefined && value.nextCursor === undefined && Object.hasOwn(value, "content") && isCasePlanJsonValue(value.content);
  if (Object.hasOwn(value, "content")) return false;
  if (value.state === "loading") return value.nextCursor === undefined && (value.progress === undefined || progress(value.progress));
  if (value.state === "limited") return text(value.nextCursor, 32768) && progress(value.progress);
  return ["idle", "forbidden", "unavailable", "invalid"].includes(String(value.state)) && value.progress === undefined && value.nextCursor === undefined;
}

export function casePlanJsonType(value: CasePlanJsonValue): "null" | "boolean" | "number" | "string" | "array" | "object" {
  return value === null ? "null" : Array.isArray(value) ? "array" : typeof value as "boolean" | "number" | "string" | "object";
}

const groups = [
  ["identity", "Plan identity", ["schema", "id", "label", "description"]],
  ["instructions", "Instructions and obligation", ["obligation", "instructions"]],
  ["references", "Case, request and source references", ["case_ref", "request_ref", "source_refs"]],
  ["inputs", "Inputs", ["inputs"]],
  ["constraints", "Constraints", ["constraints"]],
  ["review", "Review requirements", ["review_requirements"]],
  ["runtime", "Runtime binding", ["runtime"]],
  ["graph", "Declared handling graph", ["handling_graph"]],
] as const;
export function isHandlingPlanContent(value: CasePlanJsonValue): value is {[key: string]: CasePlanJsonValue} {
  return object(value) && value.schema === "case-handling-plan.v1";
}
/** Group known handling fields without renaming, projecting, or dropping unknown keys. */
export function casePlanContentSections(value: {[key: string]: CasePlanJsonValue}): CasePlanContentSection[] {
  const entries = Object.entries(value).map(([key, item]) => ({key, value: item}));
  if (!isHandlingPlanContent(value)) return [{id: "content", label: "Plan content", fields: entries}];
  const remaining = new Set(entries.map(field => field.key));
  const sections: CasePlanContentSection[] = [];
  for (const [id, label, keys] of groups) {
    const fields = entries.filter(field => (keys as readonly string[]).includes(field.key));
    fields.forEach(field => remaining.delete(field.key));
    if (fields.length) sections.push({id, label, fields});
  }
  const fields = entries.filter(field => remaining.has(field.key));
  if (fields.length) sections.push({id: "additional", label: "Additional fields", fields});
  return sections;
}

/** Bounded presentation page. Pagination never changes the supplied complete value. */
export function casePlanContentPage<T>(items: readonly T[], requestedPage: number, requestedSize = 12) {
  const pageSize = Number.isSafeInteger(requestedSize) ? Math.min(50, Math.max(1, requestedSize)) : 12;
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Number.isSafeInteger(requestedPage) ? Math.min(totalPages - 1, Math.max(0, requestedPage)) : 0;
  const start = page * pageSize;
  return {items: items.slice(start, start + pageSize), page, pageSize, start, totalPages, totalItems: items.length};
}
