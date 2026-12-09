import type {CasesScope} from "./CasesTypes.ts";

export type CaseGraphMode = "handling" | "execution";
export type CaseGraphEntity = {iri: string; type: "zn:Entity" | "zn:Person" | "zn:Agent"};
export type CaseGraphEvidenceRef = {
  storeId: string; datasetEpoch: string; objectId: string; objectRevision: number; sha256: string;
  schema: {id: string; sha256: string} | null;
  definitions: {id: string; sha256: string}[]; definitionSetDigest?: string;
};
export type CaseGraphExecution = {
  state: "not-observed" | "pending" | "active" | "succeeded" | "failed" | "blocked" | "cancelled" | "unknown";
  freshness: "fresh" | "stale" | "gapped" | "unknown"; observedAt?: string; evidence?: CaseGraphEvidenceRef;
};
type EventState = "not-observed" | "pending" | "failed" | "unknown";
export type CaseGraphEvent<S extends string> = {state: EventState | S; observedAt?: string; evidence?: CaseGraphEvidenceRef};
export type CaseGraphReview =
  | {state: "not-observed" | "pending" | "unavailable" | "forbidden"; observedAt?: string}
  | {state: "accepted" | "rejected"; evidence: CaseGraphEvidenceRef; reviewer: CaseGraphEntity; observedAt: string; freshness: "fresh" | "stale" | "unknown"};
export type CaseGraphNode = {
  id: string; label: string; kind: "task" | "review" | "milestone" | "external-event" | "runtime-step";
  instructions?: string;
  responsibility?: {entity?: CaseGraphEntity; roleLabel?: string; sopRef?: string; routeRef?: string; knowledgeBaseRef?: string};
  evidenceRequirements?: string[];
  execution?: CaseGraphExecution;
  dispatch?: CaseGraphEvent<"dispatched">;
  delivery?: CaseGraphEvent<"delivered">;
  response?: CaseGraphEvent<"received">;
  review?: CaseGraphReview;
};
export type CaseGraphEdge = {id: string; from: string; to: string; kind: "depends_on" | "references" | "revises"};
/** For depends_on, `from` is the dependent node and `to` is its prerequisite. */
export type DeclaredCaseGraph = {
  nodes: CaseGraphNode[]; edges: CaseGraphEdge[];
  coverage: {complete: boolean; totalNodes: number; totalEdges: number; nextCursor: string | null};
};
export type CaseGraphRuntimePin = {runtimeStoreId: string; datasetEpoch: string; processId: string; versionId: string; compilationHash: string; runId?: string};
export type CaseGraphObservation = {
  state: "none" | "text-only" | "available" | "limited" | "unavailable" | "forbidden" | "unsupported" | "invalid";
  message?: string; retainedText?: string; reference?: CaseGraphEvidenceRef; graph?: DeclaredCaseGraph; runtimePin?: CaseGraphRuntimePin;
  referenceRole?: "retained-runtime-graph" | "runtime-graph-observation";
  runtimeObservation?: {storeId:string;datasetEpoch:string;activationId:string;observedAt:string;sourceRevision:number;graphSha256:string};
};
export type CaseGraphModel = {
  scope: CasesScope; caseId: string; casePlanId: string | null;
  handling: CaseGraphObservation; execution: CaseGraphObservation;
  mapping: {state: "absent" | "matching" | "invalid" | "unavailable"; message?: string; reference?: CaseGraphEvidenceRef};
};

const obj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max = 1024): v is string => typeof v === "string" && v.length > 0 && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(v);
const maybe = (v: unknown, max = 1024) => v === undefined || str(v, max);
const hash = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const time = (v: unknown) => str(v, 80) && Number.isFinite(Date.parse(v));
const whole = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;
const scopeKeys = ["workspaceId", "sourceKey", "storeId", "datasetEpoch", "viewerId", "authorityEpoch"] as const;
function scope(v: unknown): v is CasesScope { return obj(v) && scopeKeys.every(k => str(v[k])); }
export function sameCasesScope(a: CasesScope | null, b: CasesScope | null): boolean { return Boolean(a && b && scopeKeys.every(k => a[k] === b[k])); }
function entity(v: unknown): v is CaseGraphEntity { return obj(v) && str(v.iri, 2048) && ["zn:Entity", "zn:Person", "zn:Agent"].includes(String(v.type)); }
function definition(v: unknown): v is {id: string; sha256: string} { return obj(v) && str(v.id, 2048) && hash(v.sha256); }
export function isCaseGraphEvidenceRef(v: unknown): v is CaseGraphEvidenceRef {
  return obj(v) && str(v.storeId) && str(v.datasetEpoch) && str(v.objectId, 2048) && Number.isSafeInteger(v.objectRevision) && Number(v.objectRevision) > 0
    && hash(v.sha256) && (v.schema === null || definition(v.schema)) && Array.isArray(v.definitions) && v.definitions.length <= 32
    && (v.definitionSetDigest === undefined || hash(v.definitionSetDigest)) && v.definitions.every(definition) && new Set(v.definitions.map(d => d.id)).size === v.definitions.length;
}
function event(v: unknown, positive: string): boolean {
  if (!obj(v) || !["not-observed", "pending", "failed", "unknown", positive].includes(String(v.state))
    || v.observedAt !== undefined && !time(v.observedAt) || v.evidence !== undefined && !isCaseGraphEvidenceRef(v.evidence)) return false;
  return v.state !== positive || Boolean(v.evidence && v.observedAt);
}
function review(v: unknown): v is CaseGraphReview {
  if (!obj(v) || !["not-observed", "pending", "unavailable", "forbidden", "accepted", "rejected"].includes(String(v.state)) || v.observedAt !== undefined && !time(v.observedAt)) return false;
  if (v.state === "accepted" || v.state === "rejected") return isCaseGraphEvidenceRef(v.evidence) && entity(v.reviewer) && time(v.observedAt) && ["fresh", "stale", "unknown"].includes(String(v.freshness));
  return v.evidence === undefined && v.reviewer === undefined;
}
function node(v: unknown): v is CaseGraphNode {
  if (!obj(v) || !str(v.id, 256) || !str(v.label, 256) || !["task", "review", "milestone", "external-event", "runtime-step"].includes(String(v.kind)) || !maybe(v.instructions, 8192)) return false;
  if (v.responsibility !== undefined) {
    const r = v.responsibility;
    if (!obj(r) || r.entity !== undefined && !entity(r.entity) || !["roleLabel", "sopRef", "routeRef", "knowledgeBaseRef"].every(k => maybe(r[k], 2048))) return false;
  }
  if (v.evidenceRequirements !== undefined && (!Array.isArray(v.evidenceRequirements) || v.evidenceRequirements.length > 32 || !v.evidenceRequirements.every(e => str(e, 2048)))) return false;
  if (v.execution !== undefined) {
    const e = v.execution;
    if (!obj(e) || !["not-observed", "pending", "active", "succeeded", "failed", "blocked", "cancelled", "unknown"].includes(String(e.state))
      || !["fresh", "stale", "gapped", "unknown"].includes(String(e.freshness)) || e.observedAt !== undefined && !time(e.observedAt)
      || e.evidence !== undefined && !isCaseGraphEvidenceRef(e.evidence)) return false;
  }
  return (v.dispatch === undefined || event(v.dispatch, "dispatched")) && (v.delivery === undefined || event(v.delivery, "delivered"))
    && (v.response === undefined || event(v.response, "received")) && (v.review === undefined || v.kind === "review" && review(v.review));
}
/** Page-local structural validation; the host must validate the complete retained graph before pagination. */
export function isDeclaredCaseGraph(v: unknown): v is DeclaredCaseGraph {
  if (!obj(v) || !Array.isArray(v.nodes) || v.nodes.length > 500 || !v.nodes.every(node) || new Set(v.nodes.map(n => n.id)).size !== v.nodes.length
    || !Array.isArray(v.edges) || v.edges.length > 2000 || !obj(v.coverage)) return false;
  const nodes = new Set(v.nodes.map(n => n.id));
  if (!v.edges.every(e => obj(e) && str(e.id, 256) && str(e.from, 256) && str(e.to, 256) && nodes.has(e.from) && nodes.has(e.to)
    && ["depends_on", "references", "revises"].includes(String(e.kind))) || new Set(v.edges.map(e => e.id)).size !== v.edges.length) return false;
  const c = v.coverage;
  if (typeof c.complete !== "boolean" || !whole(c.totalNodes) || !whole(c.totalEdges) || Number(c.totalNodes) < v.nodes.length || Number(c.totalEdges) < v.edges.length
    || !(c.nextCursor === null || str(c.nextCursor, 4096))) return false;
  if (c.complete && (c.totalNodes !== v.nodes.length || c.totalEdges !== v.edges.length || c.nextCursor !== null)) return false;
  // An edge points from a dependent to its prerequisite. Only depends_on must be acyclic.
  const indegree = new Map(v.nodes.map(n => [n.id, 0]));
  const dependents = new Map<string, string[]>();
  for (const e of v.edges) if (e.kind === "depends_on") { indegree.set(e.from, indegree.get(e.from)! + 1); const items = dependents.get(e.to); if (items) items.push(e.from); else dependents.set(e.to, [e.from]); }
  const queue = [...indegree].filter(([,count]) => count === 0).map(([id]) => id);
  for (let i = 0; i < queue.length; i++) for (const id of dependents.get(queue[i]) || []) { const count = indegree.get(id)! - 1; indegree.set(id, count); if (!count) queue.push(id); }
  return queue.length === v.nodes.length;
}
function pin(v: unknown): v is CaseGraphRuntimePin {
  return obj(v) && ["runtimeStoreId", "datasetEpoch", "processId", "versionId"].every(k => str(v[k])) && hash(v.compilationHash) && maybe(v.runId, 256);
}
function observation(v: unknown, mode: CaseGraphMode): v is CaseGraphObservation {
  if (!obj(v) || !["none", "text-only", "available", "limited", "unavailable", "forbidden", "unsupported", "invalid"].includes(String(v.state))
    || !maybe(v.message, 4096) || !maybe(v.retainedText, 65536) || v.reference !== undefined && !isCaseGraphEvidenceRef(v.reference)
    || v.runtimePin !== undefined && !pin(v.runtimePin)) return false;
  if (v.referenceRole !== undefined && !["retained-runtime-graph","runtime-graph-observation"].includes(String(v.referenceRole))) return false;
  if (mode === "handling" && (v.referenceRole !== undefined || v.runtimeObservation !== undefined)) return false;
  if (v.runtimeObservation !== undefined) {
    const r=v.runtimeObservation;
    if (!obj(r) || !["storeId","datasetEpoch","activationId"].every(k=>str(r[k])) || !time(r.observedAt) || !Number.isSafeInteger(r.sourceRevision) || Number(r.sourceRevision)<1 || !hash(r.graphSha256) || !v.runtimePin || !obj(v.runtimePin) || r.storeId!==v.runtimePin.runtimeStoreId || r.datasetEpoch!==v.runtimePin.datasetEpoch) return false;
  }
  if (v.referenceRole === "runtime-graph-observation" && (v.reference !== undefined || v.runtimeObservation === undefined)) return false;
  if (v.referenceRole === "retained-runtime-graph" && (v.reference === undefined || v.runtimePin === undefined)) return false;
  if (mode === "handling" && v.runtimePin !== undefined || mode === "execution" && (v.reference !== undefined || v.retainedText !== undefined) && v.runtimePin === undefined) return false;
  if (v.state === "forbidden") return v.graph === undefined && v.retainedText === undefined && v.reference === undefined && v.runtimePin === undefined && v.runtimeObservation === undefined && v.referenceRole === undefined;
  if (v.state === "none") return v.graph === undefined && v.retainedText === undefined && v.reference === undefined && v.runtimePin === undefined && v.runtimeObservation === undefined && v.referenceRole === undefined;
  if (v.state === "available" || v.state === "limited") {
    if ((!v.reference && !(mode === "execution" && v.referenceRole === "runtime-graph-observation" && v.runtimeObservation)) || !isDeclaredCaseGraph(v.graph) || v.graph.coverage.complete !== (v.state === "available")) return false;
    if (mode === "execution" && (!v.runtimePin || !v.graph.nodes.every(n => n.kind === "runtime-step"))) return false;
    if (mode === "handling" && v.graph.nodes.some(n => n.kind === "runtime-step")) return false;
  } else if (v.graph !== undefined) return false;
  if (v.state === "text-only" && (!v.reference || !v.retainedText)) return false;
  return true;
}
export function isCaseGraphModel(v: unknown): v is CaseGraphModel {
  if (!obj(v) || !scope(v.scope) || !str(v.caseId, 256) || !(v.casePlanId === null || str(v.casePlanId, 2048))
    || !observation(v.handling, "handling") || !observation(v.execution, "execution") || !obj(v.mapping)
    || !["absent", "matching", "invalid", "unavailable"].includes(String(v.mapping.state)) || !maybe(v.mapping.message, 4096)
    || v.mapping.reference !== undefined && !isCaseGraphEvidenceRef(v.mapping.reference)) return false;
  // Current admission scope and exact historical object epochs are distinct.
  // The host validates owner admission and retained reference association.
  if (v.handling.reference && v.handling.reference.storeId !== v.scope.storeId) return false;
  if (["available", "limited", "text-only"].includes(v.handling.state) && v.casePlanId === null) return false;
  if (v.handling.state === "none" && v.casePlanId !== null) return false;
  const runtime = v.execution.runtimePin;
  if (runtime && v.execution.reference) {
    if (v.execution.referenceRole === "retained-runtime-graph") {
      if (v.execution.reference.storeId !== v.scope.storeId || v.mapping.state !== "matching") return false;
    } else if (v.execution.reference.storeId !== runtime.runtimeStoreId || v.execution.reference.datasetEpoch !== runtime.datasetEpoch) return false;
  }
  if (v.mapping.state === "matching" && (!v.mapping.reference || v.casePlanId === null || v.mapping.reference.storeId !== v.scope.storeId)) return false;
  if (v.handling.graph?.nodes.some(n => n.execution !== undefined) && v.mapping.state !== "matching") return false;
  return true;
}

/** Complete selected-node content, distinct from bounded graph summaries. */
export type CaseGraphNodeContent = {
 scope: CasesScope; caseId: string; casePlanId: string; nodeId: string;
 instructions: string; evidenceRequirements: string[]; contentReferences: CaseGraphEvidenceRef[];
 reviewRequirements: {id: string; description: string; reviewerEntities: CaseGraphEntity[]; evidenceSchema: {id: string; sha256: string}; maxAgeSeconds: number; nodeIds: string[]; sourceReference?: CaseGraphEvidenceRef}[];
};
export function isCaseGraphNodeContent(v: unknown): v is CaseGraphNodeContent {
 return obj(v) && scope(v.scope) && str(v.caseId,256) && str(v.casePlanId,2048) && str(v.nodeId,256) && typeof v.instructions === 'string' && v.instructions.length <= 65536
  && Array.isArray(v.evidenceRequirements) && v.evidenceRequirements.length <= 64 && v.evidenceRequirements.every(e => str(e,65536))
  && Array.isArray(v.contentReferences) && v.contentReferences.length <= 64 && v.contentReferences.every(isCaseGraphEvidenceRef)
  && Array.isArray(v.reviewRequirements) && v.reviewRequirements.length <= 64 && v.reviewRequirements.every(r => obj(r) && str(r.id,256) && str(r.description,65536)
   && Array.isArray(r.reviewerEntities) && r.reviewerEntities.length <= 64 && r.reviewerEntities.every(entity) && definition(r.evidenceSchema)
   && Number.isSafeInteger(r.maxAgeSeconds) && Number(r.maxAgeSeconds)>0 && Array.isArray(r.nodeIds) && r.nodeIds.length<=10000 && r.nodeIds.every(n=>str(n,256))
   && (r.sourceReference === undefined || isCaseGraphEvidenceRef(r.sourceReference)));
}

/** Deterministic O(nodes + edges) placement of an already declared dependency graph. */
export function layoutDeclaredGraph(graph: DeclaredCaseGraph): {positions: Map<string, {x: number; y: number}>; width: number; height: number} | null {
  if (!isDeclaredCaseGraph(graph)) return null;
  const dependencyCount = new Map(graph.nodes.map(n => [n.id, 0]));
  const children = new Map<string, string[]>();
  const levels = new Map(graph.nodes.map(n => [n.id, 0]));
  for (const edge of graph.edges) if (edge.kind === "depends_on") { dependencyCount.set(edge.from, dependencyCount.get(edge.from)! + 1); const items = children.get(edge.to); if (items) items.push(edge.from); else children.set(edge.to, [edge.from]); }
  const queue = [...dependencyCount].filter(([,count]) => !count).map(([id]) => id);
  for (let i = 0; i < queue.length; i++) for (const id of children.get(queue[i]) || []) { levels.set(id, Math.max(levels.get(id)!, levels.get(queue[i])! + 1)); const count = dependencyCount.get(id)! - 1; dependencyCount.set(id, count); if (!count) queue.push(id); }
  const slots = new Map<number, number>();
  const positions = new Map<string, {x: number; y: number}>();
  for (const node of graph.nodes) { const level = levels.get(node.id)!; const slot = slots.get(level) || 0; positions.set(node.id, {x: level * 210 + 12, y: slot * 72 + 12}); slots.set(level, slot + 1); }
  return {positions, width: Math.max(240, ...[...positions.values()].map(p => p.x + 216)), height: Math.max(84, ...[...positions.values()].map(p => p.y + 60))};
}
