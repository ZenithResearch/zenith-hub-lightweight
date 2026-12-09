/** Presentation-only contracts. Service lifecycle and authority stay with their owners. */
export type CaseState = "open" | "planned" | "closed";
export type CaseSection = "overview" | "progress" | "plan" | "activity" | "evidence";
export type CasesScope = {workspaceId: string; sourceKey: string; storeId: string; datasetEpoch: string; viewerId: string; authorityEpoch: string};
export type CasesSourceState = "checking" | "fresh" | "stale" | "needs-access" | "unavailable" | "forbidden" | "identity-mismatch" | "unsupported";
export type CasesSource = {
  key: string; label: string; kind: "local_intake" | "configured_service"; state: CasesSourceState;
  storeId: string | null; datasetEpoch: string | null; message?: string; observedAt?: string;
};
export type CaseRow = {
  id: string; serviceRequestId: string; obligation: string; state: CaseState; version: number;
  createdAt: string; updatedAt: string; currentPlanRevisionId: string | null;
};
export type CasesPage = {rows: CaseRow[]; nextCursor: string | null; visibilityRevision: string; coverage: "authorized_scope"; observedAt: string};
export type CaseActivity = {
  state: "available" | "unavailable" | "forbidden";
  entries: {id: string; at: string; operation: string; summary?: string; actorLabel?: string}[];
  nextCursor?: string | null;
};
export type CaseEvidence = {id: string; label: string; kind: string; href?: string; status?: string};
export type CaseDetail = {
  case: CaseRow;
  plan: {state: "none" | "legacy" | "retained" | "unavailable"; scopeText?: string; revisionId?: string};
  source?: {id: string; summary?: string; details?: string; localReceiptHref?: string; matrixHref?: string};
  progress?: {executionState?: string; handoffState?: string; freshness?: string; observedAt?: string};
  activity?: CaseActivity;
  evidence?: CaseEvidence[];
};
export type CasesModel = {sources: CasesSource[]; scope: CasesScope | null; page: CasesPage | null; detail: CaseDetail | null};
export type CasesView = {sourceKey: string; selectedCaseId: string; stateFilter: "all" | CaseState; section: CaseSection};
export const defaultCasesView: CasesView = {sourceKey: "", selectedCaseId: "", stateFilter: "all", section: "overview"};

const object = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max = 1024): v is string => typeof v === "string" && v.length > 0 && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(v);
const maybeText = (v: unknown, max = 4096) => v === undefined || typeof v === "string" && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(v);
const timestamp = (v: unknown): v is string => text(v, 80) && Number.isFinite(Date.parse(v));
const nullableText = (v: unknown) => v === null || text(v);
const list = <T>(v: unknown, guard: (r: unknown) => r is T, max: number): v is T[] => Array.isArray(v) && v.length <= max && v.every(guard);
const optionalLink = (v: unknown) => v === undefined || safeCaseHref(v) !== null;

/** Bounded navigation links, never script/data URLs or credential-bearing URLs. */
export function safeCaseHref(value: unknown): string | null {
  if (!text(value, 4096) || /[\s\\]/u.test(value)) return null;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? value : null; } catch { return null; }
}
export function isCaseRow(v: unknown): v is CaseRow {
  return object(v) && text(v.id, 256) && text(v.serviceRequestId, 256) && text(v.obligation, 4096)
    && ["open", "planned", "closed"].includes(String(v.state)) && Number.isSafeInteger(v.version) && Number(v.version) > 0
    && timestamp(v.createdAt) && timestamp(v.updatedAt) && nullableText(v.currentPlanRevisionId);
}
function isScope(v: unknown): v is CasesScope {
  return object(v) && ["workspaceId", "sourceKey", "storeId", "datasetEpoch", "viewerId", "authorityEpoch"].every(k => text(v[k]));
}
function isSource(v: unknown): v is CasesSource {
  return object(v) && text(v.key) && text(v.label, 160) && ["local_intake", "configured_service"].includes(String(v.kind))
    && ["checking", "fresh", "stale", "needs-access", "unavailable", "forbidden", "identity-mismatch", "unsupported"].includes(String(v.state))
    && nullableText(v.storeId) && nullableText(v.datasetEpoch) && (v.storeId === null) === (v.datasetEpoch === null)
    && maybeText(v.message) && (v.observedAt === undefined || timestamp(v.observedAt));
}
function isPage(v: unknown): v is CasesPage {
  return object(v) && list(v.rows, isCaseRow, 100) && new Set(v.rows.map(r => r.id)).size === v.rows.length
    && nullableText(v.nextCursor) && text(v.visibilityRevision, 4096) && v.coverage === "authorized_scope" && timestamp(v.observedAt);
}
function isDetail(v: unknown): v is CaseDetail {
  if (!object(v) || !isCaseRow(v.case) || !object(v.plan) || !["none", "legacy", "retained", "unavailable"].includes(String(v.plan.state))
    || !maybeText(v.plan.scopeText, 16384) || !maybeText(v.plan.revisionId)) return false;
  if (v.plan.state === "none" && v.case.currentPlanRevisionId !== null) return false;
  if (v.plan.state === "retained" && (!text(v.plan.revisionId) || v.plan.revisionId !== v.case.currentPlanRevisionId)) return false;
  if (v.source !== undefined && (!object(v.source) || !text(v.source.id, 256) || v.source.id !== v.case.serviceRequestId
    || !maybeText(v.source.summary, 2048) || !maybeText(v.source.details, 16384) || !optionalLink(v.source.localReceiptHref) || !optionalLink(v.source.matrixHref))) return false;
  if (v.progress !== undefined) {
    const progress = v.progress;
    if (!object(progress) || !["executionState", "handoffState", "freshness"].every(k => maybeText(progress[k], 160))
      || progress.observedAt !== undefined && !timestamp(progress.observedAt)) return false;
  }
  if (v.activity !== undefined) {
    const a = v.activity;
    if (!object(a) || !["available", "unavailable", "forbidden"].includes(String(a.state)) || !Array.isArray(a.entries) || a.entries.length > 100
      || !a.entries.every(e => object(e) && text(e.id) && timestamp(e.at) && text(e.operation, 160) && maybeText(e.summary) && maybeText(e.actorLabel, 160))
      || a.nextCursor !== undefined && !nullableText(a.nextCursor) || a.state !== "available" && a.entries.length > 0) return false;
  }
  return v.evidence === undefined || Array.isArray(v.evidence) && v.evidence.length <= 100 && v.evidence.every(e => object(e)
    && text(e.id) && text(e.label, 256) && text(e.kind, 160) && optionalLink(e.href) && maybeText(e.status, 160));
}
/** Owner views only. Receipt snapshots are not a substitute for this model. */
export function isCasesModel(v: unknown): v is CasesModel {
  if (!object(v) || !list(v.sources, isSource, 100) || new Set(v.sources.map(s => s.key)).size !== v.sources.length
    || !(v.scope === null || isScope(v.scope)) || !(v.page === null || isPage(v.page)) || !(v.detail === null || isDetail(v.detail))) return false;
  if (v.scope === null) return v.page === null && v.detail === null;
  const scope = v.scope;
  const source = v.sources.find(s => s.key === scope.sourceKey);
  if (!source || source.storeId !== scope.storeId || source.datasetEpoch !== scope.datasetEpoch) return false;
  if (!["fresh", "stale", "checking"].includes(source.state) && (v.page !== null || v.detail !== null)) return false;
  if (v.detail && v.page) {
    const detail = v.detail;
    const row = v.page.rows.find(r => r.id === detail.case.id);
    if (row && (Object.keys(row) as (keyof CaseRow)[]).some(k => row[k] !== detail.case[k])) return false;
  }
  return true;
}
export function isCasesView(v: unknown): v is CasesView {
  return object(v) && maybeText(v.sourceKey, 1024) && typeof v.sourceKey === "string"
    && maybeText(v.selectedCaseId, 256) && typeof v.selectedCaseId === "string"
    && ["all", "open", "planned", "closed"].includes(String(v.stateFilter))
    && ["overview", "progress", "plan", "activity", "evidence"].includes(String(v.section));
}
